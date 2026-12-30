#!/usr/bin/env bash
# Measures THIS server with 500 staff working at once, on a temporary copy of the system (its own empty database and
# storage), so the live data is never touched. Everything it creates is removed at the end.
# Run it before opening the system to users, or at night: it uses the server's full power for about 5 minutes.
#
# Usage (from the repository folder, after deploy/install.sh):
#   sudo ./deploy/loadtest-staging.sh
#   sudo LT_FORMS="/root/contracts.pdf,/root/records.pdf" LT_CARD_FRONT=/root/front.png LT_CARD_BACK=/root/back.png ./deploy/loadtest-staging.sh
# Optional: USERS (500), DURATION seconds (180). The official forms and card artwork make the test more realistic;
# without them, forms are skipped and plain artwork is used.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
cd "$REPO"
VERSION=$(grep -E '^APP_VERSION=' .env 2>/dev/null | cut -d= -f2); IMAGE="nstc-admin:${VERSION:-latest}"
docker image inspect "$IMAGE" >/dev/null 2>&1 || { echo "Image $IMAGE not found: run deploy/install.sh (or docker compose build) first."; exit 1; }

NET=nstc-loadtest; DB=nstc-loadtest-db; APP=nstc-loadtest-app; VOL=nstc-loadtest-storage
CORES=$(nproc); WORKERS=$(( CORES > 4 ? 4 : CORES ))
remove_test_containers() {
  docker rm -f "$APP" "$DB" >/dev/null 2>&1 || true
  docker volume rm "$VOL" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
remove_test_containers # leftovers of an interrupted earlier run
INPUT=$(mktemp -d)
trap 'remove_test_containers; rm -rf "$INPUT"' EXIT

# Files to bring into the test (official forms, card artwork): copied to a temporary folder that the app's
# unprivileged user can read (files in /root usually are not), mounted read-only under /input.
chmod 755 "$INPUT"
MOUNTS=(-v "$INPUT:/input:ro"); FORMS_IN=(); n=0
IFS=',' read -r -a FORM_LIST <<< "${LT_FORMS-}"
for f in "${FORM_LIST[@]}"; do
  [ -n "$f" ] || continue
  [ -f "$f" ] || { echo "Not found: $f"; exit 1; }
  n=$((n+1)); install -m 644 "$f" "$INPUT/form$n.pdf"; FORMS_IN+=("/input/form$n.pdf")
done
FORMS_ENV=$(IFS=','; echo "${FORMS_IN[*]-}")
for side in FRONT BACK; do
  var="LT_CARD_$side"
  if [ -n "${!var-}" ]; then
    [ -f "${!var}" ] || { echo "Not found: ${!var}"; exit 1; }
    install -m 644 "${!var}" "$INPUT/card-${side,,}.png"
    declare "CARD_$side=/input/card-${side,,}.png"
  fi
done

ENVS=(-e NODE_ENV=staging -e "DATABASE_URL=postgres://loadtest:loadtest@$DB:5432/nstc_load" -e MFA_ENFORCED=false
      -e LOGIN_RATE_LIMIT=100000 -e LOG_LEVEL=warn -e "WEB_CONCURRENCY=$WORKERS" -e STORAGE_DIR=/data/storage)
RUN=(docker run --rm --network "$NET" -v "$VOL:/data/storage" -v "$REPO/backend/scripts:/app/backend/scripts:ro" "${ENVS[@]}")

echo "== Temporary database and storage"
docker network create "$NET" >/dev/null
docker volume create "$VOL" >/dev/null
docker run -d --name "$DB" --network "$NET" -e POSTGRES_USER=loadtest -e POSTGRES_PASSWORD=loadtest -e POSTGRES_DB=nstc_load \
  postgres:16-alpine >/dev/null
for i in $(seq 1 30); do docker exec "$DB" pg_isready -h 127.0.0.1 -U loadtest -d nstc_load >/dev/null 2>&1 && break; sleep 2; done

echo "== Test data: 40 organizations, 2,500 athletes, 400 coaches with photos"
"${RUN[@]}" "${MOUNTS[@]}" -e "LT_FORMS=$FORMS_ENV" -e "LT_CARD_FRONT=${CARD_FRONT-}" -e "LT_CARD_BACK=${CARD_BACK-}" \
  "$IMAGE" node scripts/loadtest-setup.js

echo "== Temporary server ($WORKERS API processes)"
docker run -d --name "$APP" --network "$NET" -v "$VOL:/data/storage" "${ENVS[@]}" "$IMAGE" >/dev/null
for i in $(seq 1 30); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$APP" 2>/dev/null)" = healthy ] && break; sleep 3
done

echo "== ${USERS:-500} users for ${DURATION:-180} seconds"
set +e
"${RUN[@]}" -e "BASE_URL=http://$APP:4000" -e LT_USER=loadtest -e "LT_PASSWORD=Load-Test#Kampuchea-2026" \
  -e "USERS=${USERS:-500}" -e "DURATION=${DURATION:-180}" "$IMAGE" node scripts/loadtest.js
CODE=$?
set -e
echo
[ "$CODE" = 0 ] && echo "PASSED. Write the numbers in the go-live checklist." \
  || echo "NOT PASSED: see the table above (errors, or page actions slower than 3 s). Consider a bigger server."
exit "$CODE"
