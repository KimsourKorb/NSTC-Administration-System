#!/bin/sh
# DEVELOPMENT: opens the local database in psql, READ-ONLY, so looking around cannot change anything.
#   npm run db                 read-only (recommended)
#   npm run db -- --write      allows changes (they bypass the app's checks and the audit log)
# Uses DATABASE_URL when set, otherwise the local development database created by `npm run db:setup`.
# On a server, use instead:  sudo docker compose exec db psql -U nstc_owner -d nstc
set -eu
URL=${DATABASE_URL:-postgres://nstc:nstc_dev_pw@localhost:5432/nstc}

if ! command -v psql >/dev/null 2>&1; then
  echo "psql not found. Install PostgreSQL's command-line tools, for example: brew install postgresql@16"
  echo "(or add Postgres.app's bin folder to your PATH), or use a visual app such as Postico, TablePlus or DBeaver."
  exit 1
fi

if [ "${1-}" = "--write" ]; then
  echo "WRITE mode: changes made here skip the app's checks and are not in the audit log."
else
  export PGOPTIONS="-c default_transaction_read_only=on"
  echo "Read-only. Useful commands:  \\dt  list tables   \\d athletes  columns of a table   \\x  switch to one-field-per-line view   \\q  quit"
  echo "Example: SELECT id, full_name_km, full_name_en, status FROM athletes ORDER BY id DESC LIMIT 20;"
fi
exec psql "$URL"
