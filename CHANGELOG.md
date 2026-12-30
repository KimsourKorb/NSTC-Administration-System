# Changelog

Each release of the NSTC Administration System, newest first. Servers install a release by its tag (see `docs/HOSTING_GUIDE.md` → *Later: updates*). Database changes are applied automatically when the new version starts and never delete data.

## Unreleased

- The 2027 contracts and individual records (development team and youth para team) are recognised and filled in completely, next to the 2026 forms, which keep working. New details on **Fill in details**: class (A/B/C) and shift for school students; generation, class days (Mon–Fri / Sat–Sun) and shift for university students; office, department and general department for civil servants; and the ASEAN Para Games for members of the para teams. The form library has the two para teams as well (16 forms), and refuses a para team's file under another team. A member registered to a para team this season prints that team's forms.
- **Printable forms** on a member's page now also lists the parts that are not filled in yet and would stay blank on the paper.
- Official lists: class days and capital / province on the university sheet, capital / province on the civil servants sheet, shifts and class days as choices, ASEAN Para Games results with the international results, and a para heading for the para teams.
- More details are required before printing, because the lists and the 2027 forms need them: school class and shift; university capital / province, generation, class days and shift; the office (instead of the unit) and capital / province of civil servants.
- Migration 027: shifts typed as words on the lists become choices; one that cannot be read is moved to the notes of that sheet. The unit of civil servants becomes their office when no office was given. Nothing typed is lost.
- The crop window has a 4 × 6 frame, the photo size of the 2027 forms.
- Submitted Form in two parts: **New Submission** (an empty form) and **Renew Submission** (the form filled in with the person's details, with next season's event of the same team suggested, so only the event has to be checked). Both update the same person and register them to the event's team; nobody is added twice. Each submission keeps the details sent for its event, and there is one per person and event instead of one per year. The signed scans are attached afterwards with the "signed forms" button and are no longer needed to send a submission. Migration 026; earlier submissions and their files are kept and get the person's team of that year when there was exactly one. Numbers may be typed with Khmer digits. API: `POST /submissions` now takes JSON (see `docs/API.md`)
- Test results: a third phase, ដំណាក់កាលត្រៀមប្រកួត (pre-competition), between preparation and competition (migration 025; earlier results are unchanged). The tabs above the form now show each test's phase. The pilot's sample athletes have results in all three phases.
- Pilot test data for an organization of your own: `sudo ./deploy/pilot-test-data.sh --org KKF` adds ten invented athletes with every tab filled in to KKF (made if it does not exist) and changes nobody else; `--org KKF --remove` takes only those ten away. They are different people from the KK-TEST ones, so removing KK-TEST never touches them. Sample licences and school details now use the current school year.
- `deploy/restore-org.sh`: brings one organization back from a backup (its athletes, coaches and officials that are missing, with documents, photos, medals, forms and cards), without touching anything else in the system. It lists the backups, shows what would come back and asks before adding it.
- Pilot test data: `--reset` and `--remove` also find test athletes a tester moved to another organization (before, `--reset` then stopped with "duplicate key … athlete_code"), and a test organization whose short name was changed. If somebody else uses one of the test codes, the script says who and changes nothing.
- Faster pages, most of all over a slow connection or the pilot tunnel. Lists and person pages load small copies of photos and organization logos (`?size=thumb` / `?size=view`, made on request, kept only in memory, same access rules and never cached by the browser); the originals are unchanged and still used for printing. Each page's code is downloaded when needed and the rest in the background, and a tab left open over an update reloads itself. The NSTC crest file is 42 KB instead of 145 KB, the calendar asks for its events once instead of twice, and nginx compresses more. After updating, restart nginx once: `sudo docker compose restart nginx`.
- Pilot test data: `deploy/pilot-test-data.sh` adds a made-up Kun Khmer federation (`KK-TEST`) with 10 athletes, every tab filled in, plus the test accounts `admin.test` (System Administrator) and `kunkhmer.rep` (representative), each with a random password printed once. It works on the production-mode pilot server only after you type `yes`, runs as the app's own database account, and `--reset` / `--remove` replace or remove it (`backend/scripts/sample-kunkhmer.js`, `docs/HOSTING_GUIDE.md`).
- Pilot server: `deploy/pilot-tunnel.sh` shares a test server (for example Multipass on a Mac) through a Cloudflare quick tunnel as a service that restarts by itself, and shows the current address (`docs/HOSTING_GUIDE.md`).
- Load test (`backend/scripts/loadtest.js`): works again with the printable-forms list, which now also reports missing details (it stopped at the start of a run).
- Development: TypeScript now checks the JavaScript of the backend (including its scripts) and the frontend (`npm run typecheck` in each, also GitHub checks). Nothing is compiled and both apps run as before; the changes are type notes in comments, plus small clean-ups found by the check (a date difference written explicitly, the request logger imported by its own name, an unused property removed from the password-change box, and the check-in scanner's drawing canvas kept in a React ref).
- Printed contracts and individual records: the member's whole photo is printed (never cropped, so the head is never cut off), centred over the form's photo frame and up to 15 % larger than it, with a frame line around the photo itself; it grows upward and to both sides, so the text under the frame stays clear. The size is set in **System settings → Printable forms** (100–150 %), and the layout check shows a stand-in photo at that size.

## 1.0.0 — 2026-12-17

The first release for installation by the Centre. It is ready for the pilot described in `docs/PILOT_PLAN.km.md`; real personal data should go in only after the independent security test (`docs/PENTEST_BRIEF.md`) and the steps in `docs/GO_LIVE_CHECKLIST.md`.

**Organizations and people**
- Organizations (federations, associations, the Centre's departments) with one representative account each; Centre accounts see everything, organization accounts only their own.
- Athletes (senior and development teams, joined automatically by level each season), coaches, federation presidents and technical officials: details, photos with cropping, licences, passports, bank books and documents.
- New records and documents from organizations wait for the Centre's approval; required details are marked ★ and must be filled before forms are printed.
- Import of people and users from Excel, with a check before anything is saved.

**Forms, cards and lists**
- Contracts and individual records printed as PDF from each person's details, following the member's team.
- ID cards: card designs on the Centre's artwork (92 × 137 mm), layout editor, test sheet, A4 sheets with cutting marks and mirroring for PVC, card numbers kept per design, and a list of the people who still need a card.
- Official lists by season (Excel sheets, signed and stamped uploads verified by the Centre, deadlines, age checks) and the ASEAN University Games 2028 age report.

**Check-in (QR code on the front of the card)**
- Scanning with any phone, tablet or laptop camera, or a USB / Bluetooth handheld scanner, at training, the cafeteria (one meal of each kind per person per day) and the dormitory desk.
- A Check-in staff role that can only scan; representatives scan and see their own organization.
- The kitchen's daily sheet of meals served, reports per day and per person, missed-training warnings to the organization and the Centre, and replacement codes for lost cards.

**Administration**
- Users, roles and permissions, two-step sign-in for administrators, password and session rules, account lockout.
- Events and calendar, notifications in Khmer and English (in the app and by e-mail), reports in Excel and PDF, a tamper-evident audit log, daily backups with a restore check, and maintenance mode.
- Khmer and English interface; Khmer user guide (`docs/USER_GUIDE.km.pdf`).

**Checked**
- 106 automated backend tests, the frontend build, a package security check and the Docker image build run on every change (GitHub Actions).
- A load test with 500 people working at once.
- Self-assessment against OWASP ASVS Level 2 (`docs/SECURITY.md`); not a substitute for the independent test.

**Rules to confirm before go-live** (provisional in this release): the University Games age range (18–27), the development-team age range (12–17), and who may print which team's forms.
