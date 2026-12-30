// Person page tabs: Biography, Passport, Media Pictures, License (Medal is covered in people.test.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { resetDb, createUser, login, makeDepartment, testSportId, pool, PDF } from './helpers.js';

let admin; let rep; let other; let dept; let athlete; let inspector; let sport;
const body = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const picture = (w, h, format = 'png') => sharp({ create: { width: w, height: h, channels: 3, background: '#3b82c4' } })[format]().toBuffer();
const binary = (req) => req.buffer(true).parse((res, cb) => { const parts = []; res.on('data', (d) => parts.push(d)); res.on('end', () => cb(null, Buffer.concat(parts))); });

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  admin = await login('owner');
  dept = await makeDepartment(admin, 'WRS', 'Wrestling');
  const dept2 = await makeDepartment(admin, 'JUDO', 'Judo');
  await createUser({ username: 'wrsrep', role: 'representative', departmentId: dept });
  await createUser({ username: 'judorep', role: 'representative', departmentId: dept2 });
  rep = await login('wrsrep'); other = await login('judorep');
  sport = await testSportId();
  athlete = body(await admin.post('/api/athletes').send({ full_name_km: 'ធឿន ដានី', full_name_en: 'Thoeun Dany', gender: 'male', date_of_birth: '1995-05-11', department_id: dept, sport_id: sport, level: 'senior' })).id;
  inspector = body(await admin.post('/api/officials').send({ role: 'inspector', full_name_km: 'អ្នកត្រួត', full_name_en: 'Inspector One', gender: 'female', date_of_birth: '1990-01-01', department_id: dept })).id;
});
after(() => pool.end());

test('biography: saved in the profile, social accounts validated, officials too', async () => {
  const bio = { former_names: 'ដានី', occupation_note: 'Student', spouse_children: '—', birth_city: 'Phnom Penh', residence: 'Phnom Penh, Cambodia',
    higher_education: 'Bachelor, RUPP, Phnom Penh, Cambodia', foreign_languages: 'English (good)', blood_group: 'A', citizenship: 'Cambodian',
    current_job: 'Coach', father_name: 'ធឿន សុខ', mother_name: 'កែវ ស្រី', national_league: 'League 1', facebook: 'www.facebook.com/wrestling', telegram: 'wrestling' };
  const saved = body(await rep.patch(`/api/athletes/${athlete}`).send({ profile: bio, nationality: 'KH' }));
  assert.equal(saved.profile.residence, 'Phnom Penh, Cambodia');
  assert.equal(saved.profile.telegram, 'wrestling');
  for (const bad of [{ facebook: 'javascript:alert(1)' }, { facebook: 'https://evil.example/facebook.com' }, { telegram: 'a b' }, { national_league: 'x'.repeat(300) }]) {
    assert.equal((await rep.patch(`/api/athletes/${athlete}`).send({ profile: { ...bio, ...bad } })).status, 400, JSON.stringify(bad));
  }
  const off = body(await admin.patch(`/api/officials/${inspector}`).send({ profile: { birth_city: 'Kampot', blood_group: 'O' } }));
  assert.deepEqual(off.profile, { birth_city: 'Kampot', blood_group: 'O' });
  assert.equal((await admin.get('/api/officials?role=inspector')).body.data.every((p) => !('profile' in p)), true, 'lists do not carry the profile');
});

test('passport: number and validity required, nationality kept, listed per person, preview of the scan', async () => {
  const add = (s, fields, file) => {
    let q = s.post('/api/documents');
    for (const [k, v] of Object.entries({ holder_type: 'athlete', holder_id: athlete, doc_type: 'passport', ...fields })) q = q.field(k, String(v));
    return file ? q.attach('file', file.buf, { filename: file.name, contentType: file.type }) : q;
  };
  assert.equal((await add(rep, { expiry_date: '2035-03-06' })).status, 400, 'number is required');
  assert.equal((await add(rep, { doc_number: 'N0283' })).status, 400, 'validity date is required');
  const passport = body(await add(rep, { doc_number: 'N0283925', expiry_date: '2035-03-06', nationality: 'kh' }, { buf: await picture(1200, 800, 'jpeg'), name: 'passport.jpg', type: 'image/jpeg' }));
  assert.deepEqual([passport.verification, passport.nationality, passport.doc_number], ['requesting', 'KH', 'N0283925']);
  const list = body(await rep.get(`/api/documents?holder_type=athlete&holder_id=${athlete}&doc_type=passport`));
  assert.deepEqual(list.data.map((d) => d.id), [passport.id]);
  assert.equal(body(await rep.get(`/api/documents?holder_type=athlete&holder_id=${athlete + 999}&doc_type=passport`)).total, 0);
  const prev = await binary(rep.get(`/api/documents/${passport.id}/preview`));
  assert.equal(prev.status, 200); assert.match(prev.headers['content-type'], /image\/jpeg/);
  assert.ok((await sharp(prev.body).metadata()).width <= 480);
  assert.ok([403, 404].includes((await other.get(`/api/documents/${passport.id}/preview`)).status), 'another organization cannot see it');
  assert.equal((await rep.patch(`/api/documents/${passport.id}`).send({ doc_number: '' })).status, 400, 'a passport keeps its number');
  assert.equal(body(await rep.patch(`/api/documents/${passport.id}`).send({ nationality: 'TH' })).nationality, 'TH');
  assert.equal((await add(rep, { doc_number: 'N0283925', expiry_date: '2036-01-01' })).status, 409, 'the same passport number twice');
  // Accept / reject by an administrator
  assert.equal((await rep.post(`/api/documents/${passport.id}/verify`).send({ verification: 'verified' })).status, 403);
  assert.equal((await admin.post(`/api/documents/${passport.id}/verify`).send({ verification: 'rejected' })).status, 400, 'a rejection needs a reason');
  assert.equal(body(await admin.post(`/api/documents/${passport.id}/verify`).send({ verification: 'verified' })).verification, 'verified');
});

test('licence: certificate with school year and sport, no number needed; PDF certificates have no preview', async () => {
  const lic = body(await rep.post('/api/documents').field('holder_type', 'athlete').field('holder_id', String(athlete)).field('doc_type', 'license')
    .field('school_year', '2025-09-01').field('sport_id', String(sport)).attach('file', PDF, { filename: 'certificate.pdf', contentType: 'application/pdf' }));
  assert.deepEqual([lic.doc_number, lic.school_year, lic.sport_id, lic.sport_name_en], [null, '2025-09-01', sport, 'General']);
  assert.equal((await rep.get(`/api/documents/${lic.id}/preview`)).status, 404);
  assert.equal((await rep.post('/api/documents').field('holder_type', 'athlete').field('holder_id', String(athlete)).field('doc_type', 'license').field('sport_id', '99999')).status, 400);
  const two = body(await rep.post('/api/documents').field('holder_type', 'athlete').field('holder_id', String(athlete)).field('doc_type', 'license').field('school_year', '2026-09-01'));
  assert.equal(two.doc_number, null, 'several licences without numbers are allowed');
});

test('media pictures: upload several, previews, use as profile photo, remove; checked and scoped', async () => {
  const up = rep.post(`/api/athletes/${athlete}/media`)
    .attach('files', await picture(2400, 1600, 'jpeg'), { filename: 'training.jpg', contentType: 'image/jpeg' })
    .attach('files', await picture(600, 900, 'webp'), { filename: 'portrait.webp', contentType: 'image/webp' })
    .field('captions', 'Training').field('captions', '');
  const added = body(await up);
  assert.deepEqual(added.map((m) => [m.file_name, m.width, m.height, m.caption]), [['training.jpg', 2400, 1600, 'Training'], ['portrait.webp', 600, 900, null]]);
  const list = body(await rep.get(`/api/athletes/${athlete}/media`));
  assert.equal(list.length, 2);
  const thumb = await binary(rep.get(`/api/athletes/${athlete}/media/${added[0].id}/thumb`));
  assert.equal(thumb.status, 200); assert.ok((await sharp(thumb.body).metadata()).width <= 480);
  const full = await binary(rep.get(`/api/athletes/${athlete}/media/${added[0].id}/full`));
  assert.equal((await sharp(full.body).metadata()).width, 2400);
  // checks
  assert.equal((await rep.post(`/api/athletes/${athlete}/media`).attach('files', PDF, { filename: 'x.pdf', contentType: 'application/pdf' })).status, 400, 'pictures only');
  assert.equal((await rep.post(`/api/athletes/${athlete}/media`).attach('files', Buffer.from('<svg/>'), { filename: 'x.png', contentType: 'image/png' })).status, 400);
  assert.equal((await rep.post(`/api/athletes/${athlete}/media`)).status, 400);
  assert.ok([403, 404].includes((await other.get(`/api/athletes/${athlete}/media`)).status), 'another organization cannot see them');
  assert.equal((await rep.get(`/api/athletes/${athlete}/media/${added[0].id}/huge`)).status, 400);
  // use as profile photo, remove
  body(await rep.post(`/api/athletes/${athlete}/media/${added[1].id}/use-as-photo`));
  assert.equal(body(await rep.get(`/api/athletes/${athlete}`)).has_photo, true);
  assert.equal((await rep.del(`/api/athletes/${athlete}/media/${added[0].id}`)).status, 204);
  assert.equal(body(await rep.get(`/api/athletes/${athlete}/media`)).length, 1);
  assert.equal((await rep.del(`/api/athletes/${athlete}/media/${added[0].id}`)).status, 404);
  // deleting the person removes the pictures
  body(await admin.post(`/api/athletes/${athlete}/archive`).send({}));
  assert.equal((await admin.del(`/api/athletes/${athlete}`)).status, 204);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM person_media')).rows[0].n, 0);
});

test('photo: small copies for the screen, the original unchanged, same access rules, gone after a change', async () => {
  const id = body(await admin.post('/api/athletes').send({ full_name_km: 'សុខ ណា', full_name_en: 'Sok Na', gender: 'male', date_of_birth: '1998-02-03', department_id: dept, sport_id: sport, level: 'senior' })).id;
  const original = await sharp({ create: { width: 1500, height: 2000, channels: 3, background: '#3b82c4' } }).jpeg({ quality: 92 }).toBuffer();
  body(await rep.post(`/api/athletes/${id}/photo`).attach('photo', original, { filename: 'p.jpg', contentType: 'image/jpeg' }));
  const url = `/api/athletes/${id}/photo`;
  const full = await binary(rep.get(url));
  assert.ok(full.body.equals(original), 'without a size: the original, as uploaded');
  for (const [size, height] of /** @type {[string, number][]} */ ([['thumb', 160], ['view', 720]])) {
    for (let i = 0; i < 2; i++) { // made, then from memory
      const small = await binary(rep.get(`${url}?size=${size}`));
      assert.equal(small.status, 200);
      assert.equal(small.headers['content-type'], 'image/webp');
      assert.equal(small.headers['cache-control'], 'private, no-store');
      const meta = await sharp(small.body).metadata();
      assert.deepEqual([meta.width, meta.height], [height * 0.75, height]);
    }
  }
  assert.equal((await rep.get(`${url}?size=huge`)).status, 400);
  assert.ok([403, 404].includes((await other.get(`${url}?size=thumb`)).status), 'another organization cannot see the copy');
  const green = await sharp({ create: { width: 90, height: 120, channels: 3, background: '#00ff00' } }).png().toBuffer();
  body(await rep.post(url).attach('photo', green, { filename: 'p.png', contentType: 'image/png' }));
  const after = await binary(rep.get(`${url}?size=thumb`));
  assert.deepEqual((({ width, height }) => [width, height])(await sharp(after.body).metadata()), [90, 120], 'the new photo, not enlarged');
});
