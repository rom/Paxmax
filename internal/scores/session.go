package scores

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"sync"
	"time"
)

// Sessions issues and verifies signed game-session tokens.
//
// A browser asks for a token when a game starts and presents it when it
// submits a score. The token proves the start time to the server, which
// lets it reject scores that could not possibly have been earned in the
// elapsed time, and each token can be redeemed only once. This does not
// make cheating impossible (the game runs in the browser), but it stops
// trivial replayed or forged submissions.
type Sessions struct {
	key    []byte
	now    func() time.Time
	maxAge time.Duration

	mu   sync.Mutex
	used map[[16]byte]time.Time
}

// ErrBadToken is returned for malformed, forged, expired or reused tokens.
var ErrBadToken = errors.New("invalid or expired game session")

// LoadOrCreateKey reads a 32 byte key from path, creating it if missing.
func LoadOrCreateKey(path string) ([]byte, error) {
	key, err := os.ReadFile(path)
	if err == nil && len(key) == 32 {
		return key, nil
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	key = make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	if err := WriteFileAtomic(path, key, 0o600); err != nil {
		return nil, fmt.Errorf("writing session key: %w", err)
	}
	return key, nil
}

// NewSessions creates a token issuer. Tokens expire after maxAge.
func NewSessions(key []byte, maxAge time.Duration) *Sessions {
	return &Sessions{key: key, now: time.Now, maxAge: maxAge, used: map[[16]byte]time.Time{}}
}

const tokenLen = 16 + 8 + 32 // nonce, unix millis, hmac

// Issue returns a new token.
func (s *Sessions) Issue() (string, error) {
	buf := make([]byte, tokenLen)
	if _, err := rand.Read(buf[:16]); err != nil {
		return "", err
	}
	binary.BigEndian.PutUint64(buf[16:24], uint64(s.now().UnixMilli()))
	copy(buf[24:], s.mac(buf[:24]))
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func (s *Sessions) mac(b []byte) []byte {
	m := hmac.New(sha256.New, s.key)
	m.Write(b)
	return m.Sum(nil)
}

// Redeem validates a token, marks it used and returns how long ago it
// was issued.
func (s *Sessions) Redeem(token string) (time.Duration, error) {
	buf, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil || len(buf) != tokenLen {
		return 0, ErrBadToken
	}
	if !hmac.Equal(buf[24:], s.mac(buf[:24])) {
		return 0, ErrBadToken
	}
	issued := time.UnixMilli(int64(binary.BigEndian.Uint64(buf[16:24])))
	now := s.now()
	age := now.Sub(issued)
	if age < 0 || age > s.maxAge {
		return 0, ErrBadToken
	}
	var nonce [16]byte
	copy(nonce[:], buf[:16])
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, t := range s.used { // prune expired entries
		if now.Sub(t) > s.maxAge {
			delete(s.used, k)
		}
	}
	if _, dup := s.used[nonce]; dup {
		return 0, ErrBadToken
	}
	s.used[nonce] = issued
	return age, nil
}
