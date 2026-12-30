import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { resetDb, createUser, login, makeDepartment, testSportId, pool, PDF } from './helpers.js';
import { FORMS, LAYOUTS, periodLength, recogniseForms, fillForm, buildValues, openDetails, breakPoints, photoBox, photoRect } from '../src/lib/formFill.js';
import { scanPdf } from '../src/lib/formScan.js';
import { shiftOf } from '../src/lib/profile.js';

const require = createRequire(import.meta.url);

/** A stand-in form with the structure of a real one: `blanks` dotted lines and `boxes` tick boxes spread over `pages`. */
function makeForm({ blanks, boxes = 0, pages = 1, photo = true, games = '' }) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 40, autoFirstPage: false });
    const chunks = []; doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks)));
    const perPage = Math.ceil(blanks / pages); let n = 0; let b = 0;
    for (let p = 0; p < pages; p += 1) {
      doc.addPage();
      if (p === 0 && photo) doc.rect(490, 60, 50, 54).stroke();
      if (p === 0 && games) doc.fontSize(11).text(games, 40, 100, { lineBreak: false });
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
  assert.deepEqual(pts('2026-2027'), [['2026-', '2027']], 'a school year may be split after its dash (the 2027 form leaves little room)');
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
  // The 2027 records: athletes, then coaches of the development and of the para teams.
  assert.deepEqual(LAYOUTS.slice(4).map((d) => [d.key, d.fields.length, d.checks.length]), [['record:athlete', 80, 29], ['record:coach', 88, 31], ['record:coach', 87, 31]]);
  for (const d of LAYOUTS) { const keys = [...d.fields.filter(Boolean), ...d.checks]; assert.equal(new Set(keys).size, keys.length, `${d.key}: every detail has one place`); }
  const sizes = LAYOUTS.map((d) => `${d.pages}/${d.fields.length}/${d.checks.length}`);
  assert.equal(new Set(sizes).size, sizes.length, 'no two layouts look the same');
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

test('a dotted line written in two pieces is one blank; two blanks with a word between them stay two', async () => {
  const pdf = await new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 40 }); const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks)));
    const dots = '.'.repeat(30); const w = doc.fontSize(11).widthOfString(dots); const put = (t, x, y) => doc.text(t, x, y, { lineBreak: false });
    put(dots, 60, 100); put(dots, 60 + w - 5, 100);   // overlapping a little
    put(dots, 60, 130); put(dots, 60 + w + 6, 130);   // a small gap with nothing in it
    put(dots, 60, 160); put('to', 60 + w + 0.5, 160); put(dots, 60 + w + 9.5, 160); // a short word between: two blanks
    doc.end();
  });
  const [page] = await scanPdf(pdf);
  assert.deepEqual([...new Set(page.blanks.map((b) => b.y))].map((y) => page.blanks.filter((b) => b.y === y).length), [1, 1, 2]);
  assert.deepEqual(page.blanks.map((b) => Boolean(b.more)), [false, false, true, false], 'text after a blank: its value may not run on into it');
});

test('2027 records: class, shift, class days, generation and office are printed; para teams print the ASEAN Para Games', () => {
  const person = (profile) => ({ full_name_km: 'ក', full_name_en: 'K', profile });
  const def = LAYOUTS[4];
  const student = buildValues(person({ occupation: 'student', school: { grade: '11', class_name: 'A', shift: 'full_time', name: 'S', academic_year: '2026-2027' } }), { team: 'development' });
  assert.equal(student.text.school_class, '11A'); assert.ok(student.checks.has('school_full_time'));
  assert.equal(buildValues(person({ school: { grade: '11A', class_name: 'A' } })).text.school_class, '11A', 'the class is not printed twice');
  const uni = buildValues(person({ occupation: 'university', university: { year: '2', generation: '14', class_days: 'weekend', shift: 'morning' } }));
  assert.equal(uni.text.uni_generation, '14'); assert.ok(uni.checks.has('uni_weekend') && uni.checks.has('uni_morning'));
  const work = buildValues(person({ occupation: 'civil_servant', work: { position: 'P', office: 'O', general_department: 'G', ministry: 'M', province: 'V' } }));
  assert.deepEqual(['work_office', 'work_unit', 'work_general_department'].map((k) => work.text[k]), ['O', 'O', 'G'], 'the 2026 form prints the office as the unit');
  // Every value of the 2027 form has a place to go.
  for (const v of [student, uni, work]) for (const c of v.checks) assert.ok(def.checks.includes(c), c);
  const both = person({ sea_participated: 'no', para_games: [{ edition: '12', year: 2023, country: 'កម្ពុជា', result: 'មេដាយមាស' }] });
  assert.equal(buildValues(both, { team: 'youth_para' }).text.sea0_result, 'មេដាយមាស'); assert.ok(buildValues(both, { team: 'youth_para' }).checks.has('sea_yes'));
  assert.equal(buildValues(both, { team: 'development' }).text.sea0_result, undefined); assert.ok(buildValues(both, { team: 'development' }).checks.has('sea_no'));
  // Shifts typed as words on earlier lists.
  assert.deepEqual(['ព្រឹក', 'ល្ងាច', 'ព្រឹក.ល្ងាច', 'ពេញម៉ោង', 'Morning', 'full time', 'x'].map(shiftOf), ['morning', 'evening', 'full_time', 'full_time', 'morning', 'full_time', 'x']);
  // What would stay blank: only what applies to the person.
  const open = (p, o) => openDetails(p, o).map((d) => d.key);
  assert.ok(open(person({}), { kind: 'athlete' }).includes('parents')); assert.ok(!open(person({}), { kind: 'coach' }).includes('parents'));
  assert.ok(open(person({}), { kind: 'athlete', para: true }).includes('para_games')); assert.ok(!open(both, { kind: 'athlete', para: true }).includes('para_games'));
  assert.ok(!open(person({ sea_participated: 'no' }), { kind: 'athlete' }).includes('sea_games')); assert.ok(open(person({ sea_participated: 'yes' }), { kind: 'athlete' }).includes('sea_games'));
});

test('form library: only administrators upload; files are checked; the sixteen slots are listed', async () => {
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
  assert.equal(slots.length, 16);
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
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).missing.map((m) => m.key), ['school.province', 'school.grade', 'school.class_name', 'school.shift', 'school.academic_year']);
  body(await rep.patch(`/api/athletes/${athlete}`).send({ profile: { ...got.profile, occupation: 'university', discipline: '-60 kg', shirt_size: 'M', shoe_size: '41', university: { name: 'RUPP', shift: 'ព្រឹក' } } }));
  assert.equal(body(await rep.get(`/api/athletes/${athlete}`)).profile.university.shift, 'morning');
  assert.equal((await rep.patch(`/api/athletes/${athlete}`).send({ profile: { university: { shift: 'sometimes' } } })).status, 400);
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).missing.map((m) => m.key),
    ['university.province', 'university.major', 'university.year', 'university.generation', 'university.class_days', 'university.academic_year']);
  body(await rep.patch(`/api/athletes/${athlete}`).send({ profile: { ...got.profile, occupation: 'civil_servant', discipline: '-60 kg', shirt_size: 'M', shoe_size: '41',
    work: { position: 'Officer', unit: 'Sports office', ministry: 'MoEYS', province: 'PP' } } }));
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).missing, [], 'the unit counts as the office');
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

test('para teams: their own forms, offered first to the members registered to a para team this season', async () => {
  const season = new Date().getFullYear();
  if (!(await pool.query('SELECT 1 FROM team_programmes WHERE season = $1', [season])).rowCount) await pool.query("INSERT INTO team_programmes(team, season) SELECT unnest(ARRAY['national','development','youth_para','national_para']), $1", [season]);
  const paraForm = await makeForm({ blanks: 80, boxes: 29, pages: 2, games: 'ASEAN PARA Games' });
  // A file of a para team cannot land on another team, nor the other way round.
  const wrong = await send(admin, 'development', paraForm);
  assert.equal(wrong.status, 400); assert.match(wrong.body.error.message, /para team/); assert.equal(wrong.body.error.details.games, 'para');
  assert.equal((await send(admin, 'youth_para', await makeForm({ blanks: 80, boxes: 29, pages: 2, games: 'SEA Games' }))).status, 400);
  const id = body(await send(admin, 'youth_para', paraForm)).saved[0].id;
  // Not on the para team: neither offered nor printed.
  assert.deepEqual(body(await rep.get(`/api/athletes/${athlete}/forms`)).teams, ['national']);
  assert.equal((await rep.get(`/api/athletes/${athlete}/forms/${id}`)).status, 400);
  const programme = (await pool.query("SELECT id FROM team_programmes WHERE team = 'youth_para' AND season = $1", [season])).rows[0].id;
  body(await rep.post(`/api/athletes/${athlete}/teams`).send({ programme_id: programme }));
  const listed = body(await rep.get(`/api/athletes/${athlete}/forms`));
  assert.deepEqual(listed.teams, ['youth_para', 'national']);
  assert.deepEqual(listed.forms.map((f) => f.team), ['youth_para', 'national']);
  assert.ok(listed.open.some((o) => o.key === 'para_games') && !listed.open.some((o) => o.key === 'sea_games'));
  const { profile } = body(await rep.get(`/api/athletes/${athlete}`));
  body(await rep.patch(`/api/athletes/${athlete}`).send({ profile: { ...profile, para_participated: 'yes', para_games: [{ edition: '12', year: 2023, country: 'Cambodia', result: 'Para gold' }] } }));
  const r = await binary(rep.get(`/api/athletes/${athlete}/forms/${id}`));
  assert.equal(r.status, 200);
  const text = await pdfText(r.body);
  assert.match(text, /Para gold/); assert.ok(!text.includes('Silver'), 'the SEA Games result is not printed on a para record');
  assert.equal((await binary(admin.get(`/api/form-templates/${id}/preview`))).status, 200);
  await pool.query('DELETE FROM form_templates WHERE id = $1', [id]);
  await pool.query("DELETE FROM programme_people WHERE programme_id = $1", [programme]);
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
