#!/usr/bin/env bash
# Build, install (or remove) the Paxmax SELinux policy module.
#
# Requirements (Fedora/RHEL/CentOS):
#   dnf install selinux-policy-devel policycoreutils-python-utils
#
# Usage:
#   ./build.sh              build paxmax.pp only
#   sudo ./build.sh install build, load module, label port(s) and files
#   sudo ./build.sh remove  unload module and remove port labels
#
# Environment:
#   PAXMAX_PORTS="8080"     TCP port(s) to label paxmax_port_t (space-separated).
#                           80/443 are already http_port_t, which the policy
#                           may bind, so do not list them here.
set -euo pipefail

SELF=$(readlink -f "$0")
cd "$(dirname "$SELF")"

DEVEL_MAKEFILE=/usr/share/selinux/devel/Makefile
PORTS=${PAXMAX_PORTS:-8080}
ACTION=${1:-build}

die() { echo "build.sh: $*" >&2; exit 1; }

build() {
	[[ -f $DEVEL_MAKEFILE ]] || die "$DEVEL_MAKEFILE not found (install selinux-policy-devel)"
	make -f "$DEVEL_MAKEFILE" paxmax.pp
}

label_port() {
	local port=$1
	# -a fails if the port already has a type (8080 is http_cache_port_t on
	# Fedora/RHEL); in that case -m reassigns it.
	if semanage port -a -t paxmax_port_t -p tcp "$port" 2>/dev/null; then
		echo "labelled tcp/$port as paxmax_port_t"
	elif semanage port -m -t paxmax_port_t -p tcp "$port"; then
		echo "relabelled tcp/$port as paxmax_port_t"
	else
		die "could not label tcp/$port"
	fi
}

install_module() {
	[[ $EUID -eq 0 ]] || die "install must run as root"
	command -v selinuxenabled >/dev/null && selinuxenabled \
		|| echo "warning: SELinux is disabled; installing anyway" >&2
	build
	semodule -i paxmax.pp
	for p in $PORTS; do label_port "$p"; done
	# Label whatever already exists; missing paths are fine.
	local paths=(/usr/local/bin/paxmax /usr/bin/paxmax /etc/paxmax /var/lib/paxmax /var/lib/private/paxmax)
	for path in "${paths[@]}"; do
		if [[ -e $path || -L $path ]]; then
			restorecon -RFv "$path"
		fi
	done
	echo "paxmax SELinux module installed. Check: semodule -l | grep paxmax; ps -eZ | grep paxmax"
}

remove_module() {
	[[ $EUID -eq 0 ]] || die "remove must run as root"
	for p in $PORTS; do
		semanage port -d -t paxmax_port_t -p tcp "$p" 2>/dev/null || true
	done
	semodule -r paxmax || true
	for path in /usr/local/bin/paxmax /usr/bin/paxmax /etc/paxmax /var/lib/paxmax /var/lib/private/paxmax; do
		if [[ -e $path || -L $path ]]; then restorecon -RF "$path"; fi
	done
}

case $ACTION in
	build) build ;;
	install) install_module ;;
	remove | uninstall) remove_module ;;
	clean) rm -rf paxmax.pp paxmax.if.bak tmp ;;
	-h | --help | help) sed -n '2,16p' "$SELF" ;;
	*) die "unknown action '$ACTION' (build|install|remove|clean)" ;;
esac
