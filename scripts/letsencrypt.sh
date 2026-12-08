#!/usr/bin/env bash
# letsencrypt.sh -- obtain/renew a Let's Encrypt certificate for Paxmax and
# deploy it to /etc/paxmax/tls (where paxmax.service looks by default).
#
# Uses certbot when installed, otherwise lego (https://go-acme.github.io/lego/).
#
# Challenge modes:
#   standalone  the ACME client briefly listens on :80 itself. Needs port 80
#               to be free -- stop paxmax's --http-redirect-port listener or
#               use --stop-paxmax, which stops paxmax around the challenge.
#   webroot     write the challenge into a directory some web server already
#               serves at http://DOMAIN/.well-known/acme-challenge/ -- either
#               paxmax itself (server.acme_webroot in paxmax.yaml, served on
#               its --http-redirect-port listener; zero downtime) or the nginx
#               example in deploy/nginx/paxmax.conf.
#   dns         DNS-01 (also the only way to get wildcard certificates):
#               via a certbot DNS plugin / lego provider, or interactively.
#   auto        (default) standalone if :80 is free, else webroot if -w was
#               given, else stop with advice.
#
# Typical first run:
#   sudo scripts/letsencrypt.sh -d game.example.com -m you@example.com \
#        --staging --dry-run          # rehearse against the staging CA
#   sudo scripts/letsencrypt.sh -d game.example.com -m you@example.com \
#        --deploy --install-hook      # real cert, deploy, auto-renew hook
#
# certbot installs its own renewal timer (certbot.timer / cron); the hook
# installed by --install-hook copies renewed files into /etc/paxmax/tls and
# reloads (SIGHUP) or restarts paxmax.
set -euo pipefail

PROG=${0##*/}

usage() {
	cat <<EOF
Usage: $PROG -d DOMAIN [-d DOMAIN...] [-m EMAIL] [options]

Obtain or renew a Let's Encrypt certificate for Paxmax.

Certificate request:
  -d, --domain NAME       domain to include (repeatable; first one names the cert)
  -m, --email ADDR        ACME account e-mail (expiry notices); omitting it
                          registers without an e-mail
      --staging           use the Let's Encrypt staging CA (untrusted certs,
                          generous rate limits) -- use this while testing
      --dry-run           full rehearsal against staging; nothing is saved or
                          deployed (certbot --dry-run / lego in a temp dir)
      --print             only print the commands that would be run
      --mode MODE         auto | standalone | webroot | dns   (default: auto)
  -w, --webroot DIR       webroot directory (implies --mode webroot)
      --dns-plugin NAME   certbot DNS plugin / lego DNS provider, e.g.
                          cloudflare, route53 (implies --mode dns)
      --dns-credentials F credentials file for the certbot DNS plugin
                          (lego reads provider credentials from env vars)
      --stop-paxmax       stop paxmax while a standalone challenge runs
      --key-type TYPE     ecdsa (default) or rsa
      --client NAME       certbot | lego   (default: certbot if installed)
      --lego-path DIR     lego state directory (default: /etc/lego)

Deployment:
      --deploy            copy fullchain/privkey to the TLS dir and reload paxmax
      --tls-dir DIR       target directory (default: /etc/paxmax/tls)
      --key-owner U[:G]   owner of the deployed key (default root:root, 0600).
                          Set this when paxmax runs with --run-as and reloads
                          the cert on SIGHUP as that user; key becomes 0640.
      --install-hook      install a renewal hook that deploys + reloads on
                          every renewal
                          (certbot: /etc/letsencrypt/renewal-hooks/deploy/paxmax.sh)
                          (lego:    /etc/lego/hooks/paxmax-deploy.sh + timer advice)
  -h, --help              show this help

Examples:
  $PROG -d game.example.com -m me@example.com --staging --dry-run
  $PROG -d game.example.com -d www.game.example.com -m me@example.com --deploy --install-hook
  $PROG -d game.example.com -w /var/www/acme --deploy
  $PROG -d '*.example.com' --dns-plugin cloudflare --dns-credentials /root/cf.ini --deploy
EOF
}

die() {
	echo "$PROG: error: $*" >&2
	exit 1
}
warn() { echo "$PROG: warning: $*" >&2; }
info() { echo "==> $*"; }

DOMAINS=()
EMAIL=
STAGING=0
DRY_RUN=0
PRINT_ONLY=0
MODE=auto
WEBROOT=
DNS_PLUGIN=
DNS_CREDS=
STOP_PAXMAX=0
KEY_TYPE=ecdsa
CLIENT=
LEGO_PATH=/etc/lego
DEPLOY=0
TLS_DIR=/etc/paxmax/tls
KEY_OWNER=root:root
INSTALL_HOOK=0

need_arg() { [[ $# -ge 2 && -n $2 ]] || die "$1 needs an argument"; }

while (($#)); do
	case $1 in
		-d | --domain) need_arg "$@"; DOMAINS+=("$2"); shift 2 ;;
		-m | --email) need_arg "$@"; EMAIL=$2; shift 2 ;;
		--staging) STAGING=1; shift ;;
		--dry-run) DRY_RUN=1; shift ;;
		--print) PRINT_ONLY=1; shift ;;
		--mode) need_arg "$@"; MODE=$2; shift 2 ;;
		-w | --webroot) need_arg "$@"; WEBROOT=$2; MODE=webroot; shift 2 ;;
		--dns-plugin) need_arg "$@"; DNS_PLUGIN=$2; MODE=dns; shift 2 ;;
		--dns-credentials) need_arg "$@"; DNS_CREDS=$2; shift 2 ;;
		--stop-paxmax) STOP_PAXMAX=1; shift ;;
		--key-type) need_arg "$@"; KEY_TYPE=$2; shift 2 ;;
		--client) need_arg "$@"; CLIENT=$2; shift 2 ;;
		--lego-path) need_arg "$@"; LEGO_PATH=$2; shift 2 ;;
		--deploy) DEPLOY=1; shift ;;
		--tls-dir) need_arg "$@"; TLS_DIR=$2; shift 2 ;;
		--key-owner) need_arg "$@"; KEY_OWNER=$2; shift 2 ;;
		--install-hook) INSTALL_HOOK=1; shift ;;
		-h | --help) usage; exit 0 ;;
		*) die "unknown argument: $1 (see --help)" ;;
	esac
done

# --- validation ------------------------------------------------------------------
((${#DOMAINS[@]} > 0)) || ((INSTALL_HOOK)) || die "at least one -d DOMAIN is required"
for d in "${DOMAINS[@]+"${DOMAINS[@]}"}"; do
	[[ $d =~ ^(\*\.)?([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$ ]] \
		|| die "not a public DNS name: $d (Let's Encrypt cannot issue for IPs/localhost; use gen-selfsigned.sh)"
	if [[ $d == \*.* && $MODE != dns ]]; then
		die "wildcard $d requires DNS-01: add --dns-plugin NAME or --mode dns"
	fi
done
case $MODE in auto | standalone | webroot | dns) ;; *) die "invalid --mode: $MODE" ;; esac
case $KEY_TYPE in ecdsa | rsa) ;; *) die "invalid --key-type: $KEY_TYPE" ;; esac
[[ $MODE != webroot || -n $WEBROOT ]] || die "--mode webroot needs -w DIR"
[[ -z $WEBROOT || -d $WEBROOT ]] || ((PRINT_ONLY)) || die "webroot $WEBROOT does not exist"
[[ -z $DNS_CREDS || -r $DNS_CREDS ]] || ((PRINT_ONLY)) || die "cannot read $DNS_CREDS"
if ((DRY_RUN && DEPLOY)); then
	warn "--dry-run saves no certificate; --deploy will be skipped"
	DEPLOY=0
fi

if [[ -z $CLIENT ]]; then
	if command -v certbot >/dev/null; then
		CLIENT=certbot
	elif command -v lego >/dev/null; then
		CLIENT=lego
	elif ((PRINT_ONLY)); then
		CLIENT=certbot
	else
		die "neither certbot nor lego found. Install one:
    Debian/Ubuntu: apt install certbot   (or: snap install --classic certbot)
    Fedora/RHEL:   dnf install certbot
    lego:          https://github.com/go-acme/lego/releases (single static binary)"
	fi
fi
case $CLIENT in certbot | lego) ;; *) die "invalid --client: $CLIENT" ;; esac

if ((!PRINT_ONLY)) && [[ $EUID -ne 0 ]]; then
	die "must run as root (writes /etc/letsencrypt, binds :80, deploys to $TLS_DIR); use --print to preview"
fi

run() {
	# Print (shell-quoted) and execute, or only print with --print.
	printf '+'
	printf ' %q' "$@"
	printf '\n'
	((PRINT_ONLY)) || "$@"
}

PRIMARY=${DOMAINS[0]:-}
CERT_NAME=${PRIMARY#\*.}

# --- challenge mode ------------------------------------------------------------------
port80_busy() {
	if command -v ss >/dev/null; then
		[[ -n $(ss -Hltn 'sport = :80' 2>/dev/null) ]]
	else
		# bash /dev/tcp: connection succeeds -> something is listening
		(exec 3<>/dev/tcp/127.0.0.1/80) 2>/dev/null
	fi
}

paxmax_units() {
	local u
	for u in paxmax.service paxmax-socket.service paxmax.socket; do
		systemctl is-active --quiet "$u" 2>/dev/null && echo "$u"
	done
	return 0
}

resolve_mode() {
	[[ $MODE == auto ]] || return 0
	if ! port80_busy || ((STOP_PAXMAX)); then
		MODE=standalone
	elif [[ -n $WEBROOT ]]; then
		MODE=webroot
	else
		local owner=
		command -v ss >/dev/null && owner=$(ss -Hltnp 'sport = :80' 2>/dev/null | grep -o 'users:(("[^"]*"' | head -n1 | cut -d'"' -f2)
		die "port 80 is in use${owner:+ by '$owner'}, so standalone mode cannot work. Choose one:
    -w DIR                if paxmax's redirect listener holds :80 and its config has
                          server.acme_webroot: DIR (paxmax then serves the challenge itself;
                          DIR must be readable by the service)
    --stop-paxmax         stop paxmax during issuance/renewal instead
    -w /var/www/acme      if another web server (nginx) serves /.well-known/acme-challenge/
    --dns-plugin NAME     DNS-01 via your DNS provider's API
    --mode dns            DNS-01 by hand (you create a TXT record when asked)"
	fi
	info "challenge mode: $MODE"
}

# --- certbot --------------------------------------------------------------------------
certbot_obtain() {
	local args=(certonly --cert-name "$CERT_NAME" --keep-until-expiring --key-type "$KEY_TYPE")
	local d
	for d in "${DOMAINS[@]}"; do args+=(-d "$d"); done
	[[ $KEY_TYPE == rsa ]] && args+=(--rsa-key-size 3072)
	if [[ -n $EMAIL ]]; then args+=(-m "$EMAIL"); else args+=(--register-unsafely-without-email); fi
	args+=(--agree-tos)
	((STAGING)) && args+=(--staging)
	((DRY_RUN)) && args+=(--dry-run)

	case $MODE in
		standalone)
			args+=(--non-interactive --standalone --preferred-challenges http)
			if ((STOP_PAXMAX)); then
				# Stored in the renewal config, so renewals stop/start paxmax too.
				local units
				units=$(paxmax_units | grep -v '^paxmax-socket' | tr '\n' ' ' || true)
				units=${units:-paxmax.service}
				args+=(--pre-hook "systemctl stop $units" --post-hook "systemctl start $units")
			fi
			;;
		webroot)
			args+=(--non-interactive --webroot -w "$WEBROOT")
			;;
		dns)
			if [[ -n $DNS_PLUGIN ]]; then
				args+=(--non-interactive "--dns-$DNS_PLUGIN")
				[[ -n $DNS_CREDS ]] && args+=("--dns-$DNS_PLUGIN-credentials" "$DNS_CREDS")
			else
				info "manual DNS-01: certbot will ask you to create _acme-challenge TXT records."
				info "Note: manual certificates cannot renew automatically; prefer --dns-plugin."
				args+=(--manual --preferred-challenges dns)
			fi
			;;
	esac
	run certbot "${args[@]}"
	if ((!DRY_RUN)); then
		LIVE_CERT=/etc/letsencrypt/live/$CERT_NAME/fullchain.pem
		LIVE_KEY=/etc/letsencrypt/live/$CERT_NAME/privkey.pem
	fi
}

# --- lego ---------------------------------------------------------------------------------
LEGO_STAGING_URL=https://acme-staging-v02.api.letsencrypt.org/directory

lego_obtain() {
	local path=$LEGO_PATH
	if ((DRY_RUN)); then
		path=$(mktemp -d)
		# shellcheck disable=SC2064
		trap "rm -rf -- '$path'" EXIT
		STAGING=1
		info "dry run: lego against staging in temporary dir $path"
	fi
	local args=(--accept-tos --path "$path")
	local d
	for d in "${DOMAINS[@]}"; do args+=(--domains "$d"); done
	[[ -n $EMAIL ]] && args+=(--email "$EMAIL")
	((STAGING)) && args+=(--server "$LEGO_STAGING_URL")
	if [[ $KEY_TYPE == rsa ]]; then args+=(--key-type rsa3072); else args+=(--key-type ec256); fi
	case $MODE in
		standalone) args+=(--http --http.port :80) ;;
		webroot) args+=(--http --http.webroot "$WEBROOT") ;;
		dns)
			[[ -n $DNS_PLUGIN ]] || die "lego needs --dns-plugin PROVIDER for DNS-01 (see 'lego dnshelp')"
			args+=(--dns "$DNS_PLUGIN")
			;;
	esac
	# lego stores wildcard certs as _.example.com
	local file=${PRIMARY/\*/_}
	local stopped=()
	if [[ $MODE == standalone ]] && ((STOP_PAXMAX)); then
		mapfile -t stopped < <(paxmax_units | grep -v '^paxmax-socket')
		((${#stopped[@]})) && run systemctl stop "${stopped[@]}"
	fi
	local rc=0
	if [[ -s $path/certificates/$file.crt ]]; then
		run lego "${args[@]}" renew --days 30 || rc=$?
	else
		run lego "${args[@]}" run || rc=$?
	fi
	((${#stopped[@]})) && run systemctl start "${stopped[@]}"
	((rc == 0)) || die "lego failed (exit $rc)"
	if ((!DRY_RUN)); then
		# lego's .crt already contains the full chain
		LIVE_CERT=$path/certificates/$file.crt
		LIVE_KEY=$path/certificates/$file.key
	fi
}

# --- deploy + reload (shared with the installed hook) ----------------------------------
# This function body is also written verbatim into the renewal hook, so keep
# it self-contained (only uses its arguments and TLS_DIR / KEY_OWNER).
deploy_files() { # deploy_files CERT KEY
	local src_cert=$1 src_key=$2 mode=0600 tmpc tmpk
	[[ $KEY_OWNER == root || $KEY_OWNER == root:root ]] || mode=0640
	install -d -m 0755 "$TLS_DIR"
	# Write to temp files in the same dir, then rename: paxmax never sees a
	# half-written or mismatched cert/key pair.
	tmpc=$(mktemp "$TLS_DIR/.cert.XXXXXX")
	tmpk=$(mktemp "$TLS_DIR/.key.XXXXXX")
	cat -- "$src_cert" >"$tmpc"
	cat -- "$src_key" >"$tmpk"
	chown root:root "$tmpc"
	chmod 0644 "$tmpc"
	chown "$KEY_OWNER" "$tmpk"
	chmod "$mode" "$tmpk"
	mv -f -- "$tmpk" "$TLS_DIR/key.pem"
	mv -f -- "$tmpc" "$TLS_DIR/cert.pem"
	if command -v restorecon >/dev/null; then restorecon -RF "$TLS_DIR" || true; fi
	echo "deployed $src_cert -> $TLS_DIR/cert.pem, $src_key -> $TLS_DIR/key.pem"

	# Reload whichever paxmax unit is running. Units that pass the cert via
	# LoadCredential= only see a start-time snapshot, so they need a restart;
	# otherwise SIGHUP (ExecReload) reloads the cert without dropping games.
	local unit creds acted=0
	for unit in paxmax.service paxmax-socket.service; do
		systemctl is-active --quiet "$unit" 2>/dev/null || continue
		creds=$(systemctl show -P LoadCredential "$unit" 2>/dev/null || true)
		if [[ -n $creds ]]; then
			echo "restarting $unit (uses LoadCredential=)"
			systemctl restart "$unit"
		else
			echo "reloading $unit (SIGHUP)"
			systemctl reload "$unit"
		fi
		acted=1
	done
	if ((!acted)); then
		echo "paxmax is not running under systemd; send SIGHUP yourself if it runs elsewhere"
		pkill -HUP -x paxmax 2>/dev/null || true
	fi
}

install_hook() {
	local hook
	if [[ $CLIENT == certbot ]]; then
		hook=/etc/letsencrypt/renewal-hooks/deploy/paxmax.sh
	else
		hook=$LEGO_PATH/hooks/paxmax-deploy.sh
	fi
	info "installing renewal hook $hook"
	if ((PRINT_ONLY)); then
		echo "+ (write $hook)"
		return 0
	fi
	install -d -m 0755 "$(dirname "$hook")"
	local tmp
	tmp=$(mktemp "$hook.XXXXXX")
	{
		cat <<EOF
#!/usr/bin/env bash
# Paxmax certificate deploy hook -- generated by scripts/letsencrypt.sh.
# certbot runs it after each successful renewal with RENEWED_LINEAGE set;
# lego (--renew-hook / --run-hook) sets LEGO_CERT_PATH and LEGO_CERT_KEY_PATH.
# Copies the renewed cert/key to $TLS_DIR and reloads/restarts paxmax.
set -euo pipefail
TLS_DIR=$(printf '%q' "$TLS_DIR")
KEY_OWNER=$(printf '%q' "$KEY_OWNER")
# Only act for this certificate lineage (empty = any).
CERT_NAME=$(printf '%q' "$CERT_NAME")

EOF
		declare -f deploy_files
		cat <<'EOF'

if [[ -n ${RENEWED_LINEAGE:-} ]]; then
	if [[ -n $CERT_NAME && ${RENEWED_LINEAGE##*/} != "$CERT_NAME" ]]; then
		exit 0
	fi
	deploy_files "$RENEWED_LINEAGE/fullchain.pem" "$RENEWED_LINEAGE/privkey.pem"
elif [[ -n ${LEGO_CERT_PATH:-} && -n ${LEGO_CERT_KEY_PATH:-} ]]; then
	deploy_files "$LEGO_CERT_PATH" "$LEGO_CERT_KEY_PATH"
else
	echo "paxmax hook: no RENEWED_LINEAGE or LEGO_CERT_PATH in environment" >&2
	exit 1
fi
EOF
	} >"$tmp"
	chmod 0755 "$tmp"
	mv -f -- "$tmp" "$hook"

	if [[ $CLIENT == certbot ]]; then
		echo "certbot will run it after each renewal. Renewal is scheduled by certbot.timer or"
		echo "/etc/cron.d/certbot; test with: certbot renew --dry-run --run-deploy-hooks"
	else
		local lego_args="--accept-tos --path $LEGO_PATH"
		local d
		for d in "${DOMAINS[@]+"${DOMAINS[@]}"}"; do lego_args+=" --domains $d"; done
		[[ -n $EMAIL ]] && lego_args+=" --email $EMAIL"
		cat <<EOF
lego has no built-in scheduler. Add a daily job, e.g. /etc/cron.d/paxmax-lego:
  17 3 * * * root $(command -v lego || echo /usr/local/bin/lego) $lego_args --http renew --days 30 --renew-hook $hook
(or an equivalent systemd timer; with --stop-paxmax semantics wrap it in
 systemctl stop/start paxmax.)
EOF
	fi
}

# --- main ---------------------------------------------------------------------------------
LIVE_CERT=
LIVE_KEY=

if ((${#DOMAINS[@]})); then
	resolve_mode
	ca_label=production
	((STAGING || DRY_RUN)) && ca_label=staging
	info "requesting certificate for: ${DOMAINS[*]} (client: $CLIENT, CA: $ca_label)"
	((STAGING && DEPLOY)) && warn "deploying a STAGING certificate: browsers will not trust it"
	"${CLIENT}_obtain"
fi

if ((DEPLOY)); then
	[[ -n $LIVE_CERT ]] || die "--deploy needs a certificate (give -d DOMAIN)"
	info "deploying to $TLS_DIR"
	if ((PRINT_ONLY)); then
		echo "+ deploy_files $LIVE_CERT $LIVE_KEY  (copy to $TLS_DIR, then reload/restart paxmax)"
	else
		[[ -s $LIVE_CERT && -s $LIVE_KEY ]] || die "certificate files not found: $LIVE_CERT $LIVE_KEY"
		deploy_files "$LIVE_CERT" "$LIVE_KEY"
	fi
fi

if ((INSTALL_HOOK)); then
	install_hook
fi

if ((!DEPLOY)) && [[ -n $LIVE_CERT ]]; then
	cat <<EOF

Certificate: $LIVE_CERT
Key:         $LIVE_KEY
Deploy with --deploy, or point paxmax at them directly, e.g. in the unit:
  LoadCredential=tls.crt:$LIVE_CERT
  LoadCredential=tls.key:$LIVE_KEY
EOF
fi
