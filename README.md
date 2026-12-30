# NSTC Administration System

The administration system of the **National Sports Training Centre (មជ្ឈមណ្ឌលជាតិហ្វឹកហ្វឺនកីឡា)**, MoEYS. Version 1.0.0 (see [CHANGELOG.md](CHANGELOG.md)) covers:

- Dashboard: statistics, charts, calendar and organization overview.
- Organizations (federations, associations and the Centre's departments), each with its own representative account.
- People: athletes (senior and development teams), coaches, federation presidents and technical officials, with photos, licences, passports and documents; new records from organizations wait for approval.
- Printable forms: contracts and individual records filled from each person's details.
- ID cards: card designs drawn on the Centre's artwork, A4 sheets for PVC printing, and a check-in QR code on each card.
- Check-in: QR scanning at training, the cafeteria and the dormitory desk, the kitchen's daily sheet, missed-training warnings and reports.
- Official lists by season, with signed uploads and deadlines, and the ASEAN University Games age check.
- Users, roles and permissions, Excel import, events and calendar, reports (Excel, PDF, print), notifications, audit log and system settings.

The interface is bilingual (Khmer by default, English) and keeps the institutional identity of the existing system: the flag-band app bar, the NSTC crest, the light-blue sidebar and Khmer typography.

## Stack

| Layer | Technology |
| --- | --- |
| Database | PostgreSQL 16. SQL migrations in `backend/migrations/`. |
| API | Node.js 22, Express, written in JavaScript and type-checked with TypeScript (nothing is compiled; see *Tests*). Sessions in PostgreSQL. argon2id passwords, TOTP MFA, zod validation. |
| Web | React 18 with Vite, Chart.js and FullCalendar, written in JavaScript (JSX) and type-checked with TypeScript. Self-hosted Kantumruy Pro and Moul fonts. |
| Design | `design/`: the NSTC Admin design system (tokens and component CSS). `frontend/scripts/build-tokens.mjs` generates the app's CSS variables from `design/tokens.json`. |
| Deployment | Docker Compose: PostgreSQL, migrations, app, nginx (HTTPS), encrypted backups. |

```
backend/    API server, migrations, tests, scripts
frontend/   React admin UI
design/     design tokens and component CSS (shared source)
deploy/     nginx, database init, backup scripts, certificates
docs/       API reference, deployment, security, go-live checklist, Khmer user guide
```

## Run locally (development)

All backend commands run inside the `backend/` folder, and all frontend commands inside `frontend/`. Running them from the repository root fails with `Could not read package.json`.

### 1. Install Node 22 and PostgreSQL 16 (once)

On macOS with Homebrew:

```bash
brew install node@22 postgresql@16
```

```bash
brew services start postgresql@16
```

If `psql` is not found afterwards, add PostgreSQL to your PATH and open a new terminal:

```bash
echo 'export PATH="/opt/homebrew/opt/postgresql@16/bin:$PATH"' >> ~/.zshrc
```

### 2. Create the local database (once)

```bash
cd backend
```

```bash
npm install
```

```bash
npm run db:setup
```

This creates the role `nstc` (password `nstc_dev_pw`) and the databases `nstc` and `nstc_test`. It is safe to run again.

If a later step says the database "already contains tables that were not created by NSTC Admin", your Mac already had a database named `nstc` from something else. The system refuses to install over it. If you don't need that old local data, reset both local databases. It lists what will be deleted and asks you to type `RESET`:

```bash
npm run db:setup -- --reset
```

To look inside the local database at any time (read-only, so nothing can be changed by mistake; `\dt` lists the tables, `\q` quits):

```bash
npm run db
```

`npm run db -- --write` allows changes, which skip the app's checks and the audit log; prefer the web interface. A visual app such as Postico, TablePlus or DBeaver works too: host `localhost`, port `5432`, database `nstc`, user `nstc`, password `nstc_dev_pw`.

### 3. Create your Super Administrator (once)

Still in `backend/`. This also runs the migrations and creates the 5 roles:

```bash
SUPERADMIN_USERNAME=admin SUPERADMIN_EMAIL=admin@example.gov.kh SUPERADMIN_PASSWORD='Choose-a-Strong#Pass1' npm run create-superadmin
```

The password must meet the policy: at least 12 characters with upper and lower case, a digit and a symbol, and it must not contain the username or e-mail name.

Optionally, load sample data. This is for development only and refuses to run in production or on a database that already has athletes:

```bash
node scripts/dev-sample-data.js
```

To see complete records, add a made-up basketball federation (code `BB-TEST`): 3 coaches (one foreign) and 17 players registered to ក្រុមកីឡាថ្នាល (2026) and ក្រុមកីឡាជម្រើសជាតិ (2026), with every tab of every person filled in: photo, general details, biography, contract and individual record details, passport and licence (with scans, verified), media pictures, medals (accepted), the 2026 signed forms (accepted), test results, and the official list details with a verified bank book. Also the federation account `basketball.rep` / `Hoop-Test#2026`. Pictures and scans say TEST DATA. It works next to other data, refuses to run in production, and `-- --reset` makes it again:

```bash
npm run sample:basketball
```

`-- --remove` deletes that made-up federation and everything it added, and touches nothing else.

To fill in your **own** organization's people instead, give its short name (the code in the Organizations list). For every coach and athlete of that organization it fills in only the empty details and keeps everything already entered, adds the missing files (passport, licence, media, forms, bank book), and registers anyone without a 2026 team. It runs as one step (all or nothing), it is safe to run twice, and it cannot be undone automatically. A wrong code prints the list of codes:

```bash
npm run sample:basketball -- --org=BBF
```

### 4. Start the API (port 4000)

Still in `backend/`. MFA is optional outside production:

```bash
MFA_ENFORCED=false npm run dev
```

### 5. Start the UI (port 5173)

In a second terminal, from the repository root:

```bash
cd frontend
```

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173 and sign in with the account from step 3. The dev server forwards `/api` to port 4000.

Alternatively, run `npm run build` in `frontend/` and open http://localhost:4000; the API serves the built UI itself.

## Tests

```bash
cd backend
```

```bash
npm test
```

There are 107 integration tests against a real PostgreSQL database (`nstc_test`, which is wiped on each run; run `npm run db:setup` first). They cover:

- Sign-in, lockout, CSRF, MFA enrolment and replay, forced password change, and forgot-password.
- RBAC: department scope, protection of Super Administrator accounts and the role, escalation prevention, and the last-super-admin rule.
- Every module: departments, sports, athletes, coaches and officials (filters, approval, archive, history), All people search and sorting, documents (content sniffing, private download auditing, expiry filters), events and notifications, dashboard numbers, reports (Excel, PDF), user import and export, settings (validation, encrypted secrets, maintenance mode), and audit log immutability and hash-chain verification.
- Person page tabs: biography, passports and licences, media pictures, medals, submitted forms, test results.
- ASEAN University Games counts (age rule, chosen organizations, department scope, Excel).
- Printable forms (recognition, filling, fitting long text), ID cards (designs, numbering, sheets), Khmer text in PDFs (glyphs and copied text), and people import.

**Type check.** TypeScript checks the JavaScript of both apps for mistakes such as a misspelt field, a missing argument, a component used without a property it needs, or a value of the wrong kind, without running it. Run it in `backend/` (server code in `src/`, the tests and the `scripts/`: demo data and load test) and in `frontend/` (every page and component):

```bash
npm run typecheck
```

Nothing is compiled by TypeScript: the server still runs the `.js` files as they are and Vite builds the `.jsx` files as before, and TypeScript is a development tool only (not in the production image). Types come from the packages, from JSDoc comments in the code (`@param`, `@type`, `@typedef`; a component's properties are described in a `@param {{ … }} props` comment, with `?` for optional ones) and from `src/types/` in each app (backend: what the session adds to each request, and pdfkit methods its type package leaves out; frontend: the app version and the stylesheet and font imports). The settings are in each app's `tsconfig.json`. When you add or change code, keep `npm run typecheck` clean: add a JSDoc type where TypeScript cannot work one out.

The load test (`backend/scripts/loadtest.js`, with `loadtest-setup.js` to fill an empty staging database) simulates 500 staff working at once, including form PDFs, picture uploads and card printing; results and instructions are in `docs/DEPLOYMENT.md`, section 8.

### Continuous integration (GitHub Actions)

`.github/workflows/ci.yml` runs on every push and pull request:

| Job | What it checks |
| --- | --- |
| Backend tests | Clean install from the lockfile, a syntax check of every file, the type check, and all tests against PostgreSQL 16 (migrations run from an empty database first). |
| Frontend build | Clean install, the type check and the production build. |
| Docker image | The production image builds, and refuses to start without its secrets. Runs after the two jobs above pass. |
| Package security check | `npm audit` of both apps; fails on any high or critical known vulnerability. |

A red cross on a commit or pull request means do not deploy it. Open the run under **Actions** on GitHub to see which step failed.

`.github/dependabot.yml` makes GitHub open pull requests every Monday for package updates and security fixes (backend and frontend, minor and patch updates grouped together), and monthly for the GitHub Actions and the Docker base image. Each of those pull requests runs the CI above; merge it when it is green. Recommended on GitHub: under **Settings → Branches**, protect the main branch so pull requests can only be merged when the CI passes.

## Production

See **[docs/HOSTING_GUIDE.md](docs/HOSTING_GUIDE.md)** and **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**. In short: `sudo ./deploy/install.sh` on a fresh Ubuntu server, or by hand: copy `.env.example` to `.env`, add TLS certificates, run `docker compose up -d`, and create the first Super Administrator from the console. For a pilot on a test server, `sudo ./deploy/pilot-tunnel.sh` shares it at a temporary public address (see the hosting guide). `sudo ./deploy/pilot-test-data.sh` adds a made-up Kun Khmer federation with 10 complete athletes and two test accounts.

- Hosting guide, step by step (server, domain, one-command install, tests, data): **[docs/HOSTING_GUIDE.md](docs/HOSTING_GUIDE.md)**
- Go-live checklist: **[docs/GO_LIVE_CHECKLIST.md](docs/GO_LIVE_CHECKLIST.md)**
- Pilot with real users (Khmer, with the feedback form): **[docs/PILOT_PLAN.km.md](docs/PILOT_PLAN.km.md)**
- Brief for the independent security test: **[docs/PENTEST_BRIEF.md](docs/PENTEST_BRIEF.md)**
- User guide in Khmer (for NSTC staff and organizations): **[docs/USER_GUIDE.km.md](docs/USER_GUIDE.km.md)**, printable as [docs/USER_GUIDE.km.pdf](docs/USER_GUIDE.km.pdf)
- API reference: **[docs/API.md](docs/API.md)**
- What changed in each release: **[CHANGELOG.md](CHANGELOG.md)**
- Security design and ASVS L2 notes: **[docs/SECURITY.md](docs/SECURITY.md)**

**Releases.** Work happens on the repository's default branch; servers run a release tag. To publish one: set the new number in `backend/package.json` and `frontend/package.json` (the footer shows it), add its section to `CHANGELOG.md`, wait for the CI to pass, then on GitHub open **Releases → Draft a new release**, create the tag (for example `v1.1.0`) on the default branch, and paste the changelog section as the notes. Use the patch number (1.0.1) for fixes only, the minor number (1.1.0) for new features, and the major number (2.0.0) for changes that need work on the server.

## Default roles

| Role | Scope | MFA | Purpose |
| --- | --- | --- | --- |
| Super Administrator (protected) | System | Required | Full control. Created from the server console; never offered in the Create User form. |
| System Administrator | System | Required | Manages users, organizations and all records. |
| Organization Representative (អ្នកតំណាងអង្គភាព) | Own organization | — | The account given to an organization: registers and updates its athletes, coaches, licences and passports, and events. New records wait for approval. Can scan ID cards and see the check-in reports of its own organization. |
| Inspector (អ្នកត្រួតពិនិត្យ) | System | — | Read-only access to all records, reports (with export), check-in reports and the audit log. |
| Check-in staff (បុគ្គលិកស្កេនប័ណ្ណ) | System | — | Scans ID cards at training, the cafeteria and the dormitory desk; nothing else. Starts on the scanner. |

## People

**People → All people** lists athletes, coaches, intern coaches, inspectors and managers together, with the original system's Advanced Search (names, date of birth, contact, role, created date or year, event, organization, gender, state, level, licence and medal status), column filters, column visibility and Excel download. *Add Person* opens the Create Person page: choose Athlete, Coach, Intern Coach, Inspector or Manager, then fill in the basic information (names in Khmer and English, gender, athlete type, nationality, date of birth, phone, e-mail) and team information. The sidebar's People group has Presidents, Technical Officers, All people, Passports and Licences. **Presidents** and **Technical Officers** have their own list (ID, picture, name, gender, job title, phone, organization, address; column filters, search, Excel download, column visibility) and their own registration form: picture, organization, name in Khmer and English, gender, date and place of birth, current job, job title, phone, address, attachments, statement (presidents only) and course / competition attendance experiences.

- **State**: *Verified* = approved record, *Requesting* = waiting for an administrator's approval.
- **Level** (athletes): ឈុតធំ senior / national team, ថ្នាល development squad.
- **Licence / passport verification**: documents uploaded by Representatives are *Requesting* until an administrator verifies or rejects them (with a reason).
- **Medals**: recorded on a person's page and accepted or rejected by administrators.
- **Events**: people are registered to events from their page; the People list can filter by event.

**Teams per season.** People are registered to the season's teams on their own page (panel **ក្រុម / Teams**): ក្រុមកីឡាជម្រើសជាតិ, ក្រុមកីឡាថ្នាល, ក្រុមយុវជនពិការ and ក្រុមជម្រើសជាតិជនពិការ, for example (2026). **Athletes join the team of their level automatically** — senior → ក្រុមកីឡាជម្រើសជាតិ, development → ក្រុមកីឡាថ្នាល — when they are created or imported, and when a new season is added; changing an athlete's level moves them. This applies to this year's season and any later one already added (or the latest season, until this year's is added); past seasons stay as they were. Coaches and the para teams are registered by hand. A person can be on several teams, and earlier seasons stay on record. The **Choose Team** filter of All people lists them. Administrators add the next season's four teams under **System settings → Team seasons**. This is separate from a person's own team field (ឈុតធំ / ថ្នាល), which forms, cards and official lists use.

## Importing people from the previous system

**System settings → Import data** (Super Administrator and System Administrator) brings people over from the previous NSTC system or any spreadsheet.

1. In the previous system, open the people list and use **Download Excel** (or fill in the template from *Download the Excel template*).
2. Choose the file (.xlsx or .csv). Columns are matched by their names, in Khmer or English (ID, Name In Khmer, Name In English, Gender, Date of Birth, State, Role, Competition, Organization, Created At …); correct the matching if needed.
3. Read the check. Nothing is saved yet. Every row is listed as new, update, skipped or error, with the reason (unknown role, unreadable date, missing gender, duplicate ID …). Organizations and sports that do not exist yet are listed; tick *Create … that are not found* only after checking their spelling.
4. Press **Import**. Valid rows are written in one transaction; rows with errors are left out. Download the report (CSV) to fix them in Excel and import that file again.

Each person keeps the ID they had in the previous system, so importing again skips (or, if chosen, updates) people already imported instead of adding them twice. Without an ID column, people are matched by Khmer name and date of birth. An update only changes what the file holds. Every import is recorded in the audit log.

Recommended for the move: run trial imports on a staging copy first, fix the source data, then do the final import on the cut-over day and keep the old system read-only.

## Person page

A person's page has the original system's header (photo, name, gender, date of birth, ID, passport badge, role) and tabs:
- **General** — the registration details, printable forms, events and history.
- **Biography** — further personal information (former names, occupation, family, place of birth, residence, education, languages, blood type, citizenship, nationality, current job, parents, national league, Facebook, Telegram). It shares its data with *Fill in details*, so it also prints on the contract and the individual record.
- **Passport** — passport list (scan, number, state, validity) with edit / accept / reject, and the form to add one (scan, number, validity date, nationality). The header badge is red until a valid passport is verified.
- **Media Pictures** — add several pictures, crop any of them, add captions, *Start upload*; the gallery can open, delete or use a picture as the profile photo.
- **License** — certificates with school year and sport training, accept / reject.
- **Medal** — medals with accept / reject.
- **Submitted Form** — two parts. **New submission**: an empty form (event, sizes, sport, address, family status, occupation, results). **Renew submission**: the same form filled in with the person's details, so for a new season only the event (team and year) changes. Both update the same person and never add a second one; each submission keeps the details sent for its event. Afterwards the organization attaches the printed, signed and scanned forms (individual record and two contracts for athletes, individual record for coaches, personal form); administrators accept or reject, a correction goes back for review.
- **លទ្ធផលតេស្ត (Test results)** — tests by sport type, discipline, phase (ដំណាក់កាលរៀបចំ preparation / ដំណាក់កាលត្រៀមប្រកួត pre-competition / ដំណាក់កាលប្រកួត competition) and year, each with its phase dates and results; *Add Achievement* adds a phase.

Every picture upload (profile photo, passport and licence scans, media pictures) opens a **crop** window first: drag, zoom, rotate a quarter turn or straighten, with frames for an ID photo (3 : 4), a passport page, A4 or free; *Use as is* skips cropping. PDFs are uploaded as they are.

## Printable forms (contracts and individual records)

**Forms** in the sidebar (administrators) is the form library. For each team — National team (ក្រុមកីឡាជម្រើសជាតិ), Development team (ក្រុមកីឡាថ្នាល), Youth para team (ក្រុមយុវជនពិការ) and National para team (ក្រុមជម្រើសជាតិជនពិការ) — upload the PDF holding the contract and the individual record (សលាកបត្រឯកត្តជន) for athletes and for coaches / assistant coaches. All four forms can be in one file, or uploaded one at a time: the system recognises each form by its dotted blanks and tick boxes, cuts it out and stores it. Per form you can view the blank, run **Check layout** (after every upload of a new form: it prints the name of every blank in place), set the training period printed on contracts, replace it with a newer version, or remove it.

Organizations then open a member's page → **Printable forms** → **Fill in details** to enter what the forms ask for (parents, place of birth, address, sizes, education, occupation, ID card, competition history), and **Open PDF** to get the contract or the record with everything printed on the official form, photo included. The details the official lists use are **required** and marked with a red **\*** — phone, occupation, discipline, height, shirt and shoe size, ID card number (or the registration form's), plus the school, university or work details for the chosen occupation, and the passport for foreign coaches. A form is not printed until they are filled in: the panel lists what is missing and **Open PDF** stays disabled (the server refuses too). Other details not entered stay blank for handwriting, and the panel lists them so nothing is forgotten; signatures are always by hand.

Notes:
- The uploaded PDF is never altered; details are stamped on a copy when printing, and every print-out is recorded in the audit log.
- Details are printed in bold Khmer OS Siemreap (the forms' own typeface; bundled under LGPL-2.1+, `backend/assets/fonts/LICENSE-KhmerOS.txt`), centred in their blank. A detail longer than its blank is fitted: a blank at the end of a line may run into the right margin, then the text shrinks, then it wraps onto two lines between words (numbers and dates are never split). If it still does not fit, the end is cut and marked "…", and the page warns which detail to shorten.
- **Photo size:** the member's whole photo is printed (never cropped, so the head is never cut off), centred over the form's photo frame and by default up to 15 % larger than it. The form's empty frame is covered and a thin frame line is drawn around the photo itself. It grows upward and to both sides; its bottom edge stays on the frame's bottom line, so the text under the frame stays clear. Change it in **System settings → Printable forms** (100 % = exactly the frame, up to 150 %); the layout check shows a stand-in photo at the chosen size.
- **Known layouts:** the 2026 forms and the 2027 forms (class, shift, class days, generation, office and general department; the para teams' record asks for the ASEAN Para Games instead of the SEA Games).
- **Whose forms:** a member registered to a para team in an open season prints that team's forms; everybody also prints those of their level (senior → national team, development → development team).
- A form must be a PDF exported from Word (not a scan): blanks are found from the dotted lines in the file. A form with blanks added or removed is not recognised until its layout is registered in `backend/src/lib/formFill.js`.

## ID cards

**ID cards** in the sidebar (Super Administrator and System Administrator only) produces the cards of athletes, coaches, and officials who are inspectors or managers (អ្នកត្រួតពិនិត្យ និងអ្នកគ្រប់គ្រង). The front of each card carries the person's own QR code for check-in in its bottom-left corner (see below).

**Card designs** — one per team and year, changed whenever you like:
1. In Photoshop, hide the layers that change per person (number, photo, sport, role, names, date of birth, the two issue-date lines, the validity line), crop to a **single card**, and export the front and the back as PNG or JPEG. Labels, signature and the director's name stay in the picture.
2. *New card design* → name, team, card size (92 × 137 mm by default; it can be changed per design in *Edit layout and settings*) and the two pictures.
3. *Edit layout and settings* → drag each detail to its place on the artwork (or use the arrow keys), set its size, colour, typeface and alignment, hide what a design does not use, and open a *Test sheet* to check it on paper. New designs start from the layout of the 2026 card.

**Print cards** — choose the design and an organization, set the date lines and the validity line (remembered from the last print run), tick the members, and use *Fill numbers* to give the next card numbers (every number, sport and role can be edited per card). *Open front (PDF)* and *Open back (PDF)* give A4 sheets with as many cards as fit (four for the standard size), with optional cutting marks. *Flip horizontally* mirrors the whole sheet for PVC sheets printed in reverse. Print at 100 % ("Actual size") on A4.

**Who still needs a card** — members who need a (new) card of the chosen design carry a badge: *No card yet*, *Card has no QR code* (printed before cards carried one) or *Code was replaced* (a lost card whose code was replaced after it was printed). *Needs a card (n)* lists only them and *Tick those needing a card* ticks them for printing. *Cards still to print* (Excel / PDF, top of the members panel) downloads the list for the chosen organization, or for every organization when none is chosen; only active and pending people are listed, and printing their fronts takes them off it.

Notes:
- A card number belongs to one member of a design; the system refuses a number already given to someone else and remembers what was printed, so a reprint keeps the same number and wording.
- Photos of any format are cropped to the photo frame (tall photos keep their top). A member without a photo gets an empty frame.
- Details are printed in Khmer OS Muol Light, Khmer OS Siemreap and Roboto Condensed (bundled; licence notes in `backend/assets/fonts`). Text too long for the card shrinks to fit.
- Every print run is recorded in the audit log.
- **Card size**: 92 × 137 mm (9.2 × 13.7 cm) since this version; designs at the earlier 90 × 135 mm moved to it automatically. Artwork is stretched to the card, so artwork made for 90 × 135 mm still prints (proportions differ by under 1 %), but export new artwork at 92 × 137 mm for a perfect fit.
- **The QR code is on the front**, in the bottom-left corner under the photo and left of the signature (about 18 mm square, clear of the director's title line and the bottom band). Its size and position are set in *Edit layout and settings* → Front → *Check-in QR code* (keep it at least 15 mm wide). The back is the same for everyone.
- Khmer in every generated PDF (cards, forms, reports) is shaped with HarfBuzz, the engine browsers use, so the PDF matches the on-screen preview, and each piece of text carries the exact typed characters (/ActualText), so copying or searching a PDF returns what was entered. `backend/test/pdftext.test.js` guards this.

## Check-in (QR code on the ID card)

**Check-in** in the sidebar scans the QR code on the front of the ID card with the camera of any phone, tablet or laptop, or with a USB or Bluetooth handheld scanner (it types the code and presses Enter into the box under the camera). Choose where you are scanning:

| Point | What is recorded | Rule |
| --- | --- | --- |
| Training | Training attendance | A second scan of the same card within 5 minutes shows *Already scanned at …* and is not recorded again. |
| Cafeteria | Breakfast, lunch or dinner: from the time of day (**System settings → Check-in**, by default 06:00–09:00, 11:00–14:00, 17:00–20:00), or chosen by hand | Once per person per meal per day: a second scan shows *Already had lunch today, at 12:05*. Outside the meal hours: *No meal is being served now*. |
| Dormitory | Check-in at the dormitory desk | As training. |

Each scan shows the person's photo, Khmer and English names, role, team and organization, so the person at the desk can see that the card belongs to the one holding it, with a sound and a colour (green: go ahead; orange: already done; red: refused).

- **The code** is random (`NSTC1.` and 22 characters), not the person's ID or card number, and holds no personal data. It is issued the first time the front of the card is printed; reprints carry the same code. Cards printed before this version have no code on the front: print their fronts again.
- **Lost or stolen card**: on the person's page, the *ID card QR code* panel → **Replace** (`cards.manage`). The old card shows *This card was replaced* at once; print the front again. People who are not active show *This person is not active*.
- **Who scans**: the **Check-in staff** role (scan only; no access to records), System Administrators, and Organization Representatives, who scan and see reports for their own organization only (another organization's card shows *This card belongs to another organization*, with no details). Inspectors see the reports.
- **Kitchen** (**Check-in → Kitchen**, everyone who can scan or see reports): breakfast, lunch and dinner served on a day, with the meal being served now, what is usual (the average of the previous 6 days that had meals), the split by organization and the last 7 days. The numbers follow the scans every minute; *Excel* / *PDF* prints the day's sheet for the kitchen.
- **Missed training**: active athletes who missed 3 or more of their organization's training days in a row (up to yesterday) are listed under **Check-in → Reports** and notified once per absence, in Khmer and English, to the organization's account and the Centre (users with `checkin.view`). A training day is a day on which anyone of the organization was scanned at training, so rest days and holidays do not count, and days before the athlete was registered do not count. Set the number of days in **System settings → Check-in → Warn when an athlete misses training** (0 turns the warnings off). Checked every hour.
- **Reports** (**Check-in → Reports**, `checkin.view`): meals per day, people at training and in the dormitory per day, totals per person for a period (choose an organization to list its people who were never scanned too), the latest scans, and Excel / PDF downloads (audited).
- **Rooms** are a desk check-in: no door locks or other hardware are involved. Visitors have no card and are not covered.
- **Privacy**: scans are deleted after 730 days (**System settings → Check-in → Keep scans for**); deleting a person deletes their codes and scans. The camera picture never leaves the device: only the decoded code is sent.
- The camera needs HTTPS (production) or `localhost`. Any phone from the last few years reads a printed code from 10–20 cm.

## Official lists

**Official lists** (បញ្ជីរាយនាម) in the sidebar makes the Centre's Excel workbook of a team of a season, for example ក្រុមកីឡាថ្នាល (2026): main list, record holders, school students, university students, civil servants and armed forces, ACLEDA accounts, and foreign coaches, in the layout of the official template (Khmer OS Moul Light / Siemreap, two-row headers, landscape A4, totals such as សរុបចំនួន ៧៣ នាក់ ស្រី ៣៧ នាក់).

- **Who is on it:** the people registered to that team on their own page (panel **Teams**), of one organization. Organization Representatives work on their own organization (its name is the letterhead); administrators choose one organization, or all of them with the Centre's letterhead.
- **Fill in sheet by sheet:** each sheet has a form, one row per person with that sheet's columns. Saving checks every cell (an invalid one is shown on its cell, and nothing is saved until all are valid). The details are kept on each person, so the contract and the individual record show the same where they overlap. On the main list, **Occupation** decides who is on the students, university and civil servants sheets.
- **Uploads, verified by the NSTC:** on the ACLEDA sheet, each person's bank book scan; on the main page, the organization's printed list, signed and stamped. Administrators verify, or reject / return them with a reason, and the uploader is told.
- **Deadline per season:** set by administrators, with more time for one organization when needed. After it, organizations can still view and download but not change or upload. Reminders go to the organization's accounts 7 days and 1 day before.
- **Development team age check:** athletes outside the season's age range (counted on 1 January; 12–17, confirmed by the Centre, changeable per season by administrators) are flagged on the page and on the forms, and administrators are notified when one is registered.
- ACLEDA account numbers are stored encrypted, bank book scans are private, and they are only shown to people who may edit the person. Every download, view of a scan, save and verification is recorded in the audit log.

## ASEAN University Games

**University Games** (កីឡាសាកលវិទ្យាល័យអាស៊ាន) in the sidebar counts the athletes of age for the 23rd ASEAN University Games, 2028, which Cambodia hosts.

- **Age rule:** an athlete is of age when their age on a set date is from the youngest to the oldest age. The default is 18 to 27 on 31 December 2028, so born 1 January 2001 to 31 December 2010. This is the rule used for AUG 2026 (aged 18 to 27 on 31 December of the Games year). The Centre confirmed it for now; if the official 2028 rules differ, the Super Administrator changes it with **Edit the age rule** (`settings.manage`; setting `aug.*`, audited).
- **Counted:** athletes who are active or waiting for approval; inactive and archived athletes are not counted. Each organization's row gives the number at each age (hover for male / female), of age by ប (male), ស (female) and total, how many of them are university students (occupation in the profile), and how many are too young, too old or have no date of birth.
- **All organizations and chosen ones:** with nothing chosen, every organization with athletes is listed with the total of all organizations. Tick organizations to list only them; the table then ends with the total of the chosen organizations and the total of all organizations, and both totals are shown at the top.
- **Excel** (needs `athletes.export`): sheet 1 is the table (each age split into ប / ស, both totals); sheet 2 lists the athletes of age of the organizations shown, with date of birth (dd.mm.yyyy), age, organization, sport and student mark.
- Organization Representatives see only their own organization.

## Built-in organizations

Every installation has two organizations created automatically: **National Sports Training Centre** (short name `ADMIN`) and **Admin Team** (`ADMIN-TEAM`), both labelled `admin`. Administrator accounts belong to them; choosing *System Administrator* in Create User preselects the NSTC. They need no sport or group type, can be renamed and given a logo, and cannot be deleted or deactivated.

Permissions are editable per role under **System settings → Roles & permissions**. System settings also holds **Events & calendar**, the **Audit log** and **Import data** (addresses `/settings/<section>`; the old `/roles`, `/events`, `/audit` and `/imports` addresses redirect there). Each person sees only the sections their role allows. The protected Super Administrator role is not editable. Databases created before these four roles were introduced are converted automatically by migration `004_four_roles.sql`: department administrators, managers, staff and data-entry officers become Representatives, and report viewers become Inspectors.
