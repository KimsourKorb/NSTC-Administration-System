#!/usr/bin/env bash
# PILOT / TEST SERVER ONLY: shares this server on the internet through a Cloudflare quick tunnel, so pilot users can
# open it from their own computers and phones at a temporary https://….trycloudflare.com address. No Cloudflare
# account, domain or open port is needed. Use test data only: never real personal data on a pilot server.
#
# Run from the repository folder, after ./deploy/install.sh:
#
#   sudo ./deploy/pilot-tunnel.sh          install cloudflared (first time), start sharing, print the address
#   sudo ./deploy/pilot-tunnel.sh link     print the current address
#   sudo ./deploy/pilot-tunnel.sh status   is it running, and since when
#   sudo ./deploy/pilot-tunnel.sh stop     stop sharing (also after a restart of the server)
#
# It runs as the system service "nstc-tunnel": it starts again by itself after a crash or a restart of the server.
# The address changes each time the tunnel starts (after a restart of the server or of the tunnel): run "link" and
# send the new address to the pilot users. For a fixed address, use a real server and domain (docs/HOSTING_GUIDE.md).
set -euo pipefail

SERVICE=nstc-tunnel
UNIT=/etc/systemd/system/${SERVICE}.service

die() { echo "Error: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run it with sudo: sudo ./deploy/pilot-tunnel.sh ${1:-}"
command -v systemctl >/dev/null || die "this script needs systemd (Ubuntu or Debian)"

# The address of the tunnel's current run: cloudflared prints it once when it connects.
current_link() {
  local run
  run=$(systemctl show -p InvocationID --value "$SERVICE" 2>/dev/null || true)
  [ -n "$run" ] || return 0
  journalctl --no-pager -o cat "_SYSTEMD_INVOCATION_ID=$run" 2>/dev/null \
    | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -n 1 || true
}

show_link() {
  local link=$1
  echo
  echo "Pilot address:  $link"
  echo
  echo "Send it to the pilot users. They sign in with the accounts you create under Users."
  echo "It changes when the tunnel or the server restarts: run 'sudo ./deploy/pilot-tunnel.sh link' for the new one."
}

case "${1:-start}" in
  start)
    # The system must be running and answering on https://localhost (nginx in front of the app).
    curl -fsk -o /dev/null --max-time 10 https://localhost/api/health \
      || die "the system does not answer on https://localhost. Run ./deploy/install.sh first, or start it: docker compose up -d"

    if ! command -v cloudflared >/dev/null; then
      echo "Installing cloudflared…"
      arch=$(dpkg --print-architecture)
      tmp=$(mktemp -d)
      curl -fsSL -o "$tmp/cloudflared.deb" \
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}.deb"
      dpkg -i "$tmp/cloudflared.deb" >/dev/null
      rm -rf "$tmp"
    fi
    echo "cloudflared $(cloudflared --version 2>/dev/null | grep -o '[0-9][0-9.]*' | head -n 1)"

    # --no-tls-verify only skips the check of this server's own (self-signed) certificate between cloudflared and
    # nginx on this machine; visitors still get a real HTTPS connection from Cloudflare.
    cat > "$UNIT" <<EOF
[Unit]
Description=NSTC pilot: share this server through a Cloudflare quick tunnel (temporary address)
After=network-online.target docker.service
Wants=network-online.target

[Service]
ExecStart=$(command -v cloudflared) tunnel --no-autoupdate --url https://localhost --no-tls-verify
Restart=always
RestartSec=10
DynamicUser=yes
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable "$SERVICE" >/dev/null 2>&1
    systemctl restart "$SERVICE"

    echo "Starting the tunnel (up to a minute)…"
    for _ in $(seq 1 60); do
      link=$(current_link)
      if [ -n "$link" ]; then show_link "$link"; exit 0; fi
      sleep 1
    done
    die "no address yet. See what happened: journalctl -u $SERVICE -n 30 --no-pager"
    ;;
  link)
    systemctl is-active --quiet "$SERVICE" || die "the tunnel is not running. Start it: sudo ./deploy/pilot-tunnel.sh"
    link=$(current_link)
    [ -n "$link" ] || die "the tunnel is starting but has no address yet; try again in a few seconds"
    show_link "$link"
    ;;
  status)
    systemctl status "$SERVICE" --no-pager --lines=0 || true
    link=$(current_link); [ -z "$link" ] || echo "Address: $link"
    ;;
  stop)
    systemctl disable --now "$SERVICE" >/dev/null 2>&1 || true
    echo "Stopped: the pilot address no longer works. Start again with: sudo ./deploy/pilot-tunnel.sh"
    ;;
  *)
    die "unknown command '$1'. Use: start, link, status or stop"
    ;;
esac
