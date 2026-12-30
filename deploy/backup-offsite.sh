#!/usr/bin/env bash
# Copies the encrypted backups off this server, so losing the server's disk does not lose the data.
# The backup service writes them every night at 02:15 (database + uploaded files, encrypted); this script copies
# them afterwards to another machine over SSH, or to a mounted disk (NAS, USB).
#
# Usage (from the repository folder):
#   sudo ./deploy/backup-offsite.sh backup@nas.example.gov.kh:/srv/nstc-backups   copy now, over SSH
#   sudo ./deploy/backup-offsite.sh /mnt/usb/nstc-backups                         copy now, to a mounted disk
#   sudo ./deploy/backup-offsite.sh --install-cron <target>                       copy every day at 03:15
# The target can also be set once in .env as OFFSITE_TARGET=... ; the SSH key is /root/.ssh/nstc_offsite
# (OFFSITE_SSH_KEY to change it). Copies older than OFFSITE_KEEP_DAYS (default 90) are removed from the target.
# Exits with an error when the newest backup is older than 26 hours, so a missed night is noticed.
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M')" "$*"; }
die() { say "ERROR: $*" >&2; exit 1; }
envval() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -1 | tr -d '"' || true; }

CRON=0
if [ "${1:-}" = "--install-cron" ]; then CRON=1; shift; fi
TARGET=${1:-${OFFSITE_TARGET:-$(envval OFFSITE_TARGET)}}
KEY=${OFFSITE_SSH_KEY:-$(envval OFFSITE_SSH_KEY)}; KEY=${KEY:-/root/.ssh/nstc_offsite}
KEEP=${OFFSITE_KEEP_DAYS:-$(envval OFFSITE_KEEP_DAYS)}; KEEP=${KEEP:-90}
[ -n "$TARGET" ] || die "Give the target: user@host:/folder or /mounted/folder (or set OFFSITE_TARGET in .env)."
[ "$(id -u)" = 0 ] || die "Run with sudo (the backups folder belongs to Docker)."
command -v rsync >/dev/null || die "rsync is not installed: sudo apt-get install -y rsync"

if [ "$CRON" = 1 ]; then
  cat > /etc/cron.d/nstc-offsite <<CRONTAB
# Copy the NSTC backups off the server every day, after the 02:15 backup.
15 3 * * * root cd $(pwd) && ./deploy/backup-offsite.sh '$TARGET' >> /var/log/nstc-offsite.log 2>&1
CRONTAB
  chmod 644 /etc/cron.d/nstc-offsite
  say "Installed: every day at 03:15 to $TARGET (log: /var/log/nstc-offsite.log). Running it once now:"
fi

# Where the backups are: the backup service's /backups volume (BACKUP_DIR overrides it, for tests).
SRC=${BACKUP_DIR:-}
if [ -z "$SRC" ]; then
  CID=$(docker compose ps -q backup 2>/dev/null || true)
  [ -n "$CID" ] || die "The backup service is not running (docker compose ps)."
  SRC=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/backups"}}{{.Source}}{{end}}{{end}}' "$CID")
fi
[ -d "$SRC" ] || die "Backups folder not found: $SRC"

NEWEST=$(find "$SRC" -maxdepth 1 -name 'nstc-*.enc' -printf '%T@ %f\n' | sort -n | tail -1 || true)
[ -n "$NEWEST" ] || die "No backup files in $SRC yet. Run one: docker compose exec backup sh /backup/backup.sh"
AGE_H=$(( ( $(date +%s) - ${NEWEST%%.*} ) / 3600 ))

if [[ "$TARGET" == /* ]]; then
  mkdir -p "$TARGET"
  rsync -a "$SRC"/nstc-*.enc "$TARGET"/
  find "$TARGET" -maxdepth 1 -name 'nstc-*.enc' -mtime +"$KEEP" -delete
  COUNT=$(find "$TARGET" -maxdepth 1 -name 'nstc-*.enc' | wc -l)
else
  [ -f "$KEY" ] || die "SSH key $KEY not found. Create it: ssh-keygen -t ed25519 -f $KEY -N '' and add $KEY.pub to the target's authorized_keys."
  HOST=${TARGET%%:*}; DIR=${TARGET#*:}
  SSH="ssh -i $KEY -o BatchMode=yes -o StrictHostKeyChecking=accept-new"
  $SSH "$HOST" "mkdir -p '$DIR'"
  rsync -a -e "$SSH" "$SRC"/nstc-*.enc "$TARGET"/
  COUNT=$($SSH "$HOST" "find '$DIR' -maxdepth 1 -name 'nstc-*.enc' -mtime +$KEEP -delete; find '$DIR' -maxdepth 1 -name 'nstc-*.enc' | wc -l")
fi

say "copied to $TARGET: newest backup ${NEWEST#* } ($AGE_H h old), $COUNT files kept there (older than $KEEP days removed)."
[ "$AGE_H" -le 26 ] || die "The newest backup is $AGE_H hours old: the nightly backup did not run. Check: docker compose logs backup"
