#!/bin/sh
# DEVELOPMENT ONLY: creates the local PostgreSQL role and databases the app and tests expect:
#   role nstc (password nstc_dev_pw), databases nstc and nstc_test.
# Connects as your default PostgreSQL superuser (on macOS with Homebrew or Postgres.app, that is your login user).
# Safe to run more than once: existing role and databases are kept (only their ownership is corrected).
# Usage: npm run db:setup            (create or fix)
#        npm run db:setup -- --reset (delete and recreate both local databases; asks you to type RESET)
set -eu

if ! command -v psql >/dev/null 2>&1; then
  echo "psql not found. Install PostgreSQL 16 first, for example: brew install postgresql@16 && brew services start postgresql@16"
  exit 1
fi

PSQL="psql -X -q -v ON_ERROR_STOP=1 -d ${PGDATABASE:-postgres}"

if ! $PSQL -c 'SELECT 1' >/dev/null 2>&1; then
  echo "Cannot connect to PostgreSQL. Is the server running? (brew services start postgresql@16)"
  exit 1
fi

$PSQL <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nstc') THEN
    CREATE ROLE nstc LOGIN PASSWORD 'nstc_dev_pw' CREATEDB;
    RAISE NOTICE 'created role nstc';
  END IF;
END $$;
SQL

# --reset: delete and recreate the two LOCAL databases, after showing what they hold and asking for confirmation.
if [ "${1:-}" = "--reset" ]; then
  for db in nstc nstc_test; do
    if [ "$($PSQL -tAc "SELECT 1 FROM pg_database WHERE datname = '$db'")" = "1" ]; then
      echo "Database $db currently contains these tables:"
      psql -X -q -d "$db" -tAc "SELECT '  ' || table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1" || true
    fi
  done
  printf '\nThis permanently deletes the local databases nstc and nstc_test and everything in them.\nType RESET to continue: '
  read -r answer
  if [ "$answer" != "RESET" ]; then echo "Cancelled. Nothing was changed."; exit 1; fi
  for db in nstc nstc_test; do
    $PSQL -c "DROP DATABASE IF EXISTS $db WITH (FORCE)"
    echo "deleted database $db"
  done
fi

for db in nstc nstc_test; do
  if [ "$($PSQL -tAc "SELECT 1 FROM pg_database WHERE datname = '$db'")" != "1" ]; then
    $PSQL -c "CREATE DATABASE $db OWNER nstc"
    echo "created database $db"
  else
    echo "database $db already exists"
  fi
done

# Make sure nstc owns both databases and their public schema, even if they were created earlier by another
# user (otherwise PostgreSQL 15+ answers "permission denied for schema public"). The citext and pg_trgm
# extensions are created here as superuser so the nstc role does not need extra rights.
for db in nstc nstc_test; do
  $PSQL -c "ALTER DATABASE $db OWNER TO nstc"
  psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c 'SET client_min_messages = warning;' \
    -c 'ALTER SCHEMA public OWNER TO nstc;' \
    -c 'GRANT ALL ON SCHEMA public TO nstc;' \
    -c 'CREATE EXTENSION IF NOT EXISTS citext;' \
    -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm;'
done

echo "Local database ready: postgres://nstc:nstc_dev_pw@localhost:5432/nstc (tests use nstc_test)"
