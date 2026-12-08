# PAXMAX

A neon maze-chase game for the browser, served by a small, heavily
hardened Go server.

Guide **Pax** through procedurally generated mazes, eat every dot, and
feast on 27 kinds of fruit, candy and cookies. Some give points, others
heal you, grant extra lives, or give powers such as speed, magnets,
shields, freezing, decoys and invincibility. Avoid four ghosts and five
kinds of monsters along the way.

* 12 hand-tuned themed levels, then endless mode
* 6 difficulty levels: Super Easy, Easy, Normal, Hard, Super Hard, Insane
* Synthesized background music for every level, plus sound effects (no audio files)
* Top 10 high-score table per difficulty, checked against signed game sessions
* Rebindable keys, gamepad and touch controls, colour themes and graphics options
* Single static binary with the client embedded; everything is configurable from the command line, a YAML file or environment variables
* Linux hardening: Landlock, seccomp-bpf, capability dropping, `no_new_privs`, a hardened systemd unit, SELinux and AppArmor policies

## Quick start

```bash
make build
```

```bash
./bin/paxmax --port 8080 --data-dir ./data
```

Then open <http://localhost:8080>.

With HTTPS and a self-signed certificate:

```bash
./scripts/gen-selfsigned.sh -o ./certs
```

```bash
./bin/paxmax --tls --tls-cert certs/cert.pem --tls-key certs/key.pem --port 8443
```

## Documentation

| Document | Contents |
| --- | --- |
| [docs/installation.md](docs/installation.md) | Building, installing as a service, TLS certificates, Docker, reverse proxy |
| [docs/usage.md](docs/usage.md) | Playing the game, and a full configuration reference (flags, file, env) |
| [docs/architecture.md](docs/architecture.md) | Design and architecture of the server and client |
| [docs/game-design.md](docs/game-design.md) | Mazes, levels, enemies, items, scoring, audio |
| [docs/security.md](docs/security.md) | Hardening: sandbox layers, systemd, SELinux, AppArmor, threat model |

## Development

```bash
make dev
```

`make dev` serves `web/` from disk, so a browser reload picks up client
changes. `make check` runs `go vet`, the Go tests, a JavaScript syntax
check and the maze validator. `make simulate` runs a headless bot through
the first levels on every difficulty.

Requires Go ≥ 1.24 and, for the JS checks, Node.js ≥ 18. The browser
client has no build step and no dependencies.

## License

GPL-3.0, see [LICENSE](LICENSE).
