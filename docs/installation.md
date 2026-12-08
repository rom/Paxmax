# Installation

Paxmax is a single static Linux binary with the web client embedded. It
needs no runtime dependencies.

## 1. Build

Requirements: Go 1.24 or newer, and GNU make. Node.js is optional; it is
only used by `make js-check` and `make simulate`.

```bash
make build
```

This produces `bin/paxmax`. The Makefile builds with `CGO_ENABLED=0`, which
is required: with cgo, Go cannot apply the thread-wide sandbox calls
(capability drop, `no_new_privs`), and the server warns about it at
startup. Building by hand:

```bash
CGO_ENABLED=0 go build -trimpath -o bin/paxmax ./cmd/paxmax
```

Other targets:

* `make test`: Go tests
* `make check`: vet, tests, JS syntax check and the maze validator
* `make simulate`: a headless bot plays every level on every difficulty
* `make dev`: run with the client served live from `./web`
* `make docker`: build the container image

## 2. Try it

```bash
./bin/paxmax
```

Then open <http://localhost:8080>. To use another port, run
`./bin/paxmax --port 9000`.

## 3. TLS certificates

### Self-signed (local or LAN)

```bash
scripts/gen-selfsigned.sh -d game.lan -d 192.168.1.20
```

```bash
./bin/paxmax --tls --tls-cert certs/cert.pem --tls-key certs/key.pem --port 8443
```

With `--ca`, the script creates a small private CA and signs the
certificate with it. Import `certs/ca.pem` into your browsers or phones
once, and every certificate you make with that CA is trusted without a
warning. `-o /etc/paxmax/tls` writes the files where the systemd units
look for them. Run `scripts/gen-selfsigned.sh --help` for all options
(validity, RSA keys, CN).

### Let's Encrypt

`scripts/letsencrypt.sh` uses certbot if it is installed, otherwise lego.

Rehearse against the staging CA first:

```bash
sudo scripts/letsencrypt.sh -d game.example.com -m you@example.com --staging --dry-run
```

Then get the real certificate, copy it to `/etc/paxmax/tls`, reload
Paxmax, and install a hook that does the same on every renewal:

```bash
sudo scripts/letsencrypt.sh -d game.example.com -m you@example.com --deploy --install-hook
```

Challenge modes (`--mode`):

* `standalone`: the ACME client binds port 80 itself. `--stop-paxmax`
  stops Paxmax around the challenge if it holds port 80.
* `webroot` (`-w DIR`): no downtime. Set `server.acme_webroot: DIR` and
  `--http-redirect-port 80`, and Paxmax serves
  `/.well-known/acme-challenge/` from `DIR` on its redirect listener.
  The nginx example works too.
* `dns`: DNS-01, via a certbot DNS plugin or lego provider
  (`--dns-plugin`, `--dns-credentials`). This is the only mode that
  issues wildcard certificates.

Paxmax reloads its certificate on `SIGHUP` (`systemctl reload paxmax`).
The hook restarts the service instead when the unit uses
`LoadCredential=`, because systemd credentials are a snapshot taken at
start.

## 4. Install as a systemd service

```bash
make build
```

```bash
sudo scripts/install.sh
```

The script is idempotent; re-run it to upgrade. It:

1. installs `/usr/local/bin/paxmax` (`--prefix` changes this)
2. creates `/etc/paxmax/paxmax.yaml` from `paxmax.example.yaml`, unless
   the file already exists
3. installs and enables `paxmax.service`
4. loads the SELinux module or the AppArmor profile, whichever is active
   (`--no-mac` skips this)
5. starts or restarts the service (`--no-start` skips this)

Scores are stored in `/var/lib/paxmax`. Because the unit uses
`DynamicUser=yes`, systemd keeps the real directory at
`/var/lib/private/paxmax`.

Options:

| Option | Meaning |
| --- | --- |
| `--socket` | Install the socket-activated variant (see below) |
| `--no-start` | Install and enable, but do not start |
| `--no-mac` | Skip the SELinux/AppArmor policy |
| `--prefix DIR` | Install the binary to `DIR/bin` |
| `--uninstall` | Remove the binary, units and policy, and keep config and scores |
| `--uninstall --purge` | Also delete `/etc/paxmax` and the scores |

Day-to-day commands:

```bash
systemctl status paxmax
```

```bash
journalctl -u paxmax -f
```

```bash
sudo systemctl reload paxmax
```

```bash
systemd-analyze security paxmax.service
```

The last command scores about 1.5 for `paxmax.service` and 0.7 for
`paxmax-socket.service` (lower is safer).

### HTTPS with the plain unit

`paxmax.service` runs as a dynamic user with only
`CAP_NET_BIND_SERVICE`, so it cannot read a root-owned private key. Give
it the key as a systemd credential with a drop-in:

```bash
sudo systemctl edit paxmax
```

```ini
[Service]
LoadCredential=tls.crt:/etc/paxmax/tls/cert.pem
LoadCredential=tls.key:/etc/paxmax/tls/key.pem
ExecStart=
ExecStart=/usr/local/bin/paxmax --config /etc/paxmax/paxmax.yaml \
    --tls --port 443 --http-redirect-port 80 \
    --tls-cert %d/tls.crt --tls-key %d/tls.key
```

You can also set the same paths in `paxmax.yaml` as
`${CREDENTIALS_DIRECTORY}/tls.crt` and `${CREDENTIALS_DIRECTORY}/tls.key`.
The comments in the unit file explain the alternatives.

### Socket activation (most locked down)

```bash
sudo scripts/letsencrypt.sh -d game.example.com -m you@example.com --deploy --install-hook
```

```bash
sudo scripts/install.sh --socket
```

`paxmax.socket` binds ports 443 and 80 as root, then hands the sockets to
`paxmax-socket.service`. That service runs with **no capabilities at
all**, `PrivateUsers=yes` and `PrivateNetwork=yes`, so it has no network
interfaces of its own. It can only accept connections on the sockets it
was given, and it cannot open outbound connections. The certificate is
passed in with `LoadCredential=` from `/etc/paxmax/tls/{cert,key}.pem`.
Port 80 becomes the HTTP→HTTPS redirect.

## 5. Behind nginx

`deploy/nginx/paxmax.conf` is a reverse-proxy example with TLS
termination, an ACME webroot and rate limiting. Run Paxmax on localhost
with `--host 127.0.0.1 --port 8080 --behind-proxy`, so that rate limits
use the client address from `X-Forwarded-For`.

## 6. Docker

```bash
docker compose -f deploy/docker/docker-compose.yml up -d --build
```

The image is distroless (`static:nonroot`) and contains only the binary.
The compose file runs it as UID 65532 with a read-only root filesystem,
`cap_drop: ALL`, `no-new-privileges`, and memory and pid limits. Scores
live in the `paxmax-data` volume. Docker's default seccomp profile blocks
`landlock_*` on older Docker versions. Paxmax then logs that Landlock is
unavailable and continues, unless `--strict-sandbox` is set.

## 7. SELinux and AppArmor

**SELinux** (Fedora, RHEL): `install.sh` does this automatically, or
by hand:

```bash
sudo dnf install selinux-policy-devel policycoreutils-python-utils
```

```bash
cd deploy/selinux && sudo PAXMAX_PORTS="8080" ./build.sh install
```

This confines the server to the `paxmax_t` domain. It may bind
`paxmax_port_t` and `http_port_t`, read its config and certificates, and
write only `/var/lib/paxmax`. It may not execute other programs or make
outbound connections. Debug denials with
`ausearch -m AVC -c paxmax -ts recent`.

**AppArmor** (Debian, Ubuntu, SUSE):

```bash
sudo cp deploy/apparmor/usr.local.bin.paxmax /etc/apparmor.d/
```

```bash
sudo apparmor_parser -r /etc/apparmor.d/usr.local.bin.paxmax
```

> These policies are written against the reference policy and AppArmor
> abstractions, but have not been loaded on a live system yet. Start in
> permissive or complain mode (`semanage permissive -a paxmax_t` or
> `aa-complain paxmax`) and check the logs before enforcing.
