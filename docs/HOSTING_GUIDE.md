# Hosting guide: from nothing to a running system

Six steps, in order. Steps 1 and 2 are purchases and requests that only NSTC can make. Steps 3 to 5 are three commands on the server. Step 6 is work in the web interface. Tick them off in `docs/GO_LIVE_CHECKLIST.md` as you go.

## Before paying: a free test run

Use test data only on a free or test server, never real athletes' personal data.

- **On your own computer (no account, no card):** install [Multipass](https://canonical.com/multipass) (Mac, Windows, Linux). Create an Ubuntu server and sign in to it:

  ```bash
  multipass launch 24.04 --name nstc --cpus 2 --memory 4G --disk 40G
  ```

  ```bash
  multipass shell nstc
  ```

  Inside it, follow steps 3 and 4 with `sudo ./deploy/install.sh --self-signed`. Give the VM's IP address as the server name (`multipass info nstc` shows it), then open `https://<that IP>` in your browser. The browser warns about the test certificate; continue anyway. Only this computer can reach it.
- **Share the test server above for a pilot (free, no account):** a Cloudflare *quick tunnel* gives the Multipass server a temporary public `https://…trycloudflare.com` address that pilot users can open from their own computers and phones. Inside the server, in the repository folder:

  ```bash
  sudo ./deploy/pilot-tunnel.sh
  ```

  The first time, it installs Cloudflare's `cloudflared`. It then starts sharing as the system service `nstc-tunnel` and prints the address to send to the pilot users. The service starts again by itself after a crash or a restart, but **the address changes each time it starts**. Show the current address, check it, or stop sharing:

  ```bash
  sudo ./deploy/pilot-tunnel.sh link
  ```

  ```bash
  sudo ./deploy/pilot-tunnel.sh status
  ```

  ```bash
  sudo ./deploy/pilot-tunnel.sh stop
  ```

  Keep the Mac (or PC) switched on, plugged in and awake during pilot hours. On a Mac: **System Settings → Battery** (or **Energy**) → *Prevent automatic sleeping when the display is off* while on the power adapter. After a restart of the computer, start the server again with `multipass start nstc`; the system and the tunnel start by themselves inside it. Then run `link` for the new address.

  Notes:
  - Visitors get a real HTTPS connection from Cloudflare. The tunnel's `--no-tls-verify` only skips the check of the server's own self-signed certificate, between cloudflared and nginx on the same machine.
  - All visitors come through the tunnel, so the system sees them as one internet address. The sign-in limits are per account and address (`docs/DEPLOYMENT.md`), so a pilot of about ten people is well within them. The activity log shows the same address for everyone.
  - Use test data only, strong passwords and two-step verification: the address is public.
  - On the computer that runs the server, open `https://<the VM's IP address>` instead of the public address (`multipass info nstc` shows it). It does not go through the internet, so it is the fastest way to test.
- **Test data for the pilot:** to try the system without typing people in, add a made-up Kun Khmer federation (`KK-TEST`, "សហព័ន្ធគុនខ្មែរ (សាកល្បង)") with 10 athletes. Every tab of every athlete is filled in: photo, details, passport, licence, medals, signed forms, test results and bank book. The 4 younger athletes go on the development team and 6 on the national team. It also adds two accounts, `admin.test` (System Administrator) and `kunkhmer.rep` (the federation's representative). Inside the server, in the repository folder:

  ```bash
  sudo ./deploy/pilot-test-data.sh
  ```

  To fill an organization of your own instead, give its short name. It gets ten other invented athletes; nobody who is there changes, and `--org KKF --remove` takes only those ten away:

  ```bash
  sudo ./deploy/pilot-test-data.sh --org KKF
  ```

  It asks you to type `yes`, then prints each account's password **once**: write them down. `admin.test` sets up two-step verification at its first sign-in. Pictures and scans say TEST DATA, and the e-mail addresses end in `example.invalid`. `--reset` removes the earlier copy and adds it again with new passwords. `--remove` deletes the organization, its athletes and their files, and closes both accounts (accounts are never deleted, so the activity log stays complete). Nothing else is touched. Never run it on the live server.

- **Oracle Cloud Always Free:** a free ARM server in the cloud (since June 2026, 2 cores and 12 GB memory), reachable from anywhere. It needs a payment card to verify the account, but isn't charged. Choose **Singapore** as the home region when signing up, because free servers only run there. Pick the Ubuntu 24.04 image and open ports 80 and 443 in the network's *security list*. The install script opens them on the server itself. Free servers are sometimes "out of capacity"; try again later.
- **Free trial credit:** new AWS, Google Cloud and Azure accounts get some free credit for a few months, enough for a 2-core, 4 GB test server.
- **Free domain for a test:** [DuckDNS](https://www.duckdns.org) gives a free name such as `nstc-test.duckdns.org`. Point it to the server's IP, then run `sudo ./deploy/install.sh` with that name, and the real Let's Encrypt certificate works too.

## Step 1. Get a server

Ask for a **VPS** or **cloud server** with:

| | |
| --- | --- |
| System | **Ubuntu 24.04 LTS** (64-bit) |
| Processor | 2 vCPU (cores) |
| Memory | 4 GB |
| Disk | 40 GB SSD (80 GB if many scans will be uploaded) |
| Network | a fixed public IPv4 address |
| Access | SSH with the `root` user, or a user that can use `sudo` |
| Extras | automatic snapshots / backups of the whole server, if offered |

Where:

- **A data centre in Cambodia.** Personal data (passports, dates of birth, addresses) stays in the country. Ask the Ministry whether government data must be hosted in Cambodia, before choosing anything else.
- **An international cloud provider, Singapore region** (for example DigitalOcean, Vultr, Akamai/Linode or AWS Lightsail). It's the closest region to Phnom Penh, fast to set up, and usually around US$20–25 per month for this size. Choose the Singapore region.
- **A computer at NSTC.** Only with a fixed public IP address, a UPS and reliable internet. Otherwise the system goes down with the power or the line.

Do not open any ports in the provider's control panel except 22 (SSH), 80 and 443. The install script also turns on the server's own firewall.

When the server is ready you receive its **IP address** and a way to sign in (password or SSH key). Test it from a computer with:

```bash
ssh root@SERVER-IP
```

## Step 2. Get a domain name

The system needs a name such as `admin.nstc.gov.kh`, pointing to the server's IP address.

1. Ask whoever manages NSTC's (or the Ministry's) existing domain to create a **DNS A record**: name `admin` (or the name you choose), value the server's IP address.
2. Wait until it works. From any computer, `ping admin.nstc.gov.kh` should show the server's IP address. This usually takes minutes, sometimes a few hours.

The HTTPS certificate is free (Let's Encrypt). The install script gets it and renews it automatically, so you don't need to buy one. If the Ministry gives you a certificate instead, put its two files in `deploy/certs/` as `fullchain.pem` and `privkey.pem` before step 4. The script then uses them.

## Step 3. Put the system on the server

The repository is private, so the server needs a read-only key to download it. Sign in to the server (`ssh root@SERVER-IP`), then:

```bash
apt-get update && apt-get install -y git
```

```bash
ssh-keygen -t ed25519 -f ~/.ssh/nstc_deploy -N "" -C "nstc server"
```

```bash
cat ~/.ssh/nstc_deploy.pub
```

Copy the line it prints. On GitHub, open the repository → **Settings** → **Deploy keys** → **Add deploy key**. Paste it, name it "NSTC server", and leave **Allow write access** off. Then on the server:

```bash
GIT_SSH_COMMAND="ssh -i ~/.ssh/nstc_deploy -o StrictHostKeyChecking=accept-new" git clone git@github.com:KimsourKorb/NSTC-Administration-System.git /opt/nstc
```

```bash
git -C /opt/nstc config core.sshCommand "ssh -i ~/.ssh/nstc_deploy"
```

## Step 4. Install and start (one command)

```bash
cd /opt/nstc && sudo ./deploy/install.sh
```

It asks for:

1. the domain name (`admin.nstc.gov.kh`);
2. an e-mail address for certificate warnings;
3. the first Super Administrator: sign-in name, e-mail, name in English and Khmer, and a password (at least 12 characters with upper and lower case letters, a digit and a symbol).

It then installs Docker, turns on the firewall, generates the secret settings, gets the certificate, builds and starts the system, checks that the first backup was made, and creates the Super Administrator. The first run takes about 5–10 minutes.

**Important:** the script shows two secret values once: `DATA_ENCRYPTION_KEY` and `BACKUP_PASSPHRASE`. Write them down and keep them **off the server**, for example printed in a sealed envelope in the director's safe. Without the passphrase, no backup can ever be restored.

Then open `https://admin.nstc.gov.kh`, sign in, and set up two-step verification with Google Authenticator or Microsoft Authenticator.

**Forgot the password, or lost the phone?** If no other administrator can reset it, run `sudo ./deploy/reset-password.sh` on the server. It asks for the account and a new password, unlocks the account and records the reset in the audit log. Add `--mfa` to also remove two-step verification, so it can be set up again on a new phone.

If something goes wrong, the script stops and says why. Fix the cause and run the same command again: finished steps are skipped.

## Step 5. Test on the real server

**5a. Can a backup be restored?** The system makes an encrypted backup every night at 02:15. This command makes a fresh one, restores it into a separate temporary database, compares it with the live data and deletes the copy. Live data is not touched.

```bash
cd /opt/nstc && sudo ./deploy/restore-check.sh --new
```

It ends with **PASSED**. Repeat it every three months (without `--new`, it checks the last nightly backup).

**5b. Copy the backups off the server every day.** If the server's disk fails, backups on the same disk are lost with it. The backups are in `/var/lib/docker/volumes/nstc_backups/_data/` and are already encrypted. For example, to copy them every night at 03:00 to another machine reachable by SSH (replace `backup-user@backup-host:/srv/nstc-backups/` with your storage):

```bash
(crontab -l 2>/dev/null; echo '0 3 * * * rsync -a /var/lib/docker/volumes/nstc_backups/_data/ backup-user@backup-host:/srv/nstc-backups/') | crontab -
```

Many providers also sell automatic snapshots of the whole server. Turn them on as a second copy.

**5c. Is the server strong enough for 500 users?** Before opening the system to users (it uses the server's full power for about 5 minutes), run a test on a temporary copy with its own empty database:

```bash
cd /opt/nstc && sudo ./deploy/loadtest-staging.sh
```

To test with the real forms and card artwork, copy them to the server first (for example with `scp`), then:

```bash
cd /opt/nstc && sudo LT_FORMS="/root/forms1.pdf,/root/forms2.pdf" LT_CARD_FRONT=/root/front.png LT_CARD_BACK=/root/back.png ./deploy/loadtest-staging.sh
```

It ends with **PASSED** and a table of response times. On a 4-core test machine, 500 users made 38 actions per second with no errors, and 95 % of page loads took under 0.45 s.

## Step 6. Enter the real data

Sign in as the Super Administrator and work through these, in this order:

1. **System settings**: institution names in Khmer and English, logo, time-out. **System settings → Sports**: the sports.
2. **Organization**: one per federation or association.
3. **Users**: your System Administrators, then one **Organization Representative** per organization. Give each one their first password in person or by phone.
4. **Forms**: upload the official contract and individual-record PDFs, run **Check layout**, and print one test.
5. **ID cards**: create this year's card design and print a test sheet.
6. **People**, in either of two ways:
   - **Import data** if you have an Excel or CSV list (from the old system, or the template under *Download the Excel template*). Check, read the warnings, import.
   - Let each **organization enter its own people** with its representative account. NSTC then approves them (Dashboard → *Pending approvals*). With no existing list, this is the quickest way: the work is shared across the organizations.

Send each organization its account, the address and the Khmer user guide (`docs/USER_GUIDE.km.pdf`).

## Later: updates

The server runs a **release**: a fixed version such as `v1.0.0`, listed with what changed in `CHANGELOG.md` and on the repository's **Releases** page. When a new release is published, replace `v1.0.0` below with its number:

```bash
cd /opt/nstc && sudo docker compose exec backup sh /backup/backup.sh && git fetch --tags && git checkout v1.0.0 && sudo docker compose build && sudo docker compose up -d && sudo docker compose restart nginx
```

The first part makes a backup before the update; the rest downloads that version, builds and restarts (nginx last, so it reads its new settings and finds the new app container). To go back to the previous release after a problem, run the same command with its number (database changes are only ever additions, so the older version still runs). A test server can follow the newest changes instead: check out the default branch once (`git checkout <branch name>`), then use `git pull` in place of the `git fetch` / `git checkout` part. Database changes are applied automatically and never delete data.
