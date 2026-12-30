// Person page: Submitted Form and Test results.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { resetDb, createUser, login, makeDepartment, testSportId, pool, PDF } from './helpers.js';

let admin; let rep; let other; let athlete;
const body = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const binary = (req) => req.buffer(true).parse((res, cb) => { const parts = []; res.on('data', (d) => parts.push(d)); res.on('end', () => cb(null, Buffer.concat(parts))); });

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  admin = await login('owner');
  const dept = await makeDepartment(admin, 'WRS', 'Wrestling');
  const dept2 = await makeDepartment(admin, 'JUDO', 'Judo');
  await createUser({ username: 'wrsrep', role: 'representative', departmentId: dept });
  await createUser({ username: 'judorep', role: 'representative', departmentId: dept2 });
  rep = await login('wrsrep'); other = await login('judorep');
  athlete = body(await admin.post('/api/athletes').send({ full_name_km: 'ធឿន ដានី', full_name_en: 'Thoeun Dany', gender: 'male', date_of_birth: '1995-05-11', department_id: dept, sport_id: await testSportId(), level: 'senior' })).id;
});
after(() => pool.end());

const season = async (year) => { const r = await admin.post('/api/team-seasons').send({ season: year }); assert.ok([201, 400].includes(r.status)); };
const eventId = async (team, year) => (await pool.query('SELECT id FROM team_programmes WHERE team = $1 AND season = $2', [team, year])).rows[0].id;
const teamsOf = async (kind, id) => (await pool.query(`SELECT t.team, t.season FROM programme_people pp JOIN team_programmes t ON t.id = pp.programme_id
  WHERE pp.person_type = $1 AND pp.person_id = $2 ORDER BY t.season, t.team`, [kind, id])).rows.map((t) => `${t.team} ${t.season}`);

test('submitted forms: a new submission fills in the person, a renewal carries the details to a new event', async () => {
  const [Y, NEXT] = [new Date().getFullYear(), new Date().getFullYear() + 1];
  await season(Y); await season(NEXT);
  const dept = (await pool.query("SELECT id FROM departments WHERE code = 'WRS'")).rows[0].id;
  const id = body(await admin.post('/api/athletes').send({ full_name_km: 'សុខ វិសាល', full_name_en: 'Sok Visal', gender: 'male', date_of_birth: '2001-02-03', department_id: dept, level: 'senior',
    profile: { ethnicity: 'ខ្មែរ', bank_account: '001 234 567', club: 'ក្លឹបចាស់' } })).id;
  const url = `/api/athletes/${id}/submissions`;
  const people = async () => (await pool.query('SELECT count(*)::int AS n FROM athletes')).rows[0].n;
  const count = await people();
  const national = await eventId('national', Y);

  assert.equal((await rep.post(url).send({ kind: 'new', details: { marital_status: 'single' } })).body.error.details.fields.programme_id, 'Choose the event');
  assert.ok((await rep.post(url).send({ kind: 'new', programme_id: national, details: {} })).body.error.details.fields['details.marital_status'], 'the family status is required');
  assert.equal((await rep.post(url).send({ kind: 'new', programme_id: 999999, details: { marital_status: 'single' } })).status, 400);
  assert.equal((await rep.post(url).send({ kind: 'new', programme_id: national, details: { marital_status: 'single', bank_account: '1' } })).status, 400, 'unknown details');
  assert.equal((await rep.post(url).send({ kind: 'new', programme_id: national, details: { marital_status: 'single', sport_id: 999999 } })).body.error.details.fields['details.sport_id'], 'Unknown sport');
  assert.deepEqual(body(await rep.get(url)), [], 'nothing is kept of a refused form');

  // New: typed with Khmer digits; boxes left empty keep what the record has.
  const first = body(await rep.post(url).send({ kind: 'new', programme_id: national, details: { marital_status: 'single', height_cm: '១៦៨', weight_kg: '៥៧.៥', phone: '០៩៩ ០០០ ០០១', started_year: '២០១៨',
    sport_id: await testSportId(), occupation: 'student', workplace: 'វិទ្យាល័យ ក', study_level: '១២', address: { house: '១២', province: 'ភ្នំពេញ' }, sea_last: { year: 2023, result: 'មេដាយមាស' } } }));
  assert.deepEqual([first.status, first.kind, first.year, first.programme.team], ['requesting', 'new', Y, 'national']);
  let p = body(await admin.get(`/api/athletes/${id}`));
  assert.deepEqual([p.phone, p.profile.height_cm, p.profile.weight_kg, p.profile.started_year, p.profile.address.house], ['099 000 001', 168, 57.5, 2018, '១២']);
  assert.deepEqual([p.profile.ethnicity, p.profile.bank_account, p.profile.club, p.profile.school.grade], ['ខ្មែរ', '001 234 567', 'ក្លឹបចាស់', '១២'], 'the rest of the record is kept');
  assert.equal((await rep.post(url).send({ kind: 'new', programme_id: national, details: { marital_status: 'single' } })).body.error.details.fields.programme_id, 'Already submitted');

  // Renew: the form comes filled in, with next season's event of the same team suggested.
  const form = body(await rep.get(`${url}/form`));
  assert.deepEqual([form.details.height_cm, form.details.workplace, form.details.sea_last.year], [168, 'វិទ្យាល័យ ក', 2023]);
  assert.equal(form.suggested_id, await eventId('national', NEXT));
  const again = body(await rep.post(url).send({ kind: 'renew', programme_id: form.suggested_id, details: { ...form.details, weight_kg: 60, club: '', sea_last: { year: NEXT, result: 'មេដាយប្រាក់' } } }));
  assert.deepEqual([again.kind, again.year, again.details.weight_kg], ['renew', NEXT, 60]);
  p = body(await admin.get(`/api/athletes/${id}`));
  assert.equal(p.profile.club, undefined, 'a box emptied in a renewal is cleared');
  assert.equal(p.profile.sea_games.length, 2, 'the later SEA Games are added to the earlier ones');
  assert.equal(await people(), count, 'nobody was added');
  assert.deepEqual(await teamsOf('athlete', id), [`national ${Y}`, `national ${NEXT}`]);
  const rows = body(await rep.get(url));
  assert.deepEqual(rows.map((s) => [s.year, s.details.weight_kg]), [[NEXT, 60], [Y, 57.5]], 'the earlier submission keeps its own details');

  // Correcting the event moves the registration of that season only; the athlete type follows the event.
  const fixed = body(await rep.put(`${url}/${again.id}`).send({ programme_id: await eventId('development', NEXT), details: { ...again.details, sea_last: { year: Y, result: 'មេដាយប្រាក់' } } }));
  assert.equal(fixed.programme.team, 'development');
  assert.deepEqual(await teamsOf('athlete', id), [`national ${Y}`, `development ${NEXT}`]);
  p = body(await admin.get(`/api/athletes/${id}`));
  assert.equal(p.level, 'development');
  assert.deepEqual(p.profile.sea_games.map((g) => g.year), [2023, Y], 'an edit corrects the entry');
  // An earlier submission can be corrected without changing the person as they are now.
  body(await rep.put(`${url}/${first.id}`).send({ programme_id: national, details: { ...first.details, weight_kg: 58 } }));
  assert.equal(body(await admin.get(`/api/athletes/${id}`)).profile.weight_kg, 60);
  // The audit trail names what changed, never the values.
  const { rows: log } = await pool.query("SELECT details::text AS d FROM audit_logs WHERE record_type = 'athlete' AND record_id = $1", [String(id)]);
  assert.ok(log.some((x) => x.d.includes('weight_kg')) && !log.some((x) => x.d.includes('099 000 001')));

  // Coaches: the certificate; other organizations and archived people are refused.
  const coach = body(await admin.post('/api/coaches').send({ full_name_km: 'គ្រូ ក', full_name_en: 'Coach K', gender: 'male', date_of_birth: '1980-01-01', department_id: dept })).id;
  body(await rep.post(`/api/coaches/${coach}/submissions`).send({ kind: 'new', programme_id: national, details: { marital_status: 'married', certificate: { name: 'កម្រិត ១', year: '២០១៨', issuer: 'NOC' } } }));
  assert.deepEqual(body(await admin.get(`/api/coaches/${coach}`)).profile.certificates, [{ name: 'កម្រិត ១', year: 2018, issuer: 'NOC' }]);
  assert.deepEqual(await teamsOf('coach', coach), [`national ${Y}`]);
  const president = body(await admin.post('/api/officials').send({ role: 'president', job_title: 'federation_president', full_name_km: 'ប្រធាន ក', full_name_en: 'President K', gender: 'female', phone: '099 000 002', department_id: dept })).id;
  assert.equal(body(await admin.post(`/api/officials/${president}/submissions`).send({ kind: 'new', programme_id: national, details: { marital_status: 'married', shirt_size: 'M' } })).details.shirt_size, 'M');
  for (const r of [await other.get(`${url}/form`), await other.post(url).send({ kind: 'renew', programme_id: national, details: { marital_status: 'single' } })]) assert.ok([403, 404].includes(r.status));
  body(await admin.post(`/api/athletes/${id}/archive`).send({}));
  assert.equal((await admin.post(url).send({ kind: 'renew', programme_id: await eventId('youth_para', NEXT), details: { marital_status: 'single' } })).status, 400);
});

test('submitted forms: signed forms as files, reviewed by an administrator', async () => {
  const url = `/api/athletes/${athlete}/submissions`;
  const Y = new Date().getFullYear(); await season(Y); await season(Y + 1);
  const details = { marital_status: 'single' };
  let sub = body(await rep.post(url).send({ kind: 'new', programme_id: await eventId('national', Y), details }));
  assert.deepEqual([sub.status, sub.files], ['requesting', []]);
  assert.equal((await rep.patch(`${url}/${sub.id}`).attach('record_athlete', Buffer.from('<html>'), { filename: 'r.pdf', contentType: 'application/pdf' })).status, 400, 'files are checked');
  const scan = await sharp({ create: { width: 800, height: 1100, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  sub = body(await rep.patch(`${url}/${sub.id}`)
    .attach('record_athlete', PDF, { filename: 'record.pdf', contentType: 'application/pdf' })
    .attach('contract_athlete_1', scan, { filename: 'contract1.jpg', contentType: 'image/jpeg' }));
  assert.deepEqual(sub.files.map((f) => f.slot).sort(), ['contract_athlete_1', 'record_athlete']);

  // add the second contract, remove the record: still requesting
  const upd = body(await rep.patch(`${url}/${sub.id}`).field('remove', 'record_athlete').attach('contract_athlete_2', PDF, { filename: 'contract2.pdf', contentType: 'application/pdf' }));
  assert.deepEqual(upd.files.map((f) => f.slot).sort(), ['contract_athlete_1', 'contract_athlete_2']);
  assert.equal((await rep.patch(`${url}/${sub.id}`).field('remove', 'nonsense')).status, 400);

  const file = await binary(rep.get(`${url}/${sub.id}/files/contract_athlete_1`));
  assert.equal(file.status, 200); assert.match(file.headers['content-type'], /image\/jpeg/);
  assert.equal((await rep.get(`${url}/${sub.id}/files/record_athlete`)).status, 404);
  assert.ok([403, 404].includes((await other.get(url)).status), 'another organization cannot see them');

  // review
  assert.equal((await rep.post(`${url}/${sub.id}/review`).send({ status: 'accepted' })).status, 403);
  assert.equal((await admin.post(`${url}/${sub.id}/review`).send({ status: 'rejected' })).status, 400, 'reason needed');
  assert.equal(body(await admin.post(`${url}/${sub.id}/review`).send({ status: 'rejected', reason: 'Signature missing' })).rejection_reason, 'Signature missing');
  const resent = body(await rep.patch(`${url}/${sub.id}`).attach('contract_athlete_1', PDF, { filename: 'signed.pdf', contentType: 'application/pdf' }));
  assert.deepEqual([resent.status, resent.rejection_reason], ['requesting', null], 'a correction goes back for review');
  body(await admin.post(`${url}/${sub.id}/review`).send({ status: 'accepted' }));
  assert.equal((await rep.patch(`${url}/${sub.id}`).field('remove', 'contract_athlete_1')).status, 403, 'accepted: only an administrator changes it');
  assert.equal((await rep.put(`${url}/${sub.id}`).send({ programme_id: sub.programme.id, details })).status, 403);
  assert.equal((await rep.del(`${url}/${sub.id}`)).status, 403);
  // an administrator's own submission is accepted directly
  const own = body(await admin.post(url).send({ kind: 'renew', programme_id: await eventId('national', Y + 1), details }));
  assert.equal(own.status, 'accepted');
  assert.deepEqual(body(await rep.get(url)).map((s) => s.year), [Y + 1, Y]);
  assert.equal((await admin.del(`${url}/${own.id}`)).status, 204);
});

test('test results: sport type, discipline, phase (preparation / pre-competition / competition), year and phase dates; empty rows dropped', async () => {
  const url = `/api/athletes/${athlete}/tests`;
  assert.equal((await rep.post(url).send({ discipline: 'x', sequence_type: 'preparation', year: 2026 })).status, 400, 'sport type required');
  assert.equal((await rep.post(url).send({ sport_type: 'x', discipline: 'x', sequence_type: 'weekly', year: 2026 })).status, 400);
  assert.equal((await rep.post(url).send({ sport_type: 'x', discipline: 'x', sequence_type: 'semester', year: 2026 })).status, 400, 'the old periods are gone');
  assert.equal((await rep.post(url).send({ sport_type: 'x', discipline: 'x', sequence_type: 'preparation', year: 26 })).status, 400);
  const t = body(await rep.post(url).send({ sport_type: 'ចំបាប់', discipline: 'សេរី -៧៤គ.ក', sequence_type: 'preparation', year: 2026,
    phases: [{ date: '2026-01-15', result: '12.4' }, { date: '', result: '' }, { date: '2026-06-15', result: '11.9' }, { date: '', result: 'pending' }] }));
  assert.deepEqual(t.phases, [{ date: '2026-01-15', result: '12.4' }, { date: '2026-06-15', result: '11.9' }, { date: null, result: 'pending' }]);
  const upd = body(await rep.put(`${url}/${t.id}`).send({ ...t, phases: [...t.phases, { date: '2026-09-01', result: '11.5' }] }));
  assert.equal(upd.phases.length, 4);
  assert.equal((await rep.put(`${url}/${t.id}`).send({ ...t, phases: [{ date: '2026-13-01', result: '' }] })).status, 400);
  const pre = body(await rep.post(url).send({ sport_type: 'ចំបាប់', discipline: 'សេរី -៧៤គ.ក', sequence_type: 'pre_competition', year: 2026, phases: [{ date: '2026-04-15', result: '11.8' }] }));
  assert.equal(body(await rep.get(url)).find((x) => x.id === pre.id).sequence_type, 'pre_competition');
  assert.equal((await rep.del(`${url}/${pre.id}`)).status, 204);
  assert.ok([403, 404].includes((await other.get(url)).status));
  assert.equal(body(await rep.get(url)).length, 1);
  assert.equal((await rep.del(`${url}/${t.id}`)).status, 204);
  assert.equal((await rep.del(`${url}/${t.id}`)).status, 404);
  // deleting the person removes submissions and tests
  body(await rep.post(url).send({ sport_type: 'a', discipline: 'b', sequence_type: 'competition', year: 2025 }));
  body(await admin.post(`/api/athletes/${athlete}/archive`).send({}));
  assert.equal((await admin.del(`/api/athletes/${athlete}`)).status, 204);
  const left = await pool.query(`SELECT (SELECT count(*) FROM form_submissions WHERE person_type = 'athlete' AND person_id = $1)::int
    + (SELECT count(*) FROM person_tests WHERE person_type = 'athlete' AND person_id = $1)::int AS n`, [athlete]);
  assert.equal(left.rows[0].n, 0);
});
