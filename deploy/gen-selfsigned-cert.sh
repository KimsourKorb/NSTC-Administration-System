#!/bin/sh
# STAGING ONLY: creates a self-signed certificate in deploy/certs. Use a real certificate in production.
set -eu
DIR=$(dirname "$0")/certs
HOST=${1:-localhost}
# An IP address (a test server without a domain) needs an IP entry in the certificate, a name a DNS entry.
case "$HOST" in *[!0-9.]*) SAN="DNS:$HOST" ;; *) SAN="IP:$HOST" ;; esac
mkdir -p "$DIR"
openssl req -x509 -nodes -newkey rsa:2048 -days 365 -subj "/CN=$HOST" -addext "subjectAltName=$SAN" \
  -keyout "$DIR/privkey.pem" -out "$DIR/fullchain.pem"
chmod 600 "$DIR/privkey.pem"
echo "Self-signed certificate for $HOST written to $DIR"
