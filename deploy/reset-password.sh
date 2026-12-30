#!/usr/bin/env bash
# Sets a new password for an account from the server console (for example the only Super Administrator forgot it),
# unlocks it and signs out its sessions. Recorded in the audit log.
# Usage (from the repository folder):  sudo ./deploy/reset-password.sh            new password
#                                       sudo ./deploy/reset-password.sh --mfa      also remove two-step verification
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
MFA=false; [ "${1-}" = "--mfa" ] && MFA=true

read -r -p "Sign-in name or e-mail of the account: " RESET_LOGIN
echo "New password: at least 12 characters with upper and lower case letters, a digit and a symbol."
while :; do
  read -r -s -p "New password: " P1; echo
  read -r -s -p "New password again: " P2; echo
  [ "$P1" = "$P2" ] && break
  echo "The two passwords differ; try again."
done
export RESET_LOGIN RESET_PASSWORD="$P1" RESET_MFA="$MFA"
unset P1 P2
# The script file is mounted in, so this also works with an image built before it existed.
docker compose -f "$REPO/docker-compose.yml" run --rm -T -e RESET_LOGIN -e RESET_PASSWORD -e RESET_MFA \
  -v "$REPO/backend/src/db/reset-password.js:/app/backend/src/db/reset-password.js:ro" \
  migrate node src/db/reset-password.js
