package config

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"time"
)

// Actions are one-shot modes requested on the command line.
type Actions struct {
	ConfigPath  string
	PrintConfig bool
	CheckConfig bool
	Version     bool
}

// setting describes one option that can be given as a flag or as a
// PAXMAX_* environment variable.
type setting struct {
	name  string
	usage string
	bool  bool
	apply func(c *Config, v string) error
}

func str(dst func(*Config) *string) func(*Config, string) error {
	return func(c *Config, v string) error { *dst(c) = v; return nil }
}

func integer(dst func(*Config) *int) func(*Config, string) error {
	return func(c *Config, v string) error {
		n, err := strconv.Atoi(v)
		if err != nil {
			return fmt.Errorf("invalid integer %q", v)
		}
		*dst(c) = n
		return nil
	}
}

func boolean(dst func(*Config) *bool) func(*Config, string) error {
	return func(c *Config, v string) error {
		b, err := strconv.ParseBool(v)
		if err != nil {
			return fmt.Errorf("invalid boolean %q", v)
		}
		*dst(c) = b
		return nil
	}
}

func duration(dst func(*Config) *Duration) func(*Config, string) error {
	return func(c *Config, v string) error {
		d, err := time.ParseDuration(v)
		if err != nil {
			return fmt.Errorf("invalid duration %q", v)
		}
		dst(c).Duration = d
		return nil
	}
}

var settings = []setting{
	{name: "host", usage: "address to listen on (empty = all interfaces)", apply: str(func(c *Config) *string { return &c.Server.Host })},
	{name: "port", usage: "TCP port to listen on (default 8080)", apply: integer(func(c *Config) *int { return &c.Server.Port })},
	{name: "http-redirect-port", usage: "extra plain-HTTP port that redirects to HTTPS (0 = off)", apply: integer(func(c *Config) *int { return &c.Server.HTTPRedirectPort })},
	{name: "behind-proxy", bool: true, usage: "trust X-Forwarded-For / X-Forwarded-Proto from a reverse proxy", apply: boolean(func(c *Config) *bool { return &c.Server.BehindProxy })},
	{name: "web-dir", usage: "serve the web client from this directory instead of the embedded copy", apply: str(func(c *Config) *string { return &c.Server.WebDir })},
	{name: "acme-webroot", usage: "serve /.well-known/acme-challenge/ from this directory on the redirect port (certbot --webroot)", apply: str(func(c *Config) *string { return &c.Server.ACMEWebroot })},
	{name: "read-timeout", usage: "HTTP read timeout (e.g. 15s)", apply: duration(func(c *Config) *Duration { return &c.Server.ReadTimeout })},
	{name: "write-timeout", usage: "HTTP write timeout", apply: duration(func(c *Config) *Duration { return &c.Server.WriteTimeout })},
	{name: "idle-timeout", usage: "HTTP keep-alive idle timeout", apply: duration(func(c *Config) *Duration { return &c.Server.IdleTimeout })},
	{name: "shutdown-timeout", usage: "grace period for in-flight requests on shutdown", apply: duration(func(c *Config) *Duration { return &c.Server.ShutdownTimeout })},
	{name: "max-conns-per-ip", usage: "maximum concurrent connections per client IP (0 = unlimited)", apply: integer(func(c *Config) *int { return &c.Server.MaxConnsPerIP })},
	{name: "access-log", bool: true, usage: "log every HTTP request", apply: boolean(func(c *Config) *bool { return &c.Server.AccessLog })},
	{name: "tls", bool: true, usage: "serve HTTPS", apply: boolean(func(c *Config) *bool { return &c.TLS.Enabled })},
	{name: "tls-cert", usage: "TLS certificate chain (PEM); $VARS are expanded", apply: str(func(c *Config) *string { return &c.TLS.CertFile })},
	{name: "tls-key", usage: "TLS private key (PEM); $VARS are expanded", apply: str(func(c *Config) *string { return &c.TLS.KeyFile })},
	{name: "tls-min-version", usage: "minimum TLS version: 1.2 or 1.3", apply: str(func(c *Config) *string { return &c.TLS.MinVersion })},
	{name: "hsts", bool: true, usage: "send Strict-Transport-Security when serving HTTPS", apply: boolean(func(c *Config) *bool { return &c.TLS.HSTS })},
	{name: "data-dir", usage: "directory for scores and keys", apply: str(func(c *Config) *string { return &c.Data.Dir })},
	{name: "title", usage: "game title shown in the browser", apply: str(func(c *Config) *string { return &c.Game.Title })},
	{name: "default-difficulty", usage: "difficulty preselected in the menu", apply: str(func(c *Config) *string { return &c.Game.DefaultDifficulty })},
	{name: "default-maze-size", usage: "maze size preselected for new players: small, medium or large", apply: str(func(c *Config) *string { return &c.Game.DefaultMazeSize })},
	{name: "level-select", bool: true, usage: "allow players to start on any level they have reached", apply: boolean(func(c *Config) *bool { return &c.Game.AllowLevelSelect })},
	{name: "music", bool: true, usage: "enable background music by default", apply: boolean(func(c *Config) *bool { return &c.Game.Music })},
	{name: "sound", bool: true, usage: "enable sound effects by default", apply: boolean(func(c *Config) *bool { return &c.Game.Sound })},
	{name: "extra-life-every", usage: "award an extra life every N points (0 = never)", apply: integer(func(c *Config) *int { return &c.Game.ExtraLifeEvery })},
	{name: "scores", bool: true, usage: "enable the high score table", apply: boolean(func(c *Config) *bool { return &c.Scores.Enabled })},
	{name: "max-scores", usage: "entries kept per difficulty in the high score table", apply: integer(func(c *Config) *int { return &c.Scores.MaxEntries })},
	{name: "submit-per-minute", usage: "score submissions allowed per client IP per minute", apply: integer(func(c *Config) *int { return &c.Scores.SubmitPerMin })},
	{name: "sandbox", bool: true, usage: "enable in-process sandboxing (landlock + seccomp + capability drop)", apply: boolean(func(c *Config) *bool { return &c.Security.Sandbox })},
	{name: "landlock", bool: true, usage: "restrict filesystem and network access with Landlock", apply: boolean(func(c *Config) *bool { return &c.Security.Landlock })},
	{name: "seccomp", bool: true, usage: "install a seccomp-bpf system call filter", apply: boolean(func(c *Config) *bool { return &c.Security.Seccomp })},
	{name: "drop-caps", bool: true, usage: "drop all Linux capabilities after binding", apply: boolean(func(c *Config) *bool { return &c.Security.DropCaps })},
	{name: "strict-sandbox", bool: true, usage: "refuse to start if a sandbox layer is unavailable", apply: boolean(func(c *Config) *bool { return &c.Security.StrictSandbox })},
	{name: "run-as", usage: "user[:group] to switch to after binding when started as root", apply: str(func(c *Config) *string { return &c.Security.RunAs })},
	{name: "log-level", usage: "debug, info, warn or error", apply: str(func(c *Config) *string { return &c.Log.Level })},
	{name: "log-format", usage: "text or json", apply: str(func(c *Config) *string { return &c.Log.Format })},
}

// EnvName returns the environment variable for a flag name.
func EnvName(flagName string) string {
	return "PAXMAX_" + strings.ToUpper(strings.ReplaceAll(flagName, "-", "_"))
}

type kv struct{ name, value string }

// Load builds the configuration from defaults, the config file, the
// environment and args (without the program name).
func Load(args []string, getenv func(string) string, stderr io.Writer) (*Config, Actions, error) {
	var act Actions
	var given []kv
	byName := map[string]*setting{}

	fs := flag.NewFlagSet("paxmax", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.StringVar(&act.ConfigPath, "config", "", "YAML configuration file (env PAXMAX_CONFIG)")
	fs.BoolVar(&act.PrintConfig, "print-config", false, "print the effective configuration as YAML and exit")
	fs.BoolVar(&act.CheckConfig, "check-config", false, "validate the configuration and exit")
	fs.BoolVar(&act.Version, "version", false, "print version and exit")
	for i := range settings {
		s := &settings[i]
		byName[s.name] = s
		usage := s.usage + " (env " + EnvName(s.name) + ")"
		record := func(v string) error { given = append(given, kv{s.name, v}); return nil }
		if s.bool {
			fs.Func(s.name, usage, record)
			// Accept a bare --flag as "true" by registering a bool-style flag.
			fs.Lookup(s.name).Value = boolValue{record}
		} else {
			fs.Func(s.name, usage, record)
		}
	}
	fs.Usage = func() {
		fmt.Fprintf(stderr, "Usage: paxmax [flags]\n\nPaxmax maze game server. Settings are taken from built-in defaults,\nthen the --config file, then PAXMAX_* environment variables, then flags.\n\nFlags:\n")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return nil, act, err
	}
	if fs.NArg() > 0 {
		return nil, act, fmt.Errorf("unexpected arguments: %v", fs.Args())
	}

	cfg := Default()
	if act.ConfigPath == "" {
		act.ConfigPath = getenv("PAXMAX_CONFIG")
	}
	if act.ConfigPath != "" {
		if err := cfg.LoadFile(act.ConfigPath); err != nil {
			return nil, act, fmt.Errorf("config file: %w", err)
		}
	}
	var errs []error
	for _, s := range settings {
		if v := getenv(EnvName(s.name)); v != "" {
			if err := s.apply(cfg, v); err != nil {
				errs = append(errs, fmt.Errorf("%s: %w", EnvName(s.name), err))
			}
		}
	}
	for _, g := range given {
		if err := byName[g.name].apply(cfg, g.value); err != nil {
			errs = append(errs, fmt.Errorf("--%s: %w", g.name, err))
		}
	}
	if err := errors.Join(errs...); err != nil {
		return nil, act, err
	}
	cfg.ExpandPaths(getenv)
	return cfg, act, nil
}

// boolValue makes "--flag" mean "--flag=true" while still accepting
// "--flag=false".
type boolValue struct{ set func(string) error }

func (b boolValue) String() string     { return "" }
func (b boolValue) Set(v string) error { return b.set(v) }
func (b boolValue) IsBoolFlag() bool   { return true }

// LookupEnv is a getenv helper for Load.
func LookupEnv(k string) string { return os.Getenv(k) }
