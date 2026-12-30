// TEST DATA ONLY: a made-up Kun Khmer federation for trying the system out, also on the pilot server.
// Creates:
//   - the organization "សហព័ន្ធគុនខ្មែរ (សាកល្បង)" / "Kun Khmer Federation (test)" (short name KK-TEST), sport Kun Khmer
//   - 10 athletes (6 men, 4 women; 4 on the development team, 6 on the national team of the latest season), each with
//     every tab filled in: photo, general details, biography, the contract and individual record details, passport and
//     licence (with scans, verified), media pictures, medals (accepted), the signed forms (accepted), test results and
//     the official list details with a verified bank book
//   - two accounts: a System Administrator (admin.test) and the federation's Organization Representative (kunkhmer.rep)
// Everything is invented: pictures and scans say TEST DATA, e-mail addresses end in example.invalid. Each account gets a
// random password, printed once at the end.
//
//   node scripts/sample-kunkhmer.js              add it (refuses if it is already there)
//   node scripts/sample-kunkhmer.js --reset      remove the earlier copy first, then add it again (new passwords)
//   node scripts/sample-kunkhmer.js --org KKF            add ten OTHER invented athletes, filled in the same way, to an
//                                                organization of your own (its short name). Nothing else in it changes and no
//                                                accounts are made. An organization that does not exist yet is created.
//   node scripts/sample-kunkhmer.js --org KKF --remove   take away only those ten again
//   node scripts/sample-kunkhmer.js --remove     only remove it: the organization, its people and files; both accounts
//                                                are closed (accounts stay in the audit log, so they are not deleted)
//
// Refuses on a production server unless ALLOW_TEST_DATA=yes is set. On the pilot server use the wrapper, which asks
// first: sudo ./deploy/pilot-test-data.sh
import { randomBytes, randomInt } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

// The pictures are drawn from SVG. The server image has no system fonts, so the picture renderer is pointed at the fonts
// the server ships for its PDFs; without them the initials and the TEST DATA label would come out as empty boxes.
if (!process.env.FONTCONFIG_FILE) {
  const dir = mkdtempSync(join(tmpdir(), 'nstc-fonts-'));
  writeFileSync(join(dir, 'fonts.conf'), `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>
    <dir>${fileURLToPath(new URL('../assets/fonts', import.meta.url))}</dir><dir>/usr/share/fonts</dir><cachedir>${dir}</cachedir></fontconfig>`);
  process.env.FONTCONFIG_FILE = join(dir, 'fonts.conf');
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
}
const { default: sharp } = await import('sharp');

if (process.env.NODE_ENV === 'production' && process.env.ALLOW_TEST_DATA !== 'yes') {
  console.error('Refusing to load test data on a production server. On a pilot or test server: sudo ./deploy/pilot-test-data.sh');
  process.exit(1);
}
const { pool, withTx } = await import('../src/db/pool.js');
const { profileSchema, sealProfile, shiftOf, studyTime } = await import('../src/lib/profile.js');
const { detailsOf } = await import('../src/lib/submissionForm.js');
const { setPassword } = await import('../src/lib/password.js');
const { saveFile, removeFile } = await import('../src/lib/storage.js');
const { audit } = await import('../src/lib/audit.js');
const { deletePersonRecords } = await import('../src/routes/personRecords.js');

const CODE = 'KK-TEST';
const orgArg = process.argv.indexOf('--org');
/** Short name of the user's own organization to fill, or null for the KK-TEST set. */
const OWN = orgArg > 0 ? String(process.argv[orgArg + 1] || '').toUpperCase() : null;
if (OWN !== null && (!/^[A-Z0-9_-]{2,20}$/.test(OWN) || OWN === CODE || process.argv.includes('--reset'))) {
  console.error(`Use --org with the short name of your own organization, for example --org KKF (not ${CODE}, and not with --reset).`); process.exit(2);
}
const ORG_KM = 'សហព័ន្ធគុនខ្មែរ (សាកល្បង)';
const ORG_EN = 'Kun Khmer Federation (test)';
const ORG_EMAIL = 'kunkhmer@example.invalid';
const ACCOUNTS = [
  { username: 'admin.test', role: 'system_admin', org: 'ADMIN-TEAM', km: 'អ្នកគ្រប់គ្រងប្រព័ន្ធ (សាកល្បង)', en: 'System administrator (test)' },
  { username: 'kunkhmer.rep', role: 'representative', org: CODE, km: 'អ្នកតំណាងសហព័ន្ធគុនខ្មែរ (សាកល្បង)', en: 'Kun Khmer representative (test)' },
];
const PP = 'ភ្នំពេញ';

// The scripts must not run migrations here: on the server they run as the app's database role, which may not change tables.
const ready = await pool.query("SELECT to_regclass('public.team_programmes') AS t");
if (!ready.rows[0].t) { console.error('The database is not set up yet: start the system once first.'); process.exit(1); }

/* ---------------------------------------------------------------- remove */

/** The test organization, also when a tester changed its short name. */
const findOrg = async () => (await pool.query('SELECT id, code FROM departments WHERE code = $1 OR (email = $2 AND name_en = $3) ORDER BY (code = $1) DESC LIMIT 1',
  [CODE, ORG_EMAIL, ORG_EN])).rows[0];

/**
 * The ten test athletes, wherever a tester moved them, and anyone else who uses one of their codes. A test athlete is
 * recognized by two of: code, English name, ID card number, so changing one of them, or somebody else's code, does no harm.
 */
async function findAthletes() {
  const { rows } = await pool.query(`SELECT a.id, a.athlete_code::text AS code, a.last_name_en, a.given_name_en, a.full_name_en, a.national_id, a.department_id, d.name_en AS org
    FROM athletes a LEFT JOIN departments d ON d.id = a.department_id WHERE a.athlete_code::text = ANY($1) OR a.national_id = ANY($2)`,
  [ATHLETES.map((_, i) => athleteCode(i)), ATHLETES.map((_, i) => fakeId(i))]);
  const mine = rows.filter((a) => ATHLETES.some(([, , fe, ge], i) =>
    [a.code === athleteCode(i), a.last_name_en === fe && a.given_name_en === ge, a.national_id === fakeId(i)].filter(Boolean).length >= 2));
  return { mine, others: rows.filter((a) => !mine.includes(a) && ATHLETES.some((_, i) => a.code === athleteCode(i))) };
}

/** Deletes one athlete with everything attached; returns the keys of the files to remove afterwards. */
async function removeAthlete(c, p) {
  const keys = [];
  keys.push(p.photo_key);
  for (const t of ['programme_people', 'medals', 'event_people']) await c.query(`DELETE FROM ${t} WHERE person_type = 'athlete' AND person_id = $1`, [p.id]);
  keys.push(...(await c.query("DELETE FROM bank_proofs WHERE person_type = 'athlete' AND person_id = $1 RETURNING file_key", [p.id])).rows.map((r) => r.file_key));
  keys.push(...(await c.query("DELETE FROM documents WHERE holder_type = 'athlete' AND holder_id = $1 RETURNING file_key", [p.id])).rows.map((r) => r.file_key));
  keys.push(...(await c.query("DELETE FROM person_media WHERE person_type = 'athlete' AND person_id = $1 RETURNING file_key, thumb_key", [p.id])).rows.flatMap((r) => [r.file_key, r.thumb_key]));
  keys.push(...await deletePersonRecords(c, 'athlete', p.id));
  await c.query('DELETE FROM athletes WHERE id = $1', [p.id]);
  return keys;
}

async function remove() {
  const d = await findOrg();
  const { mine } = await findAthletes();
  const moved = mine.filter((a) => a.department_id !== d?.id);
  let athletes = 0;
  const files = await withTx(async (c) => {
    const keys = [];
    {
      const { rows } = await c.query('SELECT id, photo_key FROM athletes WHERE department_id = $1 OR id = ANY($2)', [d?.id ?? null, mine.map((a) => a.id)]);
      athletes = rows.length;
      for (const p of rows) keys.push(...await removeAthlete(c, p));
      if (d) keys.push(...(await c.query('DELETE FROM list_submissions WHERE department_id = $1 RETURNING file_key', [d.id])).rows.map((r) => r.file_key));
    }
    const names = ACCOUNTS.map((a) => a.username);
    await c.query('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE username = ANY($1))', [names]);
    await c.query(`UPDATE users SET status = 'inactive', department_id = NULL, username = username || '-removed-' || id,
                   email = 'removed-' || id || '@example.invalid' WHERE username = ANY($1)`, [names]);
    if (d) await c.query('DELETE FROM departments WHERE id = $1', [d.id]);
    await audit({ username: 'console', action: 'testdata.remove', module: 'settings', details: { organization: CODE, accounts: names } }, c);
    return keys.filter(Boolean);
  });
  await Promise.all(files.map((k) => removeFile(k).catch(() => {})));
  for (const a of moved) console.log(`Also removed: test athlete ${a.full_name_en} (${a.code || 'no code'}), who had been moved to "${a.org || 'no organization'}".`);
  console.log(`Test data removed: ${d ? `${ORG_KM} (${d.code})` : 'the organization was already gone'}, ${athletes} athletes and their files; accounts ${ACCOUNTS.map((a) => a.username).join(' and ')} closed.`);
}

/* ---------------------------------------------------------------- invented pictures and scans */

const esc = (t) => String(t).replace(/[<&>]/g, (ch) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' })[ch]);
const portrait = (initials, female, i) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800">
  <rect width="600" height="800" fill="${['#dfe9f5', '#e8f1e4', '#f5ebe0', '#ece4f4'][i % 4]}"/>
  <circle cx="300" cy="300" r="135" fill="${female ? '#8c5a7a' : '#7a4b3a'}"/>
  <path d="M90 800 C110 560 490 560 510 800 Z" fill="${female ? '#8c5a7a' : '#7a4b3a'}"/>
  <text x="300" y="330" font-family="Kantumruy Pro, sans-serif" font-size="96" font-weight="bold" text-anchor="middle" fill="#fff">${esc(initials)}</text>
  <text x="300" y="770" font-family="Kantumruy Pro, sans-serif" font-size="30" text-anchor="middle" fill="#ffffff" opacity="0.85">TEST DATA</text></svg>`)).jpeg({ quality: 88 }).toBuffer();
/** A training picture: a ring seen from above, and a caption. */
const ringPicture = (caption, i) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800">
  <rect width="1200" height="800" fill="${['#2f3e55', '#3a2f55', '#553a2f'][i % 3]}"/>
  <rect x="300" y="100" width="600" height="560" fill="#2b6cb0"/><rect x="300" y="100" width="600" height="560" fill="none" stroke="#e53e3e" stroke-width="14"/>
  <rect x="322" y="122" width="556" height="516" fill="none" stroke="#fff" stroke-width="6"/><rect x="344" y="144" width="512" height="472" fill="none" stroke="#e53e3e" stroke-width="6"/>
  <rect x="290" y="90" width="28" height="28" fill="#e53e3e"/><rect x="882" y="642" width="28" height="28" fill="#3182ce"/>
  <rect x="0" y="690" width="1200" height="110" fill="#000" opacity="0.45"/>
  <text x="600" y="760" font-family="Kantumruy Pro, sans-serif" font-size="44" text-anchor="middle" fill="#fff">${esc(caption)} · TEST DATA</text></svg>`)).jpeg({ quality: 85 }).toBuffer();
const scan = (title, lines) => new Promise((resolve) => {
  const doc = new PDFDocument({ size: 'A5', margin: 40 });
  const chunks = []; doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks)));
  doc.fontSize(16).text(`${title} (TEST DATA)`, { align: 'center' }).moveDown();
  doc.fontSize(12); for (const l of lines) doc.text(l);
  doc.moveDown().fillColor('#b00').text('Invented for testing the NSTC system. Not a real document.');
  doc.end();
});

/* ---------------------------------------------------------------- the athletes */

// [Khmer family, given, English family, given, gender, date of birth, weight class (kg), height, team, details]
/** @type {[string, string, string, string, string, string, number, number, string, Record<string, any>][]} */
const ATHLETES = [
  ['សុខ', 'ពិសិដ្ឋ', 'Sok', 'Piseth', 'male', '2009-03-11', 48, 162, 'development', { school: ['វិទ្យាល័យព្រះស៊ីសុវត្ថិ', PP, '11', 'A', 'ព្រឹក', 'public'] }],
  ['ឈឹម', 'វណ្ណា', 'Chhim', 'Vanna', 'male', '2010-07-02', 51, 165, 'development', { school: ['វិទ្យាល័យបាក់ទូក', PP, '10', 'C', 'ល្ងាច', 'public'] }],
  ['ពៅ', 'ស្រីនិច', 'Pov', 'Sreynich', 'female', '2009-12-19', 45, 155, 'development', { school: ['វិទ្យាល័យឥន្ទ្រទេវី', PP, '11', 'B', 'ព្រឹក', 'public'] }],
  ['ម៉ៅ', 'ចន្ថា', 'Mao', 'Chantha', 'female', '2011-05-27', 48, 157, 'development', { school: ['វិទ្យាល័យហ៊ុនសែនតាខ្មៅ', 'កណ្ដាល', '9', 'A', 'ល្ងាច', 'public'] }],
  ['ហេង', 'សុវណ្ណ', 'Heng', 'Sovann', 'male', '2001-01-15', 57, 170, 'national', { rank: 'ជើងឯក', sea: 'មេដាយមាស', record: 'ឈ្នះ ២៤ ប្រកួតជាប់គ្នា (២០២៣-២០២៥)',
    work: ['ពលបាល', 'ការិយាល័យកីឡា', 'នាយកដ្ឋានអប់រំកាយ', 'អគ្គនាយកដ្ឋាននយោបាយ', 'ក្រសួងការពារជាតិ'], married: true }],
  ['លី', 'រតនៈ', 'Ly', 'Rattanak', 'male', '2003-09-08', 60, 172, 'national', { rank: 'ជើងឯក', sea: 'មេដាយប្រាក់', university: ['វិទ្យាស្ថានជាតិអប់រំកាយ និងកីឡា', 'គរុកោសល្យកីឡា', '3', '14', 'ល្ងាច', 'public'] }],
  ['គឹម', 'សំណាង', 'Kim', 'Samnang', 'male', '1999-04-22', 67, 176, 'national', { rank: 'អនុជើងឯក', sea: 'មេដាយសំរិទ្ធ',
    work: ['មន្ត្រី', 'ការិយាល័យរដ្ឋបាល', 'នាយកដ្ឋានកីឡា', 'អគ្គនាយកដ្ឋានកីឡា', 'ក្រសួងអប់រំ យុវជន និងកីឡា'], contract: true }],
  ['ទេព', 'បុរី', 'Tep', 'Borey', 'male', '2004-11-30', 71, 179, 'national', { rank: 'ជើងឯក', university: ['សាកលវិទ្យាល័យភូមិន្ទភ្នំពេញ', 'អប់រំកាយ និងកីឡា', '2', '30', 'ព្រឹក', 'public'] }],
  ['ស៊ុន', 'សុភ័ក្ត្រា', 'Sun', 'Sopheaktra', 'female', '2002-06-14', 51, 160, 'national', { rank: 'ជើងឯក', sea: 'មេដាយមាស', occupation: 'private' }],
  ['ខៀវ', 'រស្មី', 'Khiev', 'Reaksmey', 'female', '2005-02-03', 54, 163, 'national', { rank: 'លេខ ៣', university: ['សាកលវិទ្យាល័យន័រតុន', 'គ្រប់គ្រងពាណិជ្ជកម្ម', '1', '22', 'សៅរ៍-អាទិត្យ', 'private'] }],
];
/** Ten others for --org: never the same people as above, so --reset and --remove of KK-TEST cannot take them away. */
/** @type {typeof ATHLETES} */
const OWN_ATHLETES = [
  ['ចាន់', 'វិចិត្រ', 'Chan', 'Vichet', 'male', '2009-06-18', 51, 166, 'development', { school: ['វិទ្យាល័យបាក់ទូក', PP, '11', 'A', 'ព្រឹក', 'public'] }],
  ['នួន', 'ដារ៉ា', 'Nuon', 'Dara', 'male', '2010-02-09', 54, 168, 'development', { school: ['វិទ្យាល័យព្រះស៊ីសុវត្ថិ', PP, '10', 'B', 'ល្ងាច', 'public'] }],
  ['សេង', 'ស្រីពៅ', 'Seng', 'Sreypov', 'female', '2010-10-05', 45, 154, 'development', { school: ['វិទ្យាល័យឥន្ទ្រទេវី', PP, '10', 'A', 'ព្រឹក', 'public'] }],
  ['ឡុង', 'មុន្នី', 'Long', 'Mony', 'male', '2011-08-21', 48, 160, 'development', { school: ['វិទ្យាល័យហ៊ុនសែនតាខ្មៅ', 'កណ្ដាល', '9', 'C', 'ល្ងាច', 'public'] }],
  ['អ៊ុំ', 'តារា', 'Um', 'Tara', 'male', '2000-05-12', 60, 173, 'national', { rank: 'ជើងឯក', sea: 'មេដាយមាស', married: true,
    work: ['ពលបាល', 'ការិយាល័យកីឡា', 'នាយកដ្ឋានអប់រំកាយ', 'អគ្គនាយកដ្ឋាននយោបាយ', 'ក្រសួងការពារជាតិ'] }],
  ['ផាន', 'សុខា', 'Phan', 'Sokha', 'male', '2002-12-03', 63, 174, 'national', { rank: 'អនុជើងឯក', sea: 'មេដាយប្រាក់', university: ['វិទ្យាស្ថានជាតិអប់រំកាយ និងកីឡា', 'គរុកោសល្យកីឡា', '4', '13', 'ព្រឹក', 'public'] }],
  ['ទូច', 'ម៉ាលីន', 'Touch', 'Malin', 'female', '2003-03-27', 48, 158, 'national', { rank: 'ជើងឯក', sea: 'មេដាយសំរិទ្ធ', occupation: 'private' }],
  ['ប៉ែន', 'រិទ្ធី', 'Pen', 'Rithy', 'male', '1998-09-14', 71, 178, 'national', { rank: 'ជើងឯក', married: true, contract: true,
    work: ['មន្ត្រី', 'ការិយាល័យរដ្ឋបាល', 'នាយកដ្ឋានកីឡា', 'អគ្គនាយកដ្ឋានកីឡា', 'ក្រសួងអប់រំ យុវជន និងកីឡា'] }],
  ['ជា', 'សុវណ្ណារី', 'Chea', 'Sovannary', 'female', '2004-07-30', 57, 165, 'national', { rank: 'អនុជើងឯក', university: ['សាកលវិទ្យាល័យភូមិន្ទភ្នំពេញ', 'អប់រំកាយ និងកីឡា', '3', '29', 'ព្រឹក', 'public'] }],
  ['យិន', 'វិសាល', 'Yin', 'Visal', 'male', '2005-01-11', 67, 175, 'national', { rank: 'លេខ ៣', university: ['សាកលវិទ្យាល័យន័រតុន', 'គ្រប់គ្រងពាណិជ្ជកម្ម', '2', '21', 'សៅរ៍-អាទិត្យ', 'private'] }],
];
/** Their invented numbers (ID card, passport, bank, phone) continue from here, so they differ from the ten above. */
const OWN_FROM = 20;
const FATHERS = [['សុខ ចាន់', 'កសិករ'], ['ហេង សំអាត', 'អាជីវករ'], ['លី បូរ៉ា', 'គ្រូបង្រៀន'], ['គឹម សេង', 'មន្ត្រីរាជការ'], ['ពៅ ណារិន', 'កម្មករ'], ['ម៉ៅ សុផល', 'អ្នកបើកបរ']];
const MOTHERS = [['ចាន់ ស្រីមុំ', 'មេផ្ទះ'], ['ស៊ុន ធារី', 'អាជីវករ'], ['ឈឹម សុគន្ធា', 'គ្រូបង្រៀន'], ['សេង ចន្ថា', 'កសិករ'], ['ឡុង សុភាព', 'គិលានុបដ្ឋាយិកា'], ['ខៀវ ម៉ាលី', 'ជាងកាត់ដេរ']];
const PLACES = [['ទួលស្វាយព្រៃ ១', 'បឹងកេងកង', 'ចំការមន', PP], ['ភូមិ ៣', 'ទឹកល្អក់ ១', 'ទួលគោក', PP], ['ភូមិព្រែកតាកូវ', 'ព្រែកតាកូវ', 'តាខ្មៅ', 'កណ្ដាល'],
  ['ភូមិកំពង់ចាម', 'កំពង់ចាម', 'កំពង់ចាម', 'កំពង់ចាម'], ['ភូមិវាលវង់', 'វាលវង់', 'ក្រុងសៀមរាប', 'សៀមរាប'], ['ភូមិស្ទឹងមានជ័យ', 'ស្ទឹងមានជ័យ', 'មានជ័យ', PP]];
const CLUBS = ['ក្លឹបគុនខ្មែរ ទេពអប្សរ (សាកល្បង)', 'ក្លឹបគុនខ្មែរ អង្គរ (សាកល្បង)', 'ក្លឹបគុនខ្មែរ មេគង្គ (សាកល្បង)'];
const yearStart = new Date().getMonth() >= 8 ? new Date().getFullYear() : new Date().getFullYear() - 1; // the school year begins in September
const SCHOOL_YEAR = `${yearStart}-${yearStart + 1}`;
const SIZES = (h) => (h >= 176 ? ['L', '43', '32'] : h >= 168 ? ['M', '41', '30'] : h >= 160 ? ['S', '39', '28'] : ['XS', '37', '26']);
const khmerDigits = (n) => String(n).replace(/[0-9]/g, (d) => '០១២៣៤៥៦៧៨៩'[Number(d)]);
const weightClass = (kg) => `ទម្ងន់ ${khmerDigits(kg)} គីឡូក្រាម`;

const athleteCode = (i) => `KKT-${String(i + 1).padStart(3, '0')}`;
const fakeId = (i) => String(110200300 + i * 7919);
const fakePhone = (i) => `0${[12, 15, 17, 69, 70, 77, 85, 89, 92, 96][i % 10]} ${String(410 + i * 37).slice(0, 3)} ${String(100 + i * 53).slice(-3)}`;
const fakeAccount = (i) => `0002-${String(20000 + i * 1373).slice(-5)}-${String(100 + i * 91).slice(-3)}`;
const place = (i, house) => { const [village, commune, district, province] = PLACES[i % PLACES.length]; return { house: String(house), street: String(100 + i * 7), village, commune, district, province }; };
const slug = (fe, ge) => `${fe}.${ge}`.toLowerCase().replace(/[^a-z.]/g, '');

function profileFields(p, i) {
  const x = p.x; const [shirt, shoe, pants] = SIZES(p.height); const born = Number(p.dob.slice(0, 4)); const national = p.team === 'national';
  /** @type {Record<string, any>} */
  const f = {
    birth_city: PLACES[i % PLACES.length][3], residence: PLACES[(i + 2) % PLACES.length][3], citizenship: 'ខ្មែរ', foreign_languages: 'អង់គ្លេស (មធ្យម)',
    higher_education: x.university ? `${x.university[1]}, ${x.university[0]}` : null,
    current_job: x.work ? x.work[0] : x.university ? 'និស្សិត' : x.school ? 'សិស្ស' : 'កីឡាករ', national_league: CLUBS[i % CLUBS.length],
    facebook: `www.facebook.com/${slug(p.fe, p.ge)}.test`, telegram: `@${slug(p.fe, p.ge).replace('.', '_')}_test`,
    spouse_children: x.married ? 'មានប្រពន្ធ ១ និងកូន ១' : null,
    ethnicity: 'ខ្មែរ', email: `${slug(p.fe, p.ge)}@example.invalid`,
    father_name: FATHERS[i % FATHERS.length][0], father_job: FATHERS[i % FATHERS.length][1], mother_name: MOTHERS[i % MOTHERS.length][0], mother_job: MOTHERS[i % MOTHERS.length][1],
    birth_place: place(i, 10 + i), address: place(i + 3, 20 + i * 3),
    blood_group: ['A', 'B', 'AB', 'O'][i % 4], height_cm: p.height, weight_kg: p.kg + 1, shoe_size: shoe, shirt_size: shirt, pants_size: pants, discipline: weightClass(p.kg),
    best_result: { result: national ? 'ឈ្នះដោយសន្លប់ (KO) ទឹកទី ២' : 'ឈ្នះដោយពិន្ទុ', discipline: weightClass(p.kg),
      competition: national ? 'ជើងឯកគុនខ្មែរថ្នាក់ជាតិ ២០២៥' : 'ការប្រកួតគុនខ្មែរយុវជន ២០២៥', venue: 'ពហុកីឡដ្ឋានជាតិ' },
    started_year: Math.min(2022, born + 9), club: CLUBS[(i + 1) % CLUBS.length], national_team_year: national ? Math.max(2019, born + 18) : null,
    education_level: x.university ? 'បរិញ្ញាបត្រ (កំពុងសិក្សា)' : x.school ? `ថ្នាក់ទី ${x.school[2]}` : 'មធ្យមសិក្សាទុតិយភូមិ',
    foreign_language: 'អង់គ្លេស', language_level: 'fair', marital_status: x.married ? 'married' : 'single',
    id_card_no: p.idNo, id_card_expiry: '2031-12-31', passport_no: p.passportNo, passport_expiry: p.passportExpiry,
    national_championship: { year: 2025, discipline: weightClass(p.kg), venue: 'ពហុកីឡដ្ឋានជាតិ', rank: x.rank || 'លេខ ២' },
    sea_participated: x.sea ? 'yes' : 'no', sea_games: x.sea ? [{ edition: '32', year: 2023, country: 'កម្ពុជា', result: x.sea }] : undefined,
    intl_participated: national ? 'yes' : 'no',
    international: national ? [{ competition: 'ការប្រកួតគុនខ្មែរអន្តរជាតិ (សាកល្បង)', year: 2025, country: 'កម្ពុជា', result: x.rank === 'ជើងឯក' ? 'លេខ ១' : 'លេខ ៣' }] : undefined,
    record: x.record, bank_account: p.bankAccount,
  };
  if (x.school) { const [name, province, grade, class_name, shift, sector] = x.school; Object.assign(f, { occupation: 'student', school: { name, province, grade, class_name, shift: shiftOf(shift), academic_year: SCHOOL_YEAR, sector } }); }
  if (x.university) { const [name, major, year, generation, shift, sector] = x.university; Object.assign(f, { occupation: 'university', university: { name, major, year, generation, ...studyTime(shift), academic_year: SCHOOL_YEAR, sector, province: PP } }); }
  if (x.work) { const [position, office, department, general_department, ministry] = x.work; Object.assign(f, { occupation: x.contract ? 'contract_officer' : 'civil_servant', work: { position, office, department, general_department, ministry, province: PP } }); }
  if (x.occupation) f.occupation = x.occupation;
  return f;
}

/** Random password that meets the policy (upper, lower, digit, symbol, 16 characters) and is easy to type. */
function password() {
  const pick = (s, n) => Array.from({ length: n }, () => s[randomInt(s.length)]).join('');
  const lower = 'abcdefghijkmnpqrstuvwxyz', upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ', digit = '23456789';
  return `${pick(upper, 1)}${pick(lower, 4)}-${pick(digit, 4)}-${pick(upper, 2)}${pick(lower, 3)}#${randomBytes(1)[0] % 10}`;
}

/** Test results per training phase: discipline, then the results of the preparation, pre-competition and competition phases. */
/** @type {[string, Record<string, number[]>][]} */
const TESTS = [['រត់ ៣០០០ ម៉ែត្រ (នាទី)', { preparation: [13.4, 13.1, 12.9], pre_competition: [12.8, 12.7], competition: [12.6, 12.4] }],
  ['ទាត់ពោង ៣០ វិនាទី (ដង)', { preparation: [38, 40, 41], pre_competition: [41, 42], competition: [43, 45] }]];
const PHASE_MONTH = { preparation: 1, pre_competition: 4, competition: 6 };
/** Does the database know the pre-competition phase (migration 025)? Until the server is updated, that phase is left out. */
const hasPreCompetition = (await pool.query("SELECT 1 FROM pg_constraint WHERE conname = 'person_tests_sequence_type_check' AND pg_get_constraintdef(oid) LIKE '%pre_competition%'")).rowCount > 0;

/** Each athlete differs a little: counts by whole numbers, times by tenths. */
async function addTests(c, id, i, season, admin, only = Object.keys(PHASE_MONTH)) {
  for (const [discipline, phases] of TESTS) {
    for (const phase of only) {
      if (phase === 'pre_competition' && !hasPreCompetition) continue;
      const rows = phases[phase].map((r, k) => ({ date: `${season}-${String(PHASE_MONTH[phase] + k).padStart(2, '0')}-15`, result: String(r > 20 ? r + (i % 4) : Number((r + (i % 4) * 0.3).toFixed(1))) }));
      await c.query(`INSERT INTO person_tests(person_type, person_id, sport_type, discipline, sequence_type, year, phases, created_by) VALUES ('athlete',$1,'គុនខ្មែរ',$2,$3,$4,$5,$6)`,
        [id, discipline, phase, season, JSON.stringify(rows), admin]);
    }
  }
}

/* ---------------------------------------------------------------- start */

let toAdd = ATHLETES.map((a, i) => ({ a, i }));
if (OWN) {
  const mine = (await pool.query(`SELECT id, photo_key, national_id, last_name_en, given_name_en, full_name_en FROM athletes WHERE national_id = ANY($1)`,
    [OWN_ATHLETES.map((_, i) => fakeId(OWN_FROM + i))])).rows
    .filter((x) => OWN_ATHLETES.some(([, , fe, ge], i) => x.national_id === fakeId(OWN_FROM + i) && x.last_name_en === fe && x.given_name_en === ge));
  if (process.argv.includes('--remove')) {
    const files = await withTx(async (c) => {
      const keys = [];
      for (const p of mine) keys.push(...await removeAthlete(c, p));
      await audit({ username: 'console', action: 'testdata.remove', module: 'settings', details: { organization: OWN, athletes: mine.length } }, c);
      return keys.filter(Boolean);
    });
    await Promise.all(files.map((k) => removeFile(k).catch(() => {})));
    console.log(`Removed ${mine.length} of the ten invented athletes. The organization and everybody else in it stay.`);
    await pool.end(); process.exit(0);
  }
  toAdd = OWN_ATHLETES.map((a, i) => ({ a, i: OWN_FROM + i })).filter(({ i }) => !mine.some((x) => x.national_id === fakeId(i)));
  // Athletes added before the pre-competition phase existed get their results of it now.
  if (hasPreCompetition && mine.length) {
    const n = await withTx(async (c) => {
      const { rows } = await c.query(`SELECT a.id, a.national_id, max(t.year) AS year FROM athletes a JOIN person_tests t ON t.person_type = 'athlete' AND t.person_id = a.id AND t.discipline = ANY($2)
        WHERE a.id = ANY($1) GROUP BY a.id HAVING NOT bool_or(t.sequence_type = 'pre_competition')`, [mine.map((x) => x.id), TESTS.map(([d]) => d)]);
      for (const x of rows) await addTests(c, x.id, OWN_FROM + OWN_ATHLETES.findIndex((_, i) => fakeId(OWN_FROM + i) === x.national_id), x.year, null, ['pre_competition']);
      return rows.length;
    });
    if (n) console.log(`Added the pre-competition phase (ដំណាក់កាលត្រៀមប្រកួត) to the test results of ${n} athletes.`);
  } else if (!hasPreCompetition) console.log('Note: the results of the pre-competition phase are left out until the server is updated (docker compose build, then up -d). Run this again afterwards.');
  // University students added before the 2027 forms get their class days and shift now.
  const gaps = await pool.query(`SELECT id, national_id, profile -> 'university' AS university FROM athletes WHERE id = ANY($1) AND profile ->> 'occupation' = 'university'
    AND (profile #>> '{university,class_days}' IS NULL OR profile #>> '{university,shift}' IS NULL)`, [mine.map((x) => x.id)]);
  for (const x of gaps.rows) {
    const uni = OWN_ATHLETES.find((_, i) => fakeId(OWN_FROM + i) === x.national_id)?.[9].university;
    if (uni) await pool.query("UPDATE athletes SET profile = jsonb_set(profile, '{university}', $2::jsonb) WHERE id = $1", [x.id, JSON.stringify({ ...studyTime(uni[4]), ...x.university })]);
  }
  if (gaps.rows.length) console.log(`Added the class days and shift of ${gaps.rows.length} university students.`);
  if (!toAdd.length) { console.log('The ten athletes are already there; nobody was added.'); await pool.end(); process.exit(0); }
} else {
  if (process.argv.includes('--remove')) { await remove(); await pool.end(); process.exit(0); }
  const reset = process.argv.includes('--reset');
  const found = await findAthletes();
  if (found.others.length) { // checked first, so that --reset does not remove the old copy and then fail to add the new one
    console.error('Nothing changed. These athletes are not part of the test data but use its codes; give them another code first:');
    for (const a of found.others) console.error(`  ${a.code}  ${a.full_name_en}  (${a.org || 'no organization'})`);
    process.exit(1);
  }
  if (reset) await remove();
  else {
    const org = await findOrg();
    if (org || found.mine.length) {
      console.error(`${org ? `The test organization ${org.code} is` : `${found.mine.length} of the test athletes are`} already there. Run with --reset to make the test data again, or --remove to take it away.`);
      process.exit(1);
    }
    const taken = (await pool.query('SELECT username FROM users WHERE username = ANY($1)', [ACCOUNTS.map((a) => a.username)])).rows;
    if (taken.length) { console.error(`These accounts already exist: ${taken.map((r) => r.username).join(', ')}. Run with --reset.`); process.exit(1); }
  }
}

/* ---------------------------------------------------------------- add it */

const result = await withTx(async (c) => {
  // An organization of your own keeps its sport and details; only what does not exist yet is made.
  const own = OWN ? (await c.query('SELECT id, name_km, name_en, sport_id FROM departments WHERE code = $1', [OWN])).rows[0] : null;
  const sport = own?.sport_id ?? (await c.query("SELECT id FROM sports WHERE code = 'KK' OR lower(name_en) IN ('kun khmer', 'kunkhmer') ORDER BY (code = 'KK') DESC LIMIT 1")).rows[0]?.id
    ?? (await c.query("INSERT INTO sports(code, name_km, name_en) VALUES ('KK', 'គុនខ្មែរ', 'Kun Khmer') RETURNING id")).rows[0].id;
  const orgKm = OWN ? own?.name_km ?? 'សហព័ន្ធគុនខ្មែរ' : ORG_KM;
  const orgEn = OWN ? own?.name_en ?? 'Kun Khmer Federation' : ORG_EN;
  const dept = own?.id ?? (await c.query(`INSERT INTO departments(code, name_km, name_en, sport_id, org_label, group_type, phone, email, address)
    VALUES ($1, $2, $4, $3, 'សហព័ន្ធ', 'core', $6, $5, $7) RETURNING id`,
  [OWN || CODE, orgKm, sport, orgEn, OWN ? null : ORG_EMAIL, OWN ? null : '+855 23 000 000', OWN ? null : 'ពហុកីឡដ្ឋានជាតិ, រាជធានីភ្នំពេញ'])).rows[0].id;
  // Codes: KKT-001… for the test organization; in your own the next free ones, KKF-001…
  const used = new Set((await c.query('SELECT athlete_code::text AS code FROM athletes WHERE athlete_code IS NOT NULL')).rows.map((x) => x.code.toUpperCase()));
  let next = 0;
  const codeFor = (i) => { if (!OWN) return athleteCode(i); let code; do { next += 1; code = `${OWN}-${String(next).padStart(3, '0')}`; } while (used.has(code)); return code; };
  const { rows: [{ season }] } = await c.query('SELECT max(season) AS season FROM team_programmes');
  const programmes = Object.fromEntries((await c.query('SELECT team, id FROM team_programmes WHERE season = $1', [season])).rows.map((r) => [r.team, r.id]));
  if (!programmes.development || !programmes.national) throw new Error(`The ${season} teams are missing: add the season under System settings first.`);
  const admin = (await c.query("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key = 'super_admin' ORDER BY u.id LIMIT 1")).rows[0]?.id ?? null;
  let files = 0;
  const store = async (area, buffer, name, types) => { files += 1; return saveFile(area, { buffer, originalname: name }, types); };

  for (const { i, a: [fk, gk, fe, ge, gender, dob, kg, height, team, x] } of toAdd) {
    const p = { fk, gk, fe, ge, gender, dob, kg, height, team, x, idNo: fakeId(i), bankAccount: fakeAccount(i),
      passportNo: `N${String(3101000 + i * 1311)}`, passportExpiry: `20${29 + (i % 4)}-0${1 + (i % 9)}-15` };
    const name = `${fe.toUpperCase()} ${ge.toUpperCase()}`;
    const photo = await store('photos', await portrait(`${fe[0]}${ge[0]}`, gender === 'female', i), `photo-${fe}-${ge}.jpg`, ['jpg']);
    const { rows: [{ id }] } = await c.query(`INSERT INTO athletes(last_name_km, given_name_km, last_name_en, given_name_en, full_name_km, full_name_en, gender, date_of_birth,
        phone, nationality, department_id, sport_id, level, photo_key, profile, status, athlete_code, national_id, address, joined_on, created_by)
      VALUES ($1,$2,$3,$4,$1 || ' ' || $2,$3 || ' ' || $4,$5,$6,$7,'KH',$8,$9,$10,$11,$12,'active',$13,$14,$15,$16,$17) RETURNING id`,
    [fk, gk, fe, ge, gender, dob, fakePhone(i), dept, sport, team === 'national' ? 'senior' : 'development', photo.key,
      JSON.stringify(sealProfile(profileSchema.parse(profileFields(p, i)))), codeFor(i), p.idNo,
      `ផ្ទះលេខ ${20 + i * 3}, ${PLACES[(i + 3) % PLACES.length].join(', ')}`, team === 'national' ? '2020-01-15' : '2024-09-01', admin]);
    await c.query("INSERT INTO programme_people(programme_id, person_type, person_id, added_by) VALUES ($1,'athlete',$2,$3)", [programmes[team], id, admin]);

    const passport = await store('documents', await scan('Passport', [`Name: ${name}`, `Number: ${p.passportNo}`, 'Nationality: KH', `Valid until: ${p.passportExpiry}`]), `passport-${fe}-${ge}.pdf`, ['pdf']);
    await c.query(`INSERT INTO documents(holder_type, holder_id, doc_type, doc_number, issuing_authority, issue_date, expiry_date, file_key, file_name, file_mime, file_size, file_sha256,
        nationality, verification, verified_by, verified_at, created_by) VALUES ('athlete',$1,'passport',$2,'ក្រសួងមហាផ្ទៃ',$3,$4,$5,$6,$7,$8,$9,'KH','verified',$10,now(),$10)`,
    [id, p.passportNo, `20${19 + (i % 4)}-0${1 + (i % 9)}-15`, p.passportExpiry, passport.key, passport.name, passport.mime, passport.size, passport.sha256, admin]);
    const licNo = `${OWN || 'KKT'}-LIC-${season}-A${id}`;
    const licence = await store('documents', await scan('Licence', [`Name: ${name}`, 'Sport: Kun Khmer', `Licence: ${licNo}`]), `licence-${fe}-${ge}.pdf`, ['pdf']);
    await c.query(`INSERT INTO documents(holder_type, holder_id, doc_type, doc_number, issuing_authority, issue_date, expiry_date, file_key, file_name, file_mime, file_size, file_sha256,
        sport_id, school_year, verification, verified_by, verified_at, created_by) VALUES ('athlete',$1,'license',$2,$3,$11,$12,$4,$5,$6,$7,$8,$9,$11,'verified',$10,now(),$10)`,
    [id, licNo, orgKm, licence.key, licence.name, licence.mime, licence.size, licence.sha256, sport, admin, `${yearStart}-09-01`, `${yearStart + 1}-08-31`]);

    for (const [k, [en, km]] of [['Training session', 'ការហ្វឹកហាត់ប្រចាំថ្ងៃ'], ['National championship 2025', 'ការប្រកួតជើងឯកថ្នាក់ជាតិ ២០២៥']].entries()) {
      const full = await ringPicture(`${fe} ${ge} – ${en}`, i + k);
      const file = await store('media', full, `media-${fe}-${ge}-${k + 1}.jpg`, ['jpg']);
      const thumb = await store('media', await sharp(full).resize(480).jpeg({ quality: 82 }).toBuffer(), 'thumb.jpg', ['jpg']);
      await c.query(`INSERT INTO person_media(person_type, person_id, file_key, thumb_key, file_name, file_mime, file_size, file_sha256, width, height, caption, uploaded_by)
        VALUES ('athlete',$1,$2,$3,$4,$5,$6,$7,1200,800,$8,$9)`, [id, file.key, thumb.key, file.name, file.mime, file.size, file.sha256, km, admin]);
    }
    const medals = team === 'national' ? [['gold', 'ជើងឯកគុនខ្មែរថ្នាក់ជាតិ', 2025], ...(x.sea ? [[{ 'មេដាយមាស': 'gold', 'មេដាយប្រាក់': 'silver', 'មេដាយសំរិទ្ធ': 'bronze' }[x.sea], 'ស៊ីហ្គេមលើកទី៣២', 2023]] : [])]
      : [['silver', 'ការប្រកួតគុនខ្មែរយុវជនថ្នាក់ជាតិ', 2025]];
    for (const [medal, competition, year] of medals) {
      await c.query(`INSERT INTO medals(person_type, person_id, medal, competition, year, notes, status, reviewed_by, reviewed_at, created_by)
        VALUES ('athlete',$1,$2,$3,$4,$5,'accepted',$6,now(),$6)`, [id, medal, competition, year, weightClass(kg), admin]);
    }
    const { rows: [person] } = await c.query('SELECT phone, sport_id, profile FROM athletes WHERE id = $1', [id]);
    const { rows: [sub] } = await c.query(`INSERT INTO form_submissions(person_type, person_id, year, programme_id, details, status, reviewed_by, reviewed_at, created_by)
      VALUES ('athlete',$1,$2,$4,$5,'accepted',$3,now(),$3) RETURNING id`, [id, season, admin, programmes[team], JSON.stringify(detailsOf('athlete', person))]);
    for (const slot of ['contract_athlete_1', 'record_athlete']) {
      const f = await store('submissions', await scan(slot.startsWith('contract') ? 'Signed contract' : 'Signed individual record', [`Name: ${name}`, `Year: ${season}`]), `${slot}-${fe}-${ge}.pdf`, ['pdf']);
      await c.query(`INSERT INTO form_submission_files(submission_id, slot, file_key, file_name, file_mime, file_size, file_sha256, uploaded_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [sub.id, slot, f.key, f.name, f.mime, f.size, f.sha256, admin]);
    }
    await addTests(c, id, i, season, admin);
    const bank = await store('bank', await scan('ACLEDA bank book', [`Account holder: ${name}`, `Account number: ${p.bankAccount}`, 'Currency: KHR']), `bank-book-${fe}-${ge}.pdf`, ['pdf']);
    await c.query(`INSERT INTO bank_proofs(person_type, person_id, file_key, file_name, file_mime, file_size, file_sha256, status, uploaded_by, reviewed_by, reviewed_at)
      VALUES ('athlete',$1,$2,$3,$4,$5,$6,'verified',$7,$7,now())`, [id, bank.key, bank.name, bank.mime, bank.size, bank.sha256, admin]);
  }

  const created = [];
  for (const a of OWN ? [] : ACCOUNTS) {
    const role = (await c.query('SELECT id FROM roles WHERE key = $1', [a.role])).rows[0].id;
    const org = (await c.query('SELECT id FROM departments WHERE code = $1', [a.org])).rows[0]?.id ?? null;
    const { rows: [u] } = await c.query(`INSERT INTO users(username, email, full_name_km, full_name_en, role_id, department_id, status, password_hash)
      VALUES ($1, $2, $3, $4, $5, $6, 'active', '!') RETURNING id`, [a.username, `${a.username}@example.invalid`, a.km, a.en, role, org]);
    const pw = password();
    await setPassword(c, u.id, pw);
    created.push({ ...a, password: pw });
  }
  await audit({ username: 'console', action: 'testdata.load', module: 'settings', details: { organization: OWN || CODE, athletes: toAdd.length, accounts: created.map((a) => a.username) } }, c);
  return { season, files, created, org: `${orgKm} / ${orgEn}`, isNew: Boolean(OWN && !own) };
});

if (OWN) {
  const n = (team) => toAdd.filter(({ a }) => a[8] === team).length;
  if (result.isNew) console.log(`${OWN} did not exist, so it was created.`);
  console.log(`Added ${toAdd.length} invented athletes to ${result.org} (${OWN}): ${n('development')} on the ${result.season} development team, ${n('national')} on the national team.`);
  console.log(`Every tab of each of them is filled in (${result.files} files). Nobody else was changed and no accounts were made.`);
  await pool.end(); process.exit(0);
}
console.log(`Test data added: ${ORG_KM} (${CODE}) with ${ATHLETES.length} athletes, registered to the ${result.season} development team (4)`);
console.log(`and national team (6). Every tab of every athlete is filled in (${result.files} files).`);
console.log('');
console.log('Accounts (the passwords are shown only now: write them down):');
for (const a of result.created) console.log(`  ${(a.role === 'system_admin' ? 'System Administrator' : 'Organization Representative').padEnd(29)} ${a.username.padEnd(14)} ${a.password}`);
if (process.env.NODE_ENV === 'production') console.log('\nadmin.test is asked to set up two-step verification (an authenticator app) at its first sign-in.');
await pool.end();
