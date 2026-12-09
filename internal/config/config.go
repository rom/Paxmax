// Package config defines the Paxmax server configuration and how it is
// assembled from built-in defaults, an optional YAML file, PAXMAX_*
// environment variables and command line flags (in that order of
// increasing precedence).
package config

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// Config is the complete server configuration.
type Config struct {
	Server   ServerConfig   `yaml:"server" json:"-"`
	TLS      TLSConfig      `yaml:"tls" json:"-"`
	Data     DataConfig     `yaml:"data" json:"-"`
	Game     GameConfig     `yaml:"game" json:"game"`
	Scores   ScoresConfig   `yaml:"scores" json:"scores"`
	Security SecurityConfig `yaml:"security" json:"-"`
	Log      LogConfig      `yaml:"log" json:"-"`
}

// ServerConfig controls the HTTP listener.
type ServerConfig struct {
	Host             string   `yaml:"host"`
	Port             int      `yaml:"port"`
	HTTPRedirectPort int      `yaml:"http_redirect_port"`
	BehindProxy      bool     `yaml:"behind_proxy"`
	WebDir           string   `yaml:"web_dir"`
	ACMEWebroot      string   `yaml:"acme_webroot"`
	ReadTimeout      Duration `yaml:"read_timeout"`
	WriteTimeout     Duration `yaml:"write_timeout"`
	IdleTimeout      Duration `yaml:"idle_timeout"`
	ShutdownTimeout  Duration `yaml:"shutdown_timeout"`
	MaxConnsPerIP    int      `yaml:"max_conns_per_ip"`
	AccessLog        bool     `yaml:"access_log"`
}

// TLSConfig controls HTTPS.
type TLSConfig struct {
	Enabled    bool   `yaml:"enabled"`
	CertFile   string `yaml:"cert_file"`
	KeyFile    string `yaml:"key_file"`
	MinVersion string `yaml:"min_version"`
	HSTS       bool   `yaml:"hsts"`
}

// DataConfig controls persistent state.
type DataConfig struct {
	Dir string `yaml:"dir"`
}

// MazeSizes are the maze size presets the client knows (web/js/levels.js).
var MazeSizes = []string{"small", "medium", "large"}

// ValidMazeSize reports whether s names a maze size preset.
func ValidMazeSize(s string) bool {
	for _, m := range MazeSizes {
		if s == m {
			return true
		}
	}
	return false
}

// GameConfig is served to the browser and shapes gameplay.
type GameConfig struct {
	Title             string                 `yaml:"title" json:"title"`
	DefaultDifficulty string                 `yaml:"default_difficulty" json:"defaultDifficulty"`
	DefaultMazeSize   string                 `yaml:"default_maze_size" json:"defaultMazeSize"`
	AllowLevelSelect  bool                   `yaml:"allow_level_select" json:"allowLevelSelect"`
	Music             bool                   `yaml:"music" json:"music"`
	Sound             bool                   `yaml:"sound" json:"sound"`
	ExtraLifeEvery    int                    `yaml:"extra_life_every" json:"extraLifeEvery"`
	Difficulties      map[string]*Difficulty `yaml:"difficulties" json:"difficulties"`
}

// Difficulty tunes one difficulty level. All speeds are multipliers.
type Difficulty struct {
	Label             string  `yaml:"label" json:"label"`
	Order             int     `yaml:"order" json:"order"`
	Lives             int     `yaml:"lives" json:"lives"`
	MaxHealth         int     `yaml:"max_health" json:"maxHealth"`
	PlayerSpeed       float64 `yaml:"player_speed" json:"playerSpeed"`
	EnemySpeed        float64 `yaml:"enemy_speed" json:"enemySpeed"`
	FrightenedSeconds float64 `yaml:"frightened_seconds" json:"frightenedSeconds"`
	ScoreMultiplier   float64 `yaml:"score_multiplier" json:"scoreMultiplier"`
	ItemFrequency     float64 `yaml:"item_frequency" json:"itemFrequency"`
	ExtraMonsters     int     `yaml:"extra_monsters" json:"extraMonsters"`
	Aggression        float64 `yaml:"aggression" json:"aggression"`
	InvulnSeconds     float64 `yaml:"invuln_seconds" json:"invulnSeconds"`
}

// ScoresConfig controls the high score table.
type ScoresConfig struct {
	Enabled       bool    `yaml:"enabled" json:"enabled"`
	MaxEntries    int     `yaml:"max_entries" json:"maxEntries"`
	NameMaxLen    int     `yaml:"name_max_len" json:"nameMaxLen"`
	SubmitPerMin  int     `yaml:"submit_per_minute" json:"-"`
	MaxPointsPerS float64 `yaml:"max_points_per_second" json:"-"`
}

// SecurityConfig controls in-process hardening.
type SecurityConfig struct {
	Sandbox       bool   `yaml:"sandbox"`
	Landlock      bool   `yaml:"landlock"`
	Seccomp       bool   `yaml:"seccomp"`
	DropCaps      bool   `yaml:"drop_caps"`
	RunAs         string `yaml:"run_as"`
	StrictSandbox bool   `yaml:"strict_sandbox"`
}

// LogConfig controls logging.
type LogConfig struct {
	Level  string `yaml:"level"`
	Format string `yaml:"format"`
}

// Duration is a time.Duration that (un)marshals as "15s" in YAML.
type Duration struct{ time.Duration }

// UnmarshalYAML implements yaml.Unmarshaler.
func (d *Duration) UnmarshalYAML(n *yaml.Node) error {
	v, err := time.ParseDuration(n.Value)
	if err != nil {
		return fmt.Errorf("line %d: invalid duration %q: %w", n.Line, n.Value, err)
	}
	d.Duration = v
	return nil
}

// MarshalYAML implements yaml.Marshaler.
func (d Duration) MarshalYAML() (any, error) { return d.String(), nil }

// DifficultyNames lists the built-in difficulty keys in order.
var DifficultyNames = []string{"super_easy", "easy", "normal", "hard", "super_hard", "insane"}

// DefaultDifficulties returns the built-in difficulty presets.
func DefaultDifficulties() map[string]*Difficulty {
	return map[string]*Difficulty{
		"super_easy": {Label: "Super Easy", Order: 0, Lives: 5, MaxHealth: 5, PlayerSpeed: 1.0, EnemySpeed: 0.55, FrightenedSeconds: 12, ScoreMultiplier: 0.5, ItemFrequency: 1.7, ExtraMonsters: -2, Aggression: 0.25, InvulnSeconds: 3},
		"easy":       {Label: "Easy", Order: 1, Lives: 4, MaxHealth: 4, PlayerSpeed: 1.0, EnemySpeed: 0.7, FrightenedSeconds: 9, ScoreMultiplier: 0.75, ItemFrequency: 1.35, ExtraMonsters: -1, Aggression: 0.45, InvulnSeconds: 2.5},
		"normal":     {Label: "Normal", Order: 2, Lives: 3, MaxHealth: 3, PlayerSpeed: 1.0, EnemySpeed: 0.85, FrightenedSeconds: 7, ScoreMultiplier: 1, ItemFrequency: 1, ExtraMonsters: 0, Aggression: 0.7, InvulnSeconds: 2},
		"hard":       {Label: "Hard", Order: 3, Lives: 3, MaxHealth: 2, PlayerSpeed: 1.0, EnemySpeed: 0.95, FrightenedSeconds: 5, ScoreMultiplier: 1.5, ItemFrequency: 0.8, ExtraMonsters: 1, Aggression: 0.85, InvulnSeconds: 1.5},
		"super_hard": {Label: "Super Hard", Order: 4, Lives: 2, MaxHealth: 2, PlayerSpeed: 1.0, EnemySpeed: 1.04, FrightenedSeconds: 3.5, ScoreMultiplier: 2, ItemFrequency: 0.65, ExtraMonsters: 2, Aggression: 0.95, InvulnSeconds: 1.2},
		"insane":     {Label: "Insane", Order: 5, Lives: 1, MaxHealth: 1, PlayerSpeed: 1.0, EnemySpeed: 1.15, FrightenedSeconds: 2, ScoreMultiplier: 3, ItemFrequency: 0.5, ExtraMonsters: 3, Aggression: 1, InvulnSeconds: 1},
	}
}

// Default returns the built-in default configuration.
func Default() *Config {
	return &Config{
		Server: ServerConfig{
			Host:            "",
			Port:            8080,
			ReadTimeout:     Duration{15 * time.Second},
			WriteTimeout:    Duration{30 * time.Second},
			IdleTimeout:     Duration{120 * time.Second},
			ShutdownTimeout: Duration{10 * time.Second},
			MaxConnsPerIP:   64,
		},
		TLS:  TLSConfig{MinVersion: "1.2", HSTS: true},
		Data: DataConfig{Dir: "./data"},
		Game: GameConfig{
			Title:             "PAXMAX",
			DefaultDifficulty: "normal",
			DefaultMazeSize:   "large",
			AllowLevelSelect:  true,
			Music:             true,
			Sound:             true,
			ExtraLifeEvery:    20000,
			Difficulties:      DefaultDifficulties(),
		},
		Scores: ScoresConfig{
			Enabled:       true,
			MaxEntries:    10,
			NameMaxLen:    12,
			SubmitPerMin:  6,
			MaxPointsPerS: 2500,
		},
		Security: SecurityConfig{Sandbox: true, Landlock: true, Seccomp: true, DropCaps: true},
		Log:      LogConfig{Level: "info", Format: "text"},
	}
}

// LoadFile merges a YAML file into c. Unknown keys are an error so typos
// do not go unnoticed.
func (c *Config) LoadFile(path string) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	dec := yaml.NewDecoder(bytes.NewReader(raw))
	dec.KnownFields(true)
	if err := dec.Decode(c); err != nil && !errors.Is(err, io.EOF) {
		return fmt.Errorf("%s: %w", path, err)
	}
	// Fill in fields of partially specified difficulties from the
	// built-in preset of the same name (or "normal" for new ones).
	defs := DefaultDifficulties()
	for name, d := range c.Game.Difficulties {
		if d == nil {
			c.Game.Difficulties[name] = defs["normal"]
			continue
		}
		base := defs[name]
		if base == nil {
			base = defs["normal"]
		}
		fillDifficulty(d, base)
	}
	return nil
}

func fillDifficulty(d, base *Difficulty) {
	if d.Label == "" {
		d.Label = base.Label
	}
	if d.Lives == 0 {
		d.Lives = base.Lives
	}
	if d.MaxHealth == 0 {
		d.MaxHealth = base.MaxHealth
	}
	if d.PlayerSpeed == 0 {
		d.PlayerSpeed = base.PlayerSpeed
	}
	if d.EnemySpeed == 0 {
		d.EnemySpeed = base.EnemySpeed
	}
	if d.FrightenedSeconds == 0 {
		d.FrightenedSeconds = base.FrightenedSeconds
	}
	if d.ScoreMultiplier == 0 {
		d.ScoreMultiplier = base.ScoreMultiplier
	}
	if d.ItemFrequency == 0 {
		d.ItemFrequency = base.ItemFrequency
	}
	if d.Aggression == 0 {
		d.Aggression = base.Aggression
	}
	if d.InvulnSeconds == 0 {
		d.InvulnSeconds = base.InvulnSeconds
	}
}

// ExpandPaths expands environment variables (e.g. ${CREDENTIALS_DIRECTORY}
// from systemd LoadCredential=) in all path settings.
func (c *Config) ExpandPaths(getenv func(string) string) {
	for _, p := range []*string{&c.TLS.CertFile, &c.TLS.KeyFile, &c.Data.Dir, &c.Server.WebDir, &c.Server.ACMEWebroot} {
		*p = os.Expand(*p, getenv)
	}
}

// Validate checks the configuration for consistency.
func (c *Config) Validate() error {
	var errs []error
	bad := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }
	if c.Server.Port < 0 || c.Server.Port > 65535 {
		bad("server.port %d out of range", c.Server.Port)
	}
	if c.Server.HTTPRedirectPort < 0 || c.Server.HTTPRedirectPort > 65535 {
		bad("server.http_redirect_port %d out of range", c.Server.HTTPRedirectPort)
	}
	if c.Server.HTTPRedirectPort != 0 && !c.TLS.Enabled {
		bad("server.http_redirect_port requires tls.enabled")
	}
	if c.Server.HTTPRedirectPort != 0 && c.Server.HTTPRedirectPort == c.Server.Port {
		bad("server.http_redirect_port must differ from server.port")
	}
	if c.TLS.Enabled && (c.TLS.CertFile == "" || c.TLS.KeyFile == "") {
		bad("tls.enabled requires tls.cert_file and tls.key_file")
	}
	if c.TLS.MinVersion != "1.2" && c.TLS.MinVersion != "1.3" {
		bad("tls.min_version must be \"1.2\" or \"1.3\"")
	}
	if c.Data.Dir == "" {
		bad("data.dir must not be empty")
	}
	if len(c.Game.Difficulties) == 0 {
		bad("game.difficulties must not be empty")
	}
	if _, ok := c.Game.Difficulties[c.Game.DefaultDifficulty]; !ok {
		bad("game.default_difficulty %q is not a defined difficulty (have %s)",
			c.Game.DefaultDifficulty, strings.Join(c.DifficultyKeys(), ", "))
	}
	if !ValidMazeSize(c.Game.DefaultMazeSize) {
		bad("game.default_maze_size %q must be one of %s", c.Game.DefaultMazeSize, strings.Join(MazeSizes, ", "))
	}
	for name, d := range c.Game.Difficulties {
		if !validKey(name) {
			bad("difficulty name %q must match [a-z0-9_]{1,24}", name)
		}
		if d.Lives < 1 || d.Lives > 99 {
			bad("difficulty %s: lives must be 1..99", name)
		}
		if d.MaxHealth < 1 || d.MaxHealth > 10 {
			bad("difficulty %s: max_health must be 1..10", name)
		}
		for k, v := range map[string]float64{"player_speed": d.PlayerSpeed, "enemy_speed": d.EnemySpeed, "score_multiplier": d.ScoreMultiplier, "item_frequency": d.ItemFrequency} {
			if v <= 0 || v > 10 {
				bad("difficulty %s: %s must be in (0,10]", name, k)
			}
		}
		if d.Aggression < 0 || d.Aggression > 1 {
			bad("difficulty %s: aggression must be in [0,1]", name)
		}
	}
	if c.Scores.MaxEntries < 1 || c.Scores.MaxEntries > 1000 {
		bad("scores.max_entries must be 1..1000")
	}
	if c.Scores.NameMaxLen < 1 || c.Scores.NameMaxLen > 32 {
		bad("scores.name_max_len must be 1..32")
	}
	switch c.Log.Level {
	case "debug", "info", "warn", "error":
	default:
		bad("log.level must be debug, info, warn or error")
	}
	switch c.Log.Format {
	case "text", "json":
	default:
		bad("log.format must be text or json")
	}
	if c.Game.Title == "" || len(c.Game.Title) > 40 {
		bad("game.title must be 1..40 characters")
	}
	return errors.Join(errs...)
}

func validKey(s string) bool {
	if len(s) == 0 || len(s) > 24 {
		return false
	}
	for _, r := range s {
		if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '_') {
			return false
		}
	}
	return true
}

// DifficultyKeys returns difficulty names sorted by their Order.
func (c *Config) DifficultyKeys() []string {
	keys := make([]string, 0, len(c.Game.Difficulties))
	for k := range c.Game.Difficulties {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		a, b := c.Game.Difficulties[keys[i]], c.Game.Difficulties[keys[j]]
		if a.Order != b.Order {
			return a.Order < b.Order
		}
		return keys[i] < keys[j]
	})
	return keys
}

// ScoresFile is the path of the high score database.
func (c *Config) ScoresFile() string { return filepath.Join(c.Data.Dir, "scores.json") }

// SecretFile is the path of the HMAC key used to sign game sessions.
func (c *Config) SecretFile() string { return filepath.Join(c.Data.Dir, "session.key") }

// YAML renders the configuration as YAML.
func (c *Config) YAML() ([]byte, error) {
	var buf bytes.Buffer
	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	if err := enc.Encode(c); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
