# Deployment

The production stack is defined in `docker-compose.yml`:

| Service | Image | Role |
| --- | --- | --- |
| `db` | `postgres:16-alpine` | Database. On first start, `deploy/db-init/` creates the least-privilege runtime role `nstc_app`. |
| `migrate` | `nstc-admin` | Runs migrations and seeds reference data (permissions and the 7 default roles) as the schema owner, then exits. It never deletes data. |
| `app` | `nstc-admin` | API and web UI on port 4000, running as `nstc_app`. That role cannot run DDL and cannot `UPDATE`, `DELETE` or `TRUNCATE` the audit log. |
| `nginx` | `nginx:1.27-alpine` | HTTPS termination, HTTP→HTTPS redirect, HSTS, edge rate limits. |
| `backup` | `postgres:16-alpine` | Encrypted nightly dumps of the database and private file storage, with retention. |

**Quick install.** On a fresh Ubuntu 24.04 server, `sudo ./deploy/install.sh` does sections 1 to 4 in one go (Docker, firewall, `.env` with generated secrets, Let's Encrypt certificate with automatic renewal, start, first Super Administrator). `docs/HOSTING_GUIDE.md` explains every step in plain language, from choosing a server to entering the data. The sections below describe the same steps by hand.

## 1. Prepare the server

Requirements: a Linux host with Docker Engine 24+ and the Compose plugin, 2 vCPU, 4 GB RAM, and 40 GB of disk (more if many scanned documents are uploaded). Open ports 80 and 443 only.

```bash
git clone <repository> nstc && cd nstc
```

```bash
cp .env.example .env
```

Fill in every value in `.env`. Generate secrets with:

```bash
openssl rand -hex 32
```

- `DATA_ENCRYPTION_KEY` encrypts MFA secrets and sensitive settings. Store a copy offline. If it is lost, every user must re-enrol MFA.
- `BACKUP_PASSPHRASE` encrypts backups. Store it separately from the backups. Without it, backups cannot be restored.

## 2. TLS certificate

Put the certificate chain and private key in `deploy/certs/fullchain.pem` and `deploy/certs/privkey.pem`. Use the certificate issued for the government domain, or Let's Encrypt.

For a staging server only, you can generate a self-signed certificate:

```bash
./deploy/gen-selfsigned-cert.sh admin.nstc.example
```

## 3. Start

```bash
docker compose build
```

```bash
docker compose up -d
```

```bash
docker compose ps
```

Wait until `app` is `healthy` and `migrate` shows `Exited (0)`.

## 4. Create the first Super Administrator

No default account exists. Create one from the server console:

```bash
docker compose run --rm -e SUPERADMIN_USERNAME=it.admin -e SUPERADMIN_EMAIL=it@nstc.gov.kh -e SUPERADMIN_NAME_EN="IT Administrator" -e SUPERADMIN_NAME_KM="អ្នកគ្រប់គ្រងព័ត៌មានវិទ្យា" -e SUPERADMIN_PASSWORD='<a strong password>' migrate node src/db/create-superadmin.js
```

At first sign-in the administrator must enrol an authenticator app. MFA is always enforced in production for roles marked "Require two-step verification" (the Super Administrator and System Administrator roles by default).

If the only Super Administrator forgets the password or loses the authenticator phone, recover the account from the console with `sudo ./deploy/reset-password.sh` (add `--mfa` to remove two-step verification as well). The reset is recorded in the audit log.

Then, in the web UI:
1. Open **System settings** and review the institution names, password policy, session limits and SMTP.
2. Add the sports under **System settings → Sports**.
3. Create the organizations (**Organization**), or let **Import data** create them from the people file.
4. Create users, or import them from Excel (**Users → Import Excel**).

The full launch sequence, with tests to run before opening the system to everyone, is in `docs/GO_LIVE_CHECKLIST.md`.

## 5. Upgrades

Production servers run a **release** (a fixed, tested version such as `v1.0.0`; see `CHANGELOG.md` and the repository's Releases page). To move to a newer release, make a backup, then:

```bash
git fetch --tags
```

```bash
git checkout v1.0.0
```

(with the new version's number), then:

```bash
docker compose build
```

```bash
docker compose up -d
```

`migrate` applies only new migration files, in order and inside transactions. It never drops data. Take a manual backup first (next section).

## 6. Backups and restore

The `backup` service runs at `BACKUP_CRON` (default 02:15 Phnom Penh time), and once each time it starts. It writes to the `backups` volume:

- `nstc-<timestamp>.dump.enc`: the database (`pg_dump` custom format, AES-256-CBC with PBKDF2, 200,000 iterations).
- `nstc-files-<timestamp>.tar.gz.enc`: uploaded documents and photos.

Files older than the retention period are deleted. Retention, and whether backups run at all, are set under **System settings → Backups**.

Run a backup now:

```bash
docker compose exec backup sh /backup/backup.sh
```

Copy backups off the server daily. A backup on the same disk as the database does not protect against disk loss. `deploy/backup-offsite.sh` does it, to another machine over SSH or to a mounted disk (NAS, USB):

```bash
sudo ./deploy/backup-offsite.sh --install-cron backup@nas.example.gov.kh:/srv/nstc-backups
```

That copies now and then every day at 03:15, after the nightly backup (log: `/var/log/nstc-offsite.log`). Copies older than 90 days are removed from the target (`OFFSITE_KEEP_DAYS`). It exits with an error when the newest backup is more than 26 hours old, so a missed night shows in the log. For SSH, create the key once with `sudo ssh-keygen -t ed25519 -f /root/.ssh/nstc_offsite -N ''` and add `/root/.ssh/nstc_offsite.pub` to the target account's `~/.ssh/authorized_keys`. The files stay encrypted on the target; keep `BACKUP_PASSPHRASE` somewhere else.

### Bring back one organization

When an organization or some of its people were deleted by mistake, there is no need to restore everything:

```bash
sudo ./deploy/restore-org.sh KKF
```

`KKF` is the organization's short name. The script lists the backups that have it and how many of its people are missing now, asks which backup to use, shows what would come back, and adds it after you type `yes` (it makes a new backup first). Records that still exist are not changed, even when they differ from the backup, and nothing is deleted. The website keeps running. Athletes from `pilot-test-data.sh` are left out unless you add `--with-test`. Accounts that were deleted are named, not restored.

### Restore everything into a new database

```bash
docker compose stop app
```

```bash
docker compose exec -T backup sh -c 'openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in /backups/nstc-YYYYMMDD-HHMMSS.dump.enc | pg_restore --clean --if-exists --no-owner -d nstc'
```

```bash
docker compose exec -T backup sh -c 'openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in /backups/nstc-files-YYYYMMDD-HHMMSS.tar.gz.enc | tar -C /data -xzf -'
```

The second command needs the `storage` volume mounted read-write. Temporarily change `:ro` to `:rw` for `storage` on the backup service in `docker-compose.yml`, then:

```bash
docker compose run --rm migrate
```

```bash
docker compose start app
```

Check that the newest backup can be restored with `sudo ./deploy/restore-check.sh` (add `--new` to make a backup first): it restores into a temporary database, compares it with the live data and removes it again, without touching the live system. Do this at least once a quarter, and test a full restore on a staging server once a year. The restore procedure was verified during development (database and files round trip, and a wrong passphrase is rejected).

## 7. Monitoring and health

- `GET /api/health`: liveness.
- `GET /api/health/ready`: readiness, including the database. Used by the container `HEALTHCHECK`.
- Logs: JSON on stdout (pino). Read them with `docker compose logs -f app`, or ship them to your log platform. Cookies and CSRF headers are redacted.
- Watch for: repeated `auth.lockout` and `access.denied` audit entries, 5xx responses, disk usage of the `pgdata`, `storage` and `backups` volumes, and backup log lines (`backup ok` once a day).
- **Audit log → Verify integrity** recomputes the hash chain. Run it after any incident.

## 8. Capacity

Measured during development with the API on 2 processor cores and PostgreSQL 16, on a database of 40 organizations, 2,500 athletes and 400 coaches with phone-size photos, the official forms and the card artwork (`scripts/loadtest-setup.js`).

**500 staff working at the same time.** Each person pauses 5–20 seconds between actions (lists, dashboard, search, person pages, form PDFs, picture uploads, Excel and PDF reports). Meanwhile 2 administrators print an organization's 60 ID cards, front and back, every 20–40 seconds. That is about 39 actions per second, far busier than a normal day for 500 accounts:

| Action | p50 (`WEB_CONCURRENCY=1`) | p95 (1) | p50 (`WEB_CONCURRENCY=2`) | p95 (2) |
| --- | --- | --- | --- | --- |
| List page (list, filters, notifications) | 36 ms | 278 ms | 30 ms | 263 ms |
| Search all people | 58 ms | 318 ms | 42 ms | 235 ms |
| Dashboard | 70 ms | 389 ms | 49 ms | 287 ms |
| Person page (record, pictures, medals, history, photo) | 75 ms | 1.2 s | 38 ms | 1.1 s |
| Filled-in form PDF | 192 ms | 1.6 s | 141 ms | 1.4 s |
| Picture upload | 177 ms | 1.8 s | 101 ms | 1.7 s |
| Excel download | 0.9 s | 3.0 s | 0.5 s | 2.2 s |
| 60 ID cards, front and back | 3.5 s | 5.1 s | 3.0 s | 6.1 s |

No request failed. On its own, a list takes 5–30 ms, a form PDF about 50 ms, an Excel file 0.2–0.3 s and 60 card fronts 1.2 s. Card printing does not hold up other people: while 60 cards are made, other requests wait at most about 0.1 s, because the picture work runs in the background.

**Ceiling.** With 100 sessions loading lists and dashboards with no pause at all, one process answers about 400 requests per second (p95 312 ms).

**Recommendations.**

- Set `WEB_CONCURRENCY` to the number of processor cores (2 on the recommended server). Node.js runs JavaScript on one core per process, and the busiest part of the test was that one core.
- An office shares one internet address, so the limits that matter count per person: sign-in attempts per account, and requests per signed-in session. The per-address limits (failed sign-ins, and a flood guard in the API and in nginx) are set high enough for 500 people behind one address. See the rate-limit variables below.

Re-run the test on the production hardware before go-live. The simplest way is `sudo ./deploy/loadtest-staging.sh` on the server: it starts a temporary copy of the system with its own empty database and storage, fills it, runs 500 users and removes everything again (see `docs/HOSTING_GUIDE.md`, step 5c). By hand, against a staging copy (never the live database: it prints cards and uploads pictures), on an empty staging database:

```bash
cd backend
```

```bash
DATABASE_URL=postgres://…/nstc_staging STORAGE_DIR=/tmp/nstc-staging-storage MFA_ENFORCED=false LT_FORMS="contracts.pdf,records.pdf" LT_CARD_FRONT=front.png LT_CARD_BACK=back.png node scripts/loadtest-setup.js
```

Start the staging server with `MFA_ENFORCED=false` and `LOGIN_RATE_LIMIT=1000` (500 test sessions sign in with one account from one address), then:

```bash
BASE_URL=https://staging.example LT_USER=loadtest LT_PASSWORD='Load-Test#Kampuchea-2026' USERS=500 DURATION=180 node scripts/loadtest.js
```

`MODE=throughput CONCURRENCY=100` measures the ceiling instead. The test exits with an error when more than 0.5 % of actions fail or a page action's p95 is above `MAX_P95_MS` (3000). To scale further, add cores and raise `WEB_CONCURRENCY`, or run more `app` replicas behind nginx (sessions are stored in PostgreSQL, so any process can serve any user), keeping `WEB_CONCURRENCY × DB_POOL_MAX` per replica within PostgreSQL's `max_connections` (100).

## Configuration reference (environment)

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | — | Runtime connection (the `nstc_app` role). |
| `DATA_ENCRYPTION_KEY` | — (required) | 32-byte hex or base64 key for MFA secrets and sensitive settings. |
| `PORT` | 4000 | API port. |
| `COOKIE_SECURE` | `true` in production | `Secure` cookies with the `__Host-` prefix. |
| `TRUST_PROXY` | `1` in production | Number of proxies in front (for client IPs in the audit log and rate limits). |
| `WEB_CONCURRENCY` | 1 | API processes; set it to the number of processor cores. A stopped process is restarted automatically. |
| `DB_POOL_MAX` | 20 | Connection pool size per process. |
| `STORAGE_DIR` | `/data/storage` | Private files: documents and photos. Never served directly. |
| `MIGRATE_ON_START` | `true` | `false` in compose, where `migrate` runs as a separate step. |
| `LOGIN_RATE_LIMIT` | 20 per 15 min | Sign-in attempts per address and account (colleagues behind one address do not share it). |
| `LOGIN_IP_RATE_LIMIT` | 100 per 15 min | Failed sign-in attempts per address, across all accounts. |
| `API_RATE_LIMIT` | 1200 per min | API requests per signed-in session (counted in each process). |
| `API_IP_RATE_LIMIT` | 20000 per min | Flood guard: all API requests per address. nginx adds its own (200 per second per address). |
| `BACKUP_CRON`, `BACKUP_PASSPHRASE`, `BACKUP_RETENTION_DAYS` | | Backup service. Retention is overridden by System settings. |
| `LOG_LEVEL` | `info` | pino log level. |
