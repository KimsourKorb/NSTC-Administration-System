// Official lists (បញ្ជីរាយនាម) of a team programme of a season: the sheet forms, the deadline and extensions, reminders,
// bank book scans and signed lists with their verification, the development team's age check, and the workbook.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { resetDb, createUser, login, makeDepartment, testSportId, pool, PDF } from './helpers.js';
import { runListReminders, today } from '../src/routes/lists.js';

let admin; let rep; let inspector; let dept; let other; let sport; let dev; let national;
const ids = {};
const body = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const binary = (res, cb) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); };
const addDays = (n) => { const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const notes = async (username, like) => (await pool.query(
  'SELECT n.title, n.body FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = $1 AND n.title LIKE $2 ORDER BY n.id', [username, like])).rows;
async function workbook(s, query) {
  const res = await s.get(`/api/official-lists/export?${query}`).buffer(true).parse(binary);
  assert.equal(res.status, 200, String(res.body).slice(0, 200));
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(res.body);
  return { wb, res };
}
function tableRows(ws) {
  const rows = [];
  ws.eachRow((row) => rows.push(row.values.slice(1).map((v) => (v == null ? '' : String(v)))));
  const start = rows.findIndex((r) => r[0] === '1');
  const end = rows.findIndex((r) => r[0].startsWith('សរុប'));
  return start === -1 ? [] : rows.slice(start, end).filter((r) => r.some(Boolean));
}
const textOf = (ws) => { const t = []; ws.eachRow((row) => row.values.forEach((v) => v && t.push(String(v)))); return t.join(' | '); };
const person = (extra) => ({ gender: 'male', date_of_birth: '2012-03-12', department_id: dept, sport_id: sport, level: 'development', ...extra });
const q = (extra = {}) => new URLSearchParams({ programme_id: dev.id, ...extra }).toString();
const save = (s, sheet, rows, extra = {}) => s.put('/api/official-lists/sheet').send({ programme_id: dev.id, sheet, rows, ...extra });

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  admin = await login('owner');
  sport = await testSportId();
  dept = await makeDepartment(admin, 'ATH', 'Athletics');
  other = await makeDepartment(admin, 'SWM', 'Swimming');
  await createUser({ username: 'athrep', role: 'representative', departmentId: dept });
  await createUser({ username: 'viewer', role: 'inspector' });
  rep = await login('athrep'); inspector = await login('viewer');
  const { programmes } = body(await admin.get('/api/people/facets'));
  dev = programmes.find((t) => t.team === 'development' && t.season === 2026);
  national = programmes.find((t) => t.team === 'national' && t.season === 2026);

  ids.dara = body(await admin.post('/api/athletes').send(person({ last_name_km: 'សុខ', given_name_km: 'ដារា', last_name_en: 'Sok', given_name_en: 'Dara', phone: '012 345 678' }))).id;
  ids.thida = body(await admin.post('/api/athletes').send(person({ last_name_km: 'ចាន់', given_name_km: 'ធីតា', last_name_en: 'Chan', given_name_en: 'Thida', gender: 'female' }))).id;
  ids.coach = body(await admin.post('/api/coaches').send(person({ last_name_km: 'ហេង', given_name_km: 'លីលី', last_name_en: 'Heng', given_name_en: 'Lily', gender: 'female', date_of_birth: '1980-01-02' }))).id;
  ids.foreign = body(await admin.post('/api/coaches').send(person({ last_name_km: 'គីម', given_name_km: 'មីនជុន', last_name_en: 'Kim', given_name_en: 'Minjun', date_of_birth: '1975-05-05', nationality: 'KR', is_intern: true }))).id;
  ids.swimmer = body(await admin.post('/api/athletes').send(person({ department_id: other, last_name_km: 'ម៉ៅ', given_name_km: 'វណ្ណា', last_name_en: 'Mao', given_name_en: 'Vanna' }))).id;
  ids.notOnTeam = body(await admin.post('/api/athletes').send(person({ last_name_km: 'ពៅ', given_name_km: 'សុខា', last_name_en: 'Pov', given_name_en: 'Sokha' }))).id;
  for (const [kind, id] of [['athletes', ids.dara], ['athletes', ids.thida], ['coaches', ids.coach], ['coaches', ids.foreign], ['athletes', ids.swimmer]]) {
    body(await admin.post(`/api/${kind}/${id}/teams`).send({ programme_id: dev.id }));
  }
  body(await admin.post(`/api/athletes/${ids.dara}/teams`).send({ programme_id: national.id }));
  // Athletes join the team of their level when they are added; this one is taken off it by hand.
  assert.equal((await admin.del(`/api/athletes/${ids.notOnTeam}/teams/${dev.id}`)).status, 204);
});
after(() => pool.end());

test('lists are made per team and season, for people registered to it; representatives only see their own organization', async () => {
  assert.equal((await inspector.get(`/api/official-lists/preview?${q()}`)).status, 403);
  assert.equal((await rep.get(`/api/official-lists/preview?${q({ department_id: other })}`)).status, 403);
  const p = body(await rep.get(`/api/official-lists/preview?${q()}`));
  assert.equal(p.organization.id, dept);
  assert.equal(p.total, 4, 'the person not registered to the team is not on its list');
  assert.deepEqual(p.programme, { id: dev.id, team: 'development', season: 2026 });
  assert.equal(p.can_edit, true);
  assert.deepEqual(p.season, { season: 2026, deadline: null, base_deadline: null, extended: false, locked: false, days_left: null, dev_min_age: 12, dev_max_age: 17 });
  assert.equal(body(await rep.get(`/api/official-lists/preview?${q({ programme_id: national.id })}`)).total, 1);
  assert.equal(body(await admin.get(`/api/official-lists/preview?${q()}`)).total, 5, 'administrators: every organization');
});

test('sheet forms: fill in, save all at once, invalid cells reported, nothing leaks into the audit log', async () => {
  const main = body(await rep.get(`/api/official-lists/sheet?${q({ sheet: 'main' })}`));
  assert.deepEqual(main.fields.map((f) => f.key), ['occupation', 'discipline', 'national_rank', 'international', 'height_cm', 'shirt_size', 'shoe_size', 'id_card_no', 'phone', 'note']);
  assert.equal(main.fields[0].path, undefined, 'storage paths are not sent');
  assert.equal(main.rows.length, 4);
  assert.equal(main.rows.find((r) => r.id === ids.dara && r.kind === 'athlete').values.phone, '012 345 678');

  const bad = await save(rep, 'main', [{ kind: 'athlete', id: ids.dara, values: { height_cm: 999, phone: 'call me' } }]);
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.details.fields[`athlete:${ids.dara}.height_cm`]);
  assert.ok(bad.body.error.details.fields[`athlete:${ids.dara}.phone`]);
  assert.equal((await save(rep, 'main', [{ kind: 'athlete', id: ids.dara, values: { bank_account: '123456' } }])).status, 400, 'a field of another sheet');
  assert.equal((await save(rep, 'main', [{ kind: 'athlete', id: ids.notOnTeam, values: { discipline: 'x' } }])).status, 400, 'not on this team');
  assert.equal((await save(rep, 'main', [{ kind: 'athlete', id: ids.swimmer, values: { discipline: 'x' } }])).status, 400, "another organization's person");
  assert.equal((await save(inspector, 'main', [])).status, 403);

  assert.deepEqual(body(await save(rep, 'main', [
    { kind: 'athlete', id: ids.dara, values: { occupation: 'student', discipline: '100m', national_rank: 'មេដាយមាស', international: 'ស៊ីហ្គេម៣២៖ មេដាយសំរិទ្ធ', height_cm: 178, shirt_size: 'L', shoe_size: '42', id_card_no: '010203040', phone: '012 999 888', note: 'កីឡាករឆ្នើម' } },
    { kind: 'athlete', id: ids.thida, values: { occupation: 'university' } },
    { kind: 'coach', id: ids.coach, values: { occupation: 'civil_servant' } },
  ])), { saved: 3 });
  // Saving the same values again changes nothing.
  assert.deepEqual(body(await save(rep, 'main', [{ kind: 'athlete', id: ids.thida, values: { occupation: 'university' } }])), { saved: 0 });
  const { rows: [log] } = await pool.query("SELECT details FROM audit_logs WHERE action = 'lists.sheet_save' ORDER BY id LIMIT 1");
  assert.deepEqual(log.details.fields.sort(), ['discipline', 'height_cm', 'id_card_no', 'international', 'national_rank', 'note', 'occupation', 'phone', 'shirt_size', 'shoe_size']);
  assert.ok(!JSON.stringify(log.details).includes('010203040'), 'no values in the audit log');
  const dara = body(await admin.get(`/api/athletes/${ids.dara}`));
  assert.equal(dara.phone, '012 999 888');
  assert.equal(dara.profile.school, undefined);
  assert.equal(dara.profile.list_notes.main, 'កីឡាករឆ្នើម');

  // The occupation decides the next sheets; each shows only its people.
  const students = body(await rep.get(`/api/official-lists/sheet?${q({ sheet: 'students' })}`));
  assert.deepEqual(students.rows.map((r) => r.full_name_en), ['Sok Dara']);
  body(await save(rep, 'students', [{ kind: 'athlete', id: ids.dara, values: { 'school.name': 'វិទ្យាល័យព្រះយុគន្ធរ', 'school.grade': '10', 'school.class_name': 'A', 'school.shift': 'morning', 'school.sector': 'public' } }]));
  assert.equal((await save(rep, 'students', [{ kind: 'athlete', id: ids.dara, values: { 'school.shift': 'sometimes' } }])).status, 400);
  assert.equal((await save(rep, 'students', [{ kind: 'athlete', id: ids.dara, values: { 'school.sector': 'secret' } }])).status, 400);
  body(await save(rep, 'university', [{ kind: 'athlete', id: ids.thida, values: { 'university.name': 'សាកលវិទ្យាល័យភូមិន្ទភ្នំពេញ', 'university.generation': '25', 'university.province': 'ភ្នំពេញ', 'university.class_days': 'weekend', 'university.shift': 'evening' } }]));
  body(await save(rep, 'civil', [{ kind: 'coach', id: ids.coach, values: { 'work.position': 'មន្ត្រី', 'work.office': 'ការិយាល័យបច្ចេកទេស', 'work.ministry': 'មហាផ្ទៃ', 'work.province': 'កណ្ដាល' } }]));
  const records = body(await rep.get(`/api/official-lists/sheet?${q({ sheet: 'records' })}`));
  assert.equal(records.rows.length, 2, 'every athlete can be given a record');
  body(await save(rep, 'records', [{ kind: 'athlete', id: ids.dara, values: { record: '10.52 វិនាទី' } }]));
  const foreign = body(await rep.get(`/api/official-lists/sheet?${q({ sheet: 'foreign' })}`));
  assert.deepEqual(foreign.rows.map((r) => r.id), [ids.foreign]);
  body(await save(rep, 'foreign', [{ kind: 'coach', id: ids.foreign, values: { passport_no: 'M12345678', passport_expiry: '2029-05-01', engagement: 'volunteer' } }]));

  // ACLEDA: the account is stored encrypted, and only people who may edit see the sheet.
  body(await save(rep, 'bank', [{ kind: 'athlete', id: ids.dara, values: { bank_account: '0001-12345-678' } }]));
  const { rows: [raw] } = await pool.query('SELECT profile FROM athletes WHERE id = $1', [ids.dara]);
  assert.equal(raw.profile.bank_account, undefined); assert.match(raw.profile.bank_account_enc, /^v1\./);
  assert.equal(body(await rep.get(`/api/official-lists/sheet?${q({ sheet: 'bank' })}`)).rows.find((r) => r.id === ids.dara && r.kind === 'athlete').values.bank_account, '0001-12345-678');
});

test('bank book scans: uploaded per person, verified or rejected with a reason, private', async () => {
  const send = (s, id, buf = PDF) => s.post('/api/official-lists/bank-proofs').field('programme_id', String(dev.id)).field('kind', 'athlete').field('id', String(id))
    .attach('file', buf, { filename: 'bank-book.pdf', contentType: 'application/pdf' });
  assert.equal((await send(rep, ids.dara, Buffer.from('not a file'))).status, 400);
  assert.equal((await send(rep, ids.swimmer)).status, 403);
  assert.equal((await send(rep, ids.dara)).status, 201);
  const row = () => rep.get(`/api/official-lists/sheet?${q({ sheet: 'bank' })}`).then((r) => r.body.rows.find((x) => x.kind === 'athlete' && x.id === ids.dara).bank_proof);
  const proof = await row();
  assert.equal(proof.status, 'requesting');
  assert.deepEqual(body(await rep.get(`/api/official-lists/preview?${q()}`)).bank_proofs, { requesting: 1, verified: 0, rejected: 0, missing: 3 });
  assert.equal((await inspector.get(`/api/official-lists/bank-proofs/${proof.id}/file`)).status, 403);
  assert.equal((await rep.get(`/api/official-lists/bank-proofs/${proof.id}/file`)).status, 200);
  assert.equal((await rep.post(`/api/official-lists/bank-proofs/${proof.id}/review`).send({ decision: 'verified' })).status, 403, 'organizations do not verify');
  assert.equal((await admin.post(`/api/official-lists/bank-proofs/${proof.id}/review`).send({ decision: 'rejected' })).status, 400, 'a reason is needed');
  body(await admin.post(`/api/official-lists/bank-proofs/${proof.id}/review`).send({ decision: 'rejected', reason: 'The account number does not match' }));
  assert.equal((await row()).status, 'rejected');
  const rejected = await notes('athrep', 'Bank book rejected%');
  assert.equal(rejected.length, 1, 'the person who uploaded it is told'); assert.equal(rejected[0].body, 'The account number does not match');
  body(await send(rep, ids.dara)); // a new scan starts over
  assert.equal((await row()).status, 'requesting');
  body(await admin.post(`/api/official-lists/bank-proofs/${(await row()).id}/review`).send({ decision: 'verified' }));
  assert.equal((await row()).status, 'verified');
});

test('signed lists: uploaded per organization, verified or returned for correction, with notifications', async () => {
  const send = (s, extra = {}) => s.post('/api/official-lists/submissions').field('programme_id', String(dev.id))
    .field(Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)]))).attach('file', PDF, { filename: 'signed-list.pdf', contentType: 'application/pdf' });
  assert.equal((await send(admin)).status, 400, 'administrators name the organization');
  const first = body(await send(rep));
  assert.equal(first.status, 'requesting');
  assert.equal((await notes('owner', 'Signed list to verify%')).length, 1);
  const all = body(await admin.get(`/api/official-lists/submissions?programme_id=${dev.id}`));
  assert.deepEqual(all.map((r) => [r.name_en, r.people, r.status]), [['Department Athletics', 4, 'requesting'], ['Department Swimming', 1, null]]);
  assert.deepEqual(body(await rep.get(`/api/official-lists/submissions?programme_id=${dev.id}`)).map((r) => r.department_id), [dept], 'only their own');
  assert.equal((await admin.post(`/api/official-lists/submissions/${first.id}/review`).send({ decision: 'returned' })).status, 400);
  body(await admin.post(`/api/official-lists/submissions/${first.id}/review`).send({ decision: 'returned', reason: 'The stamp is missing' }));
  const returned = await notes('athrep', 'Official list returned%');
  assert.equal(returned.length, 1); assert.equal(returned[0].body, 'The stamp is missing');
  const second = body(await send(rep));
  assert.equal((await admin.post(`/api/official-lists/submissions/${first.id}/review`).send({ decision: 'verified' })).status, 400, 'only the newest list is reviewed');
  body(await admin.post(`/api/official-lists/submissions/${second.id}/review`).send({ decision: 'verified' }));
  assert.equal(body(await rep.get(`/api/official-lists/preview?${q()}`)).submission.status, 'verified');
  assert.equal((await inspector.get(`/api/official-lists/submissions/${second.id}/file`)).status, 403);
});

test('deadline: after it only administrators change anything; an extension and reminders 7 days and 1 day before', async () => {
  assert.equal((await rep.put('/api/official-lists/seasons/2026').send({ deadline: addDays(-1) })).status, 403);
  body(await admin.put('/api/official-lists/seasons/2026').send({ deadline: addDays(-1), dev_min_age: 12, dev_max_age: 17 }));
  const p = body(await rep.get(`/api/official-lists/preview?${q()}`));
  assert.equal(p.season.locked, true); assert.equal(p.can_edit, false);
  const locked = await save(rep, 'main', [{ kind: 'athlete', id: ids.thida, values: { discipline: 'x' } }]);
  assert.equal(locked.status, 403); assert.match(locked.body.error.message, /deadline/);
  assert.equal((await rep.post('/api/official-lists/submissions').field('programme_id', String(dev.id)).attach('file', PDF, { filename: 'l.pdf', contentType: 'application/pdf' })).status, 403);
  body(await save(admin, 'main', [{ kind: 'athlete', id: ids.thida, values: { discipline: '200m' } }], { department_id: dept }));
  assert.equal(body(await rep.get(`/api/official-lists/sheet?${q({ sheet: 'main' })}`)).editable, false);

  // More time for this organization only: reminders follow its own deadline, once each.
  body(await admin.put(`/api/official-lists/seasons/2026/extensions/${dept}`).send({ deadline: addDays(5) }));
  assert.equal((await notes('athrep', 'Official lists 2026: your deadline%')).length, 1);
  const extended = body(await rep.get(`/api/official-lists/preview?${q()}`)).season;
  assert.equal(extended.locked, false); assert.equal(extended.extended, true); assert.equal(extended.days_left, 5);
  body(await save(rep, 'main', [{ kind: 'athlete', id: ids.thida, values: { discipline: '400m' } }]));
  assert.equal(await runListReminders(null, { force: true }), 1);
  assert.equal(await runListReminders(null, { force: true }), 0, 'sent once');
  assert.match((await notes('athrep', 'Official lists 2026: 5 days left%'))[0].body, new RegExp(addDays(5)));
  body(await admin.put(`/api/official-lists/seasons/2026/extensions/${dept}`).send({ deadline: addDays(1) }));
  assert.equal(await runListReminders(null, { force: true }), 1, 'the last-day reminder for the new date');
  const seasons = body(await admin.get('/api/official-lists/seasons/2026'));
  assert.deepEqual(seasons.extensions.map((e) => [e.department_id, e.deadline]), [[dept, addDays(1)]]);
});

test('development team: athletes outside the age range are flagged and the administrators told', async () => {
  // 2005-06-01 → 20 years old on 1 January 2026, above the range 12–17.
  ids.older = body(await admin.post('/api/athletes').send(person({ last_name_km: 'ស៊ុន', given_name_km: 'ពិសិដ្ឋ', last_name_en: 'Sun', given_name_en: 'Piseth', date_of_birth: '2005-06-01' }))).id;
  body(await rep.post(`/api/athletes/${ids.older}/teams`).send({ programme_id: dev.id }));
  const told = await notes('owner', 'Age check, development team 2026%');
  assert.equal(told.length, 1); assert.match(told[0].body, /20 years old on 1 January 2026; the range is 12–17/);
  const alerts = body(await rep.get(`/api/official-lists/preview?${q()}`)).age_alerts;
  assert.deepEqual(alerts.map((a) => [a.full_name_en, a.age, a.reason]), [['Sun Piseth', 20, 'too_old']]);
  assert.equal(body(await rep.get(`/api/official-lists/sheet?${q({ sheet: 'main' })}`)).rows.find((r) => r.id === ids.older && r.kind === 'athlete').age_alert.reason, 'too_old');
  body(await admin.post(`/api/athletes/${ids.older}/teams`).send({ programme_id: national.id }));
  assert.equal((await notes('owner', 'Age check%')).length, 1, 'the national team has no age check');
  body(await admin.put('/api/official-lists/seasons/2026').send({ deadline: null, dev_min_age: 12, dev_max_age: 21 }));
  assert.deepEqual(body(await rep.get(`/api/official-lists/preview?${q()}`)).age_alerts, []);
  assert.equal((await admin.put('/api/official-lists/seasons/2026').send({ dev_min_age: 20, dev_max_age: 15 })).status, 400);
});

test('the workbook: the team and season in the titles, what the forms filled in, and every download audited', async () => {
  const { wb, res } = await workbook(rep, q());
  assert.match(res.headers['content-disposition'], /official-lists-ATH-development-2026\.xlsx/);
  const main = wb.getWorksheet('បញ្ជីរាយនាម');
  assert.equal(main.getCell('A1').value, 'អង្គភាព Athletics');
  assert.match(textOf(main), /ក្រុមកីឡាថ្នាលឆ្នាំ២០២៦/);
  assert.match(textOf(main), /សរុបចំនួន ៥ នាក់  ស្រី ២ នាក់/);
  const dara = tableRows(main).find((r) => r[1] === 'សុខ');
  assert.deepEqual(dara.slice(3, 16), ['SOK DARA', 'ប', 'កីឡាករ', '100m', 'មេដាយមាស', 'ស៊ីហ្គេម៣២៖ មេដាយសំរិទ្ធ', '178', 'L', '42', '010203040', '012 999 888', 'កីឡាករឆ្នើម']);
  assert.deepEqual(tableRows(wb.getWorksheet('បញ្ជីសិស្ស'))[0].slice(7, 15), ['វិទ្យាល័យព្រះយុគន្ធរ', '', '10', 'A', 'ព្រឹក', '', '012 999 888', 'រដ្ឋ']);
  assert.deepEqual(tableRows(wb.getWorksheet('បញ្ជីនិស្សិត'))[0].slice(7, 15), ['សាកលវិទ្យាល័យភូមិន្ទភ្នំពេញ', 'ភ្នំពេញ', '', '', '25', 'សៅរ៍-អាទិត្យ', 'ល្ងាច', '']);
  assert.match(textOf(wb.getWorksheet('បញ្ជីមន្ត្រីរាជការ កងកម្លាំង')), /មហាផ្ទៃ \| កណ្ដាល/);
  assert.match(tableRows(wb.getWorksheet('បញ្ជីរាយនាមកីឡាមានកំណត់ត្រា'))[0].join('|'), /10\.52 វិនាទី/);
  const bank = tableRows(wb.getWorksheet('បញ្ជីគណនីយអេស៊ីលីដា')).find((r) => r[1] === 'សុខ');
  assert.deepEqual(bank.slice(7, 10), ['010203040', '0001-12345-678', 'ថ្នាល']);
  assert.deepEqual(tableRows(wb.getWorksheet('បញ្ជីគ្រូបង្វឹកបរទេស'))[0].slice(6, 11), ['05.05.1975', 'M12345678', '01.05.2029', '', '✓']);
  const { rows: [log] } = await pool.query("SELECT details FROM audit_logs WHERE action = 'lists.export' ORDER BY id DESC LIMIT 1");
  assert.deepEqual(log.details, { programme_id: dev.id, team: 'development', season: 2026, people: 5, bank_accounts: true });

  body(await admin.put('/api/official-lists/settings').send({ title_national: 'គុណផលជើងឯកថ្នាក់ជាតិឆ្នាំ២០២៦', title_international: 'គុណផលស៊ីហ្គេមលើកទី៣៣ ឆ្នាំ២០២៦' }));
  assert.equal((await rep.put('/api/official-lists/settings').send({ title_national: 'x', title_international: 'y' })).status, 403);
  const all = (await workbook(admin, q())).wb.getWorksheet('បញ្ជីរាយនាម');
  assert.equal(all.getCell('A1').value, 'ព្រះរាជាណាចក្រកម្ពុជា');
  assert.match(textOf(all), /គុណផលស៊ីហ្គេមលើកទី៣៣ ឆ្នាំ២០២៦/);
  assert.equal(tableRows(all).length, 6, 'every organization');
});
