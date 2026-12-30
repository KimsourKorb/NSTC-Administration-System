#!/bin/sh
# Runs inside the backup container; started by deploy/restore-org.sh (use that one). Brings ONE organization back from a
# backup: the backup goes into a separate, temporary database, and only what the live system lacks is copied over.
# Nothing that exists in the live system is changed or deleted.
#   restore-org.sh list CODE            the backups that have the organization, and how many of its people are missing now
#   restore-org.sh load STAMP           put that backup into the temporary database
#   restore-org.sh merge CODE dry|yes   copy the missing records; "dry" shows the result and undoes it
#   restore-org.sh files STAMP          the missing files of those records, as a tar stream
#   restore-org.sh missing              how many files of those records are not in the storage
#   restore-org.sh cleanup
# WITH_TEST=yes also takes the ten test athletes of pilot-test-data.sh, which are left out otherwise.
set -eu
BACKUPS=${BACKUPS_DIR:-/backups}
STORAGE=${STORAGE_ROOT:-/data/storage}
WORK=${WORK_DIR:-/tmp/restore-org}
LIVE=${PGDATABASE:-nstc}
TMPDB=nstc_restore_org
umask 077
mkdir -p "$WORK"

t() { psql -X -q -v ON_ERROR_STOP=1 -At -d "$TMPDB" "$@"; }
l() { psql -X -q -v ON_ERROR_STOP=1 -At -d "$LIVE" "$@"; }
fail() { echo "$*" >&2; exit 1; }
decrypt() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$1"; }
newdb() { psql -X -q -d postgres -c "DROP DATABASE IF EXISTS $TMPDB" -c "CREATE DATABASE $TMPDB" 2>/dev/null; }
checkcode() { case "$1" in ''|*[!A-Za-z0-9_-]*) fail "The short name may only have letters, digits, - and _." ;; esac; }
checkstamp() { case "$1" in ''|*[!0-9-]*) fail "Not a backup time: $1" ;; esac; }

# The invented ID card numbers of backend/scripts/sample-kunkhmer.js.
TEST="coalesce(national_id, '') IN (SELECT (110200300 + i * 7919)::text FROM generate_series(0, 9) i)"
[ "${WITH_TEST:-no}" = yes ] && NOTEST="true" || NOTEST="NOT ($TEST)"

case "${1:-}" in
list)
  CODE=$2; checkcode "$CODE"
  # Live people by kind, id and the moment they were first entered: the same person in a backup has the same three.
  l -c "SELECT 'athlete', id, created_at FROM athletes WHERE department_id IS NOT NULL UNION ALL SELECT 'coach', id, created_at FROM coaches WHERE department_id IS NOT NULL
        UNION ALL SELECT 'official', id, created_at FROM officials WHERE department_id IS NOT NULL" -F '	' > "$WORK/live.tsv"
  for stamp in $(find "$BACKUPS" -maxdepth 1 -name 'nstc-[0-9]*.dump.enc' | sed 's/.*nstc-//; s/\.dump\.enc$//' | sort -r); do
    f="$BACKUPS/nstc-$stamp.dump.enc"
    newdb
    t -c 'CREATE EXTENSION IF NOT EXISTS citext' >/dev/null
    if ! decrypt "$f" 2>/dev/null | pg_restore --no-owner --no-privileges --exit-on-error -t departments -t athletes -t coaches -t officials -d "$TMPDB" 2>/dev/null; then
      echo "Backup $stamp cannot be read; skipped." >&2; continue
    fi
    [ -n "$(t -c "SELECT to_regclass('public.departments')")" ] || continue # made before the system was set up
    t -c 'CREATE TABLE _live(kind text, id int, created_at timestamptz)'
    t -c "\\copy _live FROM '$WORK/live.tsv'"
    t -F ' ' -c "WITH o AS (SELECT id FROM departments WHERE code = '$CODE'),
        p AS (SELECT 'athlete' AS kind, id, created_at FROM athletes WHERE department_id IN (SELECT id FROM o) AND $NOTEST
              UNION ALL SELECT 'coach', id, created_at FROM coaches WHERE department_id IN (SELECT id FROM o)
              UNION ALL SELECT 'official', id, created_at FROM officials WHERE department_id IN (SELECT id FROM o))
      SELECT '$stamp', count(*) FILTER (WHERE kind = 'athlete'), count(*) FILTER (WHERE kind = 'coach'), count(*) FILTER (WHERE kind = 'official'),
             count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM _live v WHERE v.kind = p.kind AND v.id = p.id AND v.created_at = p.created_at))
        FROM p HAVING EXISTS (SELECT 1 FROM o)"
  done
  ;;

load)
  STAMP=$2; checkstamp "$STAMP"
  [ -f "$BACKUPS/nstc-$STAMP.dump.enc" ] || fail "There is no backup $STAMP."
  newdb
  decrypt "$BACKUPS/nstc-$STAMP.dump.enc" | pg_restore --no-owner --no-privileges --exit-on-error -d "$TMPDB" || fail "The backup $STAMP could not be read."
  # Both files get today's date, so that the backup made next does not remove them for being too old.
  touch "$BACKUPS/nstc-$STAMP.dump.enc"; [ ! -f "$BACKUPS/nstc-files-$STAMP.tar.gz.enc" ] || touch "$BACKUPS/nstc-files-$STAMP.tar.gz.enc"
  ;;

merge)
  CODE=$2; MODE=$3; checkcode "$CODE"
  ORG=$(t -c "SELECT id FROM departments WHERE code = '$CODE'")
  [ -n "$ORG" ] || fail "The backup has no organization $CODE."
  SQL="$WORK/merge.sql"
  {
    echo '\set ON_ERROR_STOP on'
    echo '\pset format unaligned'
    echo '\pset tuples_only on'
    echo '\set QUIET on'
    echo "SET client_min_messages = warning;"
    echo 'BEGIN;'
  } > "$SQL"
  t -c 'DROP TABLE IF EXISTS _p' -c "CREATE TABLE _p AS SELECT 'athlete'::text AS kind, id FROM athletes WHERE department_id = $ORG AND $NOTEST
        UNION ALL SELECT 'coach', id FROM coaches WHERE department_id = $ORG UNION ALL SELECT 'official', id FROM officials WHERE department_id = $ORG" 2>/dev/null
  PERSON='(person_type, person_id) IN (SELECT kind, id FROM _p)'
  # In this order, so that a row's parents come first.
  TABLES='departments coaches officials athletes documents medals event_people programme_people bank_proofs official_attachments person_media form_submissions form_submission_files person_tests access_codes scans cards training_alerts list_submissions list_extensions users'
  for T in $TABLES; do
    # Columns both have: the backup may be from an earlier version.
    l -c "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '$T' AND is_generated = 'NEVER' ORDER BY column_name" > "$WORK/c1"
    COLS=$(t -c "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '$T' ORDER BY column_name" | grep -Fxf "$WORK/c1" | sed 's/.*/"&"/' | paste -sd, - || true)
    case $T in
      departments) W="id = $ORG" ;;
      athletes) W="id IN (SELECT id FROM _p WHERE kind = 'athlete')" ;;
      coaches) W="id IN (SELECT id FROM _p WHERE kind = 'coach')" ;;
      officials) W="id IN (SELECT id FROM _p WHERE kind = 'official')" ;;
      documents) W='(holder_type, holder_id) IN (SELECT kind, id FROM _p)' ;;
      official_attachments) W="official_id IN (SELECT id FROM _p WHERE kind = 'official')" ;;
      form_submission_files) W="submission_id IN (SELECT id FROM form_submissions WHERE $PERSON)" ;;
      training_alerts) W="athlete_id IN (SELECT id FROM _p WHERE kind = 'athlete')" ;;
      list_submissions|list_extensions) W="department_id = $ORG" ;;
      users) W="department_id = $ORG"; COLS='"id","username","created_at","department_id"' ;; # accounts are only linked again, never copied
      *) W=$PERSON ;;
    esac
    echo "CREATE TEMP TABLE o_$T ON COMMIT DROP AS SELECT * FROM public.$T WITH NO DATA;" >> "$SQL"
    echo "CREATE TEMP TABLE c_$T ON COMMIT DROP AS SELECT '$COLS'::text AS cols;" >> "$SQL"
    [ -n "$COLS" ] || continue
    {
      echo "COPY o_$T($COLS) FROM stdin;"
      t -c "COPY (SELECT $COLS FROM $T WHERE $W) TO STDOUT"
      echo '\.'
    } >> "$SQL"
  done
  cat >> "$SQL" <<'SQL'
CREATE TEMP TABLE note(n serial, line text) ON COMMIT DROP;
CREATE TEMP TABLE keys(key text) ON COMMIT DROP;
CREATE TEMP TABLE added(kind text, id int) ON COMMIT DROP;
DO $$
DECLARE org o_departments%ROWTYPE; target int; t text; r record; n int; k text; cols text;
  people text[] := ARRAY['coaches', 'officials', 'athletes'];
  children text[] := ARRAY['documents', 'medals', 'event_people', 'programme_people', 'bank_proofs', 'official_attachments', 'person_media', 'form_submissions',
                           'form_submission_files', 'person_tests', 'access_codes', 'scans', 'cards', 'training_alerts', 'list_submissions', 'list_extensions'];
BEGIN
  SELECT * INTO org FROM o_departments;
  -- The organization itself: by short name, or the same one under a new short name, or it comes back.
  SELECT id INTO target FROM departments WHERE code = org.code;
  IF target IS NULL THEN
    SELECT id INTO target FROM departments WHERE id = org.id AND created_at = org.created_at;
    IF target IS NOT NULL THEN INSERT INTO note(line) SELECT format('The organization now has the short name %s; its people go there.', code) FROM departments WHERE id = target; END IF;
  END IF;

  -- The same numbers used for other people: this server was set up again after the backup was made.
  FOREACH t IN ARRAY people || 'departments'::text LOOP
    EXECUTE format('SELECT count(*) FROM o_%1$I o JOIN %1$I x ON x.id = o.id AND x.created_at <> o.created_at %2$s', t,
      CASE WHEN t = 'departments' AND target IS NOT NULL THEN 'WHERE false' ELSE '' END) INTO n;
    IF n > 0 THEN RAISE EXCEPTION 'This backup is from another installation of the system (record numbers in "%" now belong to others). Nothing was changed.', t; END IF;
  END LOOP;

  IF target IS NULL THEN
    target := org.id;
    INSERT INTO note(line) VALUES (format('The organization %s (%s) comes back.', org.name_en, org.code));
  ELSE
    DELETE FROM o_departments;
  END IF;
  INSERT INTO keys SELECT logo_key FROM o_departments WHERE logo_key IS NOT NULL;

  FOREACH t IN ARRAY people LOOP
    k := CASE t WHEN 'coaches' THEN 'coach' WHEN 'officials' THEN 'official' ELSE 'athlete' END;
    -- Still there: left as they are.
    FOR r IN EXECUTE format('SELECT o.full_name_en AS name, d.code::text AS code FROM o_%1$I o JOIN %1$I x ON x.id = o.id JOIN departments d ON d.id = x.department_id WHERE d.id <> %2$s', t, target) LOOP
      INSERT INTO note(line) VALUES (format('%s is now in %s and stays there.', r.name, r.code));
    END LOOP;
    -- Entered again by hand since: not doubled.
    FOR r IN EXECUTE format($q$DELETE FROM o_%1$I o USING %1$I x WHERE x.id <> o.id AND x.department_id = %2$s AND lower(x.full_name_en) = lower(o.full_name_en)
        AND x.date_of_birth IS NOT DISTINCT FROM o.date_of_birth AND NOT EXISTS (SELECT 1 FROM %1$I y WHERE y.id = o.id) RETURNING o.full_name_en AS name$q$, t, target) LOOP
      INSERT INTO note(line) VALUES (format('%s was entered again since; the old record is not added a second time.', r.name));
    END LOOP;
    EXECUTE format('UPDATE o_%I SET department_id = %s', t, target);
    EXECUTE format('INSERT INTO added SELECT %L, id FROM o_%2$I o WHERE NOT EXISTS (SELECT 1 FROM %2$I x WHERE x.id = o.id)', k, t);
    -- A code that somebody else uses by now.
    FOR r IN EXECUTE format('UPDATE o_%1$I o SET %2$I = NULL FROM %1$I x, added a WHERE x.%2$I = o.%2$I AND x.id <> o.id AND a.kind = %3$L AND a.id = o.id RETURNING o.full_name_en AS name, x.%2$I::text AS code', t, k || '_code', k) LOOP
      INSERT INTO note(line) VALUES (format('%s comes back without a code: %s is used by somebody else now.', r.name, r.code));
    END LOOP;
    EXECUTE format('UPDATE o_%1$I o SET legacy_id = NULL WHERE EXISTS (SELECT 1 FROM %1$I x WHERE x.legacy_id = o.legacy_id AND x.id <> o.id)', t);
  END LOOP;

  -- Details only of the people who come back; of the others, what was deleted since stays deleted.
  DELETE FROM o_documents o WHERE NOT EXISTS (SELECT 1 FROM added a WHERE a.kind = o.holder_type AND a.id = o.holder_id);
  FOREACH t IN ARRAY ARRAY['medals', 'event_people', 'programme_people', 'bank_proofs', 'person_media', 'form_submissions', 'person_tests', 'access_codes', 'scans', 'cards'] LOOP
    EXECUTE format('DELETE FROM o_%I o WHERE NOT EXISTS (SELECT 1 FROM added a WHERE a.kind = o.person_type AND a.id = o.person_id)', t);
  END LOOP;
  DELETE FROM o_form_submission_files o WHERE NOT EXISTS (SELECT 1 FROM o_form_submissions f WHERE f.id = o.submission_id);
  DELETE FROM o_official_attachments o WHERE NOT EXISTS (SELECT 1 FROM added a WHERE a.kind = 'official' AND a.id = o.official_id);
  DELETE FROM o_training_alerts o WHERE NOT EXISTS (SELECT 1 FROM added a WHERE a.kind = 'athlete' AND a.id = o.athlete_id);
  UPDATE o_scans SET department_id = target WHERE department_id = org.id;
  IF EXISTS (SELECT 1 FROM o_departments) THEN
    UPDATE o_list_submissions SET department_id = target; UPDATE o_list_extensions SET department_id = target;
  ELSE
    DELETE FROM o_list_submissions; DELETE FROM o_list_extensions;
  END IF;

  FOREACH t IN ARRAY 'departments'::text || people || children LOOP
    EXECUTE format('SELECT cols FROM c_%I', t) INTO cols;
    CONTINUE WHEN cols = '';
    -- Links to something that is gone (an account, a sport, a team): emptied, or the row is left out if it needs it.
    FOR r IN SELECT a.attname AS col, c.confrelid::regclass::text AS parent, a.attnotnull AS needed FROM pg_constraint c
               JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
               JOIN pg_attribute f ON f.attrelid = c.confrelid AND f.attnum = c.confkey[1] AND f.attname = 'id'
              WHERE c.contype = 'f' AND c.conrelid = ('public.' || t)::regclass AND cardinality(c.conkey) = 1 LOOP
      EXECUTE format(CASE WHEN r.needed THEN 'DELETE FROM o_%1$I o WHERE NOT EXISTS (SELECT 1 FROM %3$s p WHERE p.id = o.%2$I)'
                          ELSE 'UPDATE o_%1$I o SET %2$I = NULL WHERE %2$I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM %3$s p WHERE p.id = o.%2$I)' END, t, r.col, r.parent);
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 AND r.needed THEN INSERT INTO note(line) VALUES (format('%s rows of "%s" are left out: what they belonged to is gone.', n, t)); END IF;
    END LOOP;
    IF t = ANY (people) THEN -- of those still there, only the ones without an organization are linked again
      EXECUTE format('UPDATE %1$I x SET department_id = %2$s FROM o_%1$I o WHERE x.id = o.id AND x.department_id IS NULL', t, target);
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 THEN INSERT INTO note(line) VALUES (format('%s %s without an organization are put back in it.', n, t)); END IF;
    END IF;
    EXECUTE format('SELECT count(*) FROM o_%1$I', t) INTO n;
    IF t = ANY (people) THEN EXECUTE format('DELETE FROM o_%1$I o WHERE EXISTS (SELECT 1 FROM %1$I x WHERE x.id = o.id)', t); EXECUTE format('SELECT count(*) FROM o_%1$I', t) INTO n; END IF;
    EXECUTE format('INSERT INTO %1$I(%2$s) SELECT %2$s FROM o_%1$I ON CONFLICT DO NOTHING', t, cols);
    DECLARE done int; BEGIN
      GET DIAGNOSTICS done = ROW_COUNT;
      IF done > 0 AND t <> 'departments' THEN INSERT INTO note(line) VALUES (format('+ %s: %s', replace(t, '_', ' '), done)); END IF;
      IF done < n THEN INSERT INTO note(line) VALUES (format('%s rows of "%s" are left out: their number is in use by now.', n - done, t)); END IF;
    END;
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = ('public.' || t)::regclass AND attname = 'id') THEN
      EXECUTE format('SELECT setval(pg_get_serial_sequence(%1$L, ''id''), greatest((SELECT max(id) FROM %2$I), (SELECT last_value FROM %3$s)))',
        'public.' || t, t, pg_get_serial_sequence('public.' || t, 'id')) USING t;
    END IF;
    FOR r IN SELECT attname FROM pg_attribute WHERE attrelid = ('public.' || t)::regclass AND attname IN ('photo_key', 'file_key', 'thumb_key') LOOP
      EXECUTE format('INSERT INTO keys SELECT %1$I FROM o_%2$I WHERE %1$I IS NOT NULL', r.attname, t);
    END LOOP;
  END LOOP;

  -- The organization's accounts that lost it (never the closed test accounts).
  FOR r IN UPDATE users u SET department_id = target FROM o_users o WHERE u.id = o.id AND u.created_at = o.created_at AND u.department_id IS NULL
             AND u.username NOT LIKE '%-removed-%' RETURNING u.username AS name LOOP
    INSERT INTO note(line) VALUES (format('The account %s belongs to it again.', r.name));
  END LOOP;
  FOR r IN SELECT username AS name FROM o_users o WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = o.id) LOOP
    INSERT INTO note(line) VALUES (format('The account %s was deleted; make it again under Users if it is needed.', r.name));
  END LOOP;
END $$;
SELECT '  ' || initcap(a.kind) || ': ' || p.km || ' / ' || p.en || coalesce('  (' || p.code || ')', '') FROM added a JOIN (
  SELECT 'athlete' AS kind, id, full_name_km AS km, full_name_en AS en, athlete_code::text AS code FROM athletes
  UNION ALL SELECT 'coach', id, full_name_km, full_name_en, coach_code::text FROM coaches UNION ALL SELECT 'official', id, full_name_km, full_name_en, official_code::text FROM officials) p USING (kind, id) ORDER BY a.kind, p.en;
SELECT '  ' || line FROM note ORDER BY n;
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM note) THEN '  Nothing is missing: everything of this organization in the backup is still in the system.' END WHERE NOT EXISTS (SELECT 1 FROM note);
SQL
  echo "\\copy keys TO '$WORK/keys'" >> "$SQL"
  if [ "$MODE" = yes ]; then echo 'COMMIT;' >> "$SQL"; else echo 'ROLLBACK;' >> "$SQL"; fi
  l -f "$SQL" > "$WORK/out" 2> "$WORK/err" || { sed -n 's/^.*ERROR: */Stopped: /p' "$WORK/err" >&2; exit 1; }
  grep -v '^$' "$WORK/out" || true
  ;;

files)
  STAMP=$2; checkstamp "$STAMP"
  rm -rf "$WORK/x"; mkdir -p "$WORK/x"
  sort -u "$WORK/keys" | while read -r k; do [ -e "$STORAGE/$k" ] || echo "storage/$k"; done > "$WORK/want"
  if [ -s "$WORK/want" ] && [ -f "$BACKUPS/nstc-files-$STAMP.tar.gz.enc" ]; then
    decrypt "$BACKUPS/nstc-files-$STAMP.tar.gz.enc" | tar -C "$WORK/x" -xzf - -T "$WORK/want" 2>/dev/null || true # a file missing from the backup too is counted afterwards
  fi
  mkdir -p "$WORK/x/storage"; tar -C "$WORK/x" -cf - storage; rm -rf "$WORK/x"
  ;;

missing) sort -u "$WORK/keys" | while read -r k; do [ -e "$STORAGE/$k" ] || echo x; done | wc -l ;;
cleanup) psql -X -q -d postgres -c "DROP DATABASE IF EXISTS $TMPDB" 2>/dev/null || true; rm -rf "$WORK" ;;
*) fail "Use deploy/restore-org.sh." ;;
esac
