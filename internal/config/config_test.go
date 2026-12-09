package config

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func noenv(string) string { return "" }

func TestDefaultsValid(t *testing.T) {
	if err := Default().Validate(); err != nil {
		t.Fatal(err)
	}
	if got := len(Default().Game.Difficulties); got != 6 {
		t.Fatalf("want 6 difficulties, got %d", got)
	}
}

func TestPrecedence(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "c.yaml")
	if err := os.WriteFile(file, []byte(`
server:
  port: 9000
  host: 127.0.0.1
game:
  title: FromFile
  difficulties:
    hard:
      lives: 7
    custom:
      label: Custom
      order: 9
`), 0o600); err != nil {
		t.Fatal(err)
	}
	env := map[string]string{"PAXMAX_PORT": "9100", "PAXMAX_TITLE": "FromEnv", "DATA": "/srv/x"}
	cfg, act, err := Load([]string{"--config", file, "--port", "9200", "--tls=false", "--data-dir", "${DATA}/d"},
		func(k string) string { return env[k] }, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if act.ConfigPath != file {
		t.Errorf("config path %q", act.ConfigPath)
	}
	if cfg.Server.Port != 9200 {
		t.Errorf("flag should win: port %d", cfg.Server.Port)
	}
	if cfg.Game.Title != "FromEnv" {
		t.Errorf("env should beat file: %q", cfg.Game.Title)
	}
	if cfg.Server.Host != "127.0.0.1" {
		t.Errorf("file host lost: %q", cfg.Server.Host)
	}
	if cfg.Data.Dir != "/srv/x/d" {
		t.Errorf("env expansion: %q", cfg.Data.Dir)
	}
	h := cfg.Game.Difficulties["hard"]
	if h.Lives != 7 || h.EnemySpeed != DefaultDifficulties()["hard"].EnemySpeed {
		t.Errorf("partial difficulty not merged: %+v", h)
	}
	if c := cfg.Game.Difficulties["custom"]; c.Label != "Custom" || c.Lives != 3 {
		t.Errorf("custom difficulty: %+v", c)
	}
	if err := cfg.Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestBoolFlagBare(t *testing.T) {
	cfg, _, err := Load([]string{"--tls", "--tls-cert", "a", "--tls-key", "b", "--sandbox=false"}, noenv, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.TLS.Enabled || cfg.Security.Sandbox {
		t.Fatalf("bool flags: tls=%v sandbox=%v", cfg.TLS.Enabled, cfg.Security.Sandbox)
	}
}

func TestUnknownKeyRejected(t *testing.T) {
	file := filepath.Join(t.TempDir(), "c.yaml")
	os.WriteFile(file, []byte("server:\n  prot: 1\n"), 0o600)
	if _, _, err := Load([]string{"--config", file}, noenv, io.Discard); err == nil {
		t.Fatal("expected error for unknown key")
	}
}

func TestValidateErrors(t *testing.T) {
	c := Default()
	c.Server.Port = 70000
	c.Game.DefaultDifficulty = "nope"
	c.Server.HTTPRedirectPort = 80
	if err := c.Validate(); err == nil {
		t.Fatal("expected errors")
	}
	c = Default()
	c.Game.DefaultMazeSize = "huge"
	if err := c.Validate(); err == nil || !strings.Contains(err.Error(), "default_maze_size") {
		t.Fatalf("bad maze size not rejected: %v", err)
	}
	c.Game.DefaultMazeSize = "small"
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
}
