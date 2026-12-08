package server

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/rom/paxmax/internal/config"
)

// Listeners holds the sockets the server uses. They are opened before the
// sandbox is applied.
type Listeners struct {
	Main      net.Listener
	Redirect  net.Listener // nil when no HTTP->HTTPS redirect
	Activated bool         // sockets came from systemd
}

// Open creates the listeners, preferring sockets passed by systemd
// socket activation (LISTEN_FDS) over binding ourselves.
func Open(cfg *config.Config) (*Listeners, error) {
	if ls, err := activationListeners(); err != nil {
		return nil, err
	} else if len(ls) > 0 {
		out := &Listeners{Main: ls[0], Activated: true}
		if len(ls) > 1 {
			out.Redirect = ls[1]
		}
		return out, nil
	}
	lc := net.ListenConfig{}
	// Plain TCP: Landlock's port rules do not apply to MPTCP sockets.
	lc.SetMultipathTCP(false)
	main, err := lc.Listen(context.Background(), "tcp", net.JoinHostPort(cfg.Server.Host, strconv.Itoa(cfg.Server.Port)))
	if err != nil {
		return nil, err
	}
	out := &Listeners{Main: main}
	if cfg.TLS.Enabled && cfg.Server.HTTPRedirectPort != 0 {
		out.Redirect, err = lc.Listen(context.Background(), "tcp", net.JoinHostPort(cfg.Server.Host, strconv.Itoa(cfg.Server.HTTPRedirectPort)))
		if err != nil {
			main.Close()
			return nil, err
		}
	}
	return out, nil
}

// Ports returns the TCP ports in use (for the Landlock bind rule).
func (l *Listeners) Ports() []int {
	var ports []int
	for _, ln := range []net.Listener{l.Main, l.Redirect} {
		if ln == nil {
			continue
		}
		if a, ok := ln.Addr().(*net.TCPAddr); ok {
			ports = append(ports, a.Port)
		}
	}
	return ports
}

func activationListeners() ([]net.Listener, error) {
	pid, _ := strconv.Atoi(os.Getenv("LISTEN_PID"))
	n, _ := strconv.Atoi(os.Getenv("LISTEN_FDS"))
	if pid != os.Getpid() || n <= 0 {
		return nil, nil
	}
	os.Unsetenv("LISTEN_PID")
	os.Unsetenv("LISTEN_FDS")
	os.Unsetenv("LISTEN_FDNAMES")
	var out []net.Listener
	for fd := 3; fd < 3+n; fd++ {
		syscall.CloseOnExec(fd)
		f := os.NewFile(uintptr(fd), "systemd-socket-"+strconv.Itoa(fd))
		l, err := net.FileListener(f)
		f.Close()
		if err != nil {
			return nil, fmt.Errorf("socket activation fd %d: %w", fd, err)
		}
		out = append(out, l)
	}
	return out, nil
}

// CertReloader serves the current certificate and can reload it from
// disk (on SIGHUP) without dropping connections.
type CertReloader struct {
	certFile, keyFile string
	cert              atomic.Pointer[tls.Certificate]
}

// NewCertReloader loads the key pair once.
func NewCertReloader(certFile, keyFile string) (*CertReloader, error) {
	r := &CertReloader{certFile: certFile, keyFile: keyFile}
	return r, r.Reload()
}

// Reload re-reads the key pair; the old one stays in use on error.
func (r *CertReloader) Reload() error {
	c, err := tls.LoadX509KeyPair(r.certFile, r.keyFile)
	if err != nil {
		return err
	}
	r.cert.Store(&c)
	return nil
}

// Expiry returns the leaf certificate's NotAfter.
func (r *CertReloader) Expiry() time.Time {
	if c := r.cert.Load(); c != nil && c.Leaf != nil {
		return c.Leaf.NotAfter
	}
	return time.Time{}
}

func (r *CertReloader) get(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	return r.cert.Load(), nil
}

// TLSConfig returns a modern server TLS configuration.
func TLSConfig(cfg *config.Config, certs *CertReloader) *tls.Config {
	min := uint16(tls.VersionTLS12)
	if cfg.TLS.MinVersion == "1.3" {
		min = tls.VersionTLS13
	}
	return &tls.Config{
		MinVersion:     min,
		GetCertificate: certs.get,
		// Only AEAD suites with forward secrecy for TLS 1.2 (1.3 suites
		// are not configurable and all good).
		CipherSuites: []uint16{
			tls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256, tls.TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256,
			tls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384, tls.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384,
			tls.TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305, tls.TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305,
		},
		NextProtos: []string{"h2", "http/1.1"},
	}
}

// RedirectHandler sends plain HTTP clients to HTTPS. When acmeDir is set,
// ACME HTTP-01 challenges (certbot --webroot) are served from it.
func RedirectHandler(httpsPort int, acmeDir string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		const acmePrefix = "/.well-known/acme-challenge/"
		if acmeDir != "" && strings.HasPrefix(r.URL.Path, acmePrefix) {
			name := path.Base(r.URL.Path)
			if name == "" || name == "." || name == "/" || strings.ContainsAny(name, "/\\") {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "text/plain")
			http.ServeFile(w, r, acmeDir+"/.well-known/acme-challenge/"+name)
			return
		}
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		if host == "" {
			http.Error(w, "missing Host", http.StatusBadRequest)
			return
		}
		if strings.Contains(host, ":") { // IPv6 literal
			host = "[" + host + "]"
		}
		if httpsPort != 443 {
			host += ":" + strconv.Itoa(httpsPort)
		}
		w.Header().Set("Connection", "close")
		http.Redirect(w, r, "https://"+host+r.URL.RequestURI(), http.StatusMovedPermanently)
	})
}

// Serve runs srv on ln until ctx is cancelled, then shuts down gracefully.
func Serve(ctx context.Context, log *slog.Logger, srv *http.Server, ln net.Listener, useTLS bool, grace time.Duration) error {
	errc := make(chan error, 1)
	go func() {
		var err error
		if useTLS {
			err = srv.ServeTLS(ln, "", "")
		} else {
			err = srv.Serve(ln)
		}
		if errors.Is(err, http.ErrServerClosed) {
			err = nil
		}
		errc <- err
	}()
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	sctx, cancel := context.WithTimeout(context.Background(), grace)
	defer cancel()
	if err := srv.Shutdown(sctx); err != nil {
		log.Warn("forced shutdown", "err", err)
		srv.Close()
	}
	return <-errc
}

// NewHTTPServer applies timeouts and limits shared by all listeners.
func NewHTTPServer(cfg *config.Config, h http.Handler, log *slog.Logger) *http.Server {
	return &http.Server{
		Handler:           h,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       cfg.Server.ReadTimeout.Duration,
		WriteTimeout:      cfg.Server.WriteTimeout.Duration,
		IdleTimeout:       cfg.Server.IdleTimeout.Duration,
		MaxHeaderBytes:    16 << 10,
		ErrorLog:          slog.NewLogLogger(log.Handler(), slog.LevelWarn),
	}
}

// LimitPerIP wraps a listener with the per-IP connection cap.
func LimitPerIP(l net.Listener, max int) net.Listener { return limitPerIP(l, max) }
