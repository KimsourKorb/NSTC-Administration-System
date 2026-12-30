// ASEAN University Games: athletes of age per organization and per age, for all organizations and chosen ones,
// the age rule setting, department scope, and the Excel workbook.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { resetDb, createUser, login, makeDepartment, testSportId, pool } from './helpers.js';

let admin; let rep; let ath; let swm; let box; let sport;
const body = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const binary = (res, cb) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); };

async function athlete(dept, gender, dob, extra = {}) {
  const { rows: [r] } = await pool.query(
    `INSERT INTO athletes(full_name_km, full_name_en, gender, date_of_birth, department_id, sport_id, status, profile)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [`កីឡាករ ${dob}`, `Athlete ${gender} ${dob}`, gender, dob, dept, sport, extra.status || 'active', JSON.stringify(extra.profile || {})]);
  return r.id;
}

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  admin = await login('owner');
  sport = await testSportId();
  ath = await makeDepartment(admin, 'ATH', 'Athletics');
  swm = await makeDepartment(admin, 'SWM', 'Swimming');
  box = await makeDepartment(admin, 'BOX', 'Boxing');
  // Default rule: 18 to 27 on 31 Dec 2028, so born 2001-01-01 .. 2010-12-31.
  await athlete(ath, 'male', '2010-12-31', { profile: { occupation: 'university' } }); // 18
  await athlete(ath, 'female', '2001-01-01', { profile: { occupation: 'university' } }); // 27
  await athlete(ath, 'female', '2000-12-31'); // 28: too old
  await athlete(ath, 'male', '2011-01-01'); // 17: too young
  await athlete(ath, 'male', null); // no date of birth
  await athlete(ath, 'male', '2005-06-15', { status: 'archived' }); // not counted
  await athlete(swm, 'female', '2006-03-02', { profile: { occupation: 'student' } }); // 22
  await athlete(swm, 'male', '2006-07-09', { status: 'pending' }); // 22, waiting for approval: counted
  await athlete(box, 'male', '2004-01-20', { status: 'inactive' }); // not counted
  await createUser({ username: 'athrep', role: 'representative', departmentId: ath });
  rep = await login('athrep');
});

after(async () => { await pool.end(); });

test('the default rule is 18 to 27 on 31 December 2028', async () => {
  const s = body(await admin.get('/api/university-games/settings'));
  assert.equal(s.age_on, '2028-12-31');
  assert.equal(s.min_age, 18); assert.equal(s.max_age, 27);
  assert.equal(s.born_from, '2001-01-01'); assert.equal(s.born_to, '2010-12-31');
  assert.equal(s.editable, true);
});

test('all organizations: counts per age, gender, students, and the ones outside the rule', async () => {
  const r = body(await admin.get('/api/university-games'));
  assert.deepEqual(r.ages, [18, 19, 20, 21, 22, 23, 24, 25, 26, 27]);
  assert.equal(r.selected, null);
  assert.deepEqual(r.all.eligible, { m: 2, f: 2, t: 4 });
  assert.deepEqual(r.all.students, { m: 1, f: 1, t: 2 });
  assert.equal(r.all.younger, 1); assert.equal(r.all.older, 1); assert.equal(r.all.no_dob, 1); assert.equal(r.all.total, 7);
  assert.deepEqual(r.all.ages[22], { m: 1, f: 1, t: 2 });
  // Only organizations with athletes counted are listed; Boxing has only an inactive one.
  assert.deepEqual(r.rows.map((x) => x.code).sort(), ['ATH', 'SWM']);
  const a = r.rows.find((x) => x.code === 'ATH');
  assert.deepEqual(a.eligible, { m: 1, f: 1, t: 2 });
  assert.deepEqual(a.ages[18], { m: 1, f: 0, t: 1 });
  assert.deepEqual(a.ages[27], { m: 0, f: 1, t: 1 });
});

test('chosen organizations: their rows (even empty ones), their total, and the total of all', async () => {
  const r = body(await admin.get(`/api/university-games?department_ids=${swm},${box}`));
  assert.deepEqual(r.rows.map((x) => x.code), ['BOX', 'SWM']);
  assert.deepEqual(r.selected.eligible, { m: 1, f: 1, t: 2 });
  assert.deepEqual(r.all.eligible, { m: 2, f: 2, t: 4 });
  assert.equal(r.rows.find((x) => x.code === 'BOX').total, 0);
  assert.equal((await admin.get('/api/university-games?department_ids=1,abc')).status, 400);
});

test('changing the rule changes the counts; only settings managers may change it', async () => {
  const bad = await admin.put('/api/university-games/settings').send({ name_km: 'ក', name_en: 'A', age_on: '2028-12-31', min_age: 25, max_age: 20 });
  assert.equal(bad.status, 400);
  assert.equal((await rep.put('/api/university-games/settings').send({ name_km: 'ក', name_en: 'A', age_on: '2028-12-31', min_age: 17, max_age: 28 })).status, 403);
  const s = body(await admin.put('/api/university-games/settings').send({ name_km: 'អេយូជី', name_en: 'AUG', age_on: '2028-12-31', min_age: 17, max_age: 28 }));
  assert.equal(s.born_from, '2000-01-01'); assert.equal(s.born_to, '2011-12-31');
  const r = body(await admin.get('/api/university-games'));
  assert.equal(r.ages.length, 12);
  assert.deepEqual(r.all.eligible, { m: 3, f: 3, t: 6 });
  assert.equal(r.all.younger + r.all.older, 0);
  body(await admin.put('/api/university-games/settings').send({ name_km: 'អេយូជី', name_en: 'AUG', age_on: '2028-12-31', min_age: 18, max_age: 27 }));
});

test('a federation account sees only its own organization, also as "all organizations"', async () => {
  const r = body(await rep.get(`/api/university-games?department_ids=${swm}`));
  assert.equal(r.rows.length, 0);
  assert.deepEqual(r.all.eligible, { m: 1, f: 1, t: 2 });
  const own = body(await rep.get('/api/university-games'));
  assert.deepEqual(own.rows.map((x) => x.code), ['ATH']);
});

test('the Excel workbook: counts per organization with both totals, and the list of athletes of age', async () => {
  const res = await admin.get(`/api/university-games?format=xlsx&department_ids=${ath}`).buffer(true).parse(binary);
  assert.equal(res.status, 200, String(res.body).slice(0, 200));
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(res.body);
  const [counts, list] = wb.worksheets;
  const text = []; counts.eachRow((row) => text.push(/** @type {any[]} */ (row.values).slice(1).map((v) => (v == null ? '' : String(v))).join('|')));
  assert.ok(text.some((t) => t.startsWith('1|អង្គភាព Athletics|1|0|')), text.join('\n'));
  assert.ok(text.some((t) => t.includes('សរុបអង្គភាពដែលបានជ្រើស (1)')));
  const allRow = text.find((t) => t.includes('សរុបអង្គភាពទាំងអស់')).split('|');
  assert.deepEqual(allRow.slice(-10), ['2', '2', '4', '1', '1', '2', '1', '1', '1', '7']);
  const names = []; list.eachRow((row) => names.push(/** @type {any[]} */ (row.values).slice(1).map((v) => (v == null ? '' : String(v))).join('|')));
  assert.ok(names.some((t) => t.includes('31.12.2010|18')));
  assert.ok(names.some((t) => t.startsWith('|សរុប 2 នាក់ (ស 1 នាក់)')));
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'university_games.export'");
  assert.equal(rows[0].n, 1);
});
