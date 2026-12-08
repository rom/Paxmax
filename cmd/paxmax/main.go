// Command paxmax serves the Paxmax maze game.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"golang.org/x/sync/errgroup"

	"github.com/rom/paxmax/internal/config"
	"github.com/rom/paxmax/internal/harden"
	"github.com/rom/paxmax/internal/scores"
	"github.com/rom/paxmax/internal/server"
	"github.com/rom/paxmax/internal/version"
	"github.com/rom/paxmax/web"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	cfg, act, err := config.Load(args, os.Getenv, stderr)
	if errors.Is(err, flag.ErrHelp) {
		return 0
	}
	if err != nil {
		fmt.Fprintln(stderr, "paxmax:", err)
		return 2
	}
	if act.Version {
		fmt.Fprintln(stdout, version.String())
		return 0
	}
	if act.PrintConfig {
		out, err := cfg.YAML()
		if err != nil {
			fmt.Fprintln(stderr, "paxmax:", err)
			return 1
		}
		stdout.Write(out)
		return 0
	}
	if err := cfg.Validate(); err != nil {
		fmt.Fprintln(stderr, "paxmax: invalid configuration:\n", err)
		return 2
	}
	if act.CheckConfig {
		fmt.Fprintln(stdout, "configuration OK")
		return 0
	}
	log := newLogger(cfg, stderr)
	if err := serve(cfg, log); err != nil {
		log.Error("fatal", "err", err)
		return 1
	}
	return 0
}

func newLogger(cfg *config.Config, w io.Writer) *slog.Logger {
	var lvl slog.Level
	_ = lvl.UnmarshalText([]byte(cfg.Log.Level))
	opts := &slog.HandlerOptions{Level: lvl}
	if cfg.Log.Format == "json" {
		return slog.New(slog.NewJSONHandler(w, opts))
	}
	return slog.New(slog.NewTextHandler(w, opts))
}

func serve(cfg *config.Config, log *slog.Logger) error {
	log.Info("starting", "version", version.Version)

	// Everything that needs privileges or broad filesystem access happens
	// first: binding ports, reading certificates, preparing the data dir.
	lns, err := server.Open(cfg)
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	if err := os.MkdirAll(cfg.Data.Dir, 0o700); err != nil {
		return fmt.Errorf("data dir: %w", err)
	}
	dataDir, err := filepath.Abs(cfg.Data.Dir)
	if err != nil {
		return err
	}
	store, err := scores.Open(cfg.ScoresFile(), cfg.Scores.MaxEntries, cfg.Scores.NameMaxLen)
	if err != nil {
		return fmt.Errorf("scores: %w", err)
	}
	key, err := scores.LoadOrCreateKey(cfg.SecretFile())
	if err != nil {
		return err
	}
	if err := harden.ChownForRunAs(cfg.Security.RunAs, dataDir, cfg.ScoresFile(), cfg.SecretFile()); err != nil {
		return fmt.Errorf("chown data dir for run-as: %w", err)
	}
	sessions := scores.NewSessions(key, 6*time.Hour)

	var certs *server.CertReloader
	if cfg.TLS.Enabled {
		if certs, err = server.NewCertReloader(cfg.TLS.CertFile, cfg.TLS.KeyFile); err != nil {
			return fmt.Errorf("tls: %w", err)
		}
		log.Info("tls certificate loaded", "expires", certs.Expiry().Format(time.DateOnly))
	}

	srv, err := server.New(cfg, log, store, sessions, web.Files)
	if err != nil {
		return err
	}

	// Lock the process down before the first request is accepted.
	if cfg.Security.Sandbox {
		ro := []string{}
		for _, p := range []string{cfg.TLS.CertFile, cfg.TLS.KeyFile} {
			if p != "" && cfg.TLS.Enabled {
				ro = append(ro, p, filepath.Dir(p))
			}
		}
		if cfg.Server.WebDir != "" {
			ro = append(ro, cfg.Server.WebDir)
		}
		if cfg.Server.ACMEWebroot != "" {
			ro = append(ro, cfg.Server.ACMEWebroot)
		}
		bind := lns.Ports()
		if lns.Activated {
			bind = nil // systemd already bound everything
		}
		rep, err := harden.Apply(harden.Options{
			RunAs:     cfg.Security.RunAs,
			DropCaps:  cfg.Security.DropCaps,
			Landlock:  cfg.Security.Landlock,
			Seccomp:   cfg.Security.Seccomp,
			Strict:    cfg.Security.StrictSandbox,
			ReadOnly:  ro,
			ReadWrite: []string{dataDir},
			BindPorts: bind,
			Log:       log,
		})
		if err != nil {
			return fmt.Errorf("sandbox: %w", err)
		}
		log.Info("sandbox active", "user", rep.User, "no_new_privs", rep.NoNewPrivs,
			"caps_dropped", rep.CapsDropped, "landlock_abi", rep.LandlockABI, "seccomp", rep.Seccomp)
	} else {
		log.Warn("in-process sandbox disabled (--sandbox=false)")
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// SIGHUP reloads the TLS certificate (e.g. after Let's Encrypt renewal).
	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	go func() {
		for range hup {
			if certs == nil {
				log.Info("SIGHUP received; nothing to reload")
				continue
			}
			if err := certs.Reload(); err != nil {
				log.Error("certificate reload failed; keeping the old one", "err", err)
			} else {
				log.Info("tls certificate reloaded", "expires", certs.Expiry().Format(time.DateOnly))
			}
		}
	}()

	grace := cfg.Server.ShutdownTimeout.Duration
	main := server.NewHTTPServer(cfg, srv.Handler(), log)
	if certs != nil {
		main.TLSConfig = server.TLSConfig(cfg, certs)
	}
	g, gctx := errgroup.WithContext(ctx)
	scheme := map[bool]string{true: "https", false: "http"}[certs != nil]
	log.Info("listening", "addr", lns.Main.Addr().String(), "scheme", scheme, "socket_activated", lns.Activated)
	g.Go(func() error {
		return server.Serve(gctx, log, main, server.LimitPerIP(lns.Main, cfg.Server.MaxConnsPerIP), certs != nil, grace)
	})
	if lns.Redirect != nil {
		port := cfg.Server.Port
		if a, ok := lns.Main.Addr().(*net.TCPAddr); ok && lns.Activated {
			port = a.Port // systemd bound the real port; --port may not match
		}
		red := server.NewHTTPServer(cfg, server.RedirectHandler(port, cfg.Server.ACMEWebroot), log)
		log.Info("redirecting http to https", "addr", lns.Redirect.Addr().String())
		g.Go(func() error {
			return server.Serve(gctx, log, red, server.LimitPerIP(lns.Redirect, cfg.Server.MaxConnsPerIP), false, grace)
		})
	}
	err = g.Wait()
	log.Info("stopped")
	return err
}
