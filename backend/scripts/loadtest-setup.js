// DEVELOPMENT / STAGING ONLY: fills an EMPTY database with a realistic volume of data for the load test
// (scripts/loadtest.js): organizations, athletes and coaches with photos, a card design and the official forms.
// Refuses to run in production or on a database that already has athletes.
//
// Usage (from backend/):
//   DATABASE_URL=postgres://…/nstc_load STORAGE_DIR=/tmp/nstc-load-storage MFA_ENFORCED=false \
//   LT_FORMS="/path/contract-and-record.pdf,/path/other-forms.pdf" LT_CARD_FRONT=front.png LT_CARD_BACK=back.png \
//   node scripts/loadtest-setup.js
//
// LT_FORMS (the official PDFs) and LT_CARD_FRONT / LT_CARD_BACK (the card artwork) are optional: without them the form
// scenario is skipped and plain artwork is generated. Sizes: LT_ORGS (40), LT_ATHLETES (2500), LT_COACHES (400).
// Creates the sign-in account "loadtest" (password printed at the end) as a Super Administrator.
import fs from 'node:fs/promises';
import sharp from 'sharp';

if (process.env.NODE_ENV === 'production') { console.error('Refusing to run in production.'); process.exit(1); }
process.env.MFA_ENFORCED = 'false';
process.env.LOGIN_RATE_LIMIT ||= '100000';

const { pool, withTx } = await import('../src/db/pool.js');
const { migrate } = await import('../src/db/migrate.js');
const { seed } = await import('../src/db/seed.js');
const { saveFile } = await import('../src/lib/storage.js');
const { setPassword } = await import('../src/lib/password.js');
const { createApp } = await import('../src/app.js');

const ORGS = Number(process.env.LT_ORGS || 40);
const ATHLETES = Number(process.env.LT_ATHLETES || 2500);
const COACHES = Number(process.env.LT_COACHES || 400);
const PASSWORD = process.env.LT_PASSWORD || 'Load-Test#Kampuchea-2026';

await migrate({ log: () => {} });
await seed({ log: () => {} });
const { rows: [{ n }] } = await pool.query('SELECT count(*)::int AS n FROM athletes');
if (n > 0) { console.error('This database already has athletes. Use an empty database for the load test.'); process.exit(1); }

let r = 20260;
const rnd = (k) => { r = (r * 1103515245 + 12345) % 2147483648; return (r >>> 12) % k; };
const pick = (a) => a[rnd(a.length)];
const FAMILY = [['សុខ', 'Sok'], ['ចាន់', 'Chan'], ['ហេង', 'Heng'], ['លី', 'Ly'], ['គឹម', 'Kim'], ['ស៊ុន', 'Sun'], ['ពៅ', 'Pov'], ['ម៉ៅ', 'Mao'], ['ឈឹម', 'Chhim'], ['សេង', 'Seng']];
const MALE = [['ដារា', 'Dara'], ['វិសាល', 'Visal'], ['សុភ័ក្រ', 'Sopheak'], ['រតនា', 'Rathana'], ['ពិសិដ្ឋ', 'Piseth'], ['វណ្ណៈ', 'Vanna'], ['សុវណ្ណារិទ្ធ', 'Sovannarith']];
const FEMALE = [['ស្រីពៅ', 'Sreypov'], ['ពិសី', 'Pisey'], ['សុភា', 'Sophea'], ['ចន្ថា', 'Chantha'], ['ធីតា', 'Thida'], ['ម៉ាលីស', 'Malis'], ['សុគន្ធា', 'Sokunthea']];
const person = () => {
  const female = rnd(5) < 2; const [fk, fe] = pick(FAMILY); const [gk, ge] = pick(female ? FEMALE : MALE);
  return { km: `${fk} ${gk}`, en: `${fe} ${ge}`, gender: female ? 'female' : 'male' };
};
const iso = (d) => d.toISOString().slice(0, 10);

// Photos like the ones the crop window uploads (JPEG up to 2400 px, about 0.5–1.5 MB): 12 different pictures, shared.
console.log('Making photos…');
const photoKeys = [];
for (let i = 0; i < 12; i++) {
  const w = 150; const h = 200; const raw = Buffer.alloc(w * h * 3);
  for (let p = 0; p < raw.length; p++) raw[p] = (rnd(256) + (p % 3) * 40 + i * 15) & 255;
  const buffer = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).resize(1800, 2400, { kernel: 'cubic' }).blur(1.2).jpeg({ quality: 92 }).toBuffer();
  photoKeys.push((await saveFile('photos', { buffer, originalname: `photo-${i}.jpg` }, ['jpg'])).key);
}

console.log(`Adding ${ORGS} organizations, ${ATHLETES} athletes and ${COACHES} coaches…`);
await withTx(async (c) => {
  const sports = [];
  for (const [code, km, en] of [['TKD', 'តេក្វាន់ដូ', 'Taekwondo'], ['JUDO', 'យូដូ', 'Judo'], ['ATH', 'អត្តពលកម្ម', 'Athletics'], ['FB', 'បាល់ទាត់', 'Football'],
    ['VB', 'បាល់ទះ', 'Volleyball'], ['SWIM', 'ហែលទឹក', 'Swimming'], ['BOX', 'ប្រដាល់', 'Boxing'], ['PET', 'ប៉េតង់', 'Petanque']]) {
    sports.push((await c.query('INSERT INTO sports(code, name_km, name_en) VALUES ($1,$2,$3) ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en RETURNING id', [code, km, en])).rows[0].id);
  }
  const depts = [];
  for (let i = 0; i < ORGS; i++) {
    depts.push((await c.query(`INSERT INTO departments(code, name_km, name_en, sport_id, org_label) VALUES ($1,$2,$3,$4,'សហព័ន្ធ') RETURNING id`,
      [`LT${String(i + 1).padStart(2, '0')}`, `សហព័ន្ធកីឡាសាកល្បង ${i + 1}`, `Load Test Federation ${i + 1}`, sports[i % sports.length]])).rows[0].id);
  }
  const today = new Date();
  const coachIds = depts.map(() => []);
  for (let k = 0; k < COACHES; k++) {
    const d = k % ORGS; const p = person();
    coachIds[d].push((await c.query(`INSERT INTO coaches(full_name_km, full_name_en, gender, department_id, sport_id, date_of_birth, photo_key, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'active') RETURNING id`,
    [p.km, p.en, p.gender, depts[d], sports[d % sports.length], iso(new Date(today.getFullYear() - 30 - rnd(25), rnd(12), 1 + rnd(27))), pick(photoKeys)])).rows[0].id);
  }
  for (let k = 0; k < ATHLETES; k++) {
    const d = k % ORGS; const p = person();
    const { rows: [a] } = await c.query(`INSERT INTO athletes(full_name_km, full_name_en, gender, date_of_birth, department_id, sport_id, coach_id, joined_on, status, athlete_code, photo_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [p.km, p.en, p.gender, iso(new Date(today.getFullYear() - 15 - rnd(15), rnd(12), 1 + rnd(27))), depts[d], sports[d % sports.length], coachIds[d][0] ?? null,
      `${2019 + rnd(7)}-0${1 + rnd(9)}-1${rnd(9)}`, rnd(15) === 0 ? 'pending' : 'active', `LT-${String(k + 1).padStart(5, '0')}`, rnd(10) ? pick(photoKeys) : null]);
    if (rnd(3) > 0) {
      const exp = new Date(today.getTime() + (rnd(900) - 120) * 86400000);
      await c.query("INSERT INTO documents(holder_type, holder_id, doc_type, doc_number, issuing_authority, issue_date, expiry_date) VALUES ('athlete',$1,'passport',$2,'Ministry of Interior',$3,$4)",
        [a.id, `N${String(1000000 + a.id * 7)}`, iso(new Date(exp.getTime() - 5 * 365 * 86400000)), iso(exp)]);
    }
  }
  const role = (await c.query("SELECT id FROM roles WHERE key = 'super_admin'")).rows[0];
  const { rows: [u] } = await c.query(`INSERT INTO users(username, email, full_name_km, full_name_en, role_id, status, password_hash)
    VALUES ('loadtest','loadtest@example.invalid','គណនីសាកល្បង','Load test account',$1,'active','!') RETURNING id`, [role.id]);
  await setPassword(c, u.id, PASSWORD);
});

// The card design and the official forms go through the real upload routes, so they are stored exactly as in use.
const server = createApp().listen(0);
const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'loadtest', password: PASSWORD }) });
if (!login.ok) throw new Error(`sign-in failed: ${login.status} ${await login.text()}`);
const headers = { cookie: login.headers.getSetCookie().map((x) => x.split(';')[0]).join('; '), 'x-csrf-token': /** @type {any} */ (await login.json()).csrfToken, origin: base };
const post = async (path, form) => {
  const res = await fetch(`${base}${path}`, { method: 'POST', headers, body: form });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return /** @type {Promise<any>} */ (res.json());
};
const blob = async (file, type) => new Blob([await fs.readFile(file)], { type });

const art = async (color) => sharp({ create: { width: 1063, height: 1594, channels: 3, background: color } }).png().toBuffer();
const design = new FormData();
design.set('name', 'Load test card'); design.set('team', 'national');
design.set('front', process.env.LT_CARD_FRONT ? await blob(process.env.LT_CARD_FRONT, 'image/png') : new Blob([await art('#f4f1e8')], { type: 'image/png' }), 'front.png');
design.set('back', process.env.LT_CARD_BACK ? await blob(process.env.LT_CARD_BACK, 'image/png') : new Blob([await art('#1f78c8')], { type: 'image/png' }), 'back.png');
console.log(`Card design #${(await post('/api/card-designs', design)).id} added.`);

for (const file of (process.env.LT_FORMS || '').split(',').map((x) => x.trim()).filter(Boolean)) {
  const form = new FormData();
  form.set('team', 'national'); form.set('file', await blob(file, 'application/pdf'), 'forms.pdf');
  const out = await post('/api/form-templates', form);
  console.log(`Forms from ${file}: ${JSON.stringify(out).slice(0, 160)}`);
}
if (!process.env.LT_FORMS) console.log('LT_FORMS not set: no official forms uploaded, the form scenario will be skipped.');

server.close();
await pool.end();
console.log(`Done. Sign in for the load test with LT_USER=loadtest LT_PASSWORD='${PASSWORD}'.`);
