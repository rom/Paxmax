# Usage

## Playing

Open the server's URL in any modern browser (Chrome, Edge, Firefox or
Safari, desktop or mobile). Pick a difficulty, a maze size, optionally a
starting level, and press **PLAY** (or Enter, or A on a gamepad).

The **maze size** sets how big each level's maze is. **Large** is the
full-size maze. **Medium** has about half as many dots and **Small**
about a third, with fewer enemies, so a level takes a minute or less to
clear. Your choice is remembered in the browser. High-score entries show
the size they were played on as **S**, **M** or **L** after the level
number.

| Action | Default keys | Gamepad | Touch |
| --- | --- | --- | --- |
| Move | Arrow keys, WASD | D-pad, left stick | Swipe, or the on-screen d-pad |
| Pause / menu | Esc, P | Start | ❚❚ button |
| Mute | M | Select/Back | – |
| Fullscreen | F | – | – |

You can press a direction a little before you reach a junction: Pax
remembers it and turns as soon as possible. Keys can be rebound under
**Settings → Controls**. **How to Play** lists every item and enemy.
The pause menu has quick music and sound-effect volume sliders. Tap an
icon to switch that channel on or off. These are the same settings as
**Settings → Audio**.

On phones and tablets you can play in portrait or landscape. Swipe
anywhere on the maze, or use the on-screen d-pad, which sits under the
maze in portrait and beside it in landscape. The d-pad appears
automatically on touch screens; **Settings → Graphics → Touch controls**
can force it on or off. Adding the page to the home screen runs it
full-screen.

When the game ends with a score that makes the top 10 for its
difficulty, you are asked for your name. **High Scores** shows the
tables per difficulty and overall.

## Running the server

```
paxmax [flags]
```

Settings are applied in this order, each overriding the one before:

1. built-in defaults
2. the YAML file given with `--config FILE` (or `PAXMAX_CONFIG=FILE`)
3. environment variables `PAXMAX_<FLAG_NAME>`, e.g. `PAXMAX_PORT=9000`,
   `PAXMAX_TLS=true`
4. command line flags

Boolean flags accept `--flag`, `--flag=true` and `--flag=false`. File
paths have environment variables expanded (`${CREDENTIALS_DIRECTORY}/tls.crt`).

Useful one-shot commands:

```bash
paxmax --version
```

```bash
paxmax --config /etc/paxmax/paxmax.yaml --check-config
```

```bash
paxmax --config /etc/paxmax/paxmax.yaml --print-config
```

`--print-config` shows the effective, fully merged configuration.

### Flag reference

| Flag | Config key | Default | Description |
| --- | --- | --- | --- |
| `--config` | – | – | YAML configuration file |
| `--host` | `server.host` | `""` (all) | Listen address |
| `--port` | `server.port` | `8080` | TCP port |
| `--http-redirect-port` | `server.http_redirect_port` | `0` | Extra plain-HTTP port that redirects to HTTPS (TLS only) |
| `--acme-webroot` | `server.acme_webroot` | – | Serve `/.well-known/acme-challenge/` from this directory on the redirect port |
| `--behind-proxy` | `server.behind_proxy` | `false` | Trust `X-Forwarded-For` (right-most entry) for rate limiting |
| `--web-dir` | `server.web_dir` | – | Serve the client from disk instead of the embedded copy |
| `--read-timeout` | `server.read_timeout` | `15s` | HTTP read timeout |
| `--write-timeout` | `server.write_timeout` | `30s` | HTTP write timeout |
| `--idle-timeout` | `server.idle_timeout` | `2m` | Keep-alive timeout |
| `--shutdown-timeout` | `server.shutdown_timeout` | `10s` | Grace period on shutdown |
| `--max-conns-per-ip` | `server.max_conns_per_ip` | `64` | Concurrent connections per client IP (0 = unlimited) |
| `--access-log` | `server.access_log` | `false` | Log every request |
| `--tls` | `tls.enabled` | `false` | Serve HTTPS |
| `--tls-cert` | `tls.cert_file` | – | Certificate chain (PEM) |
| `--tls-key` | `tls.key_file` | – | Private key (PEM) |
| `--tls-min-version` | `tls.min_version` | `1.2` | `1.2` or `1.3` |
| `--hsts` | `tls.hsts` | `true` | Send `Strict-Transport-Security` over HTTPS |
| `--data-dir` | `data.dir` | `./data` | Scores and session key |
| `--title` | `game.title` | `PAXMAX` | Title shown in the game |
| `--default-difficulty` | `game.default_difficulty` | `normal` | Preselected difficulty |
| `--default-maze-size` | `game.default_maze_size` | `large` | Maze size preselected for new players: `small`, `medium` or `large` |
| `--level-select` | `game.allow_level_select` | `true` | Allow starting on any level already reached |
| `--music` | `game.music` | `true` | Music on by default for new players |
| `--sound` | `game.sound` | `true` | Sound effects on by default |
| `--extra-life-every` | `game.extra_life_every` | `20000` | Points per bonus life (0 = never) |
| `--scores` | `scores.enabled` | `true` | Enable the high-score table |
| `--max-scores` | `scores.max_entries` | `10` | Entries kept per difficulty |
| `--submit-per-minute` | `scores.submit_per_minute` | `6` | Score submissions per IP per minute |
| `--sandbox` | `security.sandbox` | `true` | Master switch for in-process sandboxing |
| `--landlock` | `security.landlock` | `true` | Landlock filesystem and network rules |
| `--seccomp` | `security.seccomp` | `true` | seccomp-bpf system call filter |
| `--drop-caps` | `security.drop_caps` | `true` | Drop all capabilities after binding |
| `--strict-sandbox` | `security.strict_sandbox` | `false` | Refuse to start if a sandbox layer is unavailable |
| `--run-as` | `security.run_as` | – | `user[:group]` to switch to when started as root |
| `--log-level` | `log.level` | `info` | `debug`, `info`, `warn`, `error` |
| `--log-format` | `log.format` | `text` | `text` or `json` |

The following are available only in the config file:
`scores.name_max_len` (12), `scores.max_points_per_second` (2500, the
anti-cheat plausibility limit), and the difficulty presets under
`game.difficulties` (see below and [game-design.md](game-design.md)).

See [`paxmax.example.yaml`](../paxmax.example.yaml) for an annotated file.

### Customising difficulties

```yaml
game:
  default_difficulty: normal
  difficulties:
    hard:
      lives: 4                # only override what you need
    marathon:                 # add a new preset
      label: Marathon
      order: 6                # position in the menu
      lives: 9
      max_health: 3
      enemy_speed: 0.9
      score_multiplier: 1.2
```

Fields: `label`, `order`, `lives` (1–99), `max_health` (1–10),
`player_speed`, `enemy_speed`, `score_multiplier`, `item_frequency`
(multipliers in (0, 10]), `frightened_seconds`, `extra_monsters`
(negative removes enemies), `aggression` (0–1), `invuln_seconds`.
A preset you leave out keeps its built-in values. Every field you omit in
a preset falls back to the built-in preset of the same name, or to
`normal` for new presets.

### Changing the port

Any of these work:

```bash
paxmax --port 9000
```

```bash
PAXMAX_PORT=9000 paxmax
```

Or, in the YAML file:

```yaml
server:
  port: 9000
```

Ports below 1024 need `CAP_NET_BIND_SERVICE`. The systemd unit grants it.
Alternatively use socket activation, or run as root with `--run-as`.

### Signals

| Signal | Effect |
| --- | --- |
| `SIGHUP` | Reload the TLS certificate and key (the old pair stays in use if the new one fails to load) |
| `SIGINT`, `SIGTERM` | Graceful shutdown |

### Data

The data directory holds `scores.json` (the high-score tables) and
`session.key` (the HMAC key for game-session tokens). Both are mode 0600.
Back up `scores.json` to keep the high scores. Deleting `session.key`
invalidates the tokens of games in progress, so scores from those games
cannot be submitted.

### HTTP API

| Method & path | Description |
| --- | --- |
| `GET /api/config` | Public game configuration |
| `GET /api/scores?difficulty=normal` | Top scores (`all` merges every difficulty) |
| `POST /api/session` | `{"token": "..."}`, a signed token for a new game |
| `POST /api/scores` | `{"token","name","score","level","difficulty","size"}` → `{"rank": N}` (0 = did not place; `size` is optional and defaults to `large`) |
| `GET /healthz` | `ok` |
