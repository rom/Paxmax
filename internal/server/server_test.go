package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/rom/paxmax/internal/config"
	"github.com/rom/paxmax/internal/scores"
)

func newTestServer(t *testing.T) (*Server, *scores.Sessions, *time.Time) {
	t.Helper()
	cfg := config.Default()
	store, err := scores.Open(filepath.Join(t.TempDir(), "s.json"), 10, 12)
	if err != nil {
		t.Fatal(err)
	}
	sess := scores.NewSessions([]byte("0123456789abcdef0123456789abcdef"), time.Hour)
	web := fstest.MapFS{
		"index.html": {Data: []byte("<!doctype html><title>x</title>" + strings.Repeat("paxmax ", 200))},
		"js/main.js": {Data: []byte("console.log(1)")},
	}
	s, err := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)), store, sess, web)
	if err != nil {
		t.Fatal(err)
	}
	return s, sess, nil
}

func do(h http.Handler, method, path, body string, hdr map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestStaticAndHeaders(t *testing.T) {
	s, _, _ := newTestServer(t)
	h := s.Handler()
	w := do(h, "GET", "/", "", map[string]string{"Accept-Encoding": "br, gzip;q=0.8"})
	if w.Code != 200 || w.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("index: %d %v", w.Code, w.Header())
	}
	for _, k := range []string{"Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy"} {
		if w.Header().Get(k) == "" {
			t.Errorf("missing header %s", k)
		}
	}
	etag := w.Header().Get("ETag")
	if w := do(h, "GET", "/", "", map[string]string{"If-None-Match": etag, "Accept-Encoding": "gzip"}); w.Code != 304 {
		t.Errorf("conditional get: %d", w.Code)
	}
	if w := do(h, "GET", "/js/main.js", "", nil); w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/javascript") {
		t.Errorf("js: %d %s", w.Code, w.Header().Get("Content-Type"))
	}
	if w := do(h, "GET", "/../etc/passwd", "", nil); w.Code == 200 {
		t.Error("traversal served")
	}
	if w := do(h, "GET", "/api/nope", "", nil); w.Code != 404 {
		t.Errorf("unknown api: %d", w.Code)
	}
}

func TestConfigEndpoint(t *testing.T) {
	s, _, _ := newTestServer(t)
	w := do(s.Handler(), "GET", "/api/config", "", nil)
	var pc publicConfig
	if err := json.Unmarshal(w.Body.Bytes(), &pc); err != nil {
		t.Fatal(err)
	}
	if len(pc.DifficultyOrder) != 6 || pc.DifficultyOrder[0] != "super_easy" || pc.DifficultyOrder[5] != "insane" {
		t.Fatalf("order %v", pc.DifficultyOrder)
	}
	if strings.Contains(w.Body.String(), "data") && strings.Contains(w.Body.String(), "/var/lib") {
		t.Error("server internals leaked")
	}
}

func newToken(t *testing.T, h http.Handler) string {
	w := do(h, "POST", "/api/session", "", nil)
	var m map[string]string
	json.Unmarshal(w.Body.Bytes(), &m)
	if m["token"] == "" {
		t.Fatalf("no token: %s", w.Body)
	}
	return m["token"]
}

func TestScoreFlow(t *testing.T) {
	s, _, _ := newTestServer(t)
	h := s.Handler()
	js := map[string]string{"Content-Type": "application/json"}

	tok := newToken(t, h)
	body := `{"token":"` + tok + `","name":"Ann","score":5000,"level":2,"difficulty":"normal"}`
	if w := do(h, "POST", "/api/scores", body, js); w.Code != 200 || !strings.Contains(w.Body.String(), `"rank":1`) {
		t.Fatalf("submit: %d %s", w.Code, w.Body)
	}
	if w := do(h, "POST", "/api/scores", body, js); w.Code != 403 {
		t.Fatalf("token reuse: %d", w.Code)
	}
	tok = newToken(t, h)
	big := `{"token":"` + tok + `","name":"Cheat","score":900000000,"level":2,"difficulty":"normal"}`
	if w := do(h, "POST", "/api/scores", big, js); w.Code != 403 {
		t.Fatalf("implausible score accepted: %d", w.Code)
	}
	tok = newToken(t, h)
	cross := map[string]string{"Content-Type": "application/json", "Sec-Fetch-Site": "cross-site"}
	if w := do(h, "POST", "/api/scores", `{"token":"`+tok+`","name":"x","score":1,"level":1,"difficulty":"normal"}`, cross); w.Code != 403 {
		t.Fatalf("cross-site accepted: %d", w.Code)
	}
	if w := do(h, "POST", "/api/scores", `{"bogus":1}`, js); w.Code != 400 {
		t.Fatalf("unknown field: %d", w.Code)
	}
	tok = newToken(t, h)
	if w := do(h, "POST", "/api/scores", `{"token":"`+tok+`","name":"Sam","score":3000,"level":4,"difficulty":"normal","size":"tiny"}`, js); w.Code != 400 {
		t.Fatalf("unknown maze size accepted: %d", w.Code)
	}
	tok = newToken(t, h)
	if w := do(h, "POST", "/api/scores", `{"token":"`+tok+`","name":"Sam","score":3000,"level":4,"difficulty":"normal","size":"small"}`, js); w.Code != 200 {
		t.Fatalf("small maze submit: %d %s", w.Code, w.Body)
	}
	w := do(h, "GET", "/api/scores?difficulty=normal", "", nil)
	if !strings.Contains(w.Body.String(), `"Ann"`) {
		t.Fatalf("table: %s", w.Body)
	}
	// Ann submitted without a size (older client): recorded as large.
	body = w.Body.String()
	if !strings.Contains(body, `"name":"Ann","score":5000,"level":2,"difficulty":"normal","size":"large"`) ||
		!strings.Contains(body, `"name":"Sam","score":3000,"level":4,"difficulty":"normal","size":"small"`) {
		t.Fatalf("sizes not recorded: %s", body)
	}
	if w := do(h, "GET", "/api/scores?difficulty=bogus", "", nil); w.Code != 400 {
		t.Fatalf("bad difficulty: %d", w.Code)
	}
}

func TestRateLimiter(t *testing.T) {
	now := time.Unix(0, 0)
	l := newRateLimiter(1, 2)
	l.now = func() time.Time { return now }
	if !l.allow("a") || !l.allow("a") || l.allow("a") {
		t.Fatal("burst handling")
	}
	if !l.allow("b") {
		t.Fatal("keys must be independent")
	}
	now = now.Add(time.Second)
	if !l.allow("a") {
		t.Fatal("refill")
	}
}

func TestRedirect(t *testing.T) {
	h := RedirectHandler(8443, "")
	r := httptest.NewRequest("GET", "http://example.com:8080/x?y=1", nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if got := w.Header().Get("Location"); got != "https://example.com:8443/x?y=1" {
		t.Fatalf("location %q", got)
	}
}
