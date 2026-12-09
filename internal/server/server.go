// Package server implements the Paxmax HTTP server: the embedded web
// client, the JSON API for configuration and high scores, and security
// middleware (headers, rate limiting, request size limits).
package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"math"
	"net"
	"net/http"
	"os"
	"runtime/debug"
	"strconv"
	"strings"
	"time"

	"github.com/rom/paxmax/internal/config"
	"github.com/rom/paxmax/internal/scores"
	"github.com/rom/paxmax/internal/version"
)

// Server bundles the handler and its dependencies.
type Server struct {
	cfg      *config.Config
	log      *slog.Logger
	store    *scores.Store
	sessions *scores.Sessions
	static   *staticFiles
	submit   *rateLimiter
	session  *rateLimiter
	mux      *http.ServeMux
}

// New builds the HTTP handler. web is the embedded client; it is replaced
// by cfg.Server.WebDir when that is set.
func New(cfg *config.Config, log *slog.Logger, store *scores.Store, sessions *scores.Sessions, web fs.FS) (*Server, error) {
	live := false
	if cfg.Server.WebDir != "" {
		web = os.DirFS(cfg.Server.WebDir)
		live = true
	}
	st, err := newStaticFiles(web, live)
	if err != nil {
		return nil, fmt.Errorf("loading web client: %w", err)
	}
	s := &Server{
		cfg: cfg, log: log, store: store, sessions: sessions, static: st,
		submit:  newRateLimiter(float64(max(cfg.Scores.SubmitPerMin, 1))/60, float64(max(cfg.Scores.SubmitPerMin, 1))),
		session: newRateLimiter(1, 30), // one new game per second sustained, bursts of 30
		mux:     http.NewServeMux(),
	}
	s.routes()
	return s, nil
}

func (s *Server) routes() {
	s.mux.HandleFunc("GET /api/config", s.handleConfig)
	s.mux.HandleFunc("GET /api/scores", s.handleTopScores)
	s.mux.HandleFunc("POST /api/scores", s.handleSubmitScore)
	s.mux.HandleFunc("POST /api/session", s.handleNewSession)
	s.mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		w.Write([]byte("ok\n"))
	})
	s.mux.Handle("/api/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "no such endpoint")
	}))
	s.mux.Handle("/", s.static)
}

// Handler returns the complete middleware chain.
func (s *Server) Handler() http.Handler {
	var h http.Handler = s.mux
	h = s.securityHeaders(h)
	if s.cfg.Server.AccessLog {
		h = s.accessLog(h)
	}
	return s.recoverer(h)
}

// ---------------------------------------------------------------- API

type publicConfig struct {
	Version           string                        `json:"version"`
	Title             string                        `json:"title"`
	DefaultDifficulty string                        `json:"defaultDifficulty"`
	DefaultMazeSize   string                        `json:"defaultMazeSize"`
	AllowLevelSelect  bool                          `json:"allowLevelSelect"`
	Music             bool                          `json:"music"`
	Sound             bool                          `json:"sound"`
	ExtraLifeEvery    int                           `json:"extraLifeEvery"`
	DifficultyOrder   []string                      `json:"difficultyOrder"`
	Difficulties      map[string]*config.Difficulty `json:"difficulties"`
	Scores            config.ScoresConfig           `json:"scores"`
}

func (s *Server) handleConfig(w http.ResponseWriter, _ *http.Request) {
	g := s.cfg.Game
	writeJSON(w, http.StatusOK, publicConfig{
		Version:           version.Version,
		Title:             g.Title,
		DefaultDifficulty: g.DefaultDifficulty,
		DefaultMazeSize:   g.DefaultMazeSize,
		AllowLevelSelect:  g.AllowLevelSelect,
		Music:             g.Music,
		Sound:             g.Sound,
		ExtraLifeEvery:    g.ExtraLifeEvery,
		DifficultyOrder:   s.cfg.DifficultyKeys(),
		Difficulties:      g.Difficulties,
		Scores:            s.cfg.Scores,
	})
}

func (s *Server) handleTopScores(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.Scores.Enabled {
		writeJSON(w, http.StatusOK, map[string]any{"enabled": false, "scores": []scores.Entry{}})
		return
	}
	d := r.URL.Query().Get("difficulty")
	if d != "" && d != "all" {
		if _, ok := s.cfg.Game.Difficulties[d]; !ok {
			writeError(w, http.StatusBadRequest, "unknown difficulty")
			return
		}
	}
	n := s.cfg.Scores.MaxEntries
	if l, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && l > 0 && l < n {
		n = l
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"enabled": true, "difficulty": d, "scores": s.store.Top(d, n)})
}

func (s *Server) handleNewSession(w http.ResponseWriter, r *http.Request) {
	if !s.session.allow(s.clientIP(r)) {
		writeError(w, http.StatusTooManyRequests, "slow down")
		return
	}
	tok, err := s.sessions.Issue()
	if err != nil {
		s.log.Error("issuing session", "err", err)
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]string{"token": tok})
}

type submission struct {
	Token      string `json:"token"`
	Name       string `json:"name"`
	Score      int64  `json:"score"`
	Level      int    `json:"level"`
	Difficulty string `json:"difficulty"`
	Size       string `json:"size"` // optional for older clients: large
}

func (s *Server) handleSubmitScore(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.Scores.Enabled {
		writeError(w, http.StatusForbidden, "high scores are disabled")
		return
	}
	ip := s.clientIP(r)
	if !s.submit.allow(ip) {
		writeError(w, http.StatusTooManyRequests, "too many submissions, try again later")
		return
	}
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		writeError(w, http.StatusUnsupportedMediaType, "expected application/json")
		return
	}
	var sub submission
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&sub); err != nil {
		writeError(w, http.StatusBadRequest, "malformed request")
		return
	}
	diff, ok := s.cfg.Game.Difficulties[sub.Difficulty]
	if !ok {
		writeError(w, http.StatusBadRequest, "unknown difficulty")
		return
	}
	if sub.Size == "" {
		sub.Size = "large"
	}
	if !config.ValidMazeSize(sub.Size) {
		writeError(w, http.StatusBadRequest, "unknown maze size")
		return
	}
	if sub.Score <= 0 || sub.Score > 1e9 || sub.Level < 1 || sub.Level > 999 {
		writeError(w, http.StatusBadRequest, "invalid score")
		return
	}
	age, err := s.sessions.Redeem(sub.Token)
	if err != nil {
		writeError(w, http.StatusForbidden, err.Error())
		return
	}
	// Plausibility: nobody scores faster than this, even on a lucky streak.
	limit := (age.Seconds() + 5) * s.cfg.Scores.MaxPointsPerS * math.Max(diff.ScoreMultiplier, 1)
	if float64(sub.Score) > limit {
		s.log.Warn("rejected implausible score", "ip", ip, "score", sub.Score, "seconds", int(age.Seconds()))
		writeError(w, http.StatusForbidden, "score rejected")
		return
	}
	if !s.store.Qualifies(sub.Difficulty, sub.Score) {
		writeJSON(w, http.StatusOK, map[string]any{"rank": 0})
		return
	}
	rank, err := s.store.Add(scores.Entry{
		Name: sub.Name, Score: sub.Score, Level: sub.Level, Difficulty: sub.Difficulty, Size: sub.Size,
		Duration: int(age.Seconds()), Date: time.Now().UTC().Truncate(time.Second),
	})
	if err != nil {
		s.log.Error("saving score", "err", err)
		writeError(w, http.StatusInternalServerError, "could not save score")
		return
	}
	s.log.Info("new high score", "rank", rank, "score", sub.Score, "difficulty", sub.Difficulty)
	writeJSON(w, http.StatusOK, map[string]any{"rank": rank})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// ---------------------------------------------------------- middleware

// csp allows nothing but same-origin scripts, styles, images and API
// calls. The client needs no inline code, eval or third-party resources.
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
	"connect-src 'self'; manifest-src 'self'; media-src 'self' blob:; font-src 'self'; " +
	"base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'"

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Cross-Origin-Embedder-Policy", "require-corp")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), "+
			"serial=(), gamepad=(self), fullscreen=(self)")
		if s.cfg.TLS.Enabled && s.cfg.TLS.HSTS {
			h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
		}
		// Refuse cross-site API writes even though the API has no cookies.
		if r.Method == http.MethodPost {
			if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
				writeError(w, http.StatusForbidden, "cross-site request refused")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
	bytes  int
}

func (r *statusRecorder) WriteHeader(code int) { r.status = code; r.ResponseWriter.WriteHeader(code) }
func (r *statusRecorder) Write(b []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	n, err := r.ResponseWriter.Write(b)
	r.bytes += n
	return n, err
}

func (s *Server) accessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w}
		next.ServeHTTP(rec, r)
		s.log.Info("http", "ip", s.clientIP(r), "method", r.Method, "path", r.URL.Path,
			"status", rec.status, "bytes", rec.bytes, "dur", time.Since(start).Round(time.Microsecond))
	})
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if err, ok := v.(error); ok && errors.Is(err, http.ErrAbortHandler) {
					panic(v)
				}
				s.log.Error("panic in handler", "err", v, "stack", string(debug.Stack()))
				writeError(w, http.StatusInternalServerError, "internal error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// clientIP returns the address used for rate limiting. Behind a trusted
// reverse proxy the right-most X-Forwarded-For entry (added by our proxy)
// is used; it cannot be spoofed by the client.
func (s *Server) clientIP(r *http.Request) string {
	if s.cfg.Server.BehindProxy {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			if ip := net.ParseIP(strings.TrimSpace(parts[len(parts)-1])); ip != nil {
				return ip.String()
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
