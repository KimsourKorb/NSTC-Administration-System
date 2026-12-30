#!/usr/bin/env bash
# One-command installation on a fresh Ubuntu 22.04 / 24.04 or Debian 12 server. Run from the repository folder:
#
#   sudo ./deploy/install.sh
#
# It asks for the domain name, the e-mail for the certificate, and the first Super Administrator, then:
#   1. checks the server (cores, memory, disk),
#   2. installs Docker, certbot and the firewall (only SSH, 80 and 443 open),
#   3. writes .env with newly generated secrets (only if .env does not exist yet),
#   4. gets a Let's Encrypt certificate and renews it automatically (or a self-signed one for a test server),
#   5. builds and starts the system and waits until it is healthy,
#   6. creates the first Super Administrator (only if there is no user yet).
# Safe to run again: finished steps are skipped. Non-interactive use: set NSTC_DOMAIN, NSTC_EMAIL and
# SUPERADMIN_USERNAME / SUPERADMIN_EMAIL / SUPERADMIN_NAME_EN / SUPERADMIN_NAME_KM / SUPERADMIN_PASSWORD.
# Options: --self-signed (test server without a real domain), --skip-system (skip packages and firewall).
set -euo pipefail

REPO=$(cd "$(dirname "$0")/.." && pwd)
cd "$REPO"
SELF_SIGNED=0; SKIP_SYSTEM=0
for a in "$@"; do
  case "$a" in
    --self-signed) SELF_SIGNED=1 ;;
    --skip-system) SKIP_SYSTEM=1 ;;
    *) echo "Unknown option: $a"; exit 2 ;;
  esac
done

bold() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*"; }
die() { printf '\n\033[31mStopped:\033[0m %s\n' "$*"; exit 1; }
ask() { # ask VAR "question" [default]
  local var=$1 q=$2 def=${3-} v
  if [ -n "${!var-}" ]; then return; fi
  read -r -p "   $q${def:+ [$def]}: " v; v=${v:-$def}
  [ -n "$v" ] || die "$q is required"
  printf -v "$var" '%s' "$v"
}
compose() { docker compose -f "$REPO/docker-compose.yml" "$@"; }

[ "$(id -u)" = 0 ] || die "run with sudo: sudo ./deploy/install.sh"
[ -f docker-compose.yml ] || die "run from the NSTC-Administration-System repository folder"

# ---------------------------------------------------------------- 1. server
bold "1. Checking the server"
CORES=$(nproc); MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo); DISK_GB=$(df -BG --output=avail "$REPO" | tail -1 | tr -dc 0-9)
[ "$CORES" -ge 2 ] && ok "$CORES processor cores" || warn "$CORES processor core; 2 are recommended"
[ "$MEM_MB" -ge 3500 ] && ok "$MEM_MB MB memory" || warn "$MEM_MB MB memory; 4 GB are recommended"
[ "$DISK_GB" -ge 30 ] && ok "$DISK_GB GB free disk" || warn "$DISK_GB GB free disk; 40 GB are recommended"
. /etc/os-release 2>/dev/null || true
case "${ID-}" in ubuntu|debian) ok "${PRETTY_NAME}" ;; *) warn "untested system (${PRETTY_NAME:-unknown}); Ubuntu 24.04 is recommended" ;; esac

if [ "$SELF_SIGNED" = 1 ]; then
  ask NSTC_DOMAIN "Server name for the test certificate" "$(hostname -f 2>/dev/null || hostname)"
else
  ask NSTC_DOMAIN "Domain name of the system (for example admin.nstc.gov.kh)"
  ask NSTC_EMAIL "E-mail for certificate expiry warnings"
fi

# ---------------------------------------------------------------- 2. packages and firewall
bold "2. Docker, certbot and firewall"
if [ "$SKIP_SYSTEM" = 1 ]; then
  warn "skipped (--skip-system)"
else
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl openssl ufw certbot >/dev/null
  if ! docker compose version >/dev/null 2>&1; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${ID} ${VERSION_CODENAME} stable" \
      > /etc/apt/sources.list.d/docker.list
    apt-get update -qq
    apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
  fi
  systemctl enable --now docker >/dev/null 2>&1 || true
  ok "$(docker --version)"
  # SSH stays open so you are not locked out; the database is never published outside Docker.
  ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
  # Some cloud images (Oracle Cloud's Ubuntu, for example) ship their own iptables rules that reject everything but
  # SSH, which would block the certificate check on port 80. Allow 80 and 443 ahead of such rules, and keep it.
  if iptables -S INPUT 2>/dev/null | grep -q -- '-j REJECT'; then
    for port in 80 443; do
      iptables -C INPUT -p tcp --dport "$port" -m state --state NEW -j ACCEPT 2>/dev/null \
        || iptables -I INPUT 1 -p tcp --dport "$port" -m state --state NEW -j ACCEPT
    done
    command -v netfilter-persistent >/dev/null && netfilter-persistent save >/dev/null 2>&1 || true
  fi
  ok "firewall: only SSH, 80 and 443 are open"
fi
docker compose version >/dev/null 2>&1 || die "Docker with the Compose plugin is not installed"

# ---------------------------------------------------------------- 3. secrets
bold "3. Secret settings (.env)"
if [ -f .env ]; then
  ok ".env already exists; it is kept as it is"
else
  KEY=$(openssl rand -hex 32); PASSPHRASE=$(openssl rand -base64 33 | tr -d '/+=\n' | cut -c1-40)
  sed -e "s|^DB_OWNER_PASSWORD=.*|DB_OWNER_PASSWORD=$(openssl rand -hex 24)|" \
      -e "s|^DB_APP_PASSWORD=.*|DB_APP_PASSWORD=$(openssl rand -hex 24)|" \
      -e "s|^DATA_ENCRYPTION_KEY=.*|DATA_ENCRYPTION_KEY=$KEY|" \
      -e "s|^BACKUP_PASSPHRASE=.*|BACKUP_PASSPHRASE=$PASSPHRASE|" \
      -e "s|^WEB_CONCURRENCY=.*|WEB_CONCURRENCY=$(( CORES > 4 ? 4 : CORES ))|" .env.example > .env
  chmod 600 .env
  ok ".env written with new secrets (readable by root only)"
  printf '\n   \033[1mWrite these two values down now and keep them OFF this server\033[0m (for example printed, in a sealed\n'
  printf '   envelope in the director'"'"'s safe). Without the passphrase, backups cannot be restored.\n\n'
  printf '     DATA_ENCRYPTION_KEY = %s\n     BACKUP_PASSPHRASE   = %s\n\n' "$KEY" "$PASSPHRASE"
  if [ -t 0 ]; then read -r -p "   Press Enter when you have written them down… " _; fi
fi
grep -q '^DATA_ENCRYPTION_KEY=.\{64\}' .env || die ".env has no DATA_ENCRYPTION_KEY (64 hex characters)"
grep -q '^BACKUP_PASSPHRASE=.\+' .env || die ".env has no BACKUP_PASSPHRASE"
grep -q 'change-me' .env && die ".env still contains change-me values"

# ---------------------------------------------------------------- 4. certificate
bold "4. HTTPS certificate"
mkdir -p deploy/certs
if [ -s deploy/certs/fullchain.pem ] && [ -s deploy/certs/privkey.pem ]; then
  ok "certificate already in deploy/certs ($(openssl x509 -in deploy/certs/fullchain.pem -noout -enddate | cut -d= -f2))"
elif [ "$SELF_SIGNED" = 1 ]; then
  sh deploy/gen-selfsigned-cert.sh "$NSTC_DOMAIN" >/dev/null 2>&1
  warn "self-signed certificate for $NSTC_DOMAIN: browsers will warn. For a test server only."
else
  command -v certbot >/dev/null || die "certbot is not installed"
  RESOLVED=$(getent ahostsv4 "$NSTC_DOMAIN" | awk 'NR==1 {print $1}')
  [ -n "$RESOLVED" ] || die "$NSTC_DOMAIN does not resolve yet. Point its DNS A record to this server, wait a few minutes, run again."
  ok "$NSTC_DOMAIN points to $RESOLVED"
  # Renewal runs twice a day (certbot's timer) and acts only in the last 30 days: nginx is stopped for a few seconds
  # so certbot can answer on port 80, and the new files are copied to deploy/certs.
  certbot certonly --standalone --non-interactive --agree-tos -m "$NSTC_EMAIL" -d "$NSTC_DOMAIN" \
    --pre-hook "docker compose -f $REPO/docker-compose.yml stop nginx || true" \
    --post-hook "docker compose -f $REPO/docker-compose.yml start nginx || true" \
    --deploy-hook "install -m 644 \$RENEWED_LINEAGE/fullchain.pem $REPO/deploy/certs/fullchain.pem && install -m 600 \$RENEWED_LINEAGE/privkey.pem $REPO/deploy/certs/privkey.pem" \
    || die "Let's Encrypt could not issue the certificate. Check that $NSTC_DOMAIN points to this server and port 80 is open."
  ok "Let's Encrypt certificate installed; it renews automatically"
fi

# ---------------------------------------------------------------- 5. start
bold "5. Building and starting (the first build takes a few minutes)"
compose build --quiet
compose up -d
for i in $(seq 1 60); do
  APP=$(compose ps -q app 2>/dev/null || true)
  STATE=$([ -n "$APP" ] && docker inspect -f '{{.State.Health.Status}}' "$APP" 2>/dev/null || echo starting)
  [ "$STATE" = healthy ] && break
  sleep 5
done
[ "${STATE:-}" = healthy ] || { compose ps; compose logs --tail 40 app migrate; die "the system did not become healthy"; }
ok "system running: $(compose ps --format '{{.Service}} {{.State}}' | tr '\n' ',' | sed 's/,$//; s/,/, /g')"
curl -fsk --noproxy "*" --resolve "$NSTC_DOMAIN:443:127.0.0.1" "https://$NSTC_DOMAIN/api/health/ready" >/dev/null && ok "https://$NSTC_DOMAIN answers" \
  || warn "https://$NSTC_DOMAIN did not answer from the server itself; check nginx: docker compose logs nginx"
# The backup service makes a first backup as soon as it starts.
for i in $(seq 1 24); do compose logs backup 2>/dev/null | grep -q 'backup ok' && break; sleep 5; done
compose logs backup 2>/dev/null | grep -q 'backup ok' && ok "first backup made" \
  || warn "no backup yet; check: docker compose logs backup"

# ---------------------------------------------------------------- 6. first Super Administrator
bold "6. First Super Administrator"
USERS=$(compose exec -T db psql -U nstc_owner -d nstc -tAc 'SELECT count(*) FROM users' | tr -d '[:space:]')
if [ "${USERS:-0}" != 0 ]; then
  ok "$USERS user account(s) already exist; none created"
else
  ask SUPERADMIN_USERNAME "Sign-in name (for example it.admin)"
  ask SUPERADMIN_EMAIL "E-mail"
  ask SUPERADMIN_NAME_EN "Name in English"
  ask SUPERADMIN_NAME_KM "Name in Khmer" "$SUPERADMIN_NAME_EN"
  while [ -z "${SUPERADMIN_PASSWORD-}" ]; do
    echo "   Password: at least 12 characters with upper and lower case letters, a digit and a symbol."
    read -r -s -p "   Password: " P1; echo; read -r -s -p "   Password again: " P2; echo
    [ "$P1" = "$P2" ] && SUPERADMIN_PASSWORD=$P1 || warn "the two passwords differ; try again"
  done
  export SUPERADMIN_USERNAME SUPERADMIN_EMAIL SUPERADMIN_NAME_EN SUPERADMIN_NAME_KM SUPERADMIN_PASSWORD
  # Values are passed from the environment (-e NAME), so the password never appears in the process list.
  compose run --rm -T -e SUPERADMIN_USERNAME -e SUPERADMIN_EMAIL -e SUPERADMIN_NAME_EN -e SUPERADMIN_NAME_KM -e SUPERADMIN_PASSWORD \
    migrate node src/db/create-superadmin.js || die "the Super Administrator was not created (see the message above); run this script again"
  unset SUPERADMIN_PASSWORD P1 P2
fi

bold "Done"
cat <<EOF
   Open https://$NSTC_DOMAIN and sign in. At the first sign-in, set up two-step verification with
   Google Authenticator or Microsoft Authenticator.

   Next (docs/GO_LIVE_CHECKLIST.md):
   - Copy the backups off this server every day (they are in the Docker volume nstc_backups).
   - Check that a backup can be restored:     sudo ./deploy/restore-check.sh
   - Measure this server with 500 users:      sudo ./deploy/loadtest-staging.sh   (before opening to users)
EOF
