#!/usr/bin/env bash
# PILOT / TEST SERVER ONLY: adds a made-up Kun Khmer federation (KK-TEST) with 10 fully filled-in athletes, a System
# Administrator account (admin.test) and the federation's representative account (kunkhmer.rep). Each account gets a
# random password, printed once. Everything is invented and marked TEST DATA. Never run it on the live server.
# Usage (from the repository folder):
#   sudo ./deploy/pilot-test-data.sh            add it
#   sudo ./deploy/pilot-test-data.sh --reset    remove the earlier copy and add it again (new passwords)
#   sudo ./deploy/pilot-test-data.sh --org KKF           add ten other invented athletes to your own organization KKF
#   sudo ./deploy/pilot-test-data.sh --org KKF --remove  take only those ten away again
#   sudo ./deploy/pilot-test-data.sh --remove   remove it: the organization, its athletes and files; both accounts closed
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
case "${1-}" in ""|--reset|--remove|--org) ;; *) echo "Unknown option: $1 (use --reset, --remove or --org SHORTNAME)" >&2; exit 2 ;; esac
if [ "${1-}" = "--org" ]; then
  [[ "${2-}" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "Give the organization's short name: --org KKF" >&2; exit 2; }
  case "${3-}" in ""|--remove) ;; *) echo "Unknown option: $3" >&2; exit 2 ;; esac
fi

if [ "${1-}" = "--org" ] && [ "${3-}" = "--remove" ]; then
  echo "This removes the ten invented athletes that were added to $2 with this script. $2 and everybody else in it stay."
elif [ "${1-}" = "--org" ]; then
  echo "This adds 10 invented athletes, with every tab filled in, to the organization $2. Nobody who is there now is changed."
  echo "Their pictures and scans say TEST DATA. Use it on the pilot / test server only."
elif [ "${1-}" = "--remove" ]; then
  echo "This removes the test organization KK-TEST, its athletes and their files, and closes admin.test and kunkhmer.rep."
else
  echo "This adds TEST DATA to this server: the organization \"សហព័ន្ធគុនខ្មែរ (សាកល្បង)\" (KK-TEST), 10 invented athletes,"
  echo "and the accounts admin.test (System Administrator) and kunkhmer.rep (Organization Representative)."
  echo "Use it on the pilot / test server only, never on the live server with real data."
fi
read -r -p "Type yes to go on: " OK
[ "$OK" = "yes" ] || { echo "Nothing changed."; exit 1; }

# The script file is mounted in, so this works with the image already built. It runs as the app (same database account
# and file storage as the website), without restarting anything.
docker compose -f "$REPO/docker-compose.yml" run --rm --no-deps -T -e ALLOW_TEST_DATA=yes \
  -v "$REPO/backend/scripts/sample-kunkhmer.js:/app/backend/scripts/sample-kunkhmer.js:ro" \
  app node scripts/sample-kunkhmer.js "$@"
