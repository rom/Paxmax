# Design and architecture

Paxmax is a single Go binary. It serves an embedded browser game and a
small JSON API. All gameplay runs in the browser. The server only
delivers the client, publishes configuration and keeps the high-score
table. This keeps the server simple, cheap to run and easy to confine.

```
            ┌──────────────────────────── browser ───────────────────────────┐
            │  index.html + css + ES modules (no build step, no libraries)   │
            │                                                                │
            │  main.js ── ui.js (DOM menus)        input.js (keys/pad/touch) │
            │     │                                                          │
            │     ├── game.js ── maze.js, entities.js, items.js, levels.js   │
            │     ├── render.js ── sprites.js, particles.js (Canvas 2D)      │
            │     └── audio.js (Web Audio synth: SFX + music sequencer)      │
            └───────────────┬────────────────────────────────────────────────┘
                            │ HTTPS (HTTP/2) – static files + JSON API
            ┌───────────────┴──────────────── paxmax ────────────────────────┐
            │ cmd/paxmax          startup order, signals, lifecycle          │
            │ internal/config     defaults → YAML → PAXMAX_* env → flags     │
            │ internal/server     handlers, middleware, TLS, listeners       │
            │ internal/scores     top-N store (atomic JSON), signed sessions │
            │ internal/harden     run-as, caps, no_new_privs, Landlock,      │
            │                     seccomp                                    │
            │ web                 go:embed of the client                     │
            └────────────────────────────────────────────────────────────────┘
                      data dir: scores.json, session.key (0600)
```

## Server

### Startup sequence

`cmd/paxmax/main.go` deliberately does everything that needs privileges
or broad filesystem access *first*, then locks the process down before it
accepts any connection:

1. **Load configuration** (`internal/config`): built-in defaults, then the
   `--config` YAML file (unknown keys are errors), then `PAXMAX_*`
   environment variables, then flags. Paths have `$VARS` expanded, so
   systemd's `${CREDENTIALS_DIRECTORY}` works. Then `Validate()`.
2. **Open listeners** (`server.Open`). Sockets passed by systemd socket
   activation (`LISTEN_FDS`) are used if present. Otherwise the server
   binds the main port and, with TLS, an optional HTTP→HTTPS redirect port.
   Multipath TCP is disabled on purpose; see [security.md](security.md).
3. **Prepare data**: create the data directory (0700), load
   `scores.json`, and load or create the 32-byte HMAC key `session.key`.
   When started as root with `--run-as`, these files are chowned to the
   target user.
4. **Load the TLS key pair** into a `CertReloader`.
5. **Build the handler**. The embedded web files are read and
   gzip-compressed once, with an ETag per file.
6. **Apply the sandbox** (`harden.Apply`): switch user, set
   `no_new_privs`, drop capabilities, apply Landlock, then seccomp.
7. **Serve** until SIGINT/SIGTERM, then shut down gracefully. SIGHUP
   reloads the certificate; a failed reload keeps the old one.

### HTTP layer

| Route | Purpose |
| --- | --- |
| `GET /` and static files | Embedded client, gzip, ETag, `Cache-Control: no-cache` |
| `GET /api/config` | Public game configuration: title, difficulty presets and their order, extra-life interval, score settings |
| `GET /api/scores?difficulty=X` | Top N for one difficulty, or `all` |
| `POST /api/session` | Issues a signed game-session token (rate limited) |
| `POST /api/scores` | Submits a score with a session token (rate limited, validated) |
| `GET /healthz` | Liveness probe |

The middleware chain is recover → optional access log → security headers
→ mux. The security headers are a strict CSP (`default-src 'none'`, no
inline script or style), COOP/COEP/CORP, `nosniff`, `frame-ancestors
'none'`, a restrictive Permissions-Policy, and HSTS over TLS. POST
requests whose `Sec-Fetch-Site` header says they came from another site
are refused.

Limits: `ReadHeaderTimeout` 5 s plus configurable read, write and idle
timeouts; 16 KiB headers; 4 KiB JSON bodies with unknown fields rejected;
a per-IP cap on simultaneous connections, enforced in the listener; and
per-IP token buckets for session creation and score submission. Behind a
trusted proxy (`--behind-proxy`) the right-most `X-Forwarded-For` entry,
added by your proxy, identifies the client.

TLS: TLS 1.2+ (or 1.3 only), AEAD ECDHE cipher suites only, HTTP/2, and
the certificate served through `GetCertificate` from an atomic pointer
so reloads never drop connections.

### High scores and anti-cheat

`internal/scores.Store` keeps the best `max_entries` per difficulty in
memory and persists every change. It writes a temp file in the same
directory, fsyncs it, renames it over `scores.json`, then fsyncs the
directory, so a crash cannot corrupt the table. Names are normalised to
letters, digits, single spaces and a little punctuation.

Because the game runs on the client, a determined player can always
fake a score. The server raises the bar against casual cheating:

* When a game starts, the client gets a token: a random nonce plus the
  issue time, signed with HMAC-SHA256 using `session.key`.
* A score is accepted only with a valid, unexpired (6 h), unused token.
  Each token is single-use; used nonces are remembered in memory until
  they expire.
* The score must be plausible for the elapsed time:
  `score ≤ (seconds + 5) × max_points_per_second × max(1, score_multiplier)`.
* Submissions are rate-limited per IP.

### Hardening

The sandbox is described in [security.md](security.md). It lives in
`internal/harden`, with Linux-specific files and a no-op fallback for
other operating systems. All layers are best effort unless
`--strict-sandbox` is set.

## Client

The client is plain ES modules served as static files: no framework, no
bundler, no third-party code, so it works under a strict CSP. The main
loop (`main.js`) runs on `requestAnimationFrame`. It splits each frame
into steps of at most 1/60 s so collisions stay reliable on slow
devices.

| Module | Responsibility |
| --- | --- |
| `main.js` | Bootstraps (fetches `/api/config`, falls back to an offline config), owns the app mode (menu / playing / paused / game over), runs the loop |
| `ui.js` | DOM screens: menu, difficulty and level select, high scores, help catalogue, settings and key rebinding, pause, game over and name entry |
| `settings.js` | Player settings in `localStorage`: key bindings, volumes, themes, graphics quality, levels reached |
| `input.js` | Rebindable keyboard with a stack of held keys, gamepad polling, swipe gestures, on-screen d-pad |
| `game.js` | Simulation: level flow (intro → play → dying/clear → game over), scatter/chase timers, power-ups, hazards, items, collisions, scoring |
| `maze.js` | Procedural symmetric maze generator, tile queries, cached BFS distance fields |
| `levels.js` | 12 level definitions (theme, maze parameters, roster, song), the endless-mode generator, visual themes |
| `entities.js` | Grid movement (tile-centre to tile-centre) and AI for the player, the 4 ghosts and the 5 monsters |
| `items.js` | 27 bonus items: drawing, points, weights, effects; sprite cache |
| `sprites.js` | Procedural drawing of all characters |
| `render.js` | Canvas renderer: pre-rendered wall layers per theme and style, animated backgrounds, dots, items, characters, HUD, banners, CRT post-effect, title-screen parade |
| `particles.js` | Particle bursts, shock rings, floating score text |
| `audio.js` | Web Audio mixer, synthesized SFX, and a step sequencer that composes each level's song |
| `api.js` | Fetch helpers for the JSON API |

### Rendering

All graphics are procedural vector drawing on a Canvas 2D context at the
device pixel ratio, so the game is sharp at any size and ships no image
files.

* **Walls** are traced as one `Path2D` through the centres of wall tiles,
  then stroked several times with different widths, colours and blur to
  get the six styles: neon tube, solid bevel, glow line, candy stripes,
  ice and rainbow. They are drawn once per level into an offscreen
  canvas, along with an all-white copy for the level-clear flash.
* **Dots** are blitted from pre-rendered glow sprites. **Items** are
  cached as bitmaps per size; items whose drawing animates are drawn live.
* **Characters** are drawn each frame in tile units, with gradients,
  animated mouths, wavy ghost skirts, flapping wings, legs and wobbling
  slime.
* Glow uses `shadowBlur` scaled to the tile size, with a quality setting.
  The ambient background (stars, snow, embers, bubbles, synthwave grid,
  aurora, gears and so on) depends on the theme.

### Responsive layout

The game is built to work on phones and tablets as well as desktops, in
either orientation.

* **Screen layout.** `main.js` works out which edges of the screen to
  keep clear: the device's safe areas (notches, home indicator) and,
  when the on-screen controls are on, the space they take up. In
  portrait the d-pad and pause button get a strip under the maze; in
  landscape they sit beside it. The renderer's `layout()` fits the maze
  into the rest and recomputes whenever the window is resized or the
  device is rotated.
* **HUD.** The HUD has a minimum size, so it stays readable on phones
  even when the maze tiles are tiny. When there is room beside the maze
  (landscape phones, wide desktops), the HUD moves into side columns.
  The maze then gets the full height.
* **Menus.** Every menu screen scrolls when it is taller than the
  viewport, and the Back button stays pinned at the bottom. Narrow
  screens drop the less important table columns, and short landscape
  screens use smaller headings. The title parade runs in the free
  space under the menu, and fades into the background when there is
  none.

### Audio

Nothing is sampled. `AudioEngine` builds a mixer: the music bus feeds a
low-pass filter that ducks the music while enemies are frightened or the
game is paused, then a feedback echo, a compressor and the master gain.
Sound effects are short oscillator and noise envelopes. `compose(spec)`
turns a song spec (tempo, key, scale, chord progression, instruments,
drum style, seed) into an 8-bar loop. It builds an AABA melody from
seeded rhythm patterns and chord tones, then adds a bass line,
arpeggios, pads and drums. A look-ahead scheduler plays the loop
sample-accurately.

## Repository layout

```
cmd/paxmax/          main package
internal/config/     configuration model, YAML + env + flags
internal/server/     HTTP handlers, middleware, TLS, listeners, limits
internal/scores/     high-score store and signed sessions
internal/harden/     Linux sandbox (Landlock, seccomp, caps, run-as)
internal/version/    build metadata (set with -ldflags)
web/                 embedded browser client
deploy/              systemd, SELinux, AppArmor, Docker, nginx
scripts/             install, self-signed and Let's Encrypt certificates
tools/               maze validator and headless gameplay simulation
docs/                this documentation
```

## Testing

* `go test ./...` covers configuration precedence and validation, the
  score store, the session tokens, the API flow (including cheating,
  reuse and cross-site attempts), static serving, redirects and the rate
  limiter. The sandbox test re-runs the test binary in a child process.
  It applies the real sandbox and checks that `execve`, `unshare`,
  netlink and MPTCP sockets, writing to read-only paths, reading
  `/etc/passwd`, outgoing TCP and binding other ports all fail, while the
  data directory stays writable.
* `node tools/mazecheck.mjs` generates about 1,000 mazes, including the
  first 40 levels, and checks that each is fully connected with no dead
  ends.
* `node tools/simulate.mjs N` has an immortal bot play N levels on every
  difficulty with random power-ups firing. It fails on NaN positions,
  enemies that stop moving, or levels that cannot be cleared.
