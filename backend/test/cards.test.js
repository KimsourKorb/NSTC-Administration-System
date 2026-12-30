import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import { resetDb, createUser, login, makeDepartment, testSportId, pool } from './helpers.js';
import { sheetGrid, withDefaults, DEFAULT_LAYOUT } from '../src/lib/cardRender.js';

const require = createRequire(import.meta.url);
async function pdfInfo(buffer) {
  const pdfjs = await import(require.resolve('pdfjs-dist/legacy/build/pdf.mjs'));
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, disableFontFace: true });
  const doc = await task.promise; let text = '';
  for (let i = 1; i <= doc.numPages; i += 1) text += (await (await doc.getPage(i)).getTextContent()).items.map((it) => it.str).join(' ');
  const pages = doc.numPages; await task.destroy();
  return { pages, text };
}
const picture = (w, h, colour, format = 'png') => sharp({ create: { width: w, height: h, channels: 4, background: colour } })[format]().toBuffer();
const binary = (req) => req.buffer(true).parse((res, cb) => { const parts = []; res.on('data', (d) => parts.push(d)); res.on('end', () => cb(null, Buffer.concat(parts))); });
const body = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };

let admin; let rep; let dept; let dept2; let design; const people = {};

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  await createUser({ username: 'sysadmin', role: 'system_admin' });
  admin = await login('sysadmin');
  const owner = await login('owner');
  dept = await makeDepartment(owner, 'KBX', 'Kickboxing'); dept2 = await makeDepartment(owner, 'JUDO', 'Judo');
  await createUser({ username: 'kbxrep', role: 'representative', departmentId: dept });
  rep = await login('kbxrep');
  const sport = await testSportId();
  const mk = async (url, data) => body(await owner.post(url).send({ date_of_birth: '1980-09-15', department_id: dept, sport_id: sport, ...data })).id;
  people.coach = await mk('/api/coaches', { full_name_km: 'សាន សៅយ៉ាន់', full_name_en: 'San Saoyann', gender: 'male' });
  people.assistant = await mk('/api/coaches', { full_name_km: 'វង្ស ស៊ីថៃ', full_name_en: 'Vong Chai', gender: 'male', is_intern: true });
  people.athlete = await mk('/api/athletes', { full_name_km: 'ទួន ស្រីភីន', full_name_en: 'Tuon Sreyphin', gender: 'female', level: 'senior', date_of_birth: '2000-04-02' });
  people.other = await mk('/api/athletes', { full_name_km: 'ផ្សេង', full_name_en: 'Other Org', gender: 'male', level: 'senior', department_id: dept2 });
  // a WebP photo: accepted like any other
  await owner.post(`/api/athletes/${people.athlete}/photo`).attach('photo', await picture(300, 420, '#888888', 'webp'), { filename: 'p.webp', contentType: 'image/webp' });
});
after(() => pool.end());

test('sheet layout: the standard 92 × 137 mm card fits four to an A4 sheet', () => {
  const g = sheetGrid(92, 137);
  assert.deepEqual([g.cols, g.rows, g.perSheet, g.fits], [2, 2, 4, true]);
  assert.equal(sheetGrid(90, 135).perSheet, 4, 'the earlier 90 × 135 mm card too');
  assert.equal(sheetGrid(54, 86).perSheet, 9);
  assert.equal(sheetGrid(200, 287).perSheet, 1);
  assert.equal(withDefaults({ front: { sport: { x: 0.5 } } }).front.sport.size, DEFAULT_LAYOUT.front.sport.size, 'missing layout values fall back to the defaults');
});

test('card designs: administrators only; artwork is checked; the layout is validated', async () => {
  assert.equal((await rep.get('/api/card-designs')).status, 403, 'organizations cannot use the card generator');
  assert.equal((await rep.post('/api/card-designs').field('name', 'x')).status, 403);
  assert.equal((await admin.post('/api/card-designs').field('name', 'Bad').attach('front', Buffer.from('not a picture'), { filename: 'a.png', contentType: 'image/png' })).status, 400);
  assert.equal((await admin.post('/api/card-designs').field('name', '')).status, 400);

  design = body(await admin.post('/api/card-designs').field('name', 'ជម្រើសជាតិ ២០២៦').field('team', 'national')
    .attach('front', await picture(900, 1350, '#ffffff'), { filename: 'front.png', contentType: 'image/png' }));
  assert.deepEqual([design.has_front, design.has_back, design.per_sheet, design.card_width_mm, design.card_height_mm], [true, false, 4, 92, 137]);
  assert.equal(design.layout.front.name_latin.font, 'latin');

  // Back artwork uploaded later; the stored picture is a JPEG whatever was uploaded.
  design = body(await admin.put(`/api/card-designs/${design.id}/artwork/back`).attach('file', await picture(900, 1350, '#1f78c8'), { filename: 'back.png', contentType: 'image/png' }));
  assert.equal(design.has_back, true);
  const art = await binary(admin.get(`/api/card-designs/${design.id}/artwork/back`));
  assert.equal(art.status, 200); assert.match(art.headers['content-type'], /image\/jpeg/); assert.deepEqual([...art.body.subarray(0, 2)], [0xff, 0xd8]);

  // Layout: move a detail, hide another; nonsense is refused.
  const moved = body(await admin.patch(`/api/card-designs/${design.id}`).send({ layout: { front: { sport: { ...design.layout.front.sport, x: 0.5, size: 12 }, number: { ...design.layout.front.number, show: false } } } }));
  assert.deepEqual([moved.layout.front.sport.x, moved.layout.front.sport.size, moved.layout.front.number.show, moved.layout.front.role.x], [0.5, 12, false, design.layout.front.role.x]);
  for (const bad of [{ front: { sport: { x: 2 } } }, { front: { sport: { font: 'comic' } } }, { front: { sport: { color: 'red' } } }, { front: { unknown: {} } }, { side: {} }]) {
    assert.equal((await admin.patch(`/api/card-designs/${design.id}`).send({ layout: bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await admin.patch(`/api/card-designs/${design.id}`).send({ card_width_mm: 500 })).status, 400);
  body(await admin.patch(`/api/card-designs/${design.id}`).send({ layout: { front: { number: { ...design.layout.front.number, show: true } } } }));
});

test('members of an organization are listed with their default wording', async () => {
  const { members, last_number: last } = body(await admin.get(`/api/card-designs/${design.id}/members?department_id=${dept}`));
  assert.equal(last, null);
  assert.deepEqual(members.map((m) => [m.kind, m.full_name_en, m.role, m.has_photo]).sort(), [
    ['athlete', 'Tuon Sreyphin', 'កីឡាការិនី', true], ['coach', 'San Saoyann', 'គ្រូបង្វឹក', false], ['coach', 'Vong Chai', 'គ្រូជំនួយ', false]]);
  assert.equal((await admin.get(`/api/card-designs/${design.id}/members`)).status, 400, 'an organization must be chosen');
});

test('printing: A4 sheets, editable number / role, numbers are unique, reprints are counted', async () => {
  const print = (data) => binary(admin.post(`/api/card-designs/${design.id}/print`).send(data));
  const items = [{ kind: 'coach', id: people.coach, card_no: '577' }, { kind: 'coach', id: people.assistant, card_no: '៥៧៨', role: 'គ្រូពេទ្យប្រចាំការ' },
    { kind: 'athlete', id: people.athlete, card_no: '579' }];
  const front = await print({ side: 'front', items, issue_line1: 'ថ្ងៃពុធ ១៤កើត ខែចេត្រ', issue_line2: 'រាជធានីភ្នំពេញ ថ្ងៃទី១ ខែមេសា ឆ្នាំ២០២៦' });
  assert.equal(front.status, 200, front.body.toString().slice(0, 300)); assert.match(front.headers['content-type'], /application\/pdf/);
  const info = await pdfInfo(front.body);
  assert.equal(info.pages, 1);
  for (const name of ['SAN SAOYANN', 'VONG CHAI', 'TUON SREYPHIN']) assert.match(info.text, new RegExp(name));

  // What was printed is remembered: numbers (Khmer digits are stored as plain digits), the edited role, the date lines.
  const { members, last_number: last } = body(await admin.get(`/api/card-designs/${design.id}/members?department_id=${dept}`));
  assert.equal(last, 579);
  const assistant = members.find((m) => m.id === people.assistant && m.kind === 'coach');
  assert.deepEqual([assistant.card_no, assistant.role, assistant.print_count], ['578', 'គ្រូពេទ្យប្រចាំការ', 1]);
  assert.equal(body(await admin.get('/api/card-designs'))[0].issue_line1, 'ថ្ងៃពុធ ១៤កើត ខែចេត្រ');

  // The back prints as many backs as there are cards; mirrored and unmirrored sheets differ.
  const many = await print({ side: 'back', items: [...items], validity_text: 'សុពលភាព៖ ថ្ងៃទី៣១ ខែធ្នូ ឆ្នាំ២០២៦' });
  assert.equal(many.status, 200); assert.equal((await pdfInfo(many.body)).pages, 1);
  assert.equal(body(await admin.get('/api/card-designs'))[0].validity_text, 'សុពលភាព៖ ថ្ងៃទី៣១ ខែធ្នូ ឆ្នាំ២០២៦');
  const flipped = await print({ side: 'front', items, flip: true });
  assert.equal(flipped.status, 200); assert.notDeepEqual(flipped.body, front.body);
  assert.equal(body(await admin.get(`/api/card-designs/${design.id}/members?department_id=${dept}`)).members.find((m) => m.id === people.coach && m.kind === 'coach').print_count, 2);

  // Numbers: no duplicates in a list, and a number already given to someone else is refused.
  assert.equal((await admin.post(`/api/card-designs/${design.id}/print`).send({ side: 'front', items: [{ kind: 'coach', id: people.coach, card_no: '600' }, { kind: 'athlete', id: people.athlete, card_no: '600' }] })).status, 400);
  const clash = await admin.post(`/api/card-designs/${design.id}/print`).send({ side: 'front', items: [{ kind: 'athlete', id: people.athlete, card_no: '577' }] });
  assert.equal(clash.status, 400); assert.match(clash.body.error.message, /577/);
  assert.equal((await admin.post(`/api/card-designs/${design.id}/print`).send({ side: 'front', items: [] })).status, 400);
  assert.equal((await admin.post(`/api/card-designs/${design.id}/print`).send({ side: 'front', items: [{ kind: 'athlete', id: 99999, card_no: '' }] })).status, 400);
  assert.equal((await rep.post(`/api/card-designs/${design.id}/print`).send({ side: 'front', items })).status, 403);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'card.print'");
  assert.equal(rows[0].n, 3, 'every print-out is recorded');
});

test('test sheet and removing a design', async () => {
  const sheet = await binary(admin.post(`/api/card-designs/${design.id}/test`).send({ side: 'front', layout: { front: { sport: { ...DEFAULT_LAYOUT.front.sport, x: 0.3 } } } }));
  assert.equal(sheet.status, 200); assert.match((await pdfInfo(sheet.body)).text, /LATIN NAME/);
  assert.equal((await rep.del(`/api/card-designs/${design.id}`)).status, 403);
  body(await admin.del(`/api/card-designs/${design.id}`));
  assert.deepEqual(body(await admin.get('/api/card-designs')), []);
  assert.equal((await admin.post(`/api/card-designs/${design.id}/print`).send({ side: 'front', items: [{ kind: 'coach', id: people.coach, card_no: '1' }] })).status, 404);
});
