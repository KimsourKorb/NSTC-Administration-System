// Team programmes per season (ក្រុមកីឡាជម្រើសជាតិ (2026) …): registering people, the People list's team filter, and seasons.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { resetDb, createUser, login, makeDepartment, testSportId, pool } from './helpers.js';

let admin; let rep; let inspector; let dept; let other; let sport;
const ids = {};
const body = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const athlete = (extra) => ({ gender: 'female', date_of_birth: '2006-01-01', level: 'senior', sport_id: sport, ...extra });

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  admin = await login('owner');
  sport = await testSportId();
  dept = await makeDepartment(admin, 'PARA', 'Para sport');
  other = await makeDepartment(admin, 'BOX', 'Boxing');
  await createUser({ username: 'pararep', role: 'representative', departmentId: dept });
  await createUser({ username: 'viewer', role: 'inspector' });
  rep = await login('pararep'); inspector = await login('viewer');
  ids.a = body(await admin.post('/api/athletes').send(athlete({ department_id: dept, last_name_km: 'សុខ', given_name_km: 'ស្រីពៅ', last_name_en: 'Sok', given_name_en: 'Sreypov' }))).id;
  ids.b = body(await admin.post('/api/athletes').send(athlete({ department_id: dept, last_name_km: 'ចាន់', given_name_km: 'ធីតា', last_name_en: 'Chan', given_name_en: 'Thida' }))).id;
  ids.coach = body(await admin.post('/api/coaches').send({ ...athlete({ department_id: dept }), last_name_km: 'ហេង', given_name_km: 'ដារា', last_name_en: 'Heng', given_name_en: 'Dara' })).id;
  ids.boxer = body(await admin.post('/api/athletes').send(athlete({ department_id: other, last_name_km: 'ម៉ៅ', given_name_km: 'វណ្ណា', last_name_en: 'Mao', given_name_en: 'Vanna' }))).id;
});
after(() => pool.end());

const programme = async (s, team, season = 2026) => body(await s.get('/api/people/facets')).programmes.find((t) => t.team === team && t.season === season);

test('the four teams of 2026 are the People list\'s team choices, in order', async () => {
  const { programmes } = body(await rep.get('/api/people/facets'));
  assert.deepEqual(programmes.map((t) => `${t.team} ${t.season}`), ['national 2026', 'development 2026', 'youth_para 2026', 'national_para 2026']);
});

test('people are registered to teams on their own page, and the People list filters by team', async () => {
  const para = await programme(rep, 'national_para');
  const youth = await programme(rep, 'youth_para');
  assert.equal((await rep.post(`/api/athletes/${ids.a}/teams`).send({ programme_id: para.id })).status, 201);
  assert.equal((await rep.post(`/api/athletes/${ids.a}/teams`).send({ programme_id: para.id })).status, 201, 'adding twice changes nothing');
  assert.equal((await rep.post(`/api/athletes/${ids.a}/teams`).send({ programme_id: youth.id })).status, 201, 'a person can be on several teams');
  assert.equal((await rep.post(`/api/coaches/${ids.coach}/teams`).send({ programme_id: para.id })).status, 201);
  assert.equal((await rep.post(`/api/athletes/${ids.boxer}/teams`).send({ programme_id: para.id })).status, 403, "another organization's athlete");
  assert.equal((await inspector.post(`/api/athletes/${ids.a}/teams`).send({ programme_id: para.id })).status, 403, 'read-only users cannot register');
  assert.equal((await rep.post(`/api/athletes/${ids.a}/teams`).send({ programme_id: 999999 })).status, 400);
  body(await admin.post(`/api/athletes/${ids.boxer}/teams`).send({ programme_id: para.id }));

  const mine = body(await inspector.get(`/api/athletes/${ids.a}/teams`));
  assert.deepEqual(mine.map((t) => t.team).sort(), ['national', 'national_para', 'youth_para'], 'national: joined automatically (senior level)');
  const forRep = body(await rep.get(`/api/people?programme_id=${para.id}`));
  assert.deepEqual(forRep.data.map((p) => p.full_name_en).sort(), ['Heng Dara', 'Sok Sreypov'], 'own organization only');
  assert.equal(body(await admin.get(`/api/people?programme_id=${para.id}`)).total, 3);
  assert.equal(body(await admin.get(`/api/people?programme_id=${youth.id}`)).total, 1);

  assert.equal((await rep.del(`/api/athletes/${ids.a}/teams/${youth.id}`)).status, 204);
  assert.equal((await rep.del(`/api/athletes/${ids.a}/teams/${youth.id}`)).status, 404);
  assert.equal(body(await admin.get(`/api/people?programme_id=${youth.id}`)).total, 0);
  const { rows } = await pool.query("SELECT action, details FROM audit_logs WHERE action LIKE 'athlete.team_%' AND NOT details ? 'automatic' ORDER BY id");
  assert.deepEqual(rows.map((r) => r.action), ['athlete.team_add', 'athlete.team_add', 'athlete.team_add', 'athlete.team_remove'], 'adding twice is recorded once');
  assert.equal(rows[0].details.team, 'national_para');
});

test('athletes join the team of their level automatically, and move when the level changes', async () => {
  const national = await programme(admin, 'national');
  const dev = await programme(admin, 'development');
  const teamsOf = async (id) => body(await admin.get(`/api/athletes/${id}/teams`)).map((t) => `${t.team} ${t.season}`).sort();
  // Senior → ក្រុមកីឡាជម្រើសជាតិ, recorded as automatic.
  assert.deepEqual(await teamsOf(ids.b), ['national 2026']);
  const { rows: [auto] } = await pool.query("SELECT details FROM audit_logs WHERE action = 'athlete.team_add' AND record_id = $1", [String(ids.b)]);
  assert.deepEqual(auto.details, { programme_id: national.id, team: 'national', season: 2026, automatic: true });
  // Development → ក្រុមកីឡាថ្នាល, including when added by the organization's representative.
  ids.young = body(await rep.post('/api/athletes').send(athlete({ level: 'development', date_of_birth: '2012-02-02', last_name_km: 'ពៅ', given_name_km: 'លីណា', last_name_en: 'Pov', given_name_en: 'Lina' }))).id;
  assert.deepEqual(await teamsOf(ids.young), ['development 2026']);
  // A new level moves the athlete: off the old level's team, onto the new one. Other teams are kept.
  body(await admin.patch(`/api/athletes/${ids.b}`).send({ level: 'development' }));
  assert.deepEqual(await teamsOf(ids.b), ['development 2026']);
  body(await admin.post(`/api/athletes/${ids.b}/teams`).send({ programme_id: (await programme(admin, 'youth_para')).id }));
  body(await admin.patch(`/api/athletes/${ids.b}`).send({ level: 'senior' }));
  assert.deepEqual(await teamsOf(ids.b), ['national 2026', 'youth_para 2026']);
  const { rows: moved } = await pool.query("SELECT action, details->>'team' AS team FROM audit_logs WHERE action LIKE 'athlete.team_%' AND record_id = $1 AND details ? 'automatic' ORDER BY id", [String(ids.b)]);
  assert.deepEqual(moved.map((r) => `${r.action} ${r.team}`), ['athlete.team_add national', 'athlete.team_remove national', 'athlete.team_add development', 'athlete.team_remove development', 'athlete.team_add national']);
  // Saving other details, or the same level, changes no team; neither does adding by hand to a team the athlete is on.
  body(await admin.patch(`/api/athletes/${ids.b}`).send({ level: 'senior', phone: '012 111 222' }));
  assert.equal((await admin.post(`/api/athletes/${ids.b}/teams`).send({ programme_id: national.id })).status, 201);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action LIKE 'athlete.team_%' AND record_id = $1", [String(ids.b)])).rows[0].n, 6);
  // Coaches are registered by hand.
  assert.deepEqual(body(await admin.get(`/api/coaches/${ids.coach}/teams`)).map((t) => t.team), ['national_para']);
  // Taking an athlete off the team by hand sticks.
  assert.equal((await admin.del(`/api/athletes/${ids.young}/teams/${dev.id}`)).status, 204);
  body(await admin.patch(`/api/athletes/${ids.young}`).send({ phone: '012 333 444' }));
  assert.deepEqual(await teamsOf(ids.young), []);
});

test('existing athletes are brought onto their level\'s team by the update (migration 020)', async () => {
  const { rows: [x] } = await pool.query(
    `INSERT INTO athletes(full_name_km, full_name_en, gender, date_of_birth, level, sport_id, department_id, status)
     VALUES ('កែវ សុភា', 'Keo Sophea', 'female', '2010-01-01', 'development', $1, $2, 'active') RETURNING id`, [sport, dept]);
  const { rows: [gone] } = await pool.query(
    `INSERT INTO athletes(full_name_km, full_name_en, gender, date_of_birth, level, sport_id, department_id, status)
     VALUES ('កែវ ដារ៉ា', 'Keo Dara', 'female', '2001-01-01', 'senior', $1, $2, 'archived') RETURNING id`, [sport, dept]);
  await pool.query(await fs.readFile(new URL('../migrations/020_athlete_level_teams.sql', import.meta.url), 'utf8'));
  const teams = async (id) => (await pool.query(
    `SELECT t.team FROM programme_people pp JOIN team_programmes t ON t.id = pp.programme_id WHERE pp.person_type = 'athlete' AND pp.person_id = $1`, [id])).rows.map((r) => r.team);
  assert.deepEqual(await teams(x.id), ['development']);
  assert.deepEqual(await teams(gone.id), [], 'archived athletes are left alone');
  await pool.query('DELETE FROM athletes WHERE id = ANY($1)', [[x.id, gone.id]]);
  await pool.query("DELETE FROM programme_people WHERE person_type = 'athlete' AND person_id = $1", [x.id]);
});

test('administrators add a new season; earlier seasons stay with their people', async () => {
  assert.equal((await rep.post('/api/team-seasons').send({ season: 2027 })).status, 403);
  assert.equal((await rep.get('/api/team-programmes')).status, 403);
  // Athletes who are not archived join their level's team of the new season.
  body(await admin.post(`/api/athletes/${ids.boxer}/archive`).send({}));
  assert.deepEqual(body(await admin.post('/api/team-seasons').send({ season: 2027 })), { season: 2027, created: 4, athletes_added: 3 });
  assert.equal((await admin.post('/api/team-seasons').send({ season: 2027 })).status, 400, 'a season exists once');
  assert.equal((await admin.post('/api/team-seasons').send({ season: 1999 })).status, 400);
  const all = body(await admin.get('/api/team-programmes'));
  assert.deepEqual(all.slice(0, 4).map((t) => `${t.team} ${t.season} ${t.people}`), ['national 2027 2', 'development 2027 1', 'youth_para 2027 0', 'national_para 2027 0']);
  const { rows: [log] } = await pool.query("SELECT details FROM audit_logs WHERE action = 'teams.season_add'");
  assert.deepEqual(log.details, { season: 2027, teams: 4, athletes_added: 3 });
  assert.equal(all.find((t) => t.team === 'national_para' && t.season === 2026).people, 3);
  assert.equal(body(await rep.get('/api/people/facets')).programmes.length, 8);
});
