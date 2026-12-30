import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { resetDb, createUser, login, makeDepartment, testSportId, pool, PDF } from './helpers.js';

let s; let dept; let dept2; let sport; let athlete; let coach;

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  s = await login('owner');
  dept = await makeDepartment(s, 'TKD', 'Taekwondo');
  dept2 = await makeDepartment(s, 'JUDO', 'Judo');
});
after(() => pool.end());

const binary = (req) => req.buffer(true).parse((res, cb) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });

test('departments: create, edit, assign manager, deactivate, delete only when empty', async () => {
  const sportId = await testSportId();
  const missing = await s.post('/api/departments').send({ name_km: 'ក' });
  assert.equal(missing.status, 400);
  assert.ok(missing.body.error.details.fields.sport_id && missing.body.error.details.fields.group_type, 'sport and group type are required');
  const dup = await s.post('/api/departments').send({ code: 'tkd', name_km: 'ក', sport_id: sportId, group_type: 'core' });
  assert.equal(dup.status, 409, 'short names are unique case-insensitively');
  assert.ok(dup.body.error.details.fields.code);
  const noCode = await s.post('/api/departments').send({ name_km: 'អង្គភាពគ្មានកូដ', sport_id: sportId, group_type: 'paralympic', org_label: 'គណៈកម្មាធិការ' });
  assert.equal(noCode.status, 201, 'short name and English name are optional');
  assert.equal(noCode.body.code, null);
  assert.equal(noCode.body.sport_name_en, 'General');
  assert.equal((await s.get('/api/departments?group_type=paralympic')).body.total, 1);
  assert.equal((await s.get('/api/departments?org_label=គណៈ')).body.total, 1);
  assert.equal((await s.get(`/api/departments?id=${noCode.body.id}`)).body.total, 1);
  assert.equal((await s.get('/api/departments?short_name=JU')).body.total, 1);
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  assert.equal((await s.post(`/api/departments/${noCode.body.id}/logo`).attach('logo', png, 'logo.png')).status, 200);
  const logo = await s.get(`/api/departments/${noCode.body.id}/logo`);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers['content-type'], 'image/png');
  assert.equal((await s.get(`/api/departments/${noCode.body.id}`)).body.has_logo, true);
  assert.equal((await s.del(`/api/departments/${noCode.body.id}`)).status, 204);
  const mgr = await createUser({ username: 'manager1', role: 'representative' });
  const upd = await s.patch(`/api/departments/${dept}`).send({ manager_id: mgr, phone: '+855 12 345 678', email: 'tkd@example.gov.kh' });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.manager_name_en, 'Name manager1');
  const { rows } = await pool.query('SELECT department_id FROM users WHERE id = $1', [mgr]);
  assert.equal(rows[0].department_id, dept, 'unassigned manager joins the department');
  const empty = await makeDepartment(s, 'TMP');
  assert.equal((await s.post(`/api/departments/${empty}/status`).send({ status: 'inactive' })).body.status, 'inactive');
  assert.equal((await s.del(`/api/departments/${empty}`)).status, 204);
  assert.equal((await s.del(`/api/departments/${dept}`)).status, 409);
  const list = await s.get('/api/departments?q=taekwondo');
  assert.equal(list.body.total, 1);
});

test('sports reference data', async () => {
  const r = await s.post('/api/sports').send({ code: 'tkd', name_km: 'តេក្វាន់ដូ', name_en: 'Taekwondo' });
  assert.equal(r.status, 201);
  sport = r.body.id;
  assert.equal(r.body.code, 'TKD');
});

test('coaches and athletes: register, filter, approve, archive, history', async () => {
  const c = await s.post('/api/coaches').send({ full_name_km: 'គ្រូ សុខ', full_name_en: 'Coach Sok', date_of_birth: '1995-01-01', gender: 'male', department_id: dept, sport_id: sport });
  assert.equal(c.status, 201);
  coach = c.body.id;
  await s.post('/api/coaches').send({ full_name_km: 'គ្រូហាត់ការ', full_name_en: 'Intern Dara', date_of_birth: '1995-01-01', gender: 'female', department_id: dept, is_intern: true });

  const a = await s.post('/api/athletes').send({ full_name_km: 'សុខ ដារា', full_name_en: 'Sok Dara', gender: 'male', date_of_birth: '2004-03-12', level: 'senior',
    department_id: dept, sport_id: sport, coach_id: coach, joined_on: '2024-02-01', attributes: { weight_class: '-68kg' } });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  athlete = a.body.id;
  assert.equal(a.body.status, 'active');
  assert.equal(a.body.attributes.weight_class, '-68kg');
  await s.post('/api/athletes').send({ full_name_km: 'ស្រី ពិសី', full_name_en: 'Srey Pisey', level: 'senior', gender: 'female', date_of_birth: '2008-07-01', department_id: dept2, joined_on: '2025-05-01' });

  const bad = await s.post('/api/athletes').send({ full_name_km: 'x', full_name_en: 'x', date_of_birth: '1995-01-01', gender: 'robot' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.details.fields.gender);

  assert.equal((await s.get('/api/athletes?gender=female')).body.total, 1);
  assert.equal((await s.get(`/api/athletes?department_id=${dept}`)).body.total, 1);
  assert.equal((await s.get(`/api/athletes?sport_id=${sport}`)).body.total, 1);
  assert.equal((await s.get('/api/athletes?age_min=19')).body.total, 1);
  assert.equal((await s.get('/api/athletes?age_max=18')).body.total, 1);
  assert.equal((await s.get('/api/athletes?q=pisey')).body.total, 1);
  assert.equal((await s.get('/api/coaches?is_intern=true')).body.total, 1);

  // Data entry officers create pending records that need approval.
  await createUser({ username: 'clerk', role: 'representative', departmentId: dept });
  const clerk = await login('clerk');
  const p = await clerk.post('/api/athletes').send({ full_name_km: 'ថ្មី', full_name_en: 'New Kid', date_of_birth: '1995-01-01', level: 'senior', gender: 'male', department_id: dept2 });
  assert.equal(p.status, 403, 'clerk cannot register into another department');
  const p2 = await clerk.post('/api/athletes').send({ full_name_km: 'ថ្មី', full_name_en: 'New Kid', date_of_birth: '1995-01-01', level: 'senior', gender: 'male' });
  assert.equal(p2.body.status, 'pending');
  assert.equal(p2.body.department_id, dept);
  assert.equal((await clerk.post(`/api/athletes/${p2.body.id}/approve`)).status, 403);
  assert.equal((await s.post(`/api/athletes/${p2.body.id}/approve`)).body.status, 'active');

  const upd = await s.patch(`/api/athletes/${athlete}`).send({ phone: '012 345 678' });
  assert.equal(upd.status, 200);
  assert.equal((await s.del(`/api/athletes/${p2.body.id}`)).status, 400, 'must archive first');
  assert.equal((await s.post(`/api/athletes/${p2.body.id}/archive`).send({ reason: 'Left the team' })).body.status, 'archived');
  assert.equal((await s.get('/api/athletes')).body.total, 2, 'archived hidden by default');
  assert.equal((await s.get('/api/athletes?status=archived')).body.total, 1);
  const hist = await s.get(`/api/athletes/${p2.body.id}/history`);
  assert.deepEqual(hist.body.map((h) => h.action).reverse(), ['athlete.create', 'athlete.team_add', 'athlete.approve', 'athlete.archive']);
  assert.equal((await s.del(`/api/athletes/${p2.body.id}`)).status, 204);
});

test('documents: upload with content sniffing, private download is audited, expiry filters', async () => {
  const fake = await s.post('/api/documents').field('holder_type', 'athlete').field('holder_id', athlete).field('doc_type', 'passport')
    .field('doc_number', 'N0000001').attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'x.pdf', contentType: 'application/pdf' });
  assert.equal(fake.status, 400, 'non-PDF content with a .pdf name is rejected');

  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const soon = new Date(today.getTime() + 10 * 86400000);
  const past = new Date(today.getTime() - 10 * 86400000);
  const pass = await s.post('/api/documents').field('holder_type', 'athlete').field('holder_id', athlete).field('doc_type', 'passport')
    .field('doc_number', 'N1234567').field('issue_date', '2022-01-01').field('expiry_date', iso(soon)).attach('file', PDF, { filename: 'passport.pdf', contentType: 'application/pdf' });
  assert.equal(pass.status, 201, JSON.stringify(pass.body));
  assert.equal(pass.body.validity, 'expiring');
  assert.equal(pass.body.has_file, true);
  const lic = await s.post('/api/documents').field('holder_type', 'athlete').field('holder_id', athlete).field('doc_type', 'license')
    .field('doc_number', 'LIC-1').field('expiry_date', iso(past));
  assert.equal(lic.body.validity, 'expired');
  await s.post('/api/documents').field('holder_type', 'coach').field('holder_id', coach).field('doc_type', 'license').field('doc_number', 'LIC-2').field('expiry_date', '2030-01-01');

  assert.equal((await s.get('/api/documents?validity=expired')).body.total, 1);
  assert.equal((await s.get('/api/documents?validity=expiring')).body.total, 1);
  assert.equal((await s.get('/api/documents?validity=valid')).body.total, 1);
  assert.equal((await s.get('/api/documents?doc_type=license')).body.total, 2);
  assert.equal((await s.get('/api/documents?q=N1234')).body.total, 1);

  const file = await binary(s.get(`/api/documents/${pass.body.id}/file`));
  assert.equal(file.status, 200);
  assert.equal(file.headers['content-type'], 'application/pdf');
  assert.equal(file.headers['cache-control'], 'private, no-store');
  assert.ok(file.body.subarray(0, 5).equals(Buffer.from('%PDF-')));
  const access = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'document.access' AND record_id = $1", [String(pass.body.id)]);
  assert.equal(access.rows[0].n, 1);

  // Staff of another department cannot read it.
  await createUser({ username: 'judoadmin', role: 'representative', departmentId: dept2 });
  const other = await login('judoadmin');
  assert.equal((await other.get(`/api/documents/${pass.body.id}/file`)).status, 403);
  assert.equal((await other.get('/api/documents')).body.total, 0);

  const sum = await s.get('/api/documents/summary');
  assert.ok(sum.body.rows.some((r) => r.doc_type === 'passport' && r.expiring === 1));
});

test('events: create with participants notifies them; calendar range query; edit; delete', async () => {
  const participant = await createUser({ username: 'athletecoord', role: 'representative', departmentId: dept });
  const start = new Date(Date.now() + 3 * 86400000);
  const ev = await s.post('/api/events').send({ title: 'National selection', category: 'competition', start_at: start.toISOString(),
    end_at: new Date(start.getTime() + 3600000).toISOString(), department_id: dept, participant_ids: [participant], reminder_minutes: 60 });
  assert.equal(ev.status, 201, JSON.stringify(ev.body));
  assert.equal(ev.body.participants.length, 1);
  const n = await pool.query('SELECT title, title_km, body_km, link FROM notifications WHERE user_id = $1', [participant]);
  assert.equal(n.rows[0].title, 'New event: National selection');
  assert.equal(n.rows[0].title_km, 'ព្រឹត្តិការណ៍ថ្មី៖ National selection', 'notifications carry a Khmer title too');
  assert.ok(n.rows[0].body_km, 'and the Khmer date');
  assert.match(n.rows[0].link, /^\/events\?event=\d+$/);

  const from = new Date(Date.now()).toISOString(); const to = new Date(Date.now() + 7 * 86400000).toISOString();
  const cal = await s.get(`/api/events?start=${encodeURIComponent(from)}&end=${encodeURIComponent(to)}`);
  assert.equal(cal.body.length, 1);
  const bad = await s.post('/api/events').send({ title: 'Backwards', start_at: to, end_at: from });
  assert.equal(bad.status, 400);

  const upd = await s.patch(`/api/events/${ev.body.id}`).send({ title: 'National selection (final)', location: 'Olympic Stadium' });
  assert.equal(upd.body.title, 'National selection (final)');
  assert.equal(upd.body.participants.length, 1, 'participants kept when not sent');

  // Staff of another department cannot see a department event.
  const other = await login('judoadmin');
  assert.equal((await other.get(`/api/events/${ev.body.id}`)).status, 404);
  const p = await login('athletecoord');
  const mine = (await p.get('/api/notifications')).body;
  assert.equal(mine.unread, 1);
  assert.equal(mine.data[0].title_km, 'ព្រឹត្តិការណ៍ថ្មី៖ National selection', 'the list returns the Khmer wording');
  assert.equal((await s.del(`/api/events/${ev.body.id}`)).status, 204);
});

test('dashboard statistics reflect the database', async () => {
  const sum = (await s.get('/api/dashboard/summary')).body;
  assert.equal(sum.totalAthletes, 2);
  assert.equal(sum.maleAthletes, 1);
  assert.equal(sum.femaleAthletes, 1);
  assert.equal(sum.totalCoaches, 1);
  assert.equal(sum.internCoaches, 1);
  assert.equal(sum.totalDepartments, 4, 'two federations plus the two built-in organizations');
  const charts = (await s.get('/api/dashboard/charts')).body;
  assert.deepEqual(charts.growthByYear.map((g) => g.year), [2024, 2025, new Date().getFullYear()].filter((v, i, a) => a.indexOf(v) === i));
  assert.equal(charts.registrationTrend.length, 12);
  const overview = (await s.get('/api/dashboard/departments')).body;
  const tkd = overview.data.find((d) => d.code === 'TKD');
  assert.equal(tkd.total_athletes, 1);
  assert.equal(tkd.passport_pct, 100, 'expiring passport is still valid');
  assert.equal(tkd.license_pct, 0, 'expired licence does not count');
});

test('reports: JSON with filters, Excel and PDF exports are audited', async () => {
  const g = await s.get(`/api/reports/gender?department_id=${dept}`);
  assert.equal(g.status, 200);
  assert.equal(g.body.rows.at(-1).department_km, 'Total');
  const ranged = await s.get('/api/reports/athletes?from=2025-01-01&to=2025-12-31');
  assert.equal(ranged.body.rows.length, 1);
  const xlsx = await binary(s.get('/api/reports/licenses?format=xlsx'));
  assert.equal(xlsx.status, 200);
  assert.match(xlsx.headers['content-type'], /spreadsheetml/);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xlsx.body);
  assert.equal(wb.worksheets[0].getCell('A1').value, 'Licence report');
  const pdf = await binary(s.get('/api/reports/growth?format=pdf'));
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  assert.ok(pdf.body.subarray(0, 5).equals(Buffer.from('%PDF-')));
  const n = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'report.export'");
  assert.equal(n.rows[0].n, 2);
  assert.equal((await s.get('/api/reports/unknown')).status, 404);
});

test('users: Excel import is all-or-nothing and creates pending accounts; export works', async () => {
  const build = async (rows) => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Users');
    ws.addRow(['username', 'email', 'full_name_km', 'full_name_en', 'phone', 'gender', 'position', 'department_code', 'role_key']);
    rows.forEach((r) => ws.addRow(r));
    return Buffer.from(await wb.xlsx.writeBuffer());
  };
  const bad = await s.post('/api/users/import').attach('file', await build([
    ['import1', 'import1@example.gov.kh', 'ក', 'Import One', '', 'male', 'Officer', 'TKD', 'representative'],
    ['import2', 'not-an-email', 'ខ', 'Import Two', '', '', '', 'NOPE', 'representative'],
  ]), 'users.xlsx');
  assert.equal(bad.status, 422);
  assert.equal(bad.body.errors[0].row, 3);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM users WHERE username = 'import1'")).rows[0].n, 0);

  const ok = await s.post('/api/users/import').attach('file', await build([
    ['import1', 'import1@example.gov.kh', 'ក', 'Import One', '', 'male', 'Officer', 'TKD', 'representative'],
    ['import2', 'import2@example.gov.kh', 'ខ', 'Import Two', '', '', '', '', 'inspector'],
  ]), 'users.xlsx');
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.created, 2);
  assert.equal((await s.get('/api/users?status=pending')).body.total, 2);
  assert.equal((await s.get('/api/dashboard/summary')).body.pendingBreakdown.users, 2);

  const id = (await pool.query("SELECT id FROM users WHERE username = 'import1'")).rows[0].id;
  assert.equal((await s.post(`/api/users/${id}/status`).send({ status: 'active' })).body.status, 'active');
  const reset = await s.post(`/api/users/${id}/reset-password`);
  assert.equal(reset.status, 200);
  const imp = await login('import1', reset.body.temporaryPassword);
  assert.equal((await imp.get('/api/auth/me')).body.next, 'change_password');

  const x = await binary(s.get('/api/users/export?format=xlsx&status=active'));
  assert.equal(x.status, 200);
  const pdf = await binary(s.get('/api/users/export?format=pdf'));
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  const act = await s.get(`/api/users/${id}/activity`);
  assert.ok(act.body.data.some((r) => r.action === 'user.password_reset'));
});

test('settings: validation, secrets are never returned, maintenance mode blocks non-super-admins', async () => {
  const bad = await s.put('/api/settings').send({ 'password.min_length': 3, 'locale.timezone': 'Mars/Base' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.details.fields['locale.timezone']);
  const ok = await s.put('/api/settings').send({ 'institution.name_en': 'National Sports Training Centre (NSTC)', 'smtp.password': 'super-secret-value' });
  assert.equal(ok.status, 200);
  const smtp = ok.body.find((x) => x.key === 'smtp.password');
  assert.deepEqual(smtp, { key: 'smtp.password', type: 'secret', sensitive: true, isSet: true });
  assert.ok(!JSON.stringify(ok.body).includes('super-secret-value'));
  const raw = await pool.query("SELECT value FROM settings WHERE key = 'smtp.password'");
  assert.ok(!JSON.stringify(raw.rows[0].value).includes('super-secret'), 'stored encrypted');
  const logged = await pool.query("SELECT details FROM audit_logs WHERE action = 'settings.update' ORDER BY id DESC LIMIT 1");
  assert.ok(!JSON.stringify(logged.rows[0].details).includes('super-secret'), 'never logged');

  await s.put('/api/settings').send({ 'maintenance.enabled': true });
  const staff = await login('athletecoord');
  assert.equal((await staff.get('/api/dashboard/summary')).status, 503);
  assert.equal((await s.get('/api/dashboard/summary')).status, 200);
  await s.put('/api/settings').send({ 'maintenance.enabled': false });
});

test('audit log is append-only and its hash chain verifies', async () => {
  await assert.rejects(pool.query("UPDATE audit_logs SET action = 'tampered' WHERE id = 1"), /append-only/);
  await assert.rejects(pool.query('DELETE FROM audit_logs WHERE id = 1'), /append-only/);
  const v = await s.get('/api/audit/verify');
  assert.equal(v.body.valid, true);
  assert.ok(v.body.checked > 20);
  const list = await s.get('/api/audit?module=documents&pageSize=5');
  assert.ok(list.body.data.every((r) => r.module === 'documents'));
});

test('built-in organizations: NSTC (admin) and Admin Team exist, cannot be deleted or deactivated, need no sport', async () => {
  const list = (await s.get('/api/departments?pageSize=100')).body.data;
  const nstc = list.find((d) => d.system_key === 'nstc_admin');
  const team = list.find((d) => d.system_key === 'admin_team');
  assert.equal(nstc.code, 'ADMIN');
  assert.equal(nstc.name_en, 'National Sports Training Centre');
  assert.equal(team.name_en, 'Admin Team');
  assert.equal(nstc.is_system, true);
  assert.equal((await s.del(`/api/departments/${nstc.id}`)).status, 403);
  assert.equal((await s.post(`/api/departments/${team.id}/status`).send({ status: 'inactive' })).status, 403);
  const renamed = await s.patch(`/api/departments/${team.id}`).send({ name_en: 'NSTC Admin Team', sport_id: null, group_type: null });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.name_en, 'NSTC Admin Team');
  const opts = (await s.get('/api/departments/options')).body;
  assert.equal(opts[0].system_key !== null && opts[0].system_key !== undefined, true, 'built-in organizations are listed first');
  // Ordinary organizations still need a sport and group type.
  const normal = list.find((d) => d.code === 'TKD');
  const bad = await s.patch(`/api/departments/${normal.id}`).send({ sport_id: null });
  assert.equal(bad.status, 400);
  // Seeding again never duplicates or overwrites them.
  const { seed } = await import('../src/db/seed.js');
  await seed({ log: () => {} });
  const again = (await s.get('/api/departments?pageSize=100')).body.data.filter((d) => d.is_system);
  assert.equal(again.length, 2);
  assert.equal(again.find((d) => d.system_key === 'admin_team').name_en, 'NSTC Admin Team');
});
