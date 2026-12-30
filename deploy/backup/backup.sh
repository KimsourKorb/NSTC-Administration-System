#!/bin/sh
# Encrypted backup of the database and the private document storage.
# Output: /backups/nstc-<timestamp>.dump.enc and nstc-files-<timestamp>.tar.gz.enc (AES-256-CBC, PBKDF2).
# "backup.enabled" and "backup.retention_days" are read from System settings; the schedule (BACKUP_CRON)
# and the passphrase (BACKUP_PASSPHRASE) come from the deployment environment. Restore: docs/DEPLOYMENT.md.
set -eu
setting() { psql -tAqc "SELECT value #>> '{}' FROM settings WHERE key = '$1'" 2>/dev/null || true; }
ENABLED=$(setting backup.enabled)
if [ "$ENABLED" = "false" ]; then echo "$(date -Iseconds) backup skipped: disabled in System settings"; exit 0; fi
RETENTION=$(setting backup.retention_days)
RETENTION=${RETENTION:-${BACKUP_RETENTION_DAYS:-30}}
TS=$(date +%Y%m%d-%H%M%S)
OUT=/backups
umask 077
pg_dump --format=custom --no-owner \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$OUT/nstc-$TS.dump.enc"
tar -C /data -czf - storage \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$OUT/nstc-files-$TS.tar.gz.enc"
find "$OUT" -name 'nstc-*.enc' -type f -mtime +"$RETENTION" -delete
echo "$(date -Iseconds) backup ok: nstc-$TS (retention ${RETENTION} days)"
