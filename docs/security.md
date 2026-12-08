# Security and hardening

Paxmax is an internet-facing service, so it is built in defence-in-depth
layers. Each layer assumes the ones before it have failed. The game
itself only needs to accept TCP connections, read a few files and write
one directory, and every layer is shaped around that.

```
 MAC policy (SELinux paxmax_t / AppArmor profile)
  └ systemd sandbox (DynamicUser, ProtectSystem=strict, SystemCallFilter, ...)
     └ in-process sandbox (applied after startup, before serving)
        ├ privilege drop      setgroups/setresgid/setresuid (--run-as)
        ├ no_new_privs        PR_SET_NO_NEW_PRIVS
        ├ capability drop     bounding, ambient, effective, permitted, inheritable
        ├ Landlock            filesystem + TCP bind/connect + IPC scoping
        └ seccomp-bpf         syscall deny-list, all threads (TSYNC)
           └ application      strict CSP, rate limits, signed sessions, input caps
```

## In-process sandbox (`internal/harden`)

The server does everything that needs privileges first: binding
sockets, opening the data directory, loading certificates and creating
the session key. Then it locks itself down with `harden.Apply`, before
it serves a single request. The steps, in order:

1. **Privilege drop** (`--run-as user[:group]`, only when started as
   root). Supplementary groups are replaced, then the gid and uid are
   set. Each call is applied to every OS thread with
   `syscall.AllThreadsSyscall`, so no Go runtime thread keeps root.
   Before the drop, `ChownForRunAs` hands the data directory to the
   target user.
2. **`no_new_privs`**: nothing the process executes can gain privileges
   (setuid binaries, file capabilities). This is also a prerequisite for
   unprivileged seccomp and Landlock.
3. **Capabilities**: every capability is removed from the bounding set,
   the ambient set is cleared, and `capset` empties the effective,
   permitted and inheritable sets on all threads. After this the process
   cannot bind a privileged port again, even if it is root.
4. **Landlock** (kernel ≥ 5.13; uses ABI v1–v7 as available):
   * filesystem: read-only access to the certificate files and their
     directories (including the resolved targets of Let's Encrypt's
     `live/` → `archive/` symlinks), the `--web-dir` and the ACME
     webroot; read-write access to the data directory; **nothing else**.
     Execute is never granted anywhere.
   * network (ABI ≥ 4): `bind` is allowed only on the configured ports,
     and **every outbound TCP `connect` is denied**. A compromised
     process cannot reach internal services, download a second stage or
     open a reverse shell.
   * scoping (ABI ≥ 6): no abstract unix sockets or signals to processes
     outside the sandbox.
5. **seccomp-bpf**, synchronised to all threads:
   * `EPERM` for `execve`/`execveat`, `ptrace`, `process_vm_*`, `mount`
     and the new mount API, `pivot_root`, `chroot`, module loading,
     `kexec`, `bpf`, `perf_event_open`, `userfaultfd`, `unshare`/`setns`,
     `keyctl`/`add_key`, `set*uid`/`set*gid`, `personality`, `acct`,
     `swapon`, `reboot`, clock setting, `io_uring_*` and others
   * `clone` with any namespace flag → `EPERM`; `clone3` → `ENOSYS`, so
     libc and Go fall back to `clone`, whose flags the filter can inspect
   * `socket()`: only `AF_UNIX`, `AF_INET` and `AF_INET6`. No raw or
     packet sockets, no netlink, and no **MPTCP** (`EPROTONOSUPPORT`).
   * the x32 ABI and any foreign architecture **kill the process**

Every layer can be switched off on its own (`--landlock=false` and so
on), and all of them with `--sandbox=false`. When the kernel lacks a
feature, the server logs a warning and continues; use `--strict-sandbox`
to refuse to start instead. The startup log reports what is active:

```
level=INFO msg="sandbox active" user=nobody no_new_privs=true caps_dropped=true landlock_abi=7 seccomp=true
```

### The MPTCP finding

Since Go 1.24, `net.Listen("tcp", …)` creates **Multipath TCP** listeners
by default where the kernel supports them. Landlock's network rules
cover `IPPROTO_TCP` only, so an MPTCP socket is not subject to them.
Under Landlock, a compromised process could therefore still bind other
ports or connect out with `socket(AF_INET, SOCK_STREAM, IPPROTO_MPTCP)`.
Paxmax closes this twice: its own listeners call
`SetMultipathTCP(false)`, and the seccomp filter refuses `IPPROTO_MPTCP`
for everyone. `internal/harden/harden_linux_test.go` checks that MPTCP
is blocked, that `connect` is denied and that `bind` works only on the
allowed port.

### Why `CGO_ENABLED=0`

`syscall.AllThreadsSyscall` is the only way in Go to change credentials
and capabilities on every runtime thread, and it returns `ENOTSUP` when
cgo is enabled. Release builds therefore use `CGO_ENABLED=0`. A cgo build
logs a warning and can only rely on Landlock and seccomp, which apply to
all threads by design.

## systemd sandbox

`deploy/systemd/paxmax.service` (`systemd-analyze security`: about 1.5):

* `DynamicUser=yes`: a transient UID that owns nothing on the system
* `CapabilityBoundingSet=CAP_NET_BIND_SERVICE` only. Paxmax drops it
  after binding.
* `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `PrivateDevices`,
  `PrivateIPC`, `ProtectProc=invisible`, `ProcSubset=pid`, all of
  `ProtectKernel*`, `ProtectClock`, `ProtectHostname`,
  `ProtectControlGroups`, `RestrictNamespaces`, `RestrictSUIDSGID`,
  `LockPersonality`, `MemoryDenyWriteExecute`, `RestrictRealtime`
* `NoExecPaths=/` plus `ExecPaths=` the binary: no other executable
  anywhere
* `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`,
  `SystemCallArchitectures=native`
* `SystemCallFilter=@system-service @sandbox` minus privileged groups.
  `@sandbox` and `capset` are allowed so that Paxmax can install its own,
  tighter filters.
* resource limits: `MemoryMax=512M`, `TasksMax=256`, `LimitCORE=0`
* TLS keys come in through `LoadCredential=`: root reads them, and the
  service only sees a private copy in a ramfs

`paxmax.socket` with `paxmax-socket.service` (score about 0.7) goes
further. systemd binds ports 443 and 80, and the service runs with an
**empty capability set**, `PrivateUsers=yes` and **`PrivateNetwork=yes`**.
Its network namespace contains only loopback. The inherited listening
sockets still belong to the host namespace, so the server can accept
clients, but it cannot make a single outbound packet even without
Landlock.

## Mandatory access control

* **SELinux** (`deploy/selinux`): the `paxmax_t` domain. It may bind
  `paxmax_port_t` and `http_port_t`, read `paxmax_conf_t` and `cert_t`,
  and manage `paxmax_var_lib_t`. It has no `name_connect` rules and no
  exec transitions.
* **AppArmor** (`deploy/apparmor`): the equivalent profile for
  `/usr/local/bin/paxmax`. Read access to its config and certificates,
  write access to `/var/lib/paxmax`, inet and unix sockets only, and no
  capabilities beyond binding ports and switching user.

## Container

The image is distroless (`static:nonroot`): no shell and no package
manager. The compose file adds a read-only root filesystem, `cap_drop:
ALL`, `no-new-privileges`, and pid and memory limits. The in-process
sandbox runs inside the container too.

## Application layer

* **HTTP**: strict timeouts (read header 5 s, read 15 s, write 30 s,
  idle 2 min), 16 KiB maximum header size, 4 KiB maximum request body on
  the API, a per-IP connection limit, and per-IP token-bucket rate
  limits on API calls and score submissions. Panics in handlers are
  recovered and logged.
* **TLS**: TLS 1.2 or newer (1.3 is optional), only forward-secret AEAD
  cipher suites (ECDHE with AES-GCM or ChaCha20-Poly1305), HTTP/2, optional HSTS, certificate
  hot-reload, and a redirect listener that only redirects (plus serving
  the ACME challenge).
* **Browser hardening**: `Content-Security-Policy` with `default-src
  'none'` and only `'self'` allowed per resource type, no inline scripts
  or styles, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri
  'none'` and `form-action 'none'`. Also
  `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, a restrictive
  `Permissions-Policy`, `Cross-Origin-Opener-Policy`,
  `Cross-Origin-Resource-Policy`, `Cross-Origin-Embedder-Policy`, and refusal of cross-site API writes
  using `Sec-Fetch-Site`. The client escapes every server-supplied string
  (player names, labels) before it reaches the DOM.
* **Score integrity**: `POST /api/session` issues an HMAC-SHA256-signed
  token (nonce plus timestamp) at the start of a game. A score is
  accepted only with a valid, unexpired (6 h), **unused** token, and only
  if it is plausible for the elapsed time
  (`scores.max_points_per_second`). Names are cleaned: control
  characters are removed, whitespace is collapsed and the length is
  capped. The score file is written atomically (temp file + `fsync` +
  rename) with mode 0600.

## Threat model and limitations

* **Cheating cannot be prevented completely.** The game runs in the
  browser, so a determined player can script it or forge a plausible
  score at a plausible rate. Tokens and the rate check stop casual
  tampering (`curl` with score 999999999) and replays, not a dedicated
  cheater. Fully cheat-proof scores would need the server to simulate
  the game.
* The list of used tokens is held in memory, so a restart lets a token
  from before the restart be used once more, within its 6 h lifetime.
* Behind a proxy, enable `--behind-proxy` **only** if the proxy
  overwrites `X-Forwarded-For`. Otherwise clients can spoof their
  address to dodge rate limits.
* Paxmax does not protect against large-scale DDoS; put a CDN or
  firewall in front for that.
* **Not yet tested live:** the SELinux module and the AppArmor profile
  have not been compiled or loaded on a real system, and the systemd
  units were checked with `systemd-analyze` but not run under systemd as
  PID 1 in CI. The in-process sandbox *is* covered by tests
  (`go test ./internal/harden`). Start the MAC policies in
  permissive/complain mode.

## Reporting

Please report security issues privately to the maintainers instead of
opening a public issue.
