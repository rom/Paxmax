// Package scores implements the persistent high score table.
//
// Scores are kept per difficulty (the best N of each) in a single JSON
// file that is replaced atomically (write temp file, fsync, rename) so a
// crash can never leave a half-written table behind.
package scores

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
)

// Entry is one row in the high score table.
type Entry struct {
	Name       string    `json:"name"`
	Score      int64     `json:"score"`
	Level      int       `json:"level"`
	Difficulty string    `json:"difficulty"`
	Size       string    `json:"size,omitempty"` // maze size; empty in old entries means large
	Duration   int       `json:"duration"`       // seconds played
	Date       time.Time `json:"date"`
}

type fileFormat struct {
	Version int                `json:"version"`
	Tables  map[string][]Entry `json:"tables"`
}

// Store is a concurrency-safe high score table.
type Store struct {
	mu      sync.RWMutex
	path    string
	max     int
	tables  map[string][]Entry
	nameMax int
}

// Open loads the table at path, creating an empty one if it does not exist.
func Open(path string, maxEntries, nameMax int) (*Store, error) {
	s := &Store{path: path, max: maxEntries, nameMax: nameMax, tables: map[string][]Entry{}}
	raw, err := os.ReadFile(path)
	switch {
	case errors.Is(err, os.ErrNotExist):
		return s, nil
	case err != nil:
		return nil, err
	}
	var f fileFormat
	if err := json.Unmarshal(raw, &f); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	for d, list := range f.Tables {
		sortEntries(list)
		if len(list) > maxEntries {
			list = list[:maxEntries]
		}
		s.tables[d] = list
	}
	return s, nil
}

func sortEntries(list []Entry) {
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].Score != list[j].Score {
			return list[i].Score > list[j].Score
		}
		return list[i].Date.Before(list[j].Date) // earlier achiever ranks higher
	})
}

// Top returns the best n entries for a difficulty, or across all
// difficulties when difficulty is "" or "all".
func (s *Store) Top(difficulty string, n int) []Entry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []Entry
	if difficulty == "" || difficulty == "all" {
		for _, list := range s.tables {
			out = append(out, list...)
		}
	} else {
		out = append(out, s.tables[difficulty]...)
	}
	sortEntries(out)
	if len(out) > n {
		out = out[:n]
	}
	if out == nil {
		out = []Entry{}
	}
	return out
}

// Qualifies reports whether score would enter the table for difficulty.
func (s *Store) Qualifies(difficulty string, score int64) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	list := s.tables[difficulty]
	return score > 0 && (len(list) < s.max || score > list[len(list)-1].Score)
}

// Add inserts an entry, persists the table and returns the 1-based rank
// within its difficulty (0 if it did not make the table).
func (s *Store) Add(e Entry) (int, error) {
	e.Name = CleanName(e.Name, s.nameMax)
	if e.Name == "" {
		e.Name = "ANONYMOUS"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	list := append(append([]Entry(nil), s.tables[e.Difficulty]...), e)
	sortEntries(list)
	if len(list) > s.max {
		list = list[:s.max]
	}
	rank := 0
	for i := range list {
		if list[i] == e {
			rank = i + 1
			break
		}
	}
	if rank == 0 {
		return 0, nil
	}
	old := s.tables[e.Difficulty]
	s.tables[e.Difficulty] = list
	if err := s.saveLocked(); err != nil {
		s.tables[e.Difficulty] = old
		return 0, err
	}
	return rank, nil
}

func (s *Store) saveLocked() error {
	raw, err := json.MarshalIndent(fileFormat{Version: 1, Tables: s.tables}, "", "  ")
	if err != nil {
		return err
	}
	return WriteFileAtomic(s.path, raw, 0o600)
}

// WriteFileAtomic writes data to a temporary file in the same directory,
// syncs it and renames it over path.
func WriteFileAtomic(path string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, "."+filepath.Base(path)+".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name) // no-op after a successful rename
	if err := tmp.Chmod(perm); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(name, path); err != nil {
		return err
	}
	if d, err := os.Open(dir); err == nil {
		_ = d.Sync()
		d.Close()
	}
	return nil
}

// CleanName normalises a player name: printable letters, digits, spaces
// and a little punctuation only, collapsed whitespace, at most max runes.
func CleanName(name string, max int) string {
	var b strings.Builder
	n := 0
	lastSpace := true
	for _, r := range name {
		if n >= max {
			break
		}
		switch {
		case unicode.IsLetter(r) || unicode.IsDigit(r) || strings.ContainsRune("-_.!?*#@&+", r):
			b.WriteRune(r)
			lastSpace = false
			n++
		case unicode.IsSpace(r):
			if !lastSpace {
				b.WriteRune(' ')
				lastSpace = true
				n++
			}
		}
	}
	return strings.TrimSpace(b.String())
}
