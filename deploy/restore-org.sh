#!/usr/bin/env bash
# Brings ONE organization back from a backup: the organization, its athletes, coaches and officials that are missing now,
# with their documents, photos, medals, forms, cards and so on. Everything else in the system stays as it is, and nothing
# is deleted or overwritten. The website keeps running.
# Usage (from the repository folder):  sudo ./deploy/restore-org.sh KKF              KKF = the organization's short name
#                                       sudo ./deploy/restore-org.sh KKF --with-test   also the athletes of pilot-test-data.sh
# It lists the backups that have the organization, asks which one to use, shows what would come back, makes a backup of
# the system as it is now, and only then adds the records.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
CODE=${1-}; WITH_TEST=no; [ "${2-}" = "--with-test" ] && WITH_TEST=yes
[[ "$CODE" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "Give the organization's short name, for example: sudo ./deploy/restore-org.sh KKF" >&2; exit 2; }
compose() { docker compose -f "$REPO/docker-compose.yml" "$@"; }
inside() { compose exec -T -e WITH_TEST="$WITH_TEST" backup sh /backup/restore-org.sh "$@" </dev/null; }
trap 'inside cleanup >/dev/null 2>&1 || true' EXIT

echo "Looking for $CODE in the backups (this can take a minute)…"
mapfile -t ROWS < <(inside list "$CODE")
if [ "${#ROWS[@]}" = 0 ]; then
  echo "No backup has an organization with the short name $CODE. Check the short name on the Organizations page. Nothing was changed."; exit 1
fi
# Suggested: the backup with the most people who are missing now; the newest of those.
BEST=0; MOST=0
printf '\n%4s  %-17s %9s %8s %10s %12s\n' No. "Backup made" Athletes Coaches Officials "Missing now"
for i in "${!ROWS[@]}"; do
  read -r S A C O M <<<"${ROWS[$i]}"
  printf '%4s  %-17s %9s %8s %10s %12s\n' $((i + 1)) "${S:0:4}-${S:4:2}-${S:6:2} ${S:9:2}:${S:11:2}" "$A" "$C" "$O" "$M"
  if [ "$M" -gt "$MOST" ]; then MOST=$M; BEST=$i; fi
done
[ "$WITH_TEST" = yes ] || echo "(The ten athletes of the test data are not counted and will not come back.)"
[ "$MOST" -gt 0 ] || echo "Nobody is missing: every person of $CODE in these backups is still in the system. If you do not see them, check the filters and which account you use."
echo
read -r -p "Number of the backup to use [$((BEST + 1))], or q to stop: " N
N=${N:-$((BEST + 1))}
[[ "$N" =~ ^[0-9]+$ ]] && [ "$N" -ge 1 ] && [ "$N" -le "${#ROWS[@]}" ] || { echo "Nothing was changed."; exit 1; }
STAMP=${ROWS[$((N - 1))]%% *}

inside load "$STAMP"
PREVIEW=$(inside merge "$CODE" dry)
echo; echo "This would come back:"; echo "$PREVIEW"; echo
case "$PREVIEW" in *"Nothing is missing"*) exit 0 ;; esac
read -r -p "Type yes to add it: " OK
[ "$OK" = yes ] || { echo "Nothing was changed."; exit 1; }

echo "Making a backup of the system as it is now…"
compose exec -T backup sh /backup/backup.sh </dev/null
echo "Restoring the files…"
# Unpacked by the app, which owns the storage; files that are there are never replaced.
inside files "$STAMP" | compose exec -T app tar -C /data --skip-old-files -xf -
inside merge "$CODE" yes >/dev/null
compose exec -T -e ORG="$CODE" -e STAMP="$STAMP" app node --input-type=module -e "
  const { audit } = await import('/app/backend/src/lib/audit.js'); const { pool } = await import('/app/backend/src/db/pool.js');
  await audit({ username: 'console', action: 'backup.restore_organization', module: 'settings', details: { organization: process.env.ORG, backup: process.env.STAMP } }); await pool.end();" </dev/null \
  || echo "(The restore could not be written to the audit log.)"
LEFT=$(inside missing)
echo; echo "Done: $CODE is back. Refresh the page to see it."
[ "$LEFT" = 0 ] || echo "Note: $LEFT files (photos or documents) were not in the backup and are missing."
