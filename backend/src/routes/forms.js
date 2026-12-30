// Printable forms.
//   /form-templates…                      the form library (administrators upload the official PDFs)
//   /{athletes|coaches}/:id/forms…        a person's forms, filled in from their details
import fs from 'node:fs/promises';
import { Router } from 'express';
import sharp from 'sharp';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, notFound } from '../lib/errors.js';
import { parse, z, optDate, idParam, id as idSchema } from '../lib/validate.js';
import { requirePerm, assertDeptAccess, can } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { upload, saveFile, sendStored, resolveKey, removeFile } from '../lib/storage.js';
import { FORMS, PARA_TEAMS, recogniseForms, fillForm, previewValues, buildValues, openDetails } from '../lib/formFill.js';
import { TEAMS } from '../lib/officialLists.js';
import { OPEN_SEASONS } from '../lib/teamAuto.js';
import { missingDetails } from '../lib/requiredDetails.js';
import { getSetting } from '../lib/settings.js';

const router = Router();

const TEAM_EN = { national: 'national team', development: 'development team', youth_para: 'youth para team', national_para: 'national para team' };
const DOC_KINDS = ['contract', 'record'];
const GROUPS = ['athlete', 'coach'];
const FORM_NAME = {
  'contract:athlete': 'Contract – athletes', 'contract:coach': 'Contract – coaches and assistant coaches',
  'record:athlete': 'Individual record – athletes', 'record:coach': 'Individual record – coaches and assistant coaches',
};
const COLS = `t.id, t.doc_kind, t.person_group, t.team, t.file_name, t.file_size, t.page_count, t.period_start, t.period_end, t.created_at,
              u.full_name_en AS uploaded_by_name`;

function sendPdf(res, buffer, name) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.send(buffer);
}

/* ---------- form library ---------- */

router.get('/form-templates', requirePerm('forms.view'), ah(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${COLS} FROM form_templates t LEFT JOIN users u ON u.id = t.uploaded_by WHERE t.is_active`);
  // Always the same sixteen slots (four forms of four teams), filled or not, so the page can show what is still missing.
  const slots = TEAMS.flatMap((team) => DOC_KINDS.flatMap((doc_kind) => GROUPS.map((person_group) => ({
    team, doc_kind, person_group, template: rows.find((r) => r.team === team && r.doc_kind === doc_kind && r.person_group === person_group) || null,
  }))));
  res.json({ slots });
}));

// Upload a PDF holding one or more of a team's forms. Each form is recognised by its blanks and tick boxes,
// cut out of the file and stored in its slot; the form it replaces is kept as history.
router.post('/form-templates', requirePerm('forms.manage'), upload(20).single('file'), ah(async (req, res) => {
  const { team } = parse(z.object({ team: z.enum(TEAMS, { message: 'Choose the team' }) }), req.body);
  if (!req.file?.buffer?.length) throw badRequest('Choose a PDF file');
  if (req.file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('The form must be a PDF file');
  let found;
  try { found = await recogniseForms(req.file.buffer); } catch { throw badRequest('This PDF could not be read. Save the form as PDF from Word and try again.'); }
  if (!found.forms.length) {
    throw badRequest('No standard form was recognised in this file. The system finds a form by its dotted blanks and tick boxes; a form whose blanks were added or removed needs its layout registered first.',
      { details: { unrecognised: found.unrecognised } });
  }
  const keys = found.forms.map((f) => f.key);
  if (new Set(keys).size !== keys.length) throw badRequest('This file contains the same form more than once. Upload one copy of each form.');
  // A para team's record asks for the ASEAN Para Games, the others' for the SEA Games: catch a file put under the wrong team.
  const para = PARA_TEAMS.includes(team);
  const wrong = found.forms.find((f) => f.games && (f.games === 'para') !== para);
  if (wrong) {
    throw badRequest(wrong.games === 'para' ? 'This file is for a para team (it asks for the ASEAN Para Games). Upload it under Youth para team or National para team.'
      : 'This file is not for a para team (it asks for the SEA Games). Upload it under National team or Development team.', { games: wrong.games });
  }
  const original = String(req.file.originalname || 'form.pdf').replace(/\.pdf$/i, '');
  const stored = [];
  try {
    for (const f of found.forms) {
      const [doc_kind, person_group] = f.key.split(':');
      const file = await saveFile('forms', { buffer: f.bytes, originalname: `${original} - ${doc_kind}-${person_group}.pdf` }, ['pdf']);
      stored.push({ f, doc_kind, person_group, file });
    }
    const saved = await withTx(async (c) => {
      const out = [];
      for (const s of stored) {
        // The training period is a setting of the slot: carry it over to the replacement.
        const { rows: [prev] } = await c.query(
          'UPDATE form_templates SET is_active = false WHERE is_active AND doc_kind = $1 AND person_group = $2 AND team = $3 RETURNING id, period_start, period_end',
          [s.doc_kind, s.person_group, team]);
        const { rows: [row] } = await c.query(
          `INSERT INTO form_templates(doc_kind, person_group, team, file_key, file_name, file_size, file_sha256, page_count, layout, period_start, period_end, uploaded_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [s.doc_kind, s.person_group, team, s.file.key, s.file.name, s.file.size, s.file.sha256, s.f.layout.length, JSON.stringify(s.f.layout),
            prev?.period_start ?? null, prev?.period_end ?? null, req.user.id]);
        await audit({ req, action: 'form.upload', module: 'forms', recordType: 'form_template', recordId: row.id,
          details: { team, doc_kind: s.doc_kind, person_group: s.person_group, pages: s.f.pages, replaced: prev?.id ?? null, sha256: s.file.sha256 } }, c);
        out.push({ id: row.id, doc_kind: s.doc_kind, person_group: s.person_group, team, pages: s.f.pages, replaced: Boolean(prev) });
      }
      return out;
    });
    res.status(201).json({ saved, unrecognised: found.unrecognised });
  } catch (err) {
    await Promise.all(stored.map((s) => removeFile(s.file.key).catch(() => {})));
    throw err;
  }
}));

async function loadTemplate(templateId, { activeOnly = true } = {}) {
  const { rows } = await pool.query(`SELECT * FROM form_templates WHERE id = $1 ${activeOnly ? 'AND is_active' : ''}`, [templateId]);
  if (!rows[0]) throw notFound('This form is no longer available');
  return rows[0];
}

// The training period printed on a contract (optional; left blank for handwriting when not set).
router.patch('/form-templates/:id', requirePerm('forms.manage'), ah(async (req, res) => {
  const tid = idParam(req);
  const b = parse(z.object({ period_start: optDate(), period_end: optDate() }), req.body);
  const t = await loadTemplate(tid);
  if (t.doc_kind !== 'contract') throw badRequest('Only contracts have a training period');
  if (Boolean(b.period_start) !== Boolean(b.period_end)) throw badRequest('Some fields are invalid', { fields: { [b.period_start ? 'period_end' : 'period_start']: 'Enter both dates, or leave both empty' } });
  if (b.period_start && b.period_end < b.period_start) throw badRequest('Some fields are invalid', { fields: { period_end: 'Must be on or after the start date' } });
  await withTx(async (c) => {
    await c.query('UPDATE form_templates SET period_start = $2, period_end = $3 WHERE id = $1', [tid, b.period_start, b.period_end]);
    await audit({ req, action: 'form.update', module: 'forms', recordType: 'form_template', recordId: tid,
      details: { changes: { period_start: { from: t.period_start, to: b.period_start }, period_end: { from: t.period_end, to: b.period_end } } } }, c);
  });
  const { rows } = await pool.query(`SELECT ${COLS} FROM form_templates t LEFT JOIN users u ON u.id = t.uploaded_by WHERE t.id = $1`, [tid]);
  res.json(rows[0]);
}));

// The blank form as uploaded.
router.get('/form-templates/:id/file', requirePerm('forms.view'), ah(async (req, res) => {
  const t = await loadTemplate(idParam(req));
  sendStored(res, { key: t.file_key, mime: 'application/pdf', name: t.file_name });
}));

/** The size of the member's photo on printed forms, from System settings (in % of the form's photo frame). */
const photoScale = async () => (Number(await getSetting('forms.photo_scale')) || 100) / 100;

// A stand-in photo for the layout check, so the photo's size and place can be checked too.
let samplePhoto = null;
const SAMPLE_PHOTO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500">
  <rect width="400" height="500" fill="#cfd8e3"/><circle cx="200" cy="190" r="88" fill="#8a9bb0"/>
  <path d="M40 500 C40 360 120 300 200 300 C280 300 360 360 360 500 Z" fill="#8a9bb0"/>
  <rect x="6" y="6" width="388" height="488" fill="none" stroke="#5b6b80" stroke-width="12"/></svg>`;
const getSamplePhoto = async () => {
  samplePhoto ||= await sharp(Buffer.from(SAMPLE_PHOTO_SVG)).jpeg({ quality: 85 }).toBuffer();
  return samplePhoto;
};

// Layout check: every blank shows its own name, every box is ticked, and a stand-in photo fills the photo frame.
router.get('/form-templates/:id/preview', requirePerm('forms.view'), ah(async (req, res) => {
  const t = await loadTemplate(idParam(req));
  const formKey = `${t.doc_kind}:${t.person_group}`;
  const { pdf } = await fillForm({ formKey, templateBytes: await fs.readFile(resolveKey(t.file_key)), layout: t.layout, values: previewValues(formKey, t.layout),
    photo: await getSamplePhoto(), photoScale: await photoScale(), title: `${FORM_NAME[formKey]} (layout check)` });
  sendPdf(res, pdf, `layout-check-${t.doc_kind}-${t.person_group}-${t.team}.pdf`);
}));

// Take a form out of use. The file and its record are kept for traceability.
router.delete('/form-templates/:id', requirePerm('forms.manage'), ah(async (req, res) => {
  const tid = idParam(req);
  const t = await loadTemplate(tid);
  await withTx(async (c) => {
    await c.query('UPDATE form_templates SET is_active = false WHERE id = $1', [tid]);
    await audit({ req, action: 'form.remove', module: 'forms', recordType: 'form_template', recordId: tid, details: { team: t.team, doc_kind: t.doc_kind, person_group: t.person_group } }, c);
  });
  res.json({ ok: true });
}));

/* ---------- a person's forms ---------- */

const PEOPLE = { athletes: { table: 'athletes', kind: 'athlete', group: 'athlete' }, coaches: { table: 'coaches', kind: 'coach', group: 'coach' } };

async function loadPerson(req, K, personId) {
  const { rows } = await pool.query(
    `SELECT x.*, s.name_km AS sport_name_km, s.name_en AS sport_name_en FROM ${K.table} x LEFT JOIN sports s ON s.id = x.sport_id WHERE x.id = $1`, [personId]);
  if (!rows[0]) throw notFound();
  assertDeptAccess(req, rows[0].department_id);
  return rows[0];
}

/**
 * The teams whose forms a person prints. A para team they are registered to in an open season comes first; then the team of
 * their level: senior (ឈុតធំ) → national team, development (ថ្នាល) → development team. A person with no level yet may print
 * the forms of both.
 */
async function formTeamsOf(kind, person) {
  const { rows } = await pool.query(
    `SELECT DISTINCT t.team FROM programme_people pp JOIN team_programmes t ON t.id = pp.programme_id
      WHERE pp.person_type = $2 AND pp.person_id = $3 AND t.team = ANY($4) AND t.season IN (${OPEN_SEASONS})`,
    [new Date().getFullYear(), kind, person.id, PARA_TEAMS]);
  const level = person.level === 'senior' ? ['national'] : person.level === 'development' ? ['development'] : ['national', 'development'];
  return [...PARA_TEAMS.filter((t) => rows.some((r) => r.team === t)), ...level];
}

for (const [base, K] of Object.entries(PEOPLE)) {
  // The person's active passport under Documents (the forms fall back to it when no passport is entered).
  const registeredPassport = async (personId) => (await pool.query(
    `SELECT doc_number, expiry_date FROM documents WHERE holder_type = $1 AND holder_id = $2 AND doc_type = 'passport' AND status = 'active'
      ORDER BY expiry_date DESC NULLS LAST LIMIT 1`, [K.kind, personId])).rows[0] || null;
  const missingFor = async (person) => missingDetails(person, { kind: K.kind, passport: await registeredPassport(person.id) });

  // Which forms can be printed for this person: those of their own teams (see formTeamsOf); what each would leave blank;
  // and which required details are still missing (no form is printed until they are filled in).
  router.get(`/${base}/:id/forms`, requirePerm(`${base}.view`), ah(async (req, res) => {
    const person = await loadPerson(req, K, idParam(req));
    const teams = await formTeamsOf(K.kind, person);
    const { rows } = await pool.query(
      `SELECT id, doc_kind, team, page_count, period_start, period_end, created_at FROM form_templates
        WHERE is_active AND person_group = $1 AND team = ANY($2) ORDER BY array_position($2, team), doc_kind`, [K.group, teams]);
    res.json({ teams, forms: rows, missing: await missingFor(person), open: openDetails(person, { kind: K.kind, para: PARA_TEAMS.includes(teams[0]) }) });
  }));

  // The filled-in form as a PDF, ready to print and sign.
  router.get(`/${base}/:id/forms/:templateId`, requirePerm(`${base}.view`), ah(async (req, res) => {
    const { id: personId, templateId } = parse(z.object({ id: idSchema, templateId: idSchema }), req.params);
    const person = await loadPerson(req, K, personId);
    const t = await loadTemplate(templateId);
    if (t.person_group !== K.group) throw badRequest('This form is for another kind of member');
    const teams = await formTeamsOf(K.kind, person);
    if (!teams.includes(t.team)) throw badRequest(`This form is for another team: this member's forms are those of the ${teams.map((x) => TEAM_EN[x]).join(' and the ')}`);
    const formKey = `${t.doc_kind}:${t.person_group}`;
    if (!FORMS[formKey]) throw notFound();
    // The details the official lists need are required: a form is not produced until they are all filled in.
    const missing = await missingFor(person);
    if (missing.length) {
      throw badRequest(`Fill in the required details first: ${missing.map((m) => m.en).join(', ')}`, { missing });
    }
    const passport = can(req.user, 'documents.view') ? await registeredPassport(personId) : null;
    let photo = null;
    if (person.photo_key) {
      try {
        const buf = await fs.readFile(resolveKey(person.photo_key));
        // Any stored format (WebP included) becomes a JPEG the PDF can carry, sized for print: 800 × 1000 px is over
        // 500 dpi in the form's photo frame and keeps the PDF small (a phone photo would make it well over 1 MB).
        photo = await sharp(buf, { limitInputPixels: 80_000_000 }).rotate()
          .resize({ width: 800, height: 1000, fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer();
      } catch { /* photo missing or unreadable: print without it */ }
    }
    const { pdf, report } = await fillForm({ formKey, templateBytes: await fs.readFile(resolveKey(t.file_key)), layout: t.layout,
      values: buildValues(person, t, { passport }), photo, photoScale: await photoScale(), title: `${FORM_NAME[formKey]} – ${person.full_name_en}` });
    // The print-out carries personal details (ID numbers, family, address): record who produced it.
    await audit({ req, action: 'form.print', module: K.table, recordType: K.kind, recordId: personId,
      details: { template_id: t.id, doc_kind: t.doc_kind, team: t.team, ...(report.cut.length ? { shortened: report.cut.map((c) => c.key) } : {}) } });
    // Details too long for their blank even on two lines were cut short: tell the page which, so they can be shortened.
    if (report.cut.length) res.setHeader('X-Form-Shortened', encodeURIComponent(JSON.stringify(report.cut.map((c) => c.label))));
    sendPdf(res, pdf, `${t.doc_kind}-${String(person.full_name_en || personId).replace(/[^\p{L}\p{N}]+/gu, '-')}.pdf`);
  }));
}

export default router;
