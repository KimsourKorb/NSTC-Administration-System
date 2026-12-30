#!/usr/bin/env bash
# Proves that the newest backup can be restored, without touching the live system:
#   - decrypts the newest database backup with BACKUP_PASSPHRASE and restores it into a separate, temporary
#     database (nstc_restore_check), then compares the number of records with the live database;
#   - decrypts the newest files backup and compares the number of stored documents and photos;
#   - deletes the temporary database again.
# Usage (from the repository folder):  sudo ./deploy/restore-check.sh            newest backup
#                                       sudo ./deploy/restore-check.sh --new      make a backup first, then check it
# Run it after installation, then every quarter (docs/GO_LIVE_CHECKLIST.md). Exit code 0 = the backup is good.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
compose() { docker compose -f "$REPO/docker-compose.yml" "$@"; }

if [ "${1-}" = "--new" ]; then
  echo "Making a backup now…"
  compose exec -T backup sh /backup/backup.sh
fi

compose exec -T backup sh -s <<'IN_CONTAINER'
set -eu
DEC="openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE"
DUMP=$(ls -1t /backups/nstc-[0-9]*.dump.enc 2>/dev/null | head -1 || true)
FILES=$(ls -1t /backups/nstc-files-*.tar.gz.enc 2>/dev/null | head -1 || true)
[ -n "$DUMP" ] && [ -n "$FILES" ] || { echo "No backup found in /backups. Run: sudo ./deploy/restore-check.sh --new"; exit 1; }
echo "Database backup: $(basename "$DUMP") ($(du -h "$DUMP" | cut -f1))"
echo "Files backup:    $(basename "$FILES") ($(du -h "$FILES" | cut -f1))"

FAIL=0
cleanup() { psql -d postgres -qc 'DROP DATABASE IF EXISTS nstc_restore_check' >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
psql -d postgres -qc 'CREATE DATABASE nstc_restore_check'
if ! $DEC -in "$DUMP" 2>/tmp/dec.err | pg_restore --no-owner --no-privileges --exit-on-error -d nstc_restore_check 2>/tmp/restore.err; then
  echo "FAILED: the database backup could not be restored:"; cat /tmp/dec.err /tmp/restore.err | head -5; exit 1
fi
echo "Database restored into a temporary database."

printf '\n%-16s %10s %10s\n' "Records" "Backup" "Live now"
for t in users departments athletes coaches officials documents person_media card_designs form_templates audit_logs; do
  B=$(psql -d nstc_restore_check -tAc "SELECT count(*) FROM $t" 2>/dev/null || echo missing)
  L=$(psql -d nstc -tAc "SELECT count(*) FROM $t" 2>/dev/null || echo missing)
  printf '%-16s %10s %10s\n' "$t" "$B" "$L"
  # Records added after the backup was made explain "Live now" being higher; fewer live records than in the backup,
  # or a missing table, means something is wrong.
  if [ "$B" = missing ] || { [ "$L" != missing ] && [ "$B" -gt "$L" ]; }; then FAIL=1; fi
done
[ "$(psql -d nstc_restore_check -tAc 'SELECT count(*) FROM users')" -gt 0 ] || FAIL=1

BF=$($DEC -in "$FILES" | tar -tzf - | grep -c '[^/]$' || true)
LF=$(find /data/storage -type f | wc -l)
printf '%-16s %10s %10s\n' "stored files" "$BF" "$LF"
[ "$BF" -le "$LF" ] || FAIL=1

if [ "$FAIL" = 0 ]; then
  echo; echo "PASSED: the newest backup can be restored. Write the date of this check in the go-live checklist."
else
  echo; echo "FAILED: the backup does not match the live system. Do not rely on it; check docker compose logs backup."; exit 1
fi
IN_CONTAINER
