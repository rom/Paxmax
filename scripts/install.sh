#!/usr/bin/env bash
# install.sh -- install (or uninstall) Paxmax as a hardened systemd service.
#
# What it does (idempotent; safe to re-run for upgrades):
#   1. installs the binary to $PREFIX/bin/paxmax (default /usr/local/bin)
#   2. creates /etc/paxmax (+ tls/) and, if absent, /etc/paxmax/paxmax.yaml
#      from paxmax.example.yaml -- an existing config is never overwritten
#   3. installs the systemd unit(s) from deploy/systemd/:
#        default   paxmax.service (binds its own port, CAP_NET_BIND_SERVICE)
#        --socket  paxmax.socket + paxmax-socket.service (:443/:80 via socket
#                  activation, zero capabilities, PrivateNetwork=yes)
#   4. loads the SELinux module (if SELinux is enabled) or the AppArmor
#      profile (if AppArmor is enabled)
#   5. systemctl daemon-reload, enable --now (or restart if already running)
#
# Usage: sudo scripts/install.sh [options] [BINARY]
#   BINARY defaults to ./bin/paxmax (relative to the repository root).
#   Run with --help for options.
set -euo pipefail

PROG=${0##*/}
REPO_ROOT=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)

usage() {
	cat <<EOF
Usage: sudo $PROG [options] [BINARY]

Install Paxmax as a systemd service. BINARY defaults to $REPO_ROOT/bin/paxmax
(build it with 'make build' or 'CGO_ENABLED=0 go build -o bin/paxmax ./cmd/paxmax').

Options:
  --socket        use the socket-activated variant (paxmax.socket on :443 and
                  :80 + paxmax-socket.service). Requires /etc/paxmax/tls/
                  cert.pem and key.pem (see scripts/gen-selfsigned.sh or
                  scripts/letsencrypt.sh --deploy).
  --no-start      install and enable, but do not start/restart anything
  --no-mac        skip SELinux/AppArmor policy installation
  --prefix DIR    installation prefix (default: /usr/local -> DIR/bin/paxmax)
  --uninstall     stop, disable and remove binary, units and MAC policy;
                  keeps /etc/paxmax and /var/lib/paxmax (scores)
  --purge         with --uninstall: also delete /etc/paxmax and all game data
  -h, --help      show this help
EOF
}

die() {
	echo "$PROG: error: $*" >&2
	exit 1
}
warn() { echo "$PROG: warning: $*" >&2; }
info() { echo "==> $*"; }

SOCKET=0
NO_START=0
NO_MAC=0
UNINSTALL=0
PURGE=0
PREFIX=/usr/local
BINARY=

while (($#)); do
	case $1 in
		--socket) SOCKET=1; shift ;;
		--no-start) NO_START=1; shift ;;
		--no-mac) NO_MAC=1; shift ;;
		--uninstall) UNINSTALL=1; shift ;;
		--purge) PURGE=1; shift ;;
		--prefix)
			[[ $# -ge 2 && -n $2 ]] || die "--prefix needs an argument"
			PREFIX=$2
			shift 2
			;;
		--prefix=*) PREFIX=${1#*=}; shift ;;
		-h | --help) usage; exit 0 ;;
		-*) die "unknown option: $1 (see --help)" ;;
		*)
			[[ -z $BINARY ]] || die "only one BINARY may be given"
			BINARY=$1
			shift
			;;
	esac
done

((PURGE && !UNINSTALL)) && die "--purge only makes sense with --uninstall"
[[ $PREFIX == /* ]] || die "--prefix must be an absolute path"
PREFIX=${PREFIX%/}
[[ $EUID -eq 0 ]] || die "must be run as root (try: sudo $0 $*)"
[[ -d /run/systemd/system ]] || die "systemd is not running on this machine"

BIN_DIR=$PREFIX/bin
BIN=$BIN_DIR/paxmax
ETC=/etc/paxmax
UNIT_DIR=/etc/systemd/system
SRC_UNITS=$REPO_ROOT/deploy/systemd
SELINUX_DIR=$REPO_ROOT/deploy/selinux
AA_SRC=$REPO_ROOT/deploy/apparmor/usr.local.bin.paxmax
AA_DST=/etc/apparmor.d/usr.local.bin.paxmax
ALL_UNITS=(paxmax.service paxmax.socket paxmax-socket.service)

selinux_on() { command -v selinuxenabled >/dev/null && selinuxenabled; }
apparmor_on() {
	command -v aa-status >/dev/null || return 1
	command -v apparmor_parser >/dev/null || return 1
	[[ $(cat /sys/module/apparmor/parameters/enabled 2>/dev/null) == Y ]]
}

unit_exists() { [[ -e $UNIT_DIR/$1 ]]; }

# --- uninstall ------------------------------------------------------------------------
if ((UNINSTALL)); then
	info "stopping and disabling units"
	for u in "${ALL_UNITS[@]}"; do
		if unit_exists "$u" || systemctl cat "$u" >/dev/null 2>&1; then
			systemctl disable --now "$u" 2>/dev/null || true
		fi
	done
	for u in "${ALL_UNITS[@]}"; do
		rm -f -- "$UNIT_DIR/$u"
		rm -rf -- "$UNIT_DIR/$u.d"
	done
	systemctl daemon-reload
	systemctl reset-failed "${ALL_UNITS[@]}" 2>/dev/null || true

	if [[ -e $AA_DST ]]; then
		info "removing AppArmor profile"
		command -v apparmor_parser >/dev/null && apparmor_parser -R "$AA_DST" 2>/dev/null || true
		rm -f -- "$AA_DST"
	fi
	if command -v semodule >/dev/null && semodule -l 2>/dev/null | grep -qw '^paxmax'; then
		info "removing SELinux module"
		"$SELINUX_DIR/build.sh" remove || warn "SELinux module removal failed"
	fi

	info "removing $BIN"
	rm -f -- "$BIN"

	if ((PURGE)); then
		info "purging $ETC and game data"
		rm -rf -- "$ETC" /var/lib/paxmax /var/lib/private/paxmax
	else
		echo "kept $ETC and /var/lib/paxmax (use --uninstall --purge to delete them)"
	fi
	info "paxmax uninstalled"
	exit 0
fi

# --- install: binary ------------------------------------------------------------------
BINARY=${BINARY:-$REPO_ROOT/bin/paxmax}
[[ -f $BINARY ]] || die "binary not found: $BINARY (build it first, or pass its path)"
[[ -x $BINARY ]] || die "$BINARY is not executable"
if ! "$BINARY" --version >/dev/null 2>&1; then
	die "$BINARY --version failed; is it built for this architecture ($(uname -m))?"
fi

info "installing $BINARY -> $BIN"
install -d -m 0755 "$BIN_DIR"
if [[ -f $BIN ]] && cmp -s -- "$BINARY" "$BIN"; then
	echo "binary unchanged"
else
	# Copy next to the target and rename: atomic, and works while the old
	# binary is running ("text file busy" avoided).
	install -m 0755 -- "$BINARY" "$BIN.new"
	mv -f -- "$BIN.new" "$BIN"
fi
"$BIN" --version || true

# --- install: config -------------------------------------------------------------------
info "configuring $ETC"
install -d -m 0755 "$ETC"
install -d -m 0755 "$ETC/tls"
if [[ -e $ETC/paxmax.yaml ]]; then
	echo "keeping existing $ETC/paxmax.yaml"
else
	EXAMPLE=$REPO_ROOT/paxmax.example.yaml
	if [[ -f $EXAMPLE ]]; then
		# 0644: with DynamicUser=yes the service is not root and must be able
		# to read it. Keep secrets out of it (TLS keys go via LoadCredential=).
		install -m 0644 -- "$EXAMPLE" "$ETC/paxmax.yaml"
		echo "created $ETC/paxmax.yaml from paxmax.example.yaml"
	else
		warn "$EXAMPLE not found; generating config from built-in defaults"
		if "$BIN" --print-config >"$ETC/paxmax.yaml.tmp" 2>/dev/null; then
			chmod 0644 "$ETC/paxmax.yaml.tmp"
			mv -f "$ETC/paxmax.yaml.tmp" "$ETC/paxmax.yaml"
		else
			rm -f "$ETC/paxmax.yaml.tmp"
			die "could not create $ETC/paxmax.yaml"
		fi
	fi
fi
if ! "$BIN" --config "$ETC/paxmax.yaml" --check-config; then
	die "$ETC/paxmax.yaml failed --check-config; fix it and re-run"
fi

# --- install: systemd units ---------------------------------------------------------------
install_unit() { # install_unit NAME -- copies, rewriting the binary path for --prefix
	local name=$1 tmp
	tmp=$(mktemp)
	sed -e "s#/usr/local/bin/paxmax#$BIN#g" -- "$SRC_UNITS/$name" >"$tmp"
	if [[ -f $UNIT_DIR/$name ]] && cmp -s -- "$tmp" "$UNIT_DIR/$name"; then
		rm -f -- "$tmp"
		return 0
	fi
	install -m 0644 -- "$tmp" "$UNIT_DIR/$name"
	rm -f -- "$tmp"
	echo "installed $UNIT_DIR/$name"
}

info "installing systemd units"
if ((SOCKET)); then
	# The direct-bind service would fight over the same ports.
	if unit_exists paxmax.service; then
		systemctl disable --now paxmax.service 2>/dev/null || true
		rm -f -- "$UNIT_DIR/paxmax.service"
		echo "removed direct-bind paxmax.service (switching to socket activation)"
	fi
	install_unit paxmax.socket
	install_unit paxmax-socket.service
	MAIN_UNIT=paxmax.socket
	SERVICE_UNIT=paxmax-socket.service
else
	for u in paxmax.socket paxmax-socket.service; do
		if unit_exists "$u"; then
			systemctl disable --now "$u" 2>/dev/null || true
			rm -f -- "$UNIT_DIR/$u"
			echo "removed $u (switching to direct-bind service)"
		fi
	done
	install_unit paxmax.service
	MAIN_UNIT=paxmax.service
	SERVICE_UNIT=paxmax.service
fi
if command -v systemd-analyze >/dev/null; then
	systemd-analyze verify "$UNIT_DIR/$SERVICE_UNIT" || warn "systemd-analyze verify reported problems"
fi

# --- install: mandatory access control -------------------------------------------------------
if ((!NO_MAC)); then
	if selinux_on; then
		info "SELinux enabled: installing policy module"
		if [[ -f /usr/share/selinux/devel/Makefile ]]; then
			"$SELINUX_DIR/build.sh" install || warn "SELinux module install failed; service will run as unconfined_service_t"
		else
			warn "selinux-policy-devel not installed; skipping module (dnf install selinux-policy-devel)"
		fi
		[[ $PREFIX == /usr/local || $PREFIX == /usr ]] \
			|| warn "paxmax.fc labels /usr/local/bin/paxmax and /usr/bin/paxmax only; add a semanage fcontext rule for $BIN"
	elif apparmor_on; then
		info "AppArmor enabled: installing profile"
		if [[ $PREFIX != /usr/local && $PREFIX != /usr ]]; then
			warn "AppArmor profile attaches to /usr{,/local}/bin/paxmax only; $BIN will run unconfined"
		fi
		install -m 0644 -- "$AA_SRC" "$AA_DST"
		apparmor_parser -r -W "$AA_DST" || warn "apparmor_parser failed to load the profile"
	else
		echo "no SELinux/AppArmor detected; relying on the systemd sandbox"
	fi
fi

systemctl daemon-reload

# --- enable / start ---------------------------------------------------------------------
if ((SOCKET)) && [[ ! -s $ETC/tls/cert.pem || ! -s $ETC/tls/key.pem ]]; then
	warn "$ETC/tls/cert.pem or key.pem missing: paxmax-socket.service will fail to start.
    Create them with one of:
      sudo $REPO_ROOT/scripts/gen-selfsigned.sh -o $ETC/tls --force
      sudo $REPO_ROOT/scripts/letsencrypt.sh -d your.domain -m you@example.com --deploy --install-hook"
	NO_START=1
fi

systemctl enable "$MAIN_UNIT" >/dev/null
echo "enabled $MAIN_UNIT"

if ((NO_START)); then
	echo "not starting (start later with: systemctl start $MAIN_UNIT)"
else
	if systemctl is-active --quiet "$SERVICE_UNIT"; then
		# Running already: restart to pick up a new binary/unit. For the
		# socket variant only the service restarts; the sockets stay open.
		info "restarting $SERVICE_UNIT"
		systemctl restart "$SERVICE_UNIT"
	else
		info "starting $MAIN_UNIT"
		systemctl start "$MAIN_UNIT"
	fi
	sleep 1
	if ((SOCKET)); then
		systemctl --no-pager --lines=0 status paxmax.socket || true
	else
		systemctl is-active --quiet paxmax.service \
			|| die "paxmax.service failed to start; see: journalctl -u paxmax -e"
		systemctl --no-pager --lines=5 status paxmax.service || true
	fi
fi

cat <<EOF

Paxmax installed.
  config:   $ETC/paxmax.yaml   (then: systemctl reload-or-restart $SERVICE_UNIT)
  data:     /var/lib/paxmax (scores.json; /var/lib/private/paxmax with DynamicUser)
  logs:     journalctl -u $SERVICE_UNIT -f
  sandbox:  systemd-analyze security $SERVICE_UNIT
  TLS:      scripts/letsencrypt.sh --deploy --install-hook  or  scripts/gen-selfsigned.sh
EOF
