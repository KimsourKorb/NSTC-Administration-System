// DEVELOPMENT / TRAINING ONLY: fills an empty database with sample departments, sports, athletes,
// coaches, documents and events so the interface can be reviewed. Refuses to run in production
// or against a database that already has athletes.
import { pool, withTx } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to load sample data in production.');
  process.exit(1);
}

const DEPTS = [
  ['TKD', 'ខេមរសហព័ន្ធតេក្វាន់ដូ', 'Cambodian Taekwondo Federation', 'TKD'],
  ['JUDO', 'ខេមរសហព័ន្ធយូដូ', 'Cambodian Judo Federation', 'JUDO'],
  ['ATH', 'សហព័ន្ធកីឡាអត្តពលកម្មកម្ពុជា', 'Athletics Federation of Cambodia', 'ATH'],
  ['FB', 'សហព័ន្ធកីឡាបាល់ទាត់កម្ពុជា', 'Football Federation of Cambodia', 'FB'],
  ['VB', 'សហព័ន្ធកីឡាបាល់ទះកម្ពុជា', 'Volleyball Federation of Cambodia', 'VB'],
  ['SWIM', 'សហព័ន្ធកីឡាហែលទឹកកម្ពុជា', 'Swimming Federation of Cambodia', 'SWIM'],
  ['BOX', 'សហព័ន្ធកីឡាប្រដាល់កម្ពុជា', 'Boxing Federation of Cambodia', 'BOX'],
  ['PET', 'សហព័ន្ធកីឡាប៉េតង់កម្ពុជា', 'Petanque Federation of Cambodia', 'PET'],
];
const SPORTS = [['TKD', 'តេក្វាន់ដូ', 'Taekwondo'], ['JUDO', 'យូដូ', 'Judo'], ['ATH', 'អត្តពលកម្ម', 'Athletics'], ['FB', 'បាល់ទាត់', 'Football'],
  ['VB', 'បាល់ទះ', 'Volleyball'], ['SWIM', 'ហែលទឹក', 'Swimming'], ['BOX', 'ប្រដាល់', 'Boxing'], ['PET', 'ប៉េតង់', 'Petanque']];
const FAMILY = [['សុខ', 'Sok'], ['ចាន់', 'Chan'], ['ហេង', 'Heng'], ['លី', 'Ly'], ['គឹម', 'Kim'], ['ស៊ុន', 'Sun'], ['ពៅ', 'Pov'], ['ម៉ៅ', 'Mao']];
const MALE = [['ដារា', 'Dara'], ['វិសាល', 'Visal'], ['សុភ័ក្រ', 'Sopheak'], ['រតនា', 'Rathana'], ['ពិសិដ្ឋ', 'Piseth'], ['វណ្ណៈ', 'Vanna']];
const FEMALE = [['ស្រីពៅ', 'Sreypov'], ['ពិសី', 'Pisey'], ['សុភា', 'Sophea'], ['ចន្ថា', 'Chantha'], ['ធីតា', 'Thida'], ['ម៉ាលីស', 'Malis']];

let r = 12345;
const rnd = (n) => { r = (r * 1103515245 + 12345) % 2147483648; return (r >>> 12) % n; };
const pick = (a) => a[rnd(a.length)];
const iso = (d) => d.toISOString().slice(0, 10);

await migrate({ log: () => {} });
await seed({ log: () => {} });
const { rows: [{ n }] } = await pool.query('SELECT count(*)::int AS n FROM athletes');
if (n > 0) { console.error('Database already has athletes; not adding sample data.'); process.exit(1); }

await withTx(async (c) => {
  const sportIds = {};
  for (const [code, km, en] of SPORTS) {
    sportIds[code] = (await c.query('INSERT INTO sports(code, name_km, name_en) VALUES ($1,$2,$3) ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en RETURNING id', [code, km, en])).rows[0].id;
  }
  const today = new Date();
  for (const [i, [code, km, en, sport]] of DEPTS.entries()) {
    const d = (await c.query(`INSERT INTO departments(code, name_km, name_en, phone, email, sport_id, group_type, org_label) VALUES ($1,$2,$3,$4,$5,$6,$7,'សហព័ន្ធ')
      ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en RETURNING id`,
      [code, km, en, `+855 23 ${String(210000 + i * 1111)}`, `${code.toLowerCase()}@sample.nstc.local`, sportIds[sport], ['asian_olympic', 'other', 'core'][i % 3]])).rows[0].id;
    const coachIds = [];
    for (let k = 0; k < 2 + rnd(3); k++) {
      const female = rnd(3) === 0; const [fk, fe] = pick(FAMILY); const [gk, ge] = pick(female ? FEMALE : MALE);
      coachIds.push((await c.query(`INSERT INTO coaches(full_name_km, full_name_en, gender, department_id, sport_id, is_intern, joined_on, qualification)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [`${fk} ${gk}`, `${fe} ${ge}`, female ? 'female' : 'male', d, sportIds[sport], k > 2,
        `${2018 + rnd(8)}-0${1 + rnd(9)}-1${rnd(9)}`, pick(['Level 1', 'Level 2', 'National coach', 'International licence'])])).rows[0].id);
    }
    const count = 30 - i * 3 + rnd(10);
    for (let k = 0; k < count; k++) {
      const female = rnd(5) < 2; const [fk, fe] = pick(FAMILY); const [gk, ge] = pick(female ? FEMALE : MALE);
      const born = new Date(today.getFullYear() - 15 - rnd(15), rnd(12), 1 + rnd(27));
      const joined = `${2019 + rnd(8)}-${String(1 + rnd(12)).padStart(2, '0')}-${String(1 + rnd(27)).padStart(2, '0')}`;
      const a = (await c.query(`INSERT INTO athletes(full_name_km, full_name_en, gender, date_of_birth, department_id, sport_id, coach_id, joined_on, status, athlete_code)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [`${fk} ${gk}`, `${fe} ${ge}`, female ? 'female' : 'male', iso(born), d, sportIds[sport], pick(coachIds),
        joined > iso(today) ? iso(today) : joined, rnd(15) === 0 ? 'pending' : 'active', `${code}-${String(k + 1).padStart(3, '0')}`])).rows[0].id;
      if (rnd(3) > 0) {
        const exp = new Date(today.getTime() + (rnd(900) - 120) * 86400000);
        await c.query("INSERT INTO documents(holder_type, holder_id, doc_type, doc_number, issuing_authority, issue_date, expiry_date) VALUES ('athlete',$1,'passport',$2,'Ministry of Interior',$3,$4)",
          [a, `N${String(1000000 + a * 7)}`, iso(new Date(exp.getTime() - 5 * 365 * 86400000)), iso(exp)]);
      }
      if (rnd(2) > 0) {
        await c.query("INSERT INTO documents(holder_type, holder_id, doc_type, doc_number, issuing_authority, issue_date, expiry_date) VALUES ('athlete',$1,'license',$2,'NSTC',$3,$4)",
          [a, `LIC-${code}-${a}`, `${today.getFullYear() - 1}-01-15`, `${today.getFullYear() + rnd(2)}-0${1 + rnd(9)}-15`]);
      }
    }
  }
  const month = today.getMonth();
  const y = today.getFullYear();
  const at = (day, h) => new Date(Date.UTC(y, month, day, h - 7)).toISOString();
  const evs = [['National team selection', 'competition', 6, 8, 6, 17], ['Coaches meeting', 'meeting', 11, 10, 11, 12], ['Morning training camp', 'training', 15, 6, 15, 9],
    ['SEA Games preparation briefing', 'meeting', 20, 14, 20, 16], ['Open day', 'general', 28, 8, 28, 16]];
  for (const [t, cat, d1, h1, d2, h2] of evs) {
    await c.query('INSERT INTO events(title, category, start_at, end_at, location) VALUES ($1,$2,$3,$4,$5)', [t, cat, at(d1, h1), at(d2, h2), 'NSTC, Phnom Penh']);
  }
});
console.log('Sample data loaded.');
await pool.end();
