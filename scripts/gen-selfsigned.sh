#!/usr/bin/env bash
# gen-selfsigned.sh -- create a TLS certificate for running Paxmax locally or
# on a LAN without Let's Encrypt.
#
# Two modes:
#   default  one self-signed certificate (browser shows a warning you click
#            through once per browser).
#   --ca     a tiny private CA plus a leaf certificate signed by it. Import
#            ca.pem into your browser/OS trust store once and every
#            certificate made with the same CA is trusted (handy for phones
#            and tablets on the LAN). Re-running with --ca reuses an existing
#            ca.pem/ca.key in the output dir.
#
# Output (default dir ./certs):
#   cert.pem   certificate (in --ca mode: leaf followed by the CA cert)
#   key.pem    private key, mode 0600
#   ca.pem     (--ca) CA certificate -- import this into browsers
#   ca.key     (--ca) CA private key, mode 0600 -- keep it secret
#
# Run with --help for options. Requires openssl >= 1.1.1.
set -euo pipefail

PROG=${0##*/}

usage() {
	cat <<EOF
Usage: $PROG [options] [NAME...]

Create a self-signed (or private-CA-signed) TLS certificate for Paxmax.
Subject Alternative Names always include localhost, 127.0.0.1, ::1 and this
machine's hostname; NAMEs (DNS names or IP addresses) are added to them.

Options:
  -d, --domain NAME   add a DNS name or IP address to the SANs (repeatable)
  -o, --out DIR       output directory (default: ./certs)
      --days N        leaf certificate lifetime in days (default: 365)
      --ca-days N     CA certificate lifetime in days (default: 3650)
      --rsa           RSA 3072 keys instead of ECDSA P-256
      --ca            create/reuse a local CA and sign the leaf with it
      --cn NAME       subject common name (default: first DNS name)
      --no-hostname   do not add this machine's hostname automatically
  -f, --force         overwrite existing cert.pem/key.pem
  -h, --help          show this help

Examples:
  $PROG                                   # ./certs/{cert,key}.pem
  $PROG -d game.lan -d 192.168.1.20 --ca  # LAN with importable CA
  sudo $PROG -o /etc/paxmax/tls --force   # where the systemd unit looks
EOF
}

die() {
	echo "$PROG: $*" >&2
	exit 1
}

OUT=./certs
DAYS=365
CA_DAYS=3650
KEY_TYPE=ec
CA_MODE=0
CN=
ADD_HOSTNAME=1
FORCE=0
NAMES=()

while (($#)); do
	case $1 in
		-d | --domain)
			[[ $# -ge 2 ]] || die "$1 needs an argument"
			NAMES+=("$2")
			shift 2
			;;
		--domain=*) NAMES+=("${1#*=}"); shift ;;
		-o | --out)
			[[ $# -ge 2 ]] || die "$1 needs an argument"
			OUT=$2
			shift 2
			;;
		--out=*) OUT=${1#*=}; shift ;;
		--days)
			[[ $# -ge 2 ]] || die "$1 needs an argument"
			DAYS=$2
			shift 2
			;;
		--ca-days)
			[[ $# -ge 2 ]] || die "$1 needs an argument"
			CA_DAYS=$2
			shift 2
			;;
		--rsa) KEY_TYPE=rsa; shift ;;
		--ecdsa | --ec) KEY_TYPE=ec; shift ;;
		--ca) CA_MODE=1; shift ;;
		--cn)
			[[ $# -ge 2 ]] || die "$1 needs an argument"
			CN=$2
			shift 2
			;;
		--no-hostname) ADD_HOSTNAME=0; shift ;;
		-f | --force) FORCE=1; shift ;;
		-h | --help) usage; exit 0 ;;
		--) shift; NAMES+=("$@"); break ;;
		-*) die "unknown option: $1 (see --help)" ;;
		*) NAMES+=("$1"); shift ;;
	esac
done

[[ $DAYS =~ ^[0-9]+$ && $DAYS -gt 0 ]] || die "--days must be a positive integer"
[[ $CA_DAYS =~ ^[0-9]+$ && $CA_DAYS -gt 0 ]] || die "--ca-days must be a positive integer"
command -v openssl >/dev/null || die "openssl not found"

# --- collect SANs ------------------------------------------------------------
is_ip() {
	# IPv4 dotted quad, or anything containing ':' (IPv6)
	[[ $1 =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ || $1 == *:* ]]
}

ALL=(localhost 127.0.0.1 ::1)
if ((ADD_HOSTNAME)); then
	h=$(hostname -f 2>/dev/null || hostname 2>/dev/null || uname -n)
	[[ -n $h && $h != localhost ]] && ALL+=("$h")
	hs=${h%%.*}
	[[ -n $hs && $hs != "$h" && $hs != localhost ]] && ALL+=("$hs")
fi
ALL+=("${NAMES[@]+"${NAMES[@]}"}")

declare -A seen=()
DNS=()
IPS=()
for n in "${ALL[@]}"; do
	[[ -n $n ]] || continue
	n=${n,,} # SANs are case-insensitive; normalise
	[[ -z ${seen[$n]+x} ]] || continue
	seen[$n]=1
	if is_ip "$n"; then
		IPS+=("$n")
	else
		[[ $n =~ ^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$ ]] \
			|| die "invalid DNS name: $n"
		DNS+=("$n")
	fi
done

# Prefer a user-supplied name for the CN (most informative in browser UIs).
if [[ -z $CN ]]; then
	CN=localhost
	for n in "${NAMES[@]+"${NAMES[@]}"}"; do
		is_ip "$n" || { CN=${n,,}; break; }
	done
fi

SAN=
i=1
for n in "${DNS[@]}"; do SAN+="DNS.$i = $n"$'\n'; i=$((i + 1)); done
i=1
for n in "${IPS[@]}"; do SAN+="IP.$i = $n"$'\n'; i=$((i + 1)); done

# --- prepare output ------------------------------------------------------------
mkdir -p -- "$OUT"
OUT=$(cd -- "$OUT" && pwd)
CERT=$OUT/cert.pem
KEY=$OUT/key.pem
CA_CERT=$OUT/ca.pem
CA_KEY=$OUT/ca.key

if ((!FORCE)) && [[ -e $CERT || -e $KEY ]]; then
	die "$CERT or $KEY already exists (use --force to overwrite)"
fi

TMP=$(mktemp -d)
trap 'rm -rf -- "$TMP"' EXIT
# Everything we create (keys especially) is private by default.
umask 077

genkey() { # genkey FILE
	if [[ $KEY_TYPE == rsa ]]; then
		openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$1" 2>/dev/null
	else
		openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 \
			-pkeyopt ec_param_enc:named_curve -out "$1" 2>/dev/null
	fi
	chmod 0600 "$1"
}

serial() { echo "0x$(openssl rand -hex 16)"; }

if [[ $KEY_TYPE == rsa ]]; then
	LEAF_KU="critical, digitalSignature, keyEncipherment"
else
	LEAF_KU="critical, digitalSignature"
fi

cat >"$TMP/openssl.cnf" <<EOF
[ req ]
distinguished_name = dn
prompt             = no
[ dn ]
CN = $CN
O  = Paxmax

[ v3_leaf ]
basicConstraints       = critical, CA:FALSE
keyUsage               = $LEAF_KU
extendedKeyUsage       = serverAuth
subjectKeyIdentifier   = hash
subjectAltName         = @san

[ v3_leaf_signed ]
basicConstraints       = critical, CA:FALSE
keyUsage               = $LEAF_KU
extendedKeyUsage       = serverAuth
subjectKeyIdentifier   = hash
authorityKeyIdentifier = keyid:always
subjectAltName         = @san

[ v3_ca ]
basicConstraints       = critical, CA:TRUE, pathlen:0
keyUsage               = critical, keyCertSign, cRLSign
subjectKeyIdentifier   = hash

[ san ]
$SAN
EOF

# --- generate ------------------------------------------------------------------
genkey "$TMP/key.pem"

if ((CA_MODE)); then
	if [[ -s $CA_CERT && -s $CA_KEY ]]; then
		echo "Reusing existing CA: $CA_CERT"
	else
		echo "Creating local CA: $CA_CERT"
		genkey "$TMP/ca.key"
		openssl req -new -x509 -config "$TMP/openssl.cnf" -subj "/CN=Paxmax Local CA ($(uname -n))/O=Paxmax local development CA" \
			-key "$TMP/ca.key" -days "$CA_DAYS" -sha256 -set_serial "$(serial)" \
			-extensions v3_ca -out "$TMP/ca.pem"
		install -m 0600 "$TMP/ca.key" "$CA_KEY"
		install -m 0644 "$TMP/ca.pem" "$CA_CERT"
	fi
	openssl req -new -config "$TMP/openssl.cnf" -key "$TMP/key.pem" -sha256 -out "$TMP/leaf.csr"
	openssl x509 -req -in "$TMP/leaf.csr" -CA "$CA_CERT" -CAkey "$CA_KEY" \
		-set_serial "$(serial)" -days "$DAYS" -sha256 \
		-extfile "$TMP/openssl.cnf" -extensions v3_leaf_signed -out "$TMP/leaf.pem" 2>/dev/null
	cat "$TMP/leaf.pem" "$CA_CERT" >"$TMP/cert.pem"
	openssl verify -CAfile "$CA_CERT" "$TMP/leaf.pem" >/dev/null || die "verification of new leaf failed"
else
	openssl req -new -x509 -config "$TMP/openssl.cnf" -key "$TMP/key.pem" \
		-days "$DAYS" -sha256 -set_serial "$(serial)" -extensions v3_leaf -out "$TMP/cert.pem"
fi

install -m 0600 "$TMP/key.pem" "$KEY"
install -m 0644 "$TMP/cert.pem" "$CERT"

# --- report ---------------------------------------------------------------------
echo
echo "Wrote:"
echo "  certificate: $CERT"
echo "  private key: $KEY  (0600)"
((CA_MODE)) && echo "  CA cert:     $CA_CERT  <- import into browsers/OS trust store"
echo
echo "Subject:  $(openssl x509 -in "$CERT" -noout -subject | sed 's/^subject=//')"
echo "SANs:     $(openssl x509 -in "$CERT" -noout -ext subjectAltName 2>/dev/null | tail -n +2 | sed 's/^ *//')"
echo "Expires:  $(openssl x509 -in "$CERT" -noout -enddate | cut -d= -f2)"
echo "SHA-256:  $(openssl x509 -in "$CERT" -noout -fingerprint -sha256 | cut -d= -f2)"
echo
echo "Run paxmax with:"
echo "  paxmax --tls --tls-cert $CERT --tls-key $KEY --port 8443"
echo "or install for the systemd unit (default paths):"
echo "  sudo install -D -m 0644 $CERT /etc/paxmax/tls/cert.pem"
echo "  sudo install -D -m 0600 $KEY /etc/paxmax/tls/key.pem"
if ((CA_MODE)); then
	echo
	echo "Trust the CA:"
	echo "  Debian/Ubuntu: sudo cp $CA_CERT /usr/local/share/ca-certificates/paxmax-ca.crt && sudo update-ca-certificates"
	echo "  Fedora/RHEL:   sudo cp $CA_CERT /etc/pki/ca-trust/source/anchors/paxmax-ca.pem && sudo update-ca-trust"
	echo "  Firefox:       Settings > Privacy & Security > Certificates > View Certificates > Authorities > Import"
	echo "  macOS:         sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain $CA_CERT"
fi
