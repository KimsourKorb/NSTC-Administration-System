import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { resetDb, createUser, login, makeDepartment, testSportId, pool, PDF } from './helpers.js';
import { FORMS, periodLength, recogniseForms, fillForm, breakPoints, photoBox, photoRect } from '../src/lib/formFill.js';

const require = createRequire(import.meta.url);

/** A stand-in form with the structure of a real one: `blanks` dotted lines and `boxes` tick boxes spread over `pages`. */
function makeForm({ blanks, boxes = 0, pages = 1, photo = true }) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 40, autoFirstPage: false });
    const chunks = []; doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks)));
    const perPage = Math.ceil(blanks / pages); let n = 0; let b = 0;
    for (let p = 0; p < pages; p += 1) {
      doc.addPage();
      if (p === 0 && photo) doc.rect(490, 60, 50, 54).stroke();
      let y = 130;
      for (let i = 0; i < perPage && n < blanks; i += 2) {
        doc.fontSize(11).text('Label:', 40, y, { lineBreak: false, continued: true }).text('.'.repeat(40), { lineBreak: false, continued: n + 1 < blanks });
        n += 1;
        if (n < blanks && i + 1 < perPage) { doc.text(' Other:', { lineBreak: false, continued: true }).text('.'.repeat(30), { lineBreak: false }); n += 1; }
        y += 16;
      }
      for (let k = 0; k < Math.ceil(boxes / pages) && b < boxes; k += 1) { doc.rect(60 + k * 30, 740, 16, 10).stroke(); b += 1; }
    }
    doc.end();
  });
}

/** Where images are painted on page 1 of a PDF, in points from the bottom-left (form XObjects included). */
async function imageRects(buffer) {
  const pdfjs = await import(require.resolve('pdfjs-dist/legacy/build/pdf.mjs'));
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, disableFontFace: true });
  const page = await (await task.promise).getPage(1);
  const { fnArray, argsArray } = await page.getOperatorList();
  const { OPS } = pdfjs;
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  let ctm = [1, 0, 0, 1, 0, 0]; const stack = []; const rects = [];
  fnArray.forEach((fn, i) => {
    const a = argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || ctm;
    else if (fn === OPS.transform) ctm = mul(ctm, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (a[0]) ctm = mul(ctm, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      rects.push({ x: ctm[4], y: ctm[5], w: ctm[0], h: ctm[3] });
    }
  });
  await task.destroy();
  return rects;
}

async function pdfText(buffer) {
  const pdfjs = await import(require.resolve('pdfjs-dist/legacy/build/pdf.mjs'));
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, disableFontFace: true });
  const doc = await task.promise; let text = '';
  for (let i = 1; i <= doc.numPages; i += 1) text += (await (await doc.getPage(i)).getTextContent()).items.map((it) => it.str).join(' ');
  await task.destroy();
  return text;
}

let admin; let rep; let other; let dept; let dept2; let athlete; let coach; let contractId;
const body = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const send = (s, team, buffer, name = 'forms.pdf') => s.post('/api/form-templates').field('team', team).attach('file', buffer, { filename: name, contentType: 'application/pdf' });
const binary = (req) => req.buffer(true).parse((res, cb) => { const parts = []; res.on('data', (d) => parts.push(d)); res.on('end', () => cb(null, Buffer.concat(parts))); });

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  admin = await login('owner');
  dept = await makeDepartment(admin, 'TKD', 'Taekwondo');
  dept2 = await makeDepartment(admin, 'JUDO', 'Judo');
  await createUser({ username: 'tkdrep', role: 'representative', departmentId: dept });
  await createUser({ username: 'judorep', role: 'representative', departmentId: dept2 });
  rep = await login('tkdrep'); other = await login('judorep');
});
after(() => pool.end());

test('printed details: numbers are never split, long values wrap or shrink, overlong ones are reported', async () => {
  const pts = (t) => breakPoints(t).map((at) => [t.slice(0, at).trim(), t.slice(at).trim()]);
  assert.deepEqual(pts('២០១៩'), [], 'a year is never split');
  assert.deepEqual(pts('30/04/2031'), []);
  assert.deepEqual(pts('Asian Championships'), [['Asian', 'Championships']]);
  assert.ok(pts('សាកលវិទ្យាល័យភូមិន្ទភ្នំពេញ').length >= 1, 'Khmer words can be split without spaces');

  const form = await makeForm({ blanks: 27 });
  const { forms: [f] } = await recogniseForms(form);
  const fill = (text) => fillForm({ formKey: f.key, templateBytes: f.bytes, layout: f.layout, values: { text, checks: new Set() } });
  const ok = await fill({ name_km: 'សោ សុផេង', gender: 'ប្រុស' });
  assert.deepEqual([ok.report.shrunk, ok.report.cut], [[], []]);
  assert.match(await pdfText(ok.pdf), /សោ|SOR|Label/);
  const long = await fill({ name_km: 'ការប្រកួតជើងឯកថ្នាក់ជាតិ ប្រចាំឆ្នាំ២០២៥ ដែលរៀបចំដោយសហព័ន្ធ' });
  assert.deepEqual([long.report.shrunk, long.report.cut], [['name_km'], []], 'a long value shrinks or wraps and is kept whole');
  const huge = await fill({ name_km: 'ការប្រកួតជើងឯកថ្នាក់ជាតិ '.repeat(12) });
  assert.deepEqual(huge.report.cut.map((c) => c.key), ['name_km'], 'a value that cannot fit is cut short and reported');
  assert.ok(huge.report.cut[0].label);
});

test('form definitions are consistent, and the training period is counted in whole months and days', () => {
  assert.equal(FORMS['contract:athlete'].fields.length, 27);
  assert.equal(FORMS['contract:coach'].fields.length, 23);
  assert.deepEqual([FORMS['record:athlete'].fields.length, FORMS['record:athlete'].checks.length], [82, 21]);
  assert.deepEqual([FORMS['record:coach'].fields.length, FORMS['record:coach'].checks.length], [90, 23]);
  assert.deepEqual(periodLength('2026-01-01', '2026-12-31'), { months: 12, days: 0 });
  assert.deepEqual(periodLength('2026-01-05', '2026-12-31'), { months: 11, days: 27 });
  assert.deepEqual(periodLength('2026-03-10', '2026-03-24'), { months: 0, days: 15 });
  assert.equal(periodLength('2026-03-10', '2026-03-01'), null);
});

test('one upload can hold several forms; each is recognised by its blanks and tick boxes', async () => {
  const combined = new PDFDocument({ autoFirstPage: false });
  combined.end(); // (only used to keep pdfkit loaded; the combined file is assembled with pdf-lib below)
  const { PDFDocument: PdfLib } = await import('pdf-lib');
  const file = await PdfLib.create();
  for (const part of [await makeForm({ blanks: 27 }), await makeForm({ blanks: 23 }), await makeForm({ blanks: 82, boxes: 21, pages: 2 })]) {
    const src = await PdfLib.load(part);
    (await file.copyPages(src, src.getPageIndices())).forEach((p) => file.addPage(p));
  }
  const found = await recogniseForms(Buffer.from(await file.save()));
  assert.deepEqual(found.forms.map((f) => [f.key, f.pages]), [['contract:athlete', [1, 1]], ['contract:coach', [2, 2]], ['record:athlete', [3, 4]]]);
  assert.deepEqual(found.unrecognised, []);
});

test('form library: only administrators upload; files are checked; the eight slots are listed', async () => {
  assert.equal((await send(rep, 'national', await makeForm({ blanks: 27 }))).status, 403);
  assert.equal((await rep.get('/api/form-templates')).status, 403);
  assert.equal((await send(admin, 'national', Buffer.from('<html>not a pdf</html>'))).status, 400);
  assert.equal((await send(admin, 'national', PDF)).status, 400, 'a PDF without a recognisable form is refused');
  const odd = await send(admin, 'national', await makeForm({ blanks: 5 }));
  assert.equal(odd.status, 400);
  assert.equal((await send(admin, 'elsewhere', await makeForm({ blanks: 27 }))).status, 400);

  const up = body(await send(admin, 'national', await makeForm({ blanks: 27 }), 'contract 2026.pdf'));
  assert.deepEqual(up.saved.map((s) => [s.doc_kind, s.person_group, s.team, s.replaced]), [['contract', 'athlete', 'national', false]]);
  contractId = up.saved[0].id;
  body(await send(admin, 'national', await makeForm({ blanks: 90, boxes: 23, pages: 2 })));
  const { slots } = body(await admin.get('/api/form-templates'));
  assert.equal(slots.length, 8);
  assert.equal(slots.filter((s) => s.template).length, 2);
  assert.equal(slots.find((s) => s.team === 'development' && s.doc_kind === 'contract' && s.person_group === 'athlete').template, null);

  // Training period (contracts only).
  assert.equal((await admin.patch(`/api/form-templates/${contractId}`).send({ period_start: '2026-01-05' })).status, 400);
  assert.equal((await admin.patch(`/api/form-templates/${contractId}`).send({ period_start: '2026-06-01', period_end: '2026-01-01' })).status, 400);
  assert.equal(body(await admin.patch(`/api/form-templates/${contractId}`).send({ period_start: '2026-01-05', period_end: '2026-12-31' })).period_end, '2026-12-31');
  const record = slots.find((s) => s.doc_kind === 'record' && s.template).template.id;
  assert.equal((await admin.patch(`/api/form-templates/${record}`).send({ period_start: '2026-01-05', period_end: '2026-12-31' })).status, 400);

  // The blank form and the layout check are PDFs.
  for (const path of ['file', 'preview']) {
    const r = await binary(admin.get(`/api/form-templates/${contractId}/${path}`));
    assert.equal(r.status, 200); assert.match(r.headers['content-type'], /application\/pdf/); assert.equal(r.body.subarray(0, 5).toString(), '%PDF-');
  }
});

test('profile details are validated, kept out of lists, and their values stay out of the audit trail', async () => {
  const sport = await testSportId();
  athlete = body(await rep.post('/api/athletes').send({ full_name_km: 'សោ សុផេង', full_name_en: 'Sor Sopheng', gender: 'male', date_of_birth: '2000-06-08', level: 'senior', sport_id: sport,
    phone: '012 345 678', profile: { ethnicity: 'ខ្មែរ', father_name: 'សោ សុខា', blood_group: 'AB', height_cm: '172', id_card_no: '010203040',
      address: { house: '45A', village: 'ភ្នំពេញថ្មី', street: '' }, sea_games: [{ edition: '32', year: 2023, country: 'កម្ពុជា', result: 'Silver' }, { edition: '' }] } })).id;
  const got = body(await rep.get(`/api/athletes/${athlete}`));
  assert.deepEqual(got.profile.address, { house: '45A', village: 'ភ្នំពេញថ្មី' }, 'empty values are not stored');
  assert.equal(got.profile.height_cm, 172);
  assert.equal(got.profile.sea_games.length, 1);
  assert.equal((await rep.get('/api/athletes?pageSize=100')).body.data.every((p) => !('profile' in p)), true);
  for (const bad of [{ unknown_field: 'x' }, { blood_group: 'C' }, { height_cm: 999 }, { sea_games: [{}, {}, {}, { edition: '4' }].map((r, i) => ({ edition: String(i + 1), ...r })) }, { email: 'nope' }]) {
    assert.equal((await rep.patch(`/api/athletes/${athlete}`).send({ profile: bad })).status, 400, JSON.stringify(bad));
  }
  body(await rep.patch(`/api/athletes/${athlete}`).send({ profile: { ...got.profile, id_card_no: '999888777' } }));
  const { rows } = await pool.query("SELECT details FROM audit_logs WHERE action = 'athlete.update' AND record_id = $1 ORDER BY id DESC LIMIT 1", [String(athlete)]);
  assert.deepEqual(rows[0].details.changes.profile, { changed: ['id_card_no'] });
  assert.equal(JSON.stringify(rows[0].details).includes('999888777'), false);
  coach = body(await admin.post('/api/coaches').send({ full_name_km: 'បូ ពុទ្ធត្រី', full_name_en: 'Bo Putreatrey', date_of_birth: '1990-01-01', gender: 'male', department_id: dept,
    profile: { certificates: [{ name: 'Level 1', year: 2020, issuer: 'WT' }] } })).id;
});

test('printing waits for the details the official lists need', async () => {
  const listed = body(await rep.get(`/api/athletes/${athlete}/forms`));
  assert.deepEqual(listed.missing.map((m) => m.key), ['occupation', 'discipline', 'shirt_size', 'shoe_size'],
    'phone, height and the ID card number are already given');
  assert.ok(listed.missing.every((m) => m.km && m.en));
  const refused = await rep.get(`/api/athletes/${athlete}/forms/${contractId}`);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error.message, /Occupation, Discipline \/ event, Shirt size, Shoe size/);
  assert.equal(refused.body.error.details.missing.length, 4);
  // The occupation brings its own required details: a student needs the school, grade, province and academic year.
  const got = body(await rep.get(`/api/athletes/${athlete}`));
  body(await rep.patch(`/api/athletes/${athlete}`).send({ profile: { ...got.profile, occupation: 'student', discipline: '-60 kg', shirt_size: 'M', shoe_size: '41', school: { name: 'Bak Touk' } } }));
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).missing.map((m) => m.key), ['school.province', 'school.grade', 'school.academic_year']);
  body(await rep.patch(`/api/athletes/${athlete}`).send({ profile: { ...got.profile, occupation: 'civil_servant', discipline: '-60 kg', shirt_size: 'M', shoe_size: '41',
    work: { position: 'Officer', office: 'Sports office', ministry: 'MoEYS' } } }));
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).missing, [], 'the office counts as the unit');
  // The ID card number may come from the registration form instead.
  const before = body(await rep.get(`/api/athletes/${athlete}`)).profile;
  body(await rep.patch(`/api/athletes/${athlete}`).send({ profile: { ...before, id_card_no: '' } }));
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).missing.map((m) => m.key), ['id_card_no']);
  body(await rep.patch(`/api/athletes/${athlete}`).send({ national_id: '010203040' }));
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).missing, []);
  // The coach has no phone, sizes or details yet.
  const coachMissing = body(await admin.get(`/api/coaches/${coach}/forms`)).missing.map((m) => m.key);
  assert.deepEqual(coachMissing, ['phone', 'occupation', 'discipline', 'height_cm', 'shirt_size', 'shoe_size', 'id_card_no']);
  body(await admin.patch(`/api/coaches/${coach}`).send({ phone: '011 222 333',
    profile: { certificates: [{ name: 'Level 1', year: 2020, issuer: 'WT' }], occupation: 'private', discipline: 'Kyorugi', height_cm: 180, shirt_size: 'L', shoe_size: '43', id_card_no: '110022003' } }));
  assert.deepEqual(body(await admin.get(`/api/coaches/${coach}/forms`)).missing, []);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'form.print'")).rows[0].n, 0, 'nothing was printed');
});

test('printing: the organization gets a filled PDF of its own member; others do not', async () => {
  const forms = body(await rep.get(`/api/athletes/${athlete}/forms`)).forms;
  assert.deepEqual(forms.map((f) => [f.doc_kind, f.team]), [['contract', 'national']]);
  const r = await binary(rep.get(`/api/athletes/${athlete}/forms/${contractId}`));
  assert.equal(r.status, 200); assert.match(r.headers['content-type'], /application\/pdf/); assert.equal(r.headers['cache-control'], 'private, no-store');
  const text = await pdfText(r.body);
  assert.match(text, /SOR SOPHENG/, 'the Latin name is printed in capitals');
  assert.match(text, /012 345 678/); assert.match(text, /45A/);
  assert.equal((await pdfText(r.body)).includes('Label:'), true, 'the original form is kept underneath');

  // The coach record form is listed for coaches, and an athlete form cannot be used for a coach.
  const coachForms = body(await admin.get(`/api/coaches/${coach}/forms`)).forms;
  assert.deepEqual(coachForms.map((f) => f.doc_kind), ['record']);
  assert.equal((await binary(admin.get(`/api/coaches/${coach}/forms/${coachForms[0].id}`))).status, 200);
  assert.equal((await admin.get(`/api/coaches/${coach}/forms/${contractId}`)).status, 400);
  // Another organization cannot print this athlete's form.
  assert.ok([403, 404].includes((await other.get(`/api/athletes/${athlete}/forms/${contractId}`)).status));
  assert.ok([403, 404].includes((await other.get(`/api/athletes/${athlete}/forms`)).status));
  assert.equal((await rep.get(`/api/athletes/${athlete}/forms/99999999`)).status, 404);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'form.print'");
  assert.equal(rows[0].n, 2, 'every print-out is recorded');
});

test('printing follows the member\'s team: senior → national forms only, development → development forms only', async () => {
  const dev = body(await send(admin, 'development', await makeForm({ blanks: 27 }), 'contract development 2026.pdf')).saved[0].id;
  // Senior level: only the national team's form is offered, and the development one is refused.
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).forms.map((f) => f.team), ['national']);
  assert.equal((await rep.get(`/api/athletes/${athlete}/forms/${dev}`)).status, 400);
  assert.equal((await admin.get(`/api/athletes/${athlete}/forms/${dev}`)).status, 400, 'administrators too');
  // Development level: the other way round.
  await pool.query("UPDATE athletes SET level = 'development' WHERE id = $1", [athlete]);
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).forms.map((f) => f.team), ['development']);
  assert.equal((await rep.get(`/api/athletes/${athlete}/forms/${contractId}`)).status, 400);
  assert.equal((await binary(rep.get(`/api/athletes/${athlete}/forms/${dev}`))).status, 200);
  // No level yet: either team's form may be printed.
  await pool.query('UPDATE athletes SET level = NULL WHERE id = $1', [athlete]);
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).forms.map((f) => f.team).sort(), ['development', 'national']);
  await pool.query("UPDATE athletes SET level = 'senior' WHERE id = $1", [athlete]);
  await pool.query('DELETE FROM form_templates WHERE id = $1', [dev]); // leave the library as the next test expects
});

test('replacing a form keeps the training period and the history; removing takes it out of use', async () => {
  const up = body(await send(admin, 'national', await makeForm({ blanks: 27 }), 'contract 2027.pdf'));
  assert.equal(up.saved[0].replaced, true);
  const next = up.saved[0].id;
  assert.notEqual(next, contractId);
  const slot = body(await admin.get('/api/form-templates')).slots.find((s) => s.team === 'national' && s.doc_kind === 'contract' && s.person_group === 'athlete');
  assert.deepEqual([slot.template.id, slot.template.period_start, slot.template.period_end], [next, '2026-01-05', '2026-12-31']);
  assert.equal((await rep.get(`/api/athletes/${athlete}/forms/${contractId}`)).status, 404, 'the replaced form is no longer printed');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM form_templates WHERE NOT is_active')).rows[0].n, 1);
  assert.equal((await rep.del(`/api/form-templates/${next}`)).status, 403);
  body(await admin.del(`/api/form-templates/${next}`));
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).forms, []);
});

test('photo on printed forms: whole (never cropped), sized from System settings, grown upward from the frame, shown in the layout check', async () => {
  // The stand-in form's frame: x 490, 54 pt tall, 60 pt from the top of a Letter page (792 pt) → y 678 from the bottom.
  const frame = { x: 490, y: 678, w: 50, h: 54 };
  assert.deepEqual(photoBox(frame, 1), frame, '100 %: the frame itself');
  const big = photoBox(frame, 1.15, 612, 792);
  assert.deepEqual([big.w, big.h].map((v) => +v.toFixed(2)), [57.5, 62.1]);
  assert.equal(+(big.x + big.w / 2).toFixed(2), 515, 'centred across the frame');
  assert.equal(big.y, 678, 'bottom edge on the frame\'s bottom line: the text under the frame stays clear');
  const corner = photoBox({ x: 560, y: 740, w: 50, h: 54 }, 1.5, 612, 792);
  assert.ok(corner.x + corner.w <= 604 && corner.y + corner.h <= 784, 'kept 8 pt inside the paper');

  const up = body(await send(admin, 'national', await makeForm({ blanks: 27 }), 'contract photo.pdf'));
  const preview = async () => {
    const r = await binary(admin.get(`/api/form-templates/${up.saved[0].id}/preview`));
    assert.equal(r.status, 200);
    const rects = await imageRects(r.body);
    assert.equal(rects.length, 1, 'the layout check shows a stand-in photo');
    return rects[0];
  };
  // The whole photo is printed, never cropped: a tall photo uses the full height and is centred across.
  const tall = photoRect(big, 300, 400);
  assert.deepEqual([tall.w, tall.h, tall.y].map((v) => +v.toFixed(2)), [46.57, 62.1, 678]);
  assert.equal(+(tall.x + tall.w / 2).toFixed(2), 515);
  const wide = photoRect(big, 600, 400); // a landscape photo uses the full width and stands on the bottom line
  assert.deepEqual([wide.x, wide.w, wide.y].map((v) => +v.toFixed(2)), [big.x, big.w, 678].map((v) => +v.toFixed(2)));
  const painted = (box) => photoRect(box, 400, 500); // the layout check's 4 × 5 stand-in
  const near = (got, want) => ['x', 'y', 'w', 'h'].forEach((k) => assert.ok(Math.abs(got[k] - want[k]) < 0.05, `${k}: ${got[k]} ≠ ${want[k]}`));
  near(await preview(), painted(big)); // default 115 %
  body(await admin.put('/api/settings').send({ 'forms.photo_scale': 100 }));
  near(await preview(), painted(photoBox(frame, 1)));
  assert.equal((await admin.put('/api/settings').send({ 'forms.photo_scale': 151 })).status, 400);
  assert.equal((await admin.put('/api/settings').send({ 'forms.photo_scale': 99 })).status, 400);
  body(await admin.put('/api/settings').send({ 'forms.photo_scale': 115 }));
  body(await admin.del(`/api/form-templates/${up.saved[0].id}`));
});
