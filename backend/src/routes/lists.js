// Official lists (បញ្ជីរាយនាម) of a team programme of a season (e.g. ក្រុមកីឡាថ្នាល 2026): the people registered to it,
// filled in sheet by sheet on forms, checked, uploaded signed and verified, then downloaded as the Centre's Excel workbook.
//
//   GET  /official-lists/preview?programme_id&department_id   who is on each sheet, deadline, age alerts, uploads
//   GET  /official-lists/export?programme_id&department_id    the workbook
//   GET  /official-lists/sheet?programme_id&department_id&sheet  one sheet's form: its fields and one row per person
//   PUT  /official-lists/sheet                                 save a sheet's form (before the deadline)
//   POST /official-lists/bank-proofs                           upload a person's bank book scan (ACLEDA sheet)
//   GET  /official-lists/bank-proofs/:id/file                  view it (people who may edit the person; administrators)
//   POST /official-lists/bank-proofs/:id/review                verify / reject (lists.manage)
//   GET  /official-lists/submissions?programme_id              signed lists per organization and their state
//   POST /official-lists/submissions                           upload the signed and stamped list (before the deadline)
//   GET  /official-lists/submissions/:id/file                  view it
//   POST /official-lists/submissions/:id/review                verify / return for correction (lists.manage)
//   GET  /official-lists/seasons/:season                       deadline, age range and extensions (lists.manage)
//   PUT  /official-lists/seasons/:season                       set them (lists.manage)
//   PUT  /official-lists/seasons/:season/extensions/:deptId    more time for one organization (lists.manage)
//   GET|PUT /official-lists/settings                           the championship column headings (PUT: lists.manage)
//
// Viewing and downloading needs athletes.export and coaches.export; filling in and uploading also athletes.edit and
// coaches.edit. Organization Representatives only reach their own organization. After the deadline only
// administrators (lists.manage) can change anything. Bank accounts and bank book scans are only for people who may edit.
import { Router } from 'express';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, notFound, forbidden } from '../lib/errors.js';
import { parse, z, optId, optDate, phone as phoneSchema, id as idSchema } from '../lib/validate.js';
import { requirePerm, deptScope, assertDeptAccess, can } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { getSetting, setSetting, invalidateSettings } from '../lib/settings.js';
import { profileSchema, sealProfile, openProfile } from '../lib/profile.js';
import { upload, saveFile, sendStored, removeFile } from '../lib/storage.js';
import { notifyUsers, notifyPermissionHolders } from '../lib/notify.js';
import { listTitles, summarize, buildWorkbook, sheetDefs, sortPeople, FIELDS, fieldPath, readPath, writePath, ageAlert,
  roleText, internationalResults } from '../lib/officialLists.js';

const router = Router();
const VIEW = ['athletes.export', 'coaches.export'];
const EDIT = ['athletes.export', 'coaches.export', 'athletes.edit', 'coaches.edit'];
const TABLE = { athlete: 'athletes', coach: 'coaches' };
const isAdmin = (req) => can(req.user, 'lists.manage');
const mayEdit = (req) => can(req.user, 'athletes.edit') && can(req.user, 'coaches.edit');
const FILE_TYPES = ['pdf', 'png', 'jpg', 'webp'];

/** Today in Phnom Penh (YYYY-MM-DD): a deadline lasts until the end of its day there. */
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Phnom_Penh' });

/** A season's deadline (an organization's extension wins), whether it has passed, and the development age range. */
export async function seasonInfo(season, departmentId, client = pool) {
  const { rows: [row] } = await client.query('SELECT season, deadline, dev_min_age, dev_max_age FROM list_seasons WHERE season = $1', [season]);
  const ext = departmentId
    ? (await client.query('SELECT deadline FROM list_extensions WHERE season = $1 AND department_id = $2', [season, departmentId])).rows[0] : null;
  const deadline = ext?.deadline ?? row?.deadline ?? null;
  const t = today();
  return {
    season: Number(season), deadline, base_deadline: row?.deadline ?? null, extended: Boolean(ext),
    locked: Boolean(deadline && t > deadline), days_left: deadline ? Math.round((Date.parse(deadline) - Date.parse(t)) / 86_400_000) : null,
    dev_min_age: row?.dev_min_age ?? null, dev_max_age: row?.dev_max_age ?? null,
  };
}
function assertOpen(req, season) {
  if (season.locked && !isAdmin(req)) throw forbidden(`The deadline (${season.deadline}) has passed: ask the NSTC for more time.`);
}

/** Active users of an organization's own accounts (Organization Representatives), to notify them. */
async function organizationUsers(departmentId, client = pool) {
  const { rows } = await client.query(
    `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.department_id = $1 AND u.status = 'active' AND r.scope = 'department'`, [departmentId]);
  return rows.map((r) => r.id);
}

const contextSchema = z.object({ programme_id: idSchema, department_id: optId() });
/** The team programme, the organization (Representatives: always their own), the season and this year's wording. */
async function context(req, input) {
  const q = parse(contextSchema, input);
  const { rows: [programme] } = await pool.query('SELECT id, team, season FROM team_programmes WHERE id = $1', [q.programme_id]);
  if (!programme) throw notFound('Team not found');
  const scope = deptScope(req);
  if (scope !== null && q.department_id) assertDeptAccess(req, q.department_id);
  const departmentId = scope ?? q.department_id ?? null;
  let department = null;
  if (departmentId) {
    department = (await pool.query('SELECT id, code, name_km, name_en FROM departments WHERE id = $1', [departmentId])).rows[0];
    if (!department) throw notFound('Organization not found');
  }
  const titles = listTitles({ year: programme.season, team: programme.team,
    national: await getSetting('lists.title_national'), international: await getSetting('lists.title_international') });
  return { programme, department, departmentId, season: await seasonInfo(programme.season, departmentId), titles };
}

/** The people registered to the programme (active or waiting for approval), of the organization or of all. */
async function gather(ctx, readBank) {
  const { rows } = await pool.query(
    `WITH p AS (
       SELECT 'athlete'::text AS kind, x.id, x.full_name_km, x.full_name_en, x.last_name_km, x.given_name_km, x.gender, x.date_of_birth, x.phone,
              x.nationality, x.level, false AS is_intern, x.national_id, x.profile, x.department_id, x.sport_id, x.status FROM athletes x
       UNION ALL
       SELECT 'coach', x.id, x.full_name_km, x.full_name_en, x.last_name_km, x.given_name_km, x.gender, x.date_of_birth, x.phone,
              x.nationality, x.level, x.is_intern, NULL, x.profile, x.department_id, x.sport_id, x.status FROM coaches x)
     SELECT p.*, s.name_km AS sport_km, pp.doc_number AS passport_no, pp.expiry_date AS passport_expiry,
            bp.id AS bank_proof_id, bp.status AS bank_proof_status, bp.reason AS bank_proof_reason, bp.file_name AS bank_proof_name
       FROM programme_people r JOIN p ON p.kind = r.person_type AND p.id = r.person_id
       LEFT JOIN sports s ON s.id = p.sport_id
       LEFT JOIN LATERAL (SELECT doc_number, expiry_date FROM documents d
                           WHERE d.holder_type = p.kind AND d.holder_id = p.id AND d.doc_type = 'passport' AND d.status = 'active'
                           ORDER BY d.expiry_date DESC NULLS LAST LIMIT 1) pp ON true
       LEFT JOIN bank_proofs bp ON bp.person_type = p.kind AND bp.person_id = p.id
      WHERE r.programme_id = $1 AND p.status IN ('active', 'pending') AND ($2::int IS NULL OR p.department_id = $2)`,
    [ctx.programme.id, ctx.departmentId]);
  return rows.map((r) => ({ ...r, f: openProfile(r.profile || {}, readBank) || {} }));
}
const ageAlerts = (ctx, people) => (ctx.programme.team !== 'development' ? [] : people.flatMap((p) => {
  const a = ageAlert(p, ctx.season);
  return a ? [{ kind: p.kind, id: p.id, full_name_km: p.full_name_km, full_name_en: p.full_name_en, date_of_birth: p.date_of_birth, ...a }] : [];
}));
async function currentSubmission(programmeId, departmentId) {
  if (!departmentId) return null;
  const { rows: [s] } = await pool.query(
    `SELECT ls.id, ls.status, ls.reason, ls.file_name, ls.uploaded_at, ls.reviewed_at, u.username AS uploaded_by
       FROM list_submissions ls LEFT JOIN users u ON u.id = ls.uploaded_by
      WHERE ls.programme_id = $1 AND ls.department_id = $2 AND ls.is_current`, [programmeId, departmentId]);
  return s || null;
}

/* ---------------------------------------------------------------- preview and workbook */

router.get('/official-lists/preview', requirePerm(...VIEW), ah(async (req, res) => {
  const ctx = await context(req, req.query);
  const readBank = mayEdit(req);
  const people = await gather(ctx, readBank);
  const bankRows = people;
  res.json({
    organization: ctx.department ? { id: ctx.department.id, name_km: ctx.department.name_km, name_en: ctx.department.name_en } : null,
    programme: ctx.programme, season: ctx.season, total: people.length, pending: people.filter((p) => p.status === 'pending').length,
    bank_included: readBank, can_edit: readBank && (!ctx.season.locked || isAdmin(req)), is_admin: isAdmin(req),
    sheets: summarize(people, { mayReadBank: readBank, titles: ctx.titles, combined: !ctx.department }),
    bank_proofs: readBank ? {
      requesting: bankRows.filter((p) => p.bank_proof_status === 'requesting').length, verified: bankRows.filter((p) => p.bank_proof_status === 'verified').length,
      rejected: bankRows.filter((p) => p.bank_proof_status === 'rejected').length, missing: bankRows.filter((p) => !p.bank_proof_id).length,
    } : null,
    age_alerts: ageAlerts(ctx, people),
    submission: await currentSubmission(ctx.programme.id, ctx.departmentId),
  });
}));

router.get('/official-lists/export', requirePerm(...VIEW), ah(async (req, res) => {
  const ctx = await context(req, req.query);
  const readBank = mayEdit(req);
  const people = await gather(ctx, readBank);
  const buffer = await buildWorkbook({ people, titles: ctx.titles, letterhead: ctx.department?.name_km ?? null,
    institution: await getSetting('institution.name_km'), mayReadBank: readBank });
  // The workbook holds ID card numbers, phone numbers and (for editors) bank accounts: record who produced it.
  await audit({ req, action: 'lists.export', module: 'lists', recordType: ctx.department ? 'department' : null, recordId: ctx.department?.id ?? null,
    details: { programme_id: ctx.programme.id, team: ctx.programme.team, season: ctx.programme.season, people: people.length, bank_accounts: readBank } });
  const name = `official-lists-${String(ctx.department?.code || 'all').replace(/[^A-Za-z0-9_-]+/g, '-')}-${ctx.programme.team}-${ctx.programme.season}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buffer);
}));

/* ---------------------------------------------------------------- sheet forms */

const publicField = (key) => { const { path, column, ...f } = FIELDS[key]; return { key, ...f }; };
function sheetOf(ctx, key, readBank) {
  const def = sheetDefs(ctx.titles, !ctx.department).find((s) => s.key === key);
  if (!def) throw notFound('Unknown sheet');
  if (def.bank && !readBank) throw forbidden('Only people who may edit members can see bank accounts');
  return def;
}
const valueOf = (p, key, sheet) => (FIELDS[key].column ? p[FIELDS[key].column] : readPath(p.f, fieldPath(key, sheet))) ?? '';

router.get('/official-lists/sheet', requirePerm(...VIEW), ah(async (req, res) => {
  const ctx = await context(req, req.query);
  const readBank = mayEdit(req);
  const def = sheetOf(ctx, String(req.query.sheet || ''), readBank);
  const people = sortPeople((await gather(ctx, readBank)).filter(def.formInclude));
  res.json({
    sheet: { key: def.key, name: def.name }, programme: ctx.programme, season: ctx.season,
    organization: ctx.department ? { id: ctx.department.id, name_km: ctx.department.name_km, name_en: ctx.department.name_en } : null,
    editable: readBank && (!ctx.season.locked || isAdmin(req)), is_admin: isAdmin(req),
    fields: def.form.map(publicField),
    rows: people.map((p) => ({
      kind: p.kind, id: p.id, full_name_km: p.full_name_km, full_name_en: p.full_name_en, gender: p.gender, role: roleText(p),
      sport: p.sport_km, date_of_birth: p.date_of_birth, status: p.status, nationality: p.nationality,
      values: Object.fromEntries(def.form.map((k) => [k, valueOf(p, k, def.key)])),
      // Shown greyed when the cell is empty: what the list prints anyway (made from the SEA Games / international entries).
      derived: def.form.includes('international') ? { international: internationalResults(p.f) } : undefined,
      age_alert: ctx.programme.team === 'development' ? ageAlert(p, ctx.season) : null,
      bank_proof: def.bank ? (p.bank_proof_id ? { id: p.bank_proof_id, status: p.bank_proof_status, reason: p.bank_proof_reason, file_name: p.bank_proof_name } : null) : undefined,
    })),
  });
}));

const saveSchema = z.object({
  programme_id: idSchema, department_id: optId(), sheet: z.string().max(20),
  rows: z.array(z.object({ kind: z.enum(['athlete', 'coach']), id: idSchema, values: z.record(z.string(), z.union([z.string().max(400), z.number(), z.null()])) }))
    .max(1000, 'At most 1000 rows at a time'),
});
const canon = (v) => JSON.stringify(v, (k, val) => (val && typeof val === 'object' && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([x], [y]) => (x < y ? -1 : 1))) : val));

router.put('/official-lists/sheet', requirePerm(...EDIT), ah(async (req, res) => {
  const b = parse(saveSchema, req.body);
  const ctx = await context(req, b);
  assertOpen(req, ctx.season);
  const def = sheetOf(ctx, b.sheet, true);
  const allowed = new Set(def.form);
  const onList = new Set((await gather(ctx, false)).filter(def.formInclude).map((p) => `${p.kind}:${p.id}`));
  const errors = {};
  const changed = []; const changedFields = new Set();
  await withTx(async (c) => {
    for (const row of b.rows) {
      const key = `${row.kind}:${row.id}`;
      if (!onList.has(key)) throw badRequest('A person on this form is not on this team any more. Reload the page.');
      const { rows: [rec] } = await c.query(`SELECT profile, phone FROM ${TABLE[row.kind]} WHERE id = $1 FOR UPDATE`, [row.id]);
      const before = rec.profile || {};
      let next = openProfile(before, true) || {};
      let nextPhone = rec.phone;
      for (const [field, raw] of Object.entries(row.values)) {
        if (!allowed.has(field)) throw badRequest(`"${field}" is not on this form`);
        const value = raw === '' || raw === null ? null : raw;
        if (FIELDS[field].column === 'phone') {
          const r = phoneSchema().safeParse(value);
          if (!r.success) { errors[`${key}.${field}`] = r.error.issues[0].message; continue; }
          nextPhone = r.data;
        } else next = writePath(next, fieldPath(field, def.key), value);
      }
      const parsed = profileSchema.safeParse(next);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const at = issue.path.join('.');
          const field = def.form.find((f) => !FIELDS[f].column && (fieldPath(f, def.key) === at || at.startsWith(`${fieldPath(f, def.key)}.`)));
          errors[`${key}.${field || '_'}`] = issue.message;
        }
        continue;
      }
      const sealed = sealProfile(parsed.data, before);
      const profileChanged = canon(sealed) !== canon(before);
      if (!profileChanged && nextPhone === rec.phone) continue;
      await c.query(`UPDATE ${TABLE[row.kind]} SET profile = $2, phone = $3 WHERE id = $1`, [row.id, JSON.stringify(sealed), nextPhone]);
      changed.push(key);
      for (const f of def.form) if (canon(valueOf({ phone: rec.phone, f: openProfile(before, true) || {} }, f, def.key)) !== canon(valueOf({ phone: nextPhone, f: openProfile(sealed, true) || {} }, f, def.key))) changedFields.add(f);
    }
    if (Object.keys(errors).length) throw badRequest('Some cells are not valid', { fields: errors });
    // Which people and which columns changed, never the values (ID card and bank account numbers stay out of the log).
    if (changed.length) {
      await audit({ req, action: 'lists.sheet_save', module: 'lists', recordType: ctx.department ? 'department' : null, recordId: ctx.department?.id ?? null,
        details: { programme_id: ctx.programme.id, sheet: def.key, people: changed, fields: [...changedFields] } }, c);
    }
  });
  res.json({ saved: changed.length });
}));

/* ---------------------------------------------------------------- bank book scans */

async function personOf(kind, id) {
  const { rows: [p] } = await pool.query(`SELECT id, department_id, full_name_km, full_name_en, status FROM ${TABLE[kind]} WHERE id = $1`, [id]);
  if (!p) throw notFound();
  return p;
}

router.post('/official-lists/bank-proofs', requirePerm(...EDIT), upload(10).single('file'), ah(async (req, res) => {
  const b = parse(z.object({ programme_id: idSchema, kind: z.enum(['athlete', 'coach']), id: idSchema }), req.body);
  const person = await personOf(b.kind, b.id);
  assertDeptAccess(req, person.department_id);
  const ctx = await context(req, { programme_id: b.programme_id, department_id: person.department_id });
  assertOpen(req, ctx.season);
  const saved = await saveFile('bank', req.file, FILE_TYPES);
  let old = null;
  try {
    await withTx(async (c) => {
      old = (await c.query('SELECT file_key FROM bank_proofs WHERE person_type = $1 AND person_id = $2 FOR UPDATE', [b.kind, b.id])).rows[0]?.file_key ?? null;
      await c.query(
        `INSERT INTO bank_proofs(person_type, person_id, file_key, file_name, file_mime, file_size, file_sha256, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (person_type, person_id) DO UPDATE SET file_key = EXCLUDED.file_key, file_name = EXCLUDED.file_name, file_mime = EXCLUDED.file_mime,
           file_size = EXCLUDED.file_size, file_sha256 = EXCLUDED.file_sha256, status = 'requesting', reason = NULL, uploaded_by = EXCLUDED.uploaded_by,
           uploaded_at = now(), reviewed_by = NULL, reviewed_at = NULL`,
        [b.kind, b.id, saved.key, saved.name, saved.mime, saved.size, saved.sha256, req.user.id]);
      await audit({ req, action: 'lists.bank_proof_upload', module: 'lists', recordType: b.kind, recordId: b.id, details: { file: saved.name, size: saved.size } }, c);
    });
  } catch (err) { await removeFile(saved.key); throw err; }
  if (old) await removeFile(old).catch(() => {});
  res.status(201).json({ ok: true });
}));

async function proofOf(id) {
  const { rows: [p] } = await pool.query('SELECT * FROM bank_proofs WHERE id = $1', [id]);
  if (!p) throw notFound();
  return p;
}

router.get('/official-lists/bank-proofs/:id/file', requirePerm(...VIEW), ah(async (req, res) => {
  const proof = await proofOf(parse(z.object({ id: idSchema }), req.params).id);
  const person = await personOf(proof.person_type, proof.person_id);
  if (!isAdmin(req)) { if (!mayEdit(req)) throw forbidden(); assertDeptAccess(req, person.department_id); }
  await audit({ req, action: 'lists.bank_proof_view', module: 'lists', recordType: proof.person_type, recordId: proof.person_id });
  sendStored(res, { key: proof.file_key, mime: proof.file_mime, name: proof.file_name });
}));

const reviewSchema = (accept, refuse) => z.object({ decision: z.enum([accept, refuse]), reason: z.string().trim().max(300).optional() })
  .refine((v) => v.decision === accept || (v.reason && v.reason.length >= 3), { message: 'Give the reason', path: ['reason'] });

router.post('/official-lists/bank-proofs/:id/review', requirePerm('lists.manage'), ah(async (req, res) => {
  const proof = await proofOf(parse(z.object({ id: idSchema }), req.params).id);
  const b = parse(reviewSchema('verified', 'rejected'), req.body);
  const person = await personOf(proof.person_type, proof.person_id);
  await withTx(async (c) => {
    await c.query('UPDATE bank_proofs SET status = $2, reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1',
      [proof.id, b.decision, b.decision === 'rejected' ? b.reason : null, req.user.id]);
    await audit({ req, action: `lists.bank_proof_${b.decision === 'verified' ? 'verify' : 'reject'}`, module: 'lists', recordType: proof.person_type, recordId: proof.person_id,
      details: b.decision === 'rejected' ? { reason: b.reason } : {} }, c);
    if (b.decision === 'rejected') {
      await notifyUsers([proof.uploaded_by], { title: `Bank book rejected: ${person.full_name_km}`, body: b.reason, link: `/${TABLE[proof.person_type]}/${proof.person_id}`,
        title_km: `សៀវភៅធនាគារត្រូវបានបដិសេធ៖ ${person.full_name_km}` }, c);
    }
  });
  res.json({ ok: true });
}));

/* ---------------------------------------------------------------- signed lists */

router.get('/official-lists/submissions', requirePerm(...VIEW), ah(async (req, res) => {
  const { programme_id: programmeId } = parse(z.object({ programme_id: idSchema }), req.query);
  const scope = deptScope(req);
  // Every organization with people on this team, or with an upload: its current signed list and the state of it.
  const { rows } = await pool.query(
    `WITH members AS (
       SELECT p.department_id, count(*)::int AS people FROM programme_people r
         JOIN (SELECT 'athlete'::text AS kind, id, department_id, status FROM athletes UNION ALL SELECT 'coach', id, department_id, status FROM coaches) p
           ON p.kind = r.person_type AND p.id = r.person_id
        WHERE r.programme_id = $1 AND p.status IN ('active', 'pending') GROUP BY p.department_id)
     SELECT d.id AS department_id, d.name_km, d.name_en, COALESCE(m.people, 0) AS people,
            ls.id, ls.status, ls.reason, ls.file_name, ls.uploaded_at, ls.reviewed_at, u.username AS uploaded_by
       FROM departments d LEFT JOIN members m ON m.department_id = d.id
       LEFT JOIN list_submissions ls ON ls.department_id = d.id AND ls.programme_id = $1 AND ls.is_current
       LEFT JOIN users u ON u.id = ls.uploaded_by
      WHERE (m.people IS NOT NULL OR ls.id IS NOT NULL) AND ($2::int IS NULL OR d.id = $2)
      ORDER BY d.name_en`, [programmeId, scope]);
  res.json(rows);
}));

router.post('/official-lists/submissions', requirePerm(...EDIT), upload(20).single('file'), ah(async (req, res) => {
  const ctx = await context(req, req.body);
  if (!ctx.department) throw badRequest('Choose the organization whose list this is', { fields: { department_id: 'Required' } });
  assertOpen(req, ctx.season);
  const saved = await saveFile('lists', req.file, FILE_TYPES);
  try {
    await withTx(async (c) => {
      await c.query('UPDATE list_submissions SET is_current = false WHERE programme_id = $1 AND department_id = $2 AND is_current', [ctx.programme.id, ctx.department.id]);
      const { rows: [s] } = await c.query(
        `INSERT INTO list_submissions(programme_id, department_id, file_key, file_name, file_mime, file_size, file_sha256, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [ctx.programme.id, ctx.department.id, saved.key, saved.name, saved.mime, saved.size, saved.sha256, req.user.id]);
      await audit({ req, action: 'lists.submission_upload', module: 'lists', recordType: 'department', recordId: ctx.department.id,
        details: { submission_id: s.id, programme_id: ctx.programme.id, file: saved.name } }, c);
      await notifyPermissionHolders('lists.manage', { title: `Signed list to verify: ${ctx.department.name_km}`,
        body: `${ctx.titles.teamYear}`, title_km: `បញ្ជីដែលបានចុះហត្ថលេខា ត្រូវផ្ទៀងផ្ទាត់៖ ${ctx.department.name_km}`, link: `/official-lists?programme_id=${ctx.programme.id}&department_id=${ctx.department.id}` }, c);
    });
  } catch (err) { await removeFile(saved.key); throw err; }
  res.status(201).json(await currentSubmission(ctx.programme.id, ctx.department.id));
}));

async function submissionOf(req) {
  const { rows: [s] } = await pool.query('SELECT * FROM list_submissions WHERE id = $1', [parse(z.object({ id: idSchema }), req.params).id]);
  if (!s) throw notFound();
  return s;
}

router.get('/official-lists/submissions/:id/file', requirePerm(...VIEW), ah(async (req, res) => {
  const s = await submissionOf(req);
  assertDeptAccess(req, s.department_id);
  await audit({ req, action: 'lists.submission_view', module: 'lists', recordType: 'department', recordId: s.department_id, details: { submission_id: s.id } });
  sendStored(res, { key: s.file_key, mime: s.file_mime, name: s.file_name });
}));

router.post('/official-lists/submissions/:id/review', requirePerm('lists.manage'), ah(async (req, res) => {
  const s = await submissionOf(req);
  if (!s.is_current) throw badRequest('A newer list has been uploaded since: review that one');
  const b = parse(reviewSchema('verified', 'returned'), req.body);
  await withTx(async (c) => {
    await c.query('UPDATE list_submissions SET status = $2, reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1',
      [s.id, b.decision, b.decision === 'returned' ? b.reason : null, req.user.id]);
    await audit({ req, action: `lists.submission_${b.decision === 'verified' ? 'verify' : 'return'}`, module: 'lists', recordType: 'department', recordId: s.department_id,
      details: { submission_id: s.id, ...(b.decision === 'returned' ? { reason: b.reason } : {}) } }, c);
    const { rows: [t] } = await c.query('SELECT team, season FROM team_programmes WHERE id = $1', [s.programme_id]);
    const teamYear = listTitles({ year: t.season, team: t.team }).teamYear;
    await notifyUsers([s.uploaded_by, ...(await organizationUsers(s.department_id, c))], b.decision === 'verified'
      ? { title: `Official list verified: ${teamYear}`, title_km: `បញ្ជីរាយនាមត្រូវបានផ្ទៀងផ្ទាត់៖ ${teamYear}`, link: `/official-lists?programme_id=${s.programme_id}` }
      : { title: `Official list returned for correction: ${teamYear}`, title_km: `បញ្ជីរាយនាមត្រូវបានបញ្ជូនត្រឡប់ឲ្យកែ៖ ${teamYear}`, body: b.reason,
        link: `/official-lists?programme_id=${s.programme_id}` }, c);
  });
  res.json({ ok: true });
}));

/* ---------------------------------------------------------------- seasons: deadline, age range, extensions */

const seasonParam = (req) => parse(z.object({ season: z.coerce.number().int().min(2000).max(2100) }), req.params).season;

router.get('/official-lists/seasons/:season', requirePerm('lists.manage'), ah(async (req, res) => {
  const season = seasonParam(req);
  const { rows: extensions } = await pool.query(
    `SELECT e.department_id, d.name_km, d.name_en, e.deadline FROM list_extensions e JOIN departments d ON d.id = e.department_id
      WHERE e.season = $1 ORDER BY d.name_en`, [season]);
  res.json({ ...(await seasonInfo(season, null)), extensions });
}));

const age = () => z.union([z.literal(''), z.null(), z.coerce.number().int().min(3).max(80)]).optional().transform((v) => (v === '' || v == null ? null : v));
router.put('/official-lists/seasons/:season', requirePerm('lists.manage'), ah(async (req, res) => {
  const season = seasonParam(req);
  const b = parse(z.object({ deadline: optDate(), dev_min_age: age(), dev_max_age: age() })
    .refine((v) => v.dev_min_age == null || v.dev_max_age == null || v.dev_min_age <= v.dev_max_age, { message: 'The youngest age must not be above the oldest', path: ['dev_max_age'] }), req.body);
  if (!(await pool.query('SELECT 1 FROM team_programmes WHERE season = $1', [season])).rowCount) throw notFound('No teams for this season');
  await withTx(async (c) => {
    const { rows: [before] } = await c.query('SELECT deadline FROM list_seasons WHERE season = $1', [season]);
    await c.query(`INSERT INTO list_seasons(season, deadline, dev_min_age, dev_max_age, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,now())
      ON CONFLICT (season) DO UPDATE SET deadline = EXCLUDED.deadline, dev_min_age = EXCLUDED.dev_min_age, dev_max_age = EXCLUDED.dev_max_age,
        updated_by = EXCLUDED.updated_by, updated_at = now()`, [season, b.deadline, b.dev_min_age, b.dev_max_age, req.user.id]);
    // A new deadline gets its own reminders.
    if ((before?.deadline ?? null) !== b.deadline) await c.query('DELETE FROM list_reminders WHERE season = $1', [season]);
    await audit({ req, action: 'lists.season_update', module: 'lists', details: { season, ...b } }, c);
  });
  res.json(await seasonInfo(season, null));
}));

router.put('/official-lists/seasons/:season/extensions/:departmentId', requirePerm('lists.manage'), ah(async (req, res) => {
  const season = seasonParam(req);
  const { departmentId } = parse(z.object({ departmentId: idSchema }), req.params);
  const { deadline } = parse(z.object({ deadline: optDate() }), req.body);
  const { rows: [d] } = await pool.query('SELECT id, name_km FROM departments WHERE id = $1', [departmentId]);
  if (!d) throw notFound('Organization not found');
  if (!(await pool.query('SELECT 1 FROM list_seasons WHERE season = $1', [season])).rowCount) throw notFound('Set the season first');
  await withTx(async (c) => {
    if (deadline) {
      await c.query(`INSERT INTO list_extensions(season, department_id, deadline, updated_by) VALUES ($1,$2,$3,$4)
        ON CONFLICT (season, department_id) DO UPDATE SET deadline = EXCLUDED.deadline, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [season, departmentId, deadline, req.user.id]);
      await notifyUsers(await organizationUsers(departmentId, c), { title: `Official lists ${season}: your deadline is now ${deadline}`, link: '/official-lists',
        title_km: `បញ្ជីរាយនាម ${season}៖ ថ្ងៃផុតកំណត់ថ្មីរបស់អ្នកគឺ ${dmyKm(deadline)}` }, c);
    } else await c.query('DELETE FROM list_extensions WHERE season = $1 AND department_id = $2', [season, departmentId]);
    await c.query('DELETE FROM list_reminders WHERE season = $1 AND department_id = $2', [season, departmentId]);
    await audit({ req, action: 'lists.extension', module: 'lists', recordType: 'department', recordId: departmentId, details: { season, deadline } }, c);
  });
  res.json(await seasonInfo(season, departmentId));
}));

/* ---------------------------------------------------------------- wording */

router.get('/official-lists/settings', requirePerm(...VIEW), ah(async (req, res) => {
  res.json({ title_national: await getSetting('lists.title_national'), title_international: await getSetting('lists.title_international'), editable: isAdmin(req) });
}));

router.put('/official-lists/settings', requirePerm('lists.manage'), ah(async (req, res) => {
  const b = parse(z.object({ title_national: z.string().trim().min(1, 'Required').max(200), title_international: z.string().trim().min(1, 'Required').max(200) }), req.body);
  await withTx(async (c) => {
    await setSetting(c, 'lists.title_national', b.title_national, req.user.id);
    await setSetting(c, 'lists.title_international', b.title_international, req.user.id);
    await audit({ req, action: 'lists.settings', module: 'lists', details: b }, c);
  });
  invalidateSettings();
  res.json({ ...b, editable: true });
}));

/* ---------------------------------------------------------------- reminders (run by the server every few minutes) */

/** dd.mm.yyyy for the Khmer wording (deadlines come as 'YYYY-MM-DD' strings or Date objects). */
const dmyKm = (d) => { const iso = d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10); return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`; };

let lastReminderRun = 0;
/** 7 days and 1 day before an organization's deadline, its accounts get a reminder, once each. */
export async function runListReminders(log, { force = false } = {}) {
  if (!force && Date.now() - lastReminderRun < 10 * 60_000) return 0;
  lastReminderRun = Date.now();
  const { rows } = await pool.query(
    `SELECT s.season, p.department_id, COALESCE(e.deadline, s.deadline) AS deadline,
            COALESCE(e.deadline, s.deadline) - (now() AT TIME ZONE 'Asia/Phnom_Penh')::date AS days_left
       FROM list_seasons s
       JOIN team_programmes t ON t.season = s.season
       JOIN programme_people r ON r.programme_id = t.id
       JOIN (SELECT 'athlete'::text AS kind, id, department_id, status FROM athletes UNION ALL SELECT 'coach', id, department_id, status FROM coaches) p
         ON p.kind = r.person_type AND p.id = r.person_id AND p.status IN ('active', 'pending') AND p.department_id IS NOT NULL
       LEFT JOIN list_extensions e ON e.season = s.season AND e.department_id = p.department_id
      WHERE COALESCE(e.deadline, s.deadline) IS NOT NULL
      GROUP BY s.season, p.department_id, e.deadline, s.deadline`);
  let sent = 0;
  for (const r of rows) {
    const kind = r.days_left >= 0 && r.days_left <= 1 ? '1d' : r.days_left > 1 && r.days_left <= 7 ? '7d' : null;
    if (!kind) continue;
    await withTx(async (c) => {
      const { rowCount } = await c.query('INSERT INTO list_reminders(season, department_id, kind) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [r.season, r.department_id, kind]);
      if (!rowCount) return; // already sent (by this or another API process)
      sent += await notifyUsers(await organizationUsers(r.department_id, c), {
        title: `Official lists ${r.season}: ${r.days_left === 0 ? 'last day today' : `${r.days_left} day${r.days_left === 1 ? '' : 's'} left`}`,
        body: `Fill in the lists and upload the signed list before ${r.deadline}.`, link: '/official-lists',
        title_km: `បញ្ជីរាយនាម ${r.season}៖ ${r.days_left === 0 ? 'ថ្ងៃនេះជាថ្ងៃចុងក្រោយ' : `នៅសល់ ${r.days_left} ថ្ងៃ`}`,
        body_km: `សូមបំពេញបញ្ជី និងផ្ទុកឡើងបញ្ជីដែលបានចុះហត្ថលេខា មុនថ្ងៃទី ${dmyKm(r.deadline)}។` }, c);
    });
  }
  if (sent) log?.info?.({ sent }, 'official list reminders sent');
  return sent;
}

export default router;
