# Go-live checklist

Tick each item in order. `docs/HOSTING_GUIDE.md` walks through sections A–E in plain language; commands and details are in `docs/DEPLOYMENT.md` (section numbers in brackets). `sudo ./deploy/install.sh` does most of section B by itself. Keep a printed copy with the dates and names of who did each step.

## A. Decisions (before anything is installed)

- [ ] **Who runs the system.** Name the Super Administrators (1–2 people) and the System Administrators. At least two people must be able to restore a backup. Write the names here: Super Administrators ______________________ · System Administrators ______________________
- [ ] **Server.** A Linux host with 2 processor cores, 4 GB memory and 40 GB disk (more if many scans are uploaded), Docker Engine 24+ with the Compose plugin. Ports 80 and 443 open, everything else closed. [1]
- [ ] **Address.** The domain name, for example `admin.nstc.gov.kh`, pointing to the server.
- [ ] **Off-server backup storage.** A separate disk, NAS or cloud storage where backups are copied every day. A backup on the same disk as the database does not protect against losing that disk. [6]
- [ ] **Launch date**, chosen away from a competition or registration deadline, with a quiet week after it for fixes.
- [ ] **Rules confirmed by the Centre** (done, December 2026): University Games 18–27 years on 31 December 2028; development team 12–17 years on 1 January of the season; printable forms follow the member's level (senior → national team, development → development team) for every role, both teams while no level is set. Change them in the system if the official rules change.
- [ ] **Pilot finished**: 3 weeks with 1–2 federations and test data, every serious problem fixed ([`PILOT_PLAN.km.md`](PILOT_PLAN.km.md)).
- [ ] **Independent security test** of a test copy done and its findings fixed and retested ([`PENTEST_BRIEF.md`](PENTEST_BRIEF.md)).

## B. Server setup

- [ ] Merge the green Dependabot pull requests, and confirm the CI on the branch to deploy is green: backend tests, frontend build, Docker image, package security check.
- [ ] Clone the repository on the server and copy `.env.example` to `.env`. [1]
- [ ] Generate every secret with `openssl rand -hex 32` and fill in `.env`: `DB_OWNER_PASSWORD`, `DB_APP_PASSWORD`, `DATA_ENCRYPTION_KEY`, `BACKUP_PASSPHRASE`. Set `WEB_CONCURRENCY` to the number of processor cores (2). [1, 8]
- [ ] **Store `DATA_ENCRYPTION_KEY` and `BACKUP_PASSPHRASE` offline**, for example printed in a sealed envelope in the director's safe, and in a password manager. Without the passphrase, backups cannot be restored. Without the key, every administrator must set up two-step verification again.
- [ ] Install the HTTPS certificate in `deploy/certs/` (government certificate or Let's Encrypt). Note its expiry date in the calendar, and set up automatic renewal if it is Let's Encrypt. [2]
- [ ] `docker compose build` and `docker compose up -d`. Wait until `app` is `healthy` and `migrate` shows `Exited (0)`. [3]
- [ ] Open `https://<domain>/api/health/ready`: it answers `{"status":"ready"}`. Open `http://<domain>`: it redirects to `https://`.
- [ ] Create the first Super Administrator from the server console, sign in, change the password and set up two-step verification. [4]

## C. Configuration (in the web interface)

- [ ] **System settings**: institution names in Khmer and English, logo, password policy, session time-out (default 30 minutes), notifications, SMTP if e-mail is used, backups on.
- [ ] **System settings → Sports**: the sports list.
- [ ] **Organization**: the federations and associations (or let **System settings → Import data** create them).
- [ ] **Forms**: upload the official contract and individual-record PDFs for the national team and the development team. Run **Check layout** on each, print one real member's form and compare it with the paper original. Set the training period printed on contracts.
- [ ] **ID cards**: create this year's card design (front and back artwork), print a **test sheet** on plain paper, then one card on PVC on the Epson L3250 with **Flip horizontally**. Check the position of the photo and every line before printing a whole organization.
- [ ] **Check-in (QR)**: set the meal hours in **System settings → Check-in**. Print the fronts for one team, check that each code scans from the printed card, and run a one-week pilot at one cafeteria before the whole Centre. Create one **Check-in staff** account per scanning point (desk phone or tablet).
- [ ] **Users**: create the System Administrators, then one Organization Representative account per organization. Give each person their first password in person or by phone (never in a group chat). They change it at first sign-in.

## D. Real data

- [ ] Export the people list from the previous system (Excel or CSV).
- [ ] **System settings → Import data**: check the file, read every warning and error, create missing organizations and sports if wanted, then import. Download the report (CSV), fix the rows with errors and import that file again.
- [ ] Spot-check 10 imported people against the old system: names in Khmer and English, date of birth, organization, sport.
- [ ] Organizations add photos, passports and licences, or the NSTC team does it for them.

## E. Tests on the real server (before opening to everyone)

- [ ] **Backup.** Run a backup now, then set up the daily off-server copy: `sudo ./deploy/backup-offsite.sh --install-cron <target>` ends with `copied to …`. [6]
- [ ] **Restore.** `sudo ./deploy/restore-check.sh --new` ends with PASSED. [6]
- [ ] **Load test**: `sudo ./deploy/loadtest-staging.sh` (a temporary copy; the live data is not touched) ends with PASSED: every page action under 3 seconds and no request failed. [8]
- [ ] **Roles.** Sign in once with each role (Super Administrator, System Administrator, Organization Representative, Inspector, Check-in staff) and check that each one sees only its own menus, and that a representative sees only its own organization's people.
- [ ] **Two-step verification recovery.** Each administrator stores their recovery codes offline (printed, or in a password manager). Sign in once with a recovery code, then reset one administrator's two-step verification (**Users → Reset MFA**) and set it up again, so the team knows both procedures before a phone is lost.
- [ ] **System settings → Audit log → Verify integrity** shows no tampering.
- [ ] **Recommended:** a short independent check of the live address too (TLS, headers, sign-in), after the full test of the test copy (section A).

## F. Launch day

- [ ] Take a manual backup and copy it off the server.
- [ ] Send each organization its account, the address of the system and the Khmer user guide (`docs/USER_GUIDE.km.pdf`, printable).
- [ ] Hold a short training session (in person or video call): sign in, add a person, crop a photo, print a contract, upload the signed form.
- [ ] Give organizations one contact (phone or Telegram) for problems, and agree who in NSTC answers it.
- [ ] Keep the old system read-only for at least one month, in case something needs to be checked.

## G. First week

- [ ] Every morning: check that the night's backup ran (`backup ok` in `docker compose logs backup`) and was copied off the server (`tail /var/log/nstc-offsite.log` shows `copied to …`, no `ERROR`).
- [ ] Every morning: approve or reject pending records, documents, medals and submitted forms, so organizations are not left waiting.
- [ ] Watch disk space of the server (`df -h`) and the `storage` and `backups` volumes.
- [ ] Look through the audit log for repeated failed sign-ins (`auth.login` failures, lockouts) and access-denied entries.
- [ ] Collect problems and questions from organizations; add answers to the user guide.

## H. Ongoing

| When | What |
| --- | --- |
| Daily | Backup ran and was copied off the server. Pending approvals handled. |
| Weekly | Disk space. Review CI results of the weekly Dependabot pull requests and merge the green ones (minor and patch updates). |
| Monthly | Review user accounts: suspend people who left, check that each organization's representative is still the right person. |
| Quarterly | `sudo ./deploy/restore-check.sh` ends with PASSED [6]; once a year, check the **off-server copy** instead: copy its two newest files back into the server's `backups` volume (`docker volume inspect` shows the folder), then run it. Run **System settings → Audit log → Verify integrity**. |
| Yearly | New card design and card dates. Check the official forms are current and the contract training period. Renew the HTTPS certificate if it is not automatic. |
| Before each upgrade | Read the release notes (`CHANGELOG.md`). Manual backup, then `git fetch --tags`, `git checkout v<new version>`, `docker compose build`, `docker compose up -d` [5]. |
