import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, createUser, login, makeDepartment, testSportId, pool, PDF } from './helpers.js';

let s; let dept; let dept2; let athlete; let coach; let president; let referee; let rep;

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  s = await login('owner');
  dept = await makeDepartment(s, 'TKD', 'Taekwondo');
  dept2 = await makeDepartment(s, 'JUDO', 'Judo');
  await createUser({ username: 'tkdrep', role: 'representative', departmentId: dept });
  rep = await login('tkdrep');
});
after(() => pool.end());

const body = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };

test('officials: presidents and technical officers are registered on their own form', async () => {
  const sport = await testSportId();
  president = body(await s.post('/api/officials').send({ role: 'president', job_title: 'federation_president', full_name_km: 'ហេង សុខា', full_name_en: 'Heng Sokha', gender: 'male', department_id: dept, sport_id: sport, phone: '012 912 129' })).id;
  referee = body(await s.post('/api/officials').send({ role: 'technical_officer', job_title: 'international_referee', full_name_km: 'លី ធីតា', full_name_en: 'Ly Thida', gender: 'female', department_id: dept2, phone: '096 786 4636' })).id;
  assert.equal((await s.post('/api/officials').send({ role: 'judge', full_name_km: 'x', full_name_en: 'x', date_of_birth: '1995-01-01', gender: 'male' })).status, 400);
  assert.equal((await s.get('/api/officials?role=technical_officer')).body.total, 1);
});

test('people registry lists athletes, coaches and officials together, with advanced filters', async () => {
  const sport = await testSportId();
  athlete = body(await s.post('/api/athletes').send({ full_name_km: 'សោ សុផេង', full_name_en: 'Sor Sopheng', gender: 'male', date_of_birth: '2000-06-08',
    department_id: dept, sport_id: sport, level: 'senior' })).id;
  coach = body(await s.post('/api/coaches').send({ full_name_km: 'បូ ពុទ្ធត្រី', full_name_en: 'Bo Putreatrey', date_of_birth: '1995-01-01', gender: 'male', department_id: dept, is_intern: true, email: 'bo@example.gov.kh' })).id;
  await s.post('/api/athletes').send({ full_name_km: 'ស្រី ពិសី', full_name_en: 'Srey Pisey', date_of_birth: '1995-01-01', gender: 'female', department_id: dept2, level: 'development' });
  await rep.post('/api/athletes').send({ full_name_km: 'ថ្មី មួយ', full_name_en: 'Thmei Muoy', date_of_birth: '1995-01-01', level: 'development', gender: 'male' }); // pending: representative cannot approve

  const all = (await s.get('/api/people?pageSize=100')).body;
  assert.equal(all.total, 4, 'presidents and technical officers are not part of All people');
  assert.deepEqual([...new Set(all.data.map((p) => p.role))].sort(), ['athlete', 'intern_coach']);
  const q = async (qs) => (await s.get(`/api/people?pageSize=100&${qs}`)).body;
  assert.equal((await q('role=athlete')).total, 3);
  assert.equal((await q('gender=female')).total, 1);
  assert.equal((await q('state=requesting')).total, 1);
  assert.equal((await q('state=verified')).total, 3);
  assert.equal((await q('level=senior')).total, 1);
  assert.equal((await q('last_name_en=Sor')).total, 1, 'last name matches the start of the full name');
  assert.equal((await q('given_name_en=Sopheng')).total, 1, 'given name matches after the family name');
  assert.equal((await q('given_name_en=Sor')).total, 0);
  assert.equal((await q('last_name_km=សោ')).total, 1);
  assert.equal((await q('email=bo@')).total, 1);
  assert.equal((await q(`department_id=${dept2}`)).total, 1);
  assert.equal((await q('organization=judo')).total, 1);
  assert.equal((await q('competition=general')).total, 1);
  assert.equal((await q('date_of_birth=2000-06-08')).total, 1);
  assert.equal((await q(`created_year=${new Date().getFullYear()}`)).total, 4);
  const facets = (await s.get('/api/people/facets')).body;
  assert.deepEqual(facets.years, [new Date().getFullYear()]);

  // Department scope: a representative only sees their own organization.
  const mine = (await rep.get('/api/people?pageSize=100')).body;
  assert.ok(mine.data.every((p) => p.department_id === dept));
});

test('people registry: search, column filters and sorting never fail on unusual input', async () => {
  const get = async (qs) => { const r = await s.get(`/api/people?pageSize=100&${qs}`); assert.equal(r.status, 200, `${qs} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  // Number filters: out-of-range or non-numeric values match nobody instead of failing (99999999999 used to be a 500).
  for (const v of ['99999999999', 'abc', '1.5', '-3', '0']) assert.equal((await get(`id=${v}`)).total, 0, `id=${v}`);
  assert.equal((await get('age=999')).total, 0);
  assert.equal((await get(`id=${athlete}`)).data.some((p) => p.kind === 'athlete' && p.id === athlete), true);
  assert.equal((await s.get('/api/people?department_id=99999999999')).status, 400, 'ids beyond the integer range are rejected cleanly');
  assert.equal((await s.get('/api/athletes/99999999999')).status, 400);
  // Unknown choices are ignored; long text is shortened.
  assert.equal((await get('level=x&license=x&medal=x')).total, 4);
  assert.equal((await get(`q=${'a'.repeat(150)}`)).total, 0);
  // Wildcards and backslashes are searched literally.
  for (const v of ['%25', '_', '%5C', '%25_']) assert.equal((await get(`q=${v}`)).total, 0, `q=${decodeURIComponent(v)}`);
  assert.equal((await get('organization=%25')).total, 0);
  // Khmer keyboards put a zero-width space between words.
  assert.equal((await get(`q=${encodeURIComponent('សោ​សុផេង')}`)).total, 1);
  assert.equal((await get(`given_name_km=${encodeURIComponent('សុផេង')}`)).total, 1);
  assert.equal((await get(`q=${encodeURIComponent('  Sor   Sopheng ')}`)).total, 1, 'extra spaces are ignored');
  // Phone numbers match with or without spaces.
  body(await s.patch(`/api/athletes/${athlete}`).send({ phone: '012 345 678' }));
  assert.equal((await get('q=012345678')).total, 1);
  assert.equal((await get('phone=012-345-678')).total, 1);
  // Sorting: every column key works in both directions; age ascending = youngest first.
  for (const sort of ['id', 'name_km', 'name_en', 'gender', 'date_of_birth', 'age', 'state', 'role', 'competition', 'competition_km', 'organization', 'organization_km', 'license', 'medal', 'created_at']) {
    for (const dir of ['asc', 'desc']) await get(`sort=${sort}&dir=${dir}`);
  }
  const ages = (await get('sort=age&dir=asc')).data.map((p) => p.age);
  assert.deepEqual(ages, [...ages].sort((a, b) => a - b));
  const roles = (await get('sort=role&dir=asc')).data.map((p) => p.role);
  assert.deepEqual(roles, [...roles].sort((a, b) => ['athlete', 'coach', 'intern_coach'].indexOf(a) - ['athlete', 'coach', 'intern_coach'].indexOf(b)));
  // Pages are stable: the two halves together are the whole list, without repeats.
  const p1 = (await s.get('/api/people?pageSize=2&page=1&sort=gender')).body.data; const p2 = (await s.get('/api/people?pageSize=2&page=2&sort=gender')).body.data;
  assert.equal(new Set([...p1, ...p2].map((p) => `${p.kind}-${p.id}`)).size, 4);
});

test('licence verification: representative uploads are "requesting" until an administrator verifies them', async () => {
  const doc = body(await rep.post('/api/documents').field('holder_type', 'athlete').field('holder_id', athlete).field('doc_type', 'license')
    .field('doc_number', 'LIC-77').field('expiry_date', '2030-01-01').attach('file', PDF, { filename: 'lic.pdf', contentType: 'application/pdf' }));
  assert.equal(doc.verification, 'requesting');
  assert.equal((await s.get('/api/people?license=requesting')).body.total, 1);
  assert.equal((await rep.post(`/api/documents/${doc.id}/verify`).send({ verification: 'verified' })).status, 403, 'representatives cannot verify');
  assert.equal((await s.post(`/api/documents/${doc.id}/verify`).send({ verification: 'rejected' })).status, 400, 'a rejection needs a reason');
  const v = body(await s.post(`/api/documents/${doc.id}/verify`).send({ verification: 'verified' }));
  assert.equal(v.verification, 'verified');
  const row = (await s.get('/api/people?license=verified')).body.data[0];
  assert.equal(row.id, athlete);
  assert.equal(row.license_status, 'verified');
  const officialDoc = body(await s.post('/api/documents').field('holder_type', 'official').field('holder_id', president).field('doc_type', 'passport').field('doc_number', 'P-1').field('expiry_date', '2030-01-01'));
  assert.equal(officialDoc.verification, 'verified', 'administrators’ own entries are verified directly');
  assert.equal(officialDoc.holder_name_en, 'Heng Sokha');
});

test('medals: requested by representatives, accepted or rejected by approvers', async () => {
  const m = body(await rep.post(`/api/athletes/${athlete}/medals`).send({ medal: 'gold', competition: 'SEA Games 2025', year: 2025 }));
  assert.equal(m.status, 'requesting');
  assert.equal((await s.get('/api/people?medal=requesting')).body.total, 1);
  assert.equal((await rep.post(`/api/athletes/${athlete}/medals/${m.id}/review`).send({ status: 'accepted' })).status, 403);
  const ok = body(await s.post(`/api/athletes/${athlete}/medals/${m.id}/review`).send({ status: 'accepted' }));
  assert.equal(ok.status, 'accepted');
  const row = (await s.get('/api/people?medal=accepted')).body.data[0];
  assert.equal(row.medal_count, 1);
  const hist = (await s.get(`/api/athletes/${athlete}/history`)).body.map((h) => h.action);
  assert.ok(hist.includes('medal.create') && hist.includes('medal.accept'));
});

test('events: people can be registered to events and filtered by event', async () => {
  const start = new Date(Date.now() + 86400000);
  const ev = body(await s.post('/api/events').send({ title: 'National Games', category: 'competition', start_at: start.toISOString(), end_at: new Date(start.getTime() + 3600000).toISOString() }));
  assert.equal((await s.post(`/api/athletes/${athlete}/events`).send({ event_id: ev.id })).status, 201);
  assert.equal((await s.post(`/api/coaches/${coach}/events`).send({ event_id: ev.id })).status, 201);
  const r = (await s.get(`/api/people?event_id=${ev.id}`)).body;
  assert.equal(r.total, 2);
  assert.equal((await s.get(`/api/athletes/${athlete}/events`)).body[0].title, 'National Games');
  assert.equal((await s.del(`/api/coaches/${coach}/events/${ev.id}`)).status, 204);
  assert.equal((await s.get(`/api/people?event_id=${ev.id}`)).body.total, 1);
});

test('people export and permissions', async () => {
  const x = await s.get('/api/people/export?format=xlsx').buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(x.status, 200);
  assert.match(x.headers['content-type'], /spreadsheetml/);
  await createUser({ username: 'insp', role: 'inspector' });
  const insp = await login('insp');
  assert.equal((await insp.get('/api/people')).body.total >= 4, true, 'inspectors see everyone');
  assert.equal((await insp.post('/api/officials').send({ role: 'technical_officer', job_title: 'judge', full_name_km: 'x', gender: 'male', phone: '012', department_id: dept })).status, 403);
  assert.equal((await insp.get('/api/people/export?format=xlsx')).status, 403, 'inspectors may not export people');
  void coach;
});

test('Create Person form: last/given names, nationality, inspector and manager roles, required fields', async () => {
  const names = { last_name_km: 'ចាន់', given_name_km: 'សុភា', last_name_en: 'Chan', given_name_en: 'Sophea' };
  const missing = await s.post('/api/athletes').send({ ...names, gender: 'female' });
  assert.equal(missing.status, 400);
  assert.ok(missing.body.error.details.fields.date_of_birth && missing.body.error.details.fields.level, 'date of birth and athlete type are required');
  const a = body(await s.post('/api/athletes').send({ ...names, gender: 'female', level: 'development', date_of_birth: '2006-02-01', nationality: 'kh', department_id: dept }));
  assert.equal(a.full_name_km, 'ចាន់ សុភា');
  assert.equal(a.full_name_en, 'Chan Sophea');
  assert.equal(a.nationality, 'KH');
  const edited = body(await s.patch(`/api/athletes/${a.id}`).send({ given_name_en: 'Sopheap', nationality: 'TH' }));
  assert.equal(edited.full_name_en, 'Chan Sopheap');
  assert.equal(edited.nationality, 'TH');
  const insp = body(await s.post('/api/officials').send({ ...names, role: 'inspector', gender: 'male', date_of_birth: '1980-01-01', department_id: dept }));
  const mgr = body(await s.post('/api/officials').send({ ...names, role: 'manager', gender: 'male', date_of_birth: '1982-01-01', department_id: dept }));
  assert.equal(insp.nationality, 'KH', 'nationality defaults to Cambodia');
  assert.equal((await s.get('/api/people?role=inspector,manager')).body.total, 2);
  assert.equal(mgr.role, 'manager');
  assert.equal((await s.post('/api/officials').send({ ...names, role: 'referee', gender: 'male', date_of_birth: '1982-01-01' })).status, 400, 'referee is now technical_officer');
});

test('president / technical officer form: required fields, job titles, experiences, attachments, list filters', async () => {
  const missing = await s.post('/api/officials').send({ role: 'president', full_name_km: 'សាន់ សុខ', gender: 'male' });
  assert.equal(missing.status, 400);
  const f = missing.body.error.details.fields;
  assert.ok(f.department_id && f.phone && f.job_title, 'organization, phone and job title are required');
  assert.ok(!f.date_of_birth && !f.full_name_en, 'date of birth and English name are optional');
  const wrong = await s.post('/api/officials').send({ role: 'president', job_title: 'national_referee', full_name_km: 'សាន់ សុខ', gender: 'male', phone: '012', department_id: dept });
  assert.equal(wrong.status, 400, 'a referee title cannot be given to a president');
  const p = body(await s.post('/api/officials').send({
    role: 'president', job_title: 'vice_president', full_name_km: 'សាន់ សុខា', gender: 'female', phone: '+855 93 29 8518', department_id: dept,
    place_of_birth: 'Phnom Penh', current_job: 'Director', address: 'Street 163, Phnom Penh', statement: 'I will serve the federation.',
    course_experiences: [{ title: 'FIFA administration course', organizer: 'FIFA', start_date: '2023-01-10', end_date: '2023-01-20' }],
    competition_experiences: [{ title: 'SEA Games 2023', location: 'Phnom Penh' }],
  }));
  assert.equal(p.full_name_en, 'សាន់ សុខា', 'English name falls back to the Khmer name');
  assert.equal(p.course_experiences[0].organizer, 'FIFA');
  assert.equal(p.competition_experiences.length, 1);
  assert.equal(p.statement, 'I will serve the federation.');
  // Column filters of the President list.
  assert.equal((await s.get('/api/officials?role=president&job_title=vice_president')).body.total, 1);
  assert.equal((await s.get('/api/officials?role=president&phone=93 29')).body.total, 1);
  assert.equal((await s.get('/api/officials?role=president&address=163')).body.total, 1);
  assert.equal((await s.get('/api/officials?role=president&organization=taekwondo')).body.total, 2);
  assert.equal((await s.get('/api/officials?role=president&name=សុខា')).body.total, 2);
  // Attachments: several files at once, private download, removal.
  const up = await s.post(`/api/officials/${p.id}/attachments`).attach('files', PDF, { filename: 'letter.pdf', contentType: 'application/pdf' })
    .attach('files', PDF, { filename: 'certificate.pdf', contentType: 'application/pdf' });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal(up.body.length, 2);
  const file = await s.get(`/api/officials/${p.id}/attachments/${up.body[0].id}/file`);
  assert.equal(file.status, 200);
  assert.equal(file.headers['content-type'], 'application/pdf');
  const fake = await s.post(`/api/officials/${p.id}/attachments`).attach('files', Buffer.from('MZ not a pdf'), { filename: 'virus.pdf', contentType: 'application/pdf' });
  assert.equal(fake.status, 400);
  assert.equal((await s.del(`/api/officials/${p.id}/attachments/${up.body[1].id}`)).status, 204);
  assert.equal((await s.get(`/api/officials/${p.id}/attachments`)).body.length, 1);
  // A president cannot be turned into an inspector (different form), and job titles follow the role.
  assert.equal((await s.patch(`/api/officials/${p.id}`).send({ role: 'inspector' })).status, 400);
  assert.equal((await s.patch(`/api/officials/${p.id}`).send({ job_title: 'judge' })).status, 400);
  assert.equal(body(await s.patch(`/api/officials/${p.id}`).send({ job_title: 'secretary_general' })).job_title, 'secretary_general');
});
