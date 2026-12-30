// Check-in with the QR code on the front of the ID card: codes printed on the front, scans for training, meals and the
// dormitory, who may scan and see what, replacing a lost card, reports, and how long scans are kept.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { resetDb, createUser, login, makeDepartment, testSportId, pool } from './helpers.js';
import { decrypt } from '../src/lib/crypto.js';
import { runCheckinPurge, runAbsenceAlerts } from '../src/routes/checkin.js';
import { localNow } from '../src/lib/checkin.js';

const body = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const binary = (req) => req.buffer(true).parse((res, cb) => { const parts = []; res.on('data', (d) => parts.push(d)); res.on('end', () => cb(null, Buffer.concat(parts))); });
const picture = (w, h, colour) => sharp({ create: { width: w, height: h, channels: 4, background: colour } }).png().toBuffer();

let owner; let admin; let rep; let staff; let inspector; let dept; let other; let design; const ids = {};
const codeOf = async (kind, id) => decrypt((await pool.query('SELECT code_enc FROM access_codes WHERE person_type = $1 AND person_id = $2 AND revoked_at IS NULL', [kind, id])).rows[0].code_enc);
const scan = (s, code, point = 'training', meal) => s.post('/api/checkin/scan').send({ code, point, meal });

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  await createUser({ username: 'sysadmin', role: 'system_admin' });
  owner = await login('owner'); admin = await login('sysadmin');
  dept = await makeDepartment(owner, 'TKD', 'Taekwondo'); other = await makeDepartment(owner, 'BOX', 'Boxing');
  await createUser({ username: 'tkdrep', role: 'representative', departmentId: dept });
  await createUser({ username: 'canteen', role: 'checkin_staff' });
  await createUser({ username: 'viewer', role: 'inspector' });
  rep = await login('tkdrep'); staff = await login('canteen'); inspector = await login('viewer');
  const sport = await testSportId();
  const mk = async (url, data) => body(await owner.post(url).send({ date_of_birth: '1995-01-01', department_id: dept, sport_id: sport, gender: 'male', ...data })).id;
  ids.athlete = await mk('/api/athletes', { full_name_km: 'សុខ ពិសី', full_name_en: 'Sok Pisey', gender: 'female', level: 'senior' });
  ids.coach = await mk('/api/coaches', { full_name_km: 'ចាន់ ដារា', full_name_en: 'Chan Dara' });
  ids.observer = await mk('/api/officials', { role: 'inspector', full_name_km: 'ហេង វិសាល', full_name_en: 'Heng Visal' });
  ids.idle = await mk('/api/athletes', { full_name_km: 'គង់ រតនា', full_name_en: 'Kong Rathana', level: 'development', date_of_birth: '2010-01-01' });
  ids.boxer = await mk('/api/athletes', { full_name_km: 'ម៉ៅ វណ្ណា', full_name_en: 'Mao Vanna', level: 'senior', department_id: other });
  await owner.post(`/api/athletes/${ids.athlete}/photo`).attach('photo', await picture(300, 400, '#888888'), { filename: 'p.png', contentType: 'image/png' });
  design = body(await admin.post('/api/card-designs').field('name', 'NSTC 2026').field('card_width_mm', '90').field('card_height_mm', '135')
    .attach('front', await picture(900, 1350, '#ffffff'), { filename: 'f.png', contentType: 'image/png' })
    .attach('back', await picture(900, 1350, '#1f78c8'), { filename: 'b.png', contentType: 'image/png' }));
});
after(() => pool.end());

test('inspectors and managers are listed for cards; printing the fronts issues each person a QR code, once', async () => {
  const { members } = body(await admin.get(`/api/card-designs/${design.id}/members?department_id=${dept}`));
  assert.deepEqual(members.map((m) => `${m.kind} ${m.role}`), ['coach គ្រូបង្វឹក', 'official អ្នកត្រួតពិនិត្យ', 'athlete កីឡាករ', 'athlete កីឡាការិនី']);
  const items = [{ kind: 'athlete', id: ids.athlete, card_no: '12' }, { kind: 'coach', id: ids.coach }, { kind: 'official', id: ids.observer }, { kind: 'athlete', id: ids.idle }];
  // The back is the same for everyone: printing it issues no code.
  const back = await binary(admin.post(`/api/card-designs/${design.id}/print`).send({ side: 'back', items }));
  assert.equal(back.status, 200);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM access_codes')).rows[0].n, 0);
  const front = await binary(admin.post(`/api/card-designs/${design.id}/print`).send({ side: 'front', items }));
  assert.equal(front.status, 200); assert.match(front.headers['content-type'], /application\/pdf/);
  const { rows } = await pool.query('SELECT person_type, person_id, code_hash, code_enc FROM access_codes ORDER BY id');
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => /^NSTC1\.[A-Za-z0-9_-]{22}$/.test(decrypt(r.code_enc))), 'random codes that say nothing about the person');
  assert.ok(rows.every((r) => !r.code_hash.includes('NSTC') && !r.code_enc.includes('NSTC')), 'stored hashed and encrypted');
  // A reprint carries the same codes.
  body(await admin.post(`/api/card-designs/${design.id}/print`).send({ side: 'front', items }));
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM access_codes')).rows[0].n, 4);
  const { rows: logs } = await pool.query("SELECT details FROM audit_logs WHERE action = 'card.print' ORDER BY id");
  assert.deepEqual(logs.map((l) => [l.details.side, l.details.codes_issued]), [['back', undefined], ['front', 4], ['front', 0]]);
  // The code sits in the front's bottom-left corner by default, and can be moved and resized.
  let d = body(await admin.get('/api/card-designs')).find((x) => x.id === design.id);
  assert.deepEqual(d.layout.front.qr, { show: true, x: 0.05, y: 0.785, w: 0.2 });
  assert.deepEqual(Object.keys(d.layout.back), ['validity']);
  d = body(await admin.patch(`/api/card-designs/${design.id}`).send({ layout: { front: { qr: { x: 0.05, w: 0.25 } } } }));
  assert.deepEqual([d.layout.front.qr.x, d.layout.front.qr.w, d.layout.front.qr.show], [0.05, 0.25, true]);
  assert.equal((await admin.patch(`/api/card-designs/${design.id}`).send({ layout: { front: { qr: { w: 0.01 } } } })).status, 400);
  assert.equal((await admin.patch(`/api/card-designs/${design.id}`).send({ layout: { back: { qr: { x: 0.3 } } } })).status, 400, 'no code on the back any more');
  // A design saved when the code was on the back still opens and saves: the old back entries are dropped.
  await pool.query(`UPDATE card_designs SET layout = jsonb_set(layout, '{back,qr}', '{"show":true,"x":0.3,"y":0.6,"w":0.31}') WHERE id = $1`, [design.id]);
  d = body(await admin.get('/api/card-designs')).find((x) => x.id === design.id);
  assert.deepEqual(Object.keys(d.layout.back), ['validity']);
  assert.equal(d.layout.front.qr.x, 0.05);
  assert.equal((await admin.patch(`/api/card-designs/${design.id}`).send({ layout: d.layout })).status, 200);
});

test('scanning: training, meals once each per day, the dormitory; unknown and repeated scans', async () => {
  const code = await codeOf('athlete', ids.athlete);
  assert.deepEqual(body(await scan(staff, 'not a card')), { result: 'unknown' });
  assert.deepEqual(body(await scan(staff, 'NSTC1.AAAAAAAAAAAAAAAAAAAAAA')), { result: 'unknown' });
  const ok = body(await scan(staff, ` ${code}\n`));
  assert.equal(ok.result, 'ok'); assert.equal(ok.point, 'training');
  assert.deepEqual([ok.person.full_name_km, ok.person.role, ok.person.team, ok.person.organization[1]], ['សុខ ពិសី', ['កីឡាការិនី', 'Athlete'], ['ក្រុមកីឡាជម្រើសជាតិ', 'National team'], 'Department Taekwondo']);
  assert.match(ok.person.photo, /^data:image\/jpeg;base64,/, 'the photo, so staff can see it is the right person');
  assert.equal(body(await scan(staff, code)).result, 'repeat', 'a card held in front of the camera counts once');
  assert.equal(body(await scan(staff, code, 'dormitory')).result, 'ok');
  // Meals: the chosen meal, once a day; a second scan says when it was served.
  assert.equal(body(await scan(staff, code, 'meal', 'lunch')).result, 'ok');
  const again = body(await scan(staff, code, 'meal', 'lunch'));
  assert.equal(again.result, 'already'); assert.ok(again.earlier_at);
  assert.equal(body(await scan(staff, code, 'meal', 'dinner')).result, 'ok');
  // Without a chosen meal, the meal being served now; between meals, none.
  body(await owner.put('/api/settings').send({ 'checkin.breakfast': '00:00-23:59' }));
  assert.equal(body(await scan(staff, await codeOf('coach', ids.coach), 'meal')).meal, 'breakfast');
  body(await owner.put('/api/settings').send({ 'checkin.breakfast': '06:00-06:01', 'checkin.lunch': '06:01-06:02', 'checkin.dinner': '06:02-06:03' }));
  const { minute } = await localNow();
  if (minute < 360 || minute > 363) assert.equal(body(await scan(staff, await codeOf('official', ids.observer), 'meal')).result, 'no_meal');
  body(await owner.put('/api/settings').send({ 'checkin.breakfast': '06:00-09:00', 'checkin.lunch': '11:00-14:00', 'checkin.dinner': '17:00-20:00' }));
  assert.equal((await owner.put('/api/settings').send({ 'checkin.lunch': '14:00-11:00' })).status, 400);
  assert.equal((await owner.put('/api/settings').send({ 'checkin.lunch': 'noon' })).status, 400);
  assert.equal((await scan(staff, code, 'party')).status, 400);
  const today = body(await staff.get('/api/checkin/today'));
  assert.deepEqual(today.meal_times, { breakfast: '06:00-09:00', lunch: '11:00-14:00', dinner: '17:00-20:00' });
  const { rows } = await pool.query("SELECT point, meal, scan_date::text AS d, department_id FROM scans WHERE person_type = 'athlete' AND person_id = $1 ORDER BY id", [ids.athlete]);
  assert.deepEqual(rows.map((r) => `${r.point} ${r.meal || ''}`.trim()), ['training', 'dormitory', 'meal lunch', 'meal dinner']);
  assert.ok(rows.every((r) => r.d === today.date && r.department_id === dept));
});

test('who may scan and see: staff scan only; representatives their own organization; inspectors see reports', async () => {
  const boxerCard = await currentCodeFor('athlete', ids.boxer);
  assert.deepEqual(body(await scan(rep, boxerCard)), { result: 'other_organization' }, "another organization's card shows nobody");
  assert.equal(body(await scan(rep, await codeOf('coach', ids.coach))).result, 'ok');
  assert.equal(body(await scan(staff, boxerCard)).result, 'ok', 'Centre staff scan everyone');
  assert.equal((await scan(inspector, boxerCard)).status, 403);
  assert.equal((await staff.get('/api/checkin/summary')).status, 403, 'staff do not see reports');
  assert.equal((await staff.get('/api/checkin/scans')).status, 403);
  assert.equal((await inspector.get('/api/checkin/summary')).status, 200);
  assert.equal((await staff.get('/api/athletes')).status, 403, 'nor the registry');
  // Representatives always get their own organization.
  assert.equal((await rep.get(`/api/checkin/summary?department_id=${other}`)).status, 403);
  const own = body(await rep.get('/api/checkin/summary'));
  assert.equal(own.department_id, dept);
  assert.ok(own.people.every((p) => p.organization[1] === 'Department Taekwondo'));
});

async function currentCodeFor(kind, id) {
  const { rows } = await pool.query('SELECT 1 FROM access_codes WHERE person_type = $1 AND person_id = $2 AND revoked_at IS NULL', [kind, id]);
  if (!rows.length) body(await admin.post(`/api/card-designs/${design.id}/print`).send({ side: 'front', items: [{ kind, id }] }));
  return codeOf(kind, id);
}

test('a lost card: a new code is issued and the old card stops working; inactive people are refused', async () => {
  const old = await codeOf('coach', ids.coach);
  assert.equal((await rep.post(`/api/checkin/codes/coach/${ids.coach}/replace`)).status, 403);
  const before = body(await admin.get(`/api/checkin/codes/coach/${ids.coach}`));
  assert.ok(before.issued_at); assert.equal(before.replaced, 0);
  body(await admin.post(`/api/checkin/codes/coach/${ids.coach}/replace`));
  const replaced = body(await scan(staff, old));
  assert.equal(replaced.result, 'replaced'); assert.equal(replaced.person.full_name_en, 'Chan Dara');
  const fresh = await codeOf('coach', ids.coach);
  assert.notEqual(fresh, old);
  assert.equal(body(await scan(staff, fresh, 'dormitory')).result, 'ok');
  assert.equal(body(await admin.get(`/api/checkin/codes/coach/${ids.coach}`)).replaced, 1);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'checkin.code_replace'")).rows[0].n, 1);
  // Someone made inactive cannot check in.
  body(await owner.post(`/api/officials/${ids.observer}/deactivate`).send({}));
  assert.equal(body(await scan(staff, await codeOf('official', ids.observer))).result, 'inactive');
  body(await owner.post(`/api/officials/${ids.observer}/activate`).send({}));
});

test('reports: per day and per person, everyone of an organization (also those never scanned), exported and audited', async () => {
  const s = body(await admin.get(`/api/checkin/summary?department_id=${dept}`));
  const today = s.days.at(-1);
  assert.deepEqual([today.breakfast, today.lunch, today.dinner, today.training, today.dormitory], [1, 1, 1, 2, 2]);
  const by = Object.fromEntries(s.people.map((p) => [p.full_name_en, p]));
  assert.deepEqual([by['Sok Pisey'].training_days, by['Sok Pisey'].meals, by['Sok Pisey'].dormitory_days], [1, 2, 1]);
  assert.deepEqual([by['Kong Rathana'].training_days, by['Kong Rathana'].meals, by['Kong Rathana'].last_at], [0, 0, null], 'never scanned: shown as 0');
  assert.equal(by['Mao Vanna'], undefined, 'another organization');
  const everyone = body(await admin.get('/api/checkin/summary'));
  assert.ok(everyone.people.some((p) => p.full_name_en === 'Mao Vanna'));
  assert.ok(!everyone.people.some((p) => p.full_name_en === 'Kong Rathana'), 'without an organization: only people scanned');
  const list = body(await admin.get('/api/checkin/scans?point=meal'));
  assert.equal(list.total, 3); assert.ok(list.data.every((r) => r.point === 'meal' && r.scanned_by_en));
  assert.equal((await admin.get('/api/checkin/summary?from=2026-02-01&to=2026-01-01')).status, 400);
  assert.equal((await admin.get('/api/checkin/summary?from=2024-01-01&to=2026-01-01')).status, 400, 'at most a year');
  const x = await binary(admin.get(`/api/checkin/export?format=xlsx&department_id=${dept}`));
  assert.equal(x.status, 200); assert.equal(x.body.subarray(0, 2).toString(), 'PK');
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'checkin.export'")).rows[0].n, 1);
});

test('scans are kept for the retention period; deleting a person removes their code and scans', async () => {
  await pool.query("UPDATE scans SET scanned_at = now() - interval '800 days' WHERE id = (SELECT min(id) FROM scans)");
  const before = (await pool.query('SELECT count(*)::int AS n FROM scans')).rows[0].n;
  await runCheckinPurge();
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM scans')).rows[0].n, before - 1, 'older than 730 days: removed');
  body(await owner.post(`/api/athletes/${ids.boxer}/archive`).send({}));
  assert.equal((await owner.del(`/api/athletes/${ids.boxer}`)).status, 204);
  const left = await pool.query("SELECT (SELECT count(*) FROM access_codes WHERE person_type = 'athlete' AND person_id = $1)::int AS codes, (SELECT count(*) FROM scans WHERE person_type = 'athlete' AND person_id = $1)::int AS scans", [ids.boxer]);
  assert.deepEqual(left.rows[0], { codes: 0, scans: 0 });
});

/* ---------------------------------------------------------------- kitchen, missed training, cards still to print */

const dayBefore = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
const addScan = (kind, id, departmentId, point, date, meal = null) => pool.query(
  `INSERT INTO scans(person_type, person_id, department_id, point, meal, scan_date, scanned_at)
   VALUES ($1, $2, $3, $4, $5, $6::date, ($6::date + time '12:00') AT TIME ZONE 'Asia/Phnom_Penh')`, [kind, id, departmentId, point, meal, date]);
const athleteIn = async (departmentId, km, en, extra = {}) => body(await owner.post('/api/athletes').send({
  full_name_km: km, full_name_en: en, date_of_birth: '1998-01-01', department_id: departmentId, sport_id: await testSportId(), gender: 'male', level: 'senior', ...extra })).id;

test('the kitchen sheet: meals of a day per meal and organization, the week before, for scanning staff too', async () => {
  const today = (await localNow()).date;
  const d = dayBefore(today, 20);
  const boxer = await athleteIn(other, 'សៀង ពិសិដ្ឋ', 'Seang Piseth');
  await addScan('athlete', ids.idle, dept, 'meal', d, 'breakfast'); await addScan('athlete', ids.idle, dept, 'meal', d, 'lunch');
  await addScan('coach', ids.coach, dept, 'meal', d, 'lunch'); await addScan('athlete', boxer, other, 'meal', d, 'dinner');
  await addScan('athlete', ids.idle, dept, 'meal', dayBefore(d, 1), 'lunch'); await addScan('coach', ids.coach, dept, 'meal', dayBefore(d, 3), 'dinner');
  await addScan('athlete', ids.idle, dept, 'training', d); // not a meal
  const k = body(await staff.get(`/api/checkin/kitchen?date=${d}`));
  assert.deepEqual(k.meals, { breakfast: 1, lunch: 2, dinner: 1, total: 4 });
  assert.deepEqual(k.organizations.map((o) => [o.name_en, o.breakfast, o.lunch, o.dinner, o.total]),
    [['Department Taekwondo', 1, 2, 0, 3], ['Department Boxing', 0, 0, 1, 1]]);
  assert.deepEqual(k.week.map((w) => w.total), [0, 0, 0, 1, 0, 1, 4], 'the 7 days up to the date, closed days as 0');
  assert.equal(k.week.at(-1).date, d);
  assert.deepEqual(k.average, { days: 2, breakfast: 0, lunch: 1, dinner: 1, total: 1 }, 'average of the earlier days with meals');
  assert.equal(k.current_meal, null, 'not today');
  assert.equal(body(await staff.get('/api/checkin/kitchen')).date, today, 'today by default');
  // Organization accounts see their own organization only; inspectors see everything.
  assert.deepEqual(body(await rep.get(`/api/checkin/kitchen?date=${d}`)).meals, { breakfast: 1, lunch: 2, dinner: 0, total: 3 });
  assert.equal(body(await inspector.get(`/api/checkin/kitchen?date=${d}`)).meals.total, 4);
  const pdf = await binary(staff.get(`/api/checkin/kitchen?date=${d}&format=pdf`));
  assert.equal(pdf.status, 200); assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
  const xlsx = await binary(admin.get(`/api/checkin/kitchen?date=${d}&format=xlsx`));
  assert.equal(xlsx.status, 200); assert.equal(xlsx.body.subarray(0, 2).toString(), 'PK');
  assert.equal((await admin.get('/api/checkin/kitchen?date=yesterday')).status, 400);
  const nobody = await createUser({ username: 'nocheckin', role: 'representative', departmentId: dept });
  await pool.query("DELETE FROM role_permissions WHERE role_id = (SELECT role_id FROM users WHERE id = $1) AND permission_id IN (SELECT id FROM permissions WHERE code LIKE 'checkin.%')", [nobody.id ?? nobody]);
  assert.equal((await (await login('nocheckin')).get('/api/checkin/kitchen')).status, 403, 'without check-in permissions');
  await pool.query("INSERT INTO role_permissions(role_id, permission_id) SELECT r.id, p.id FROM roles r, permissions p WHERE r.key = 'representative' AND p.code LIKE 'checkin.%' ON CONFLICT DO NOTHING");
});

test('missed training: athletes who missed their organization’s last training days in a row are listed and warned once', async () => {
  const today = (await localNow()).date;
  const judo = await makeDepartment(owner, 'JUD', 'Judo');
  await createUser({ username: 'judorep', role: 'representative', departmentId: judo });
  const regular = await athleteIn(judo, 'ចាន់ សុភា', 'Chan Sophea');
  const absent = await athleteIn(judo, 'លី ដារ៉ា', 'Ly Dara');
  const newcomer = await athleteIn(judo, 'ពៅ ស្រីនាង', 'Pov Sreyneang', { gender: 'female' });
  const away = await athleteIn(judo, 'ហុង វិចិត្រ', 'Hong Vichet');
  // Registered ten days ago; the newcomer three days ago, and has not come yet.
  await pool.query("UPDATE athletes SET created_at = now() - interval '10 days' WHERE id = ANY($1)", [[regular, absent, away]]);
  await pool.query(`UPDATE athletes SET created_at = ($2::date + time '09:00') AT TIME ZONE 'Asia/Phnom_Penh' WHERE id = $1`, [newcomer, dayBefore(today, 3)]);
  // Judo trained 5, 4, 3 and 2 days ago (6 days ago was a rest day: nobody came).
  for (const n of [5, 4, 3, 2]) await addScan('athlete', regular, judo, 'training', dayBefore(today, n));
  await addScan('athlete', absent, judo, 'training', dayBefore(today, 5));
  body(await owner.post(`/api/athletes/${away}/deactivate`).send({}));
  await addScan('athlete', regular, judo, 'training', today); // today does not count yet

  let a = body(await admin.get('/api/checkin/absences'));
  assert.equal(a.min_days, 3);
  assert.deepEqual(a.athletes.map((x) => [x.full_name_en, x.missed, x.since, x.last_came]), [['Ly Dara', 3, dayBefore(today, 4), dayBefore(today, 5)]],
    'the newcomer only counts the 2 days since registering, the inactive athlete is left out, and Taekwondo has no training days before today');
  assert.deepEqual(body(await rep.get('/api/checkin/absences')).athletes, [], 'an organization sees its own athletes only');
  assert.equal((await rep.get(`/api/checkin/absences?department_id=${judo}`)).status, 403);
  assert.equal((await staff.get('/api/checkin/absences')).status, 403);
  // The number of days is a setting (0 = no warnings).
  body(await owner.put('/api/settings').send({ 'checkin.absence_days': 2 }));
  assert.deepEqual(body(await admin.get(`/api/checkin/absences?department_id=${judo}`)).athletes.map((x) => [x.full_name_en, x.missed]), [['Ly Dara', 3], ['Pov Sreyneang', 2]]);
  body(await owner.put('/api/settings').send({ 'checkin.absence_days': 0 }));
  assert.deepEqual(body(await admin.get('/api/checkin/absences')).athletes, []);
  assert.equal(await runAbsenceAlerts(null, { force: true }), 0);
  assert.equal((await owner.put('/api/settings').send({ 'checkin.absence_days': 31 })).status, 400);
  body(await owner.put('/api/settings').send({ 'checkin.absence_days': 3 }));

  // Warnings: the organization's account and the Centre's check-in readers, once per run of missed days.
  await pool.query('DELETE FROM notifications');
  assert.equal(await runAbsenceAlerts(null, { force: true }), 1);
  assert.equal(await runAbsenceAlerts(null, { force: true }), 0, 'not repeated');
  const { rows: notes } = await pool.query('SELECT u.username, n.title, n.title_km, n.body, n.link FROM notifications n JOIN users u ON u.id = n.user_id ORDER BY u.username');
  assert.deepEqual(notes.map((n) => n.username), ['judorep', 'owner', 'sysadmin', 'viewer']);
  assert.equal(notes[0].title, 'Missed training: Ly Dara'); assert.equal(notes[0].title_km, 'ខកខានហ្វឹកហាត់៖ លី ដារ៉ា');
  assert.match(notes[0].body, /Ly Dara \(Department Judo\): 3 training days in a row, last at training \d\d\/\d\d\/\d{4}/);
  assert.equal(notes[0].link, '/checkin/reports');
  // Coming back ends Ly Dara's run. That day was a Judo training day, so the newcomer has now missed three in a row.
  await addScan('athlete', absent, judo, 'training', dayBefore(today, 1));
  assert.deepEqual(body(await admin.get('/api/checkin/absences')).athletes.map((x) => [x.full_name_en, x.missed, x.last_came]), [['Pov Sreyneang', 3, null]]);
  assert.equal(await runAbsenceAlerts(null, { force: true }), 1, 'a new warning, for the newcomer');
});

test('cards still to print: no card yet, a card without a QR code, or a card whose code was replaced', async () => {
  // Earlier: the fronts of the four Taekwondo people were printed, then the coach's code was replaced (lost card).
  const fresh = await athleteIn(dept, 'សុខ ថ្មី', 'Sok Thmey');
  const old = await athleteIn(dept, 'ចាស់ ប័ណ្ណ', 'Chas Bann');
  await pool.query("INSERT INTO cards(design_id, person_type, person_id, card_no, print_count, printed_at) VALUES ($1, 'athlete', $2, '77', 1, now() - interval '1 year')", [design.id, old]);
  let m = body(await admin.get(`/api/card-designs/${design.id}/missing?department_id=${dept}`));
  assert.deepEqual(m.people.map((p) => [p.full_name_en, p.reason]), [['Chan Dara', 'code_replaced'], ['Chas Bann', 'no_code'], ['Sok Thmey', 'no_card']]);
  assert.equal(m.total, 3); assert.deepEqual(m.design, { id: design.id, name: 'NSTC 2026' });
  const all = body(await admin.get(`/api/card-designs/${design.id}/missing`));
  assert.ok(all.people.some((p) => p.organization[1] === 'Department Judo'), 'without an organization: everyone');
  // The members list says the same, so they can be picked for printing.
  const { members } = body(await admin.get(`/api/card-designs/${design.id}/members?department_id=${dept}`));
  assert.deepEqual(members.filter((x) => x.needs_card).map((x) => [x.full_name_en, x.needs_card]), [['Chan Dara', 'code_replaced'], ['Chas Bann', 'no_code'], ['Sok Thmey', 'no_card']]);
  // Printing their fronts clears the list.
  body(await admin.post(`/api/card-designs/${design.id}/print`).send({ side: 'front', items: [{ kind: 'coach', id: ids.coach }, { kind: 'athlete', id: fresh }, { kind: 'athlete', id: old, card_no: '77' }] }));
  m = body(await admin.get(`/api/card-designs/${design.id}/missing?department_id=${dept}`));
  assert.deepEqual(m.people, []);
  const pdf = await binary(admin.get(`/api/card-designs/${design.id}/missing?format=pdf`));
  assert.equal(pdf.status, 200); assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'card.missing_export'")).rows[0].n, 1);
  assert.equal((await staff.get(`/api/card-designs/${design.id}/missing`)).status, 403);
  assert.equal((await rep.get(`/api/card-designs/${design.id}/missing`)).status, 403);
});
