# The backup service: PostgreSQL 16 client tools (pg_dump, pg_restore) plus openssl, which encrypts the backups.
# The postgres:16-alpine image does not include openssl.
# Keep the SAME major version as the database (docker-compose.yml, service db): a newer pg_dump writes settings an older
# server rejects on restore (PostgreSQL 19's backups fail on 16 with "transaction_timeout"). The CI checks this.
FROM postgres:16-alpine
RUN apk add --no-cache openssl
