package server

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"
)

// asset is a pre-processed static file.
type asset struct {
	body  []byte
	gz    []byte // nil if compression does not help
	etag  string
	ctype string
}

var extraTypes = map[string]string{
	".js":          "text/javascript; charset=utf-8",
	".mjs":         "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".html":        "text/html; charset=utf-8",
	".svg":         "image/svg+xml",
	".json":        "application/json",
	".webmanifest": "application/manifest+json",
	".png":         "image/png",
	".ico":         "image/x-icon",
}

func contentType(name string) string {
	ext := strings.ToLower(path.Ext(name))
	if t, ok := extraTypes[ext]; ok {
		return t
	}
	if t := mime.TypeByExtension(ext); t != "" {
		return t
	}
	return "application/octet-stream"
}

func newAsset(name string, body []byte) *asset {
	sum := sha256.Sum256(body)
	a := &asset{body: body, etag: `"` + hex.EncodeToString(sum[:12]) + `"`, ctype: contentType(name)}
	if len(body) > 512 && (strings.HasPrefix(a.ctype, "text/") || strings.Contains(a.ctype, "json") || strings.Contains(a.ctype, "svg")) {
		var buf bytes.Buffer
		zw, _ := gzip.NewWriterLevel(&buf, gzip.BestCompression)
		zw.Write(body)
		zw.Close()
		if buf.Len() < len(body)*9/10 {
			a.gz = buf.Bytes()
		}
	}
	return a
}

// staticFiles serves the web client. With an embedded FS everything is
// loaded and compressed once at startup; with a directory (development)
// files are read on every request.
type staticFiles struct {
	fsys   fs.FS
	live   bool
	assets map[string]*asset
}

func newStaticFiles(fsys fs.FS, live bool) (*staticFiles, error) {
	s := &staticFiles{fsys: fsys, live: live, assets: map[string]*asset{}}
	if live {
		return s, nil
	}
	err := fs.WalkDir(fsys, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasSuffix(p, ".go") {
			return err
		}
		body, err := fs.ReadFile(fsys, p)
		if err != nil {
			return err
		}
		s.assets["/"+p] = newAsset(p, body)
		return nil
	})
	return s, err
}

func (s *staticFiles) lookup(p string) *asset {
	if p == "/" || p == "" {
		p = "/index.html"
	}
	if !s.live {
		return s.assets[p]
	}
	clean := strings.TrimPrefix(path.Clean(p), "/")
	if !fs.ValidPath(clean) || strings.HasSuffix(clean, ".go") {
		return nil
	}
	body, err := fs.ReadFile(s.fsys, clean)
	if err != nil {
		return nil
	}
	return newAsset(clean, body)
}

var startTime = time.Now()

func (s *staticFiles) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	a := s.lookup(r.URL.Path)
	if a == nil {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("Content-Type", a.ctype)
	h.Set("ETag", a.etag)
	h.Set("Cache-Control", "no-cache") // always revalidate; ETag makes it cheap
	h.Add("Vary", "Accept-Encoding")
	body := a.body
	if a.gz != nil && acceptsGzip(r) {
		h.Set("Content-Encoding", "gzip")
		body = a.gz
		r.Header.Del("Range") // ranges of the compressed stream are not useful
	}
	http.ServeContent(w, r, "", startTime, bytes.NewReader(body))
}

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		enc, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		if !strings.EqualFold(strings.TrimSpace(enc), "gzip") {
			continue
		}
		q := strings.TrimSpace(params)
		if v, ok := strings.CutPrefix(q, "q="); ok {
			if f, err := strconv.ParseFloat(v, 64); err == nil && f == 0 {
				return false
			}
		}
		return true
	}
	return false
}
