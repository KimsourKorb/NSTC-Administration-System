// Importing people from the previous system's Excel list (or the template / a CSV).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { resetDb, createUser, login, makeDepartment, testSportId, pool } from './helpers.js';

let admin; let sysadmin; let rep; let dept;
const body = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };

// The columns of the previous system's "Download Excel" on All people.
const OLD_HEADERS = ['ID', 'Picture', 'Name In Khmer', 'Name In English', 'Gender', 'Date of Birth', 'Age', 'State', 'Role', 'Competition', 'Organization', 'License', 'Medal', 'Created At'];
async function xlsx(rows, headers = OLD_HEADERS, title = null) {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('People');
  if (title) ws.addRow([title]); // a title above the table, as some exports have
  ws.addRow(headers); rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
/** @param {any} s @param {Buffer} buf @param {{ commit?: boolean, options?: object, mapping?: object, name?: string }} [o] */
const send = (s, buf, { commit = false, options = {}, mapping, name = 'people.xlsx' } = {}) => {
  let q = s.post('/api/imports/people').field('commit', String(commit)).field('options', JSON.stringify(options));
  if (mapping) q = q.field('mapping', JSON.stringify(mapping));
  return q.attach('file', buf, { filename: name, contentType: 'application/octet-stream' });
};

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  await createUser({ username: 'sysadmin', role: 'system_admin' });
  admin = await login('owner'); sysadmin = await login('sysadmin');
  dept = await makeDepartment(admin, 'WRS', 'Wrestling');
  await createUser({ username: 'wrsrep', role: 'representative', departmentId: dept });
  rep = await login('wrsrep');
  await testSportId();
});
after(() => pool.end());

const ROWS = [
  [3193, '', 'ធឿន ដានី', 'THOEUN DANY', 'male', new Date(Date.UTC(1995, 4, 11)), 31, 'verified', 'Intern Coach', 'General', 'Department Wrestling', '', '', '13/11/2024'],
  [3194, '', 'ទួន ស្រីភីន', 'TUON SREYPHIN', 'ស្រី', '02/04/2000', 26, 'requesting', 'កីឡាការិនី', 'ទូទៅ', 'អង្គភាព Wrestling', 'verified', '', ''],
  [3195, '', 'ធូច ចាន់វត្តី', 'TOUCH CHANVOTEY', 'Female', '២៦ មីនា ២០០៥', 21, 'verified', 'Athlete', 'Kickboxing', 'Cambodia Kickboxing Federation', '', '', ''],
  [3196, '', 'មិនស្គាល់', 'UNKNOWN ROLE', 'male', '1990-01-01', 36, 'verified', 'Cheerleader', '', '', '', '', ''],
  [3197, '', 'គ្មានភេទ', 'NO GENDER', '', '1990-01-01', 36, '', 'Coach', '', '', '', '', ''],
  [3198, '', 'ថ្ងៃខុស', 'BAD DATE', 'male', '31/02/1990', 36, '', 'Coach', '', '', '', '', ''],
  [3193, '', 'ស្ទួន', 'DUPLICATE ID', 'male', '1991-01-01', 35, '', 'Coach', '', '', '', '', ''],
  [3199, '', 'អ្នកត្រួត មួយ', 'INSPECTOR ONE', 'M', '1980-07-07', 46, 'verified', 'អ្នកត្រួតពិនិត្យ', '', 'WRS', '', '', ''],
];

test('dry run: columns recognised, every row explained, nothing written', async () => {
  const r = body(await send(sysadmin, await xlsx(ROWS, OLD_HEADERS, 'People list — exported 13/11/2026')));
  assert.deepEqual([r.mapping.legacy_id, r.mapping.name_km, r.mapping.name_en, r.mapping.role, r.mapping.sport, r.mapping.organization], [0, 2, 3, 8, 9, 10]);
  assert.deepEqual(r.summary, { create: 4, update: 0, skip: 0, error: 4, warnings: 1 });
  const by = Object.fromEntries(r.rows.map((x) => [x.name_en, x]));
  assert.equal(by['THOEUN DANY'].role, 'intern_coach');
  assert.equal(by['TUON SREYPHIN'].role, 'athlete');
  assert.match(by['UNKNOWN ROLE'].errors[0], /Role "Cheerleader" is not known/);
  assert.match(by['NO GENDER'].errors[0], /Gender is missing/);
  assert.match(by['BAD DATE'].errors[0], /cannot be read/);
  assert.match(by['DUPLICATE ID'].errors[0], /Same ID as row/);
  assert.ok(by['TOUCH CHANVOTEY'].warnings.some((w) => /Organization "Cambodia Kickboxing Federation" not found/.test(w)));
  assert.ok(by['TOUCH CHANVOTEY'].warnings.some((w) => /Sport "Kickboxing" not found/.test(w)));
  assert.equal(r.rows[0].line, 3, 'row numbers as in Excel (title and header above)');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM athletes')).rows[0].n, 0);
});

test('only administrators can import; bad files are refused', async () => {
  assert.equal((await send(rep, await xlsx(ROWS))).status, 403);
  assert.equal((await send(sysadmin, Buffer.from('%PDF-1.4 not a sheet'), { name: 'x.pdf' })).status, 400);
  assert.equal((await send(sysadmin, Buffer.from('only one column\nvalue\n'), { name: 'x.csv' })).status, 400);
  assert.equal((await send(sysadmin, await xlsx(ROWS), { mapping: { name_km: 99 } })).status, 400);
  assert.equal((await send(sysadmin, await xlsx(ROWS), { mapping: { nonsense: 1 } })).status, 400);
  assert.equal((await send(sysadmin, await xlsx(ROWS), { options: { on_existing: 'replace' } })).status, 400);
  const unknown = body(await send(sysadmin, await xlsx([['a', 'b']], ['Foo', 'Bar'])));
  assert.equal(unknown.needsMapping, true, 'no name column: the page asks to match columns');
});

test('import: valid rows written, missing organizations and sports created on request, audited', async () => {
  const r = body(await send(sysadmin, await xlsx(ROWS), { commit: true, options: { create_organizations: true, create_sports: true } }));
  assert.deepEqual([r.committed, r.created, r.updated, r.summary.error], [true, 4, 0, 4]);
  assert.deepEqual(r.new_organizations, ['Cambodia Kickboxing Federation']);
  assert.deepEqual(r.new_sports, ['Kickboxing']);
  const { rows: [coach] } = await pool.query("SELECT * FROM coaches WHERE legacy_id = '3193'");
  assert.deepEqual([coach.full_name_km, coach.last_name_en, coach.given_name_en, coach.is_intern, coach.date_of_birth, coach.department_id, coach.status, coach.joined_on],
    ['ធឿន ដានី', 'THOEUN', 'DANY', true, '1995-05-11', dept, 'active', '2024-11-13']);
  const { rows: [ath] } = await pool.query("SELECT a.*, d.name_en AS org FROM athletes a LEFT JOIN departments d ON d.id = a.department_id WHERE legacy_id = '3194'");
  assert.deepEqual([ath.gender, ath.date_of_birth, ath.status, ath.level, ath.department_id, ath.nationality], ['female', '2000-04-02', 'pending', 'senior', dept, 'KH']);
  const { rows: [kb] } = await pool.query("SELECT a.date_of_birth, d.code, d.name_en FROM athletes a JOIN departments d ON d.id = a.department_id WHERE legacy_id = '3195'");
  assert.deepEqual([kb.date_of_birth, kb.code, kb.name_en], ['2005-03-26', 'CKF', 'Cambodia Kickboxing Federation']);
  const { rows: [insp] } = await pool.query("SELECT role, department_id FROM officials WHERE legacy_id = '3199'");
  assert.deepEqual([insp.role, insp.department_id], ['inspector', dept], 'organization matched by its code');
  const { rows: [a] } = await pool.query("SELECT details FROM audit_logs WHERE action = 'import.people' ORDER BY id DESC LIMIT 1");
  assert.equal(a.details.created, 4); assert.equal(a.details.file, 'people.xlsx');
  // Imported athletes join the team of their level, as when added one by one.
  const { rows: joined } = await pool.query(
    `SELECT a.legacy_id, t.team FROM programme_people pp JOIN athletes a ON a.id = pp.person_id AND pp.person_type = 'athlete'
       JOIN team_programmes t ON t.id = pp.programme_id ORDER BY a.legacy_id, t.season`);
  assert.ok(joined.length >= 1 && joined.length === r.team_joins && a.details.team_joins === r.team_joins);
  assert.ok(joined.some((j) => j.legacy_id === '3194' && j.team === 'national'));
  // the imported people appear in the registry
  assert.equal(body(await admin.get('/api/people?pageSize=50')).total, 4);
});

test('importing again: skipped by default, or updated without overwriting with defaults; role changes refused', async () => {
  const again = body(await send(sysadmin, await xlsx(ROWS), { options: { create_organizations: true } }));
  assert.equal(again.summary.create, 0); assert.equal(again.summary.skip, 4);
  // Update: the athlete's state column is now empty — the stored "pending" must stay; the phone is new.
  const headers = ['ID', 'Name In Khmer', 'Name In English', 'Gender', 'Date of Birth', 'Role', 'State', 'Phone'];
  const changed = [[3194, 'ទួន ស្រីភីន', 'TUON SREY PHIN', 'female', '2000-04-02', 'athlete', '', '012 999 888'],
    [3193, 'ធឿន ដានី', 'THOEUN DANY', 'male', '1995-05-11', 'athlete', '', '']];
  const upd = body(await send(sysadmin, await xlsx(changed, headers), { commit: true, options: { on_existing: 'update' } }));
  assert.deepEqual([upd.updated, upd.summary.error], [1, 1]);
  assert.match(upd.rows[1].errors[0], /Already in the system as coach/);
  const { rows: [ath] } = await pool.query("SELECT full_name_en, status, phone FROM athletes WHERE legacy_id = '3194'");
  assert.deepEqual([ath.full_name_en, ath.status, ath.phone], ['TUON SREY PHIN', 'pending', '012 999 888']);
});

test('CSV with Khmer headers, matched by name and date of birth when there is no ID; the template imports cleanly', async () => {
  const csv = '﻿គោត្តនាម-នាម,ភេទ,ថ្ងៃខែឆ្នាំកំណើត,តួនាទី,អង្គភាព\nសុខ សុភា,ស្រី,15/09/1980,គ្រូបង្វឹក,WRS\n"ធូច ចាន់វត្តី",ស្រី,26/03/2005,កីឡាការិនី,\n';
  const r = body(await send(sysadmin, Buffer.from(csv, 'utf8'), { name: 'people.csv' }));
  assert.equal(r.summary.create, 1);
  assert.equal(r.rows[1].status, 'skip', 'already imported (same name and date of birth)');
  assert.ok(r.rows[0].warnings.includes('No English name: the Khmer name is used'));

  const tpl = await sysadmin.get('/api/imports/people/template').buffer(true).parse((res, cb) => { const p = []; res.on('data', (d) => p.push(d)); res.on('end', () => cb(null, Buffer.concat(p))); });
  assert.equal(tpl.status, 200);
  const t = body(await send(sysadmin, tpl.body, { options: { create_organizations: true, create_sports: true } }));
  assert.equal(t.summary.error, 0);
  assert.equal(t.rows[0].role, 'intern_coach');
  assert.equal((await rep.get('/api/imports/people/template')).status, 403);
});
