package scores

import (
	"path/filepath"
	"testing"
	"time"
)

func TestStoreRankAndPersist(t *testing.T) {
	path := filepath.Join(t.TempDir(), "scores.json")
	s, err := Open(path, 3, 8)
	if err != nil {
		t.Fatal(err)
	}
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for i, sc := range []int64{100, 500, 300} {
		if _, err := s.Add(Entry{Name: "p", Score: sc, Difficulty: "normal", Date: base.Add(time.Duration(i) * time.Second)}); err != nil {
			t.Fatal(err)
		}
	}
	if s.Qualifies("normal", 50) {
		t.Error("50 should not qualify in a full table")
	}
	if !s.Qualifies("hard", 1) {
		t.Error("empty table should accept")
	}
	rank, err := s.Add(Entry{Name: "  Bob\t\x00<script>  ", Score: 400, Difficulty: "normal", Date: base})
	if err != nil || rank != 2 {
		t.Fatalf("rank=%d err=%v", rank, err)
	}
	s.Add(Entry{Name: "h", Score: 9999, Difficulty: "hard", Date: base})

	s2, err := Open(path, 3, 8)
	if err != nil {
		t.Fatal(err)
	}
	top := s2.Top("normal", 10)
	if len(top) != 3 || top[0].Score != 500 || top[1].Name != "Bob scri" || top[2].Score != 300 {
		t.Fatalf("unexpected table %+v", top)
	}
	if all := s2.Top("all", 2); len(all) != 2 || all[0].Score != 9999 {
		t.Fatalf("all: %+v", all)
	}
}

func TestCleanName(t *testing.T) {
	cases := map[string]string{"  a   b  ": "a b", "Åsa-Öberg": "Åsa-Öberg", "<b>x</b>": "bxb", "": ""}
	for in, want := range cases {
		if got := CleanName(in, 12); got != want {
			t.Errorf("CleanName(%q)=%q want %q", in, got, want)
		}
	}
}

func TestSessions(t *testing.T) {
	now := time.Unix(1000, 0)
	s := NewSessions([]byte("0123456789abcdef0123456789abcdef"), time.Hour)
	s.now = func() time.Time { return now }
	tok, err := s.Issue()
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(90 * time.Second)
	age, err := s.Redeem(tok)
	if err != nil || age != 90*time.Second {
		t.Fatalf("age=%v err=%v", age, err)
	}
	if _, err := s.Redeem(tok); err == nil {
		t.Fatal("reuse must fail")
	}
	tok2, _ := s.Issue()
	b := []byte(tok2)
	b[len(b)-2] ^= 1
	if _, err := s.Redeem(string(b)); err == nil {
		t.Fatal("tampered token must fail")
	}
	tok3, _ := s.Issue()
	now = now.Add(2 * time.Hour)
	if _, err := s.Redeem(tok3); err == nil {
		t.Fatal("expired token must fail")
	}
}
