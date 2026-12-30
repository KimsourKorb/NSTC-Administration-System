#!/bin/sh
# Schedules backup.sh with busybox crond. Runs one backup at start so a fresh install is covered immediately.
set -eu
echo "${BACKUP_CRON} /bin/sh /backup/backup.sh >> /proc/1/fd/1 2>&1" > /etc/crontabs/root
/bin/sh /backup/backup.sh
exec crond -f -l 6
