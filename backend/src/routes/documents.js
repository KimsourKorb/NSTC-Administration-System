// Licences and passports for athletes and coaches. Files live in private storage and every
// download is authorised against the holder's department and recorded in the audit log.
import { Router } from 'express';
import fs from 'node:fs/promises';
import sharp from 'sharp';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, notFound } from '../lib/errors.js';
import { parse, z, optStr, optDate, optId, idParam, listQuery, Where, page } from '../lib/validate.js';
import { requirePerm, deptScope, assertDeptAccess, can } from '../middleware/auth.js';
import { audit, diff } from '../lib/audit.js';
import { sendExport } from '../lib/export.js';
import { getSetting } from '../lib/settings.js';
import { upload, saveFile, sendStored, removeFile, resolveKey } from '../lib/storage.js';

const router = Router();

const HOLDER = `
  LEFT JOIN athletes a ON doc.holder_type = 'athlete' AND a.id = doc.holder_id
  LEFT JOIN coaches c ON doc.holder_type = 'coach' AND c.id = doc.holder_id
  LEFT JOIN officials o ON doc.holder_type = 'official' AND o.id = doc.holder_id
  LEFT JOIN departments d ON d.id = COALESCE(a.department_id, c.department_id, o.department_id)
  LEFT JOIN sports sp ON sp.id = doc.sport_id`;

const SELECT = `
  SELECT doc.id, doc.holder_type, doc.holder_id, doc.doc_type, doc.doc_number, doc.issuing_authority, doc.issue_date, doc.expiry_date,
         doc.notes, doc.nationality, doc.sport_id, sp.name_km AS sport_name_km, sp.name_en AS sport_name_en, doc.school_year, doc.status, doc.verification, doc.verified_at, doc.rejection_reason, doc.file_name, doc.file_mime, doc.file_size, (doc.file_key IS NOT NULL) AS has_file, doc.created_at, doc.updated_at,
         COALESCE(a.full_name_en, c.full_name_en, o.full_name_en) AS holder_name_en, COALESCE(a.full_name_km, c.full_name_km, o.full_name_km) AS holder_name_km,
         COALESCE(a.department_id, c.department_id, o.department_id) AS department_id, d.name_en AS department_name_en, d.name_km AS department_name_km,
         CASE WHEN doc.status = 'revoked' THEN 'revoked'
              WHEN doc.expiry_date IS NULL THEN 'valid'
              WHEN doc.expiry_date < CURRENT_DATE THEN 'expired'
              WHEN doc.expiry_date <= CURRENT_DATE + $EXPIRY::int THEN 'expiring'
              ELSE 'valid' END AS validity,
         (doc.expiry_date - CURRENT_DATE) AS days_to_expiry
    FROM documents doc ${HOLDER}`;

const SORTABLE = { expiry_date: 'doc.expiry_date', holder: 'holder_name_en', doc_number: 'doc.doc_number', created_at: 'doc.created_at', doc_type: 'doc.doc_type' };

async function filters(req) {
  const f = parse(z.object({
    doc_type: z.enum(['license', 'passport']).optional(), holder_type: z.enum(['athlete', 'coach', 'official']).optional(),
    verification: z.enum(['requesting', 'verified', 'rejected']).optional(),
    validity: z.enum(['valid', 'expiring', 'expired', 'revoked', 'no_expiry']).optional(),
    department_id: optId(), expires_from: optDate(), expires_to: optDate(), holder_id: optId(),
  }), req.query);
  const days = await getSetting('notifications.document_expiry_days');
  const w = new Where();
  w.param(days); // $1 is always the expiry window
  const scope = deptScope(req);
  if (scope !== null) w.add('COALESCE(a.department_id, c.department_id, o.department_id) = ?', scope);
  if (f.doc_type) w.add('doc.doc_type = ?', f.doc_type);
  if (f.holder_type) w.add('doc.holder_type = ?', f.holder_type);
  if (f.holder_id) w.add('doc.holder_id = ?', f.holder_id);
  if (f.verification) w.add('doc.verification = ?', f.verification);
  if (f.department_id) w.add('COALESCE(a.department_id, c.department_id, o.department_id) = ?', f.department_id);
  if (f.expires_from) w.add('doc.expiry_date >= ?', f.expires_from);
  if (f.expires_to) w.add('doc.expiry_date <= ?', f.expires_to);
  switch (f.validity) {
    case 'expired': w.add("doc.status = 'active' AND doc.expiry_date < CURRENT_DATE"); break;
    case 'expiring': w.add("doc.status = 'active' AND doc.expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + $1::int"); break;
    case 'valid': w.add("doc.status = 'active' AND (doc.expiry_date IS NULL OR doc.expiry_date > CURRENT_DATE + $1::int)"); break;
    case 'revoked': w.add("doc.status = 'revoked'"); break;
    case 'no_expiry': w.add('doc.expiry_date IS NULL'); break;
    default: break;
  }
  const q = String(req.query.q || '').trim();
  if (q) { const p = w.param(`%${q}%`); w.parts.push(`(doc.doc_number ILIKE ${p} OR a.full_name_en ILIKE ${p} OR a.full_name_km ILIKE ${p} OR c.full_name_en ILIKE ${p} OR c.full_name_km ILIKE ${p} OR o.full_name_en ILIKE ${p} OR o.full_name_km ILIKE ${p})`); }
  return w;
}
const sel = () => SELECT.replace('$EXPIRY', '$1');

router.get('/documents', requirePerm('documents.view'), ah(async (req, res) => {
  const q = listQuery(req.query, SORTABLE, 'expiry_date');
  const w = await filters(req);
  const [{ rows }, { rows: [{ count }] }] = await Promise.all([
    pool.query(`${sel()} ${w.sql} ORDER BY ${q.orderBy}, doc.id LIMIT ${q.pageSize} OFFSET ${q.offset}`, w.params),
    // $1 (the expiry window) must be referenced in every statement it is sent with.
    pool.query(`SELECT count(*)::int FROM documents doc ${HOLDER} WHERE $1::int IS NOT NULL ${w.parts.map((p) => `AND ${p}`).join(' ')}`, w.params),
  ]);
  res.json(page(rows, count, q));
}));

router.get('/documents/summary', requirePerm('documents.view'), ah(async (req, res) => {
  const days = await getSetting('notifications.document_expiry_days');
  const scope = deptScope(req);
  const params = [days]; let where = '';
  if (scope !== null) { params.push(scope); where = 'AND COALESCE(a.department_id, c.department_id, o.department_id) = $2'; }
  const { rows } = await pool.query(
    `SELECT doc.doc_type, doc.holder_type,
            count(*) FILTER (WHERE doc.status = 'active' AND (doc.expiry_date IS NULL OR doc.expiry_date > CURRENT_DATE + $1::int))::int AS valid,
            count(*) FILTER (WHERE doc.status = 'active' AND doc.expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + $1::int)::int AS expiring,
            count(*) FILTER (WHERE doc.status = 'active' AND doc.expiry_date < CURRENT_DATE)::int AS expired,
            count(*) FILTER (WHERE doc.status = 'revoked')::int AS revoked
       FROM documents doc ${HOLDER} WHERE true ${where} GROUP BY 1, 2 ORDER BY 1, 2`, params);
  res.json({ expiryWindowDays: days, rows });
}));

router.get('/documents/export', requirePerm('documents.export'), ah(async (req, res) => {
  const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
  const w = await filters(req);
  const { rows } = await pool.query(`${sel()} ${w.sql} ORDER BY doc.expiry_date NULLS LAST LIMIT 20000`, w.params);
  await audit({ req, action: 'data.export', module: 'documents', details: { format, count: rows.length, filters: req.query } });
  await sendExport(res, format, { filename: 'documents', title: 'Licences and passports', rows, meta: [`${rows.length} records`], columns: [
    { key: 'doc_type', header: 'Type', width: 9 }, { key: 'doc_number', header: 'Number', width: 14 }, { key: 'holder_name_km', header: 'Holder (Khmer)', width: 18 },
    { key: 'holder_name_en', header: 'Holder (English)', width: 18 }, { key: 'department_name_en', header: 'Department', width: 20 },
    { key: 'issue_date', header: 'Issued', width: 11 }, { key: 'expiry_date', header: 'Expires', width: 11 }, { key: 'validity', header: 'Status', width: 9 }] });
}));

async function holderDept(c, type, id) {
  const table = { athlete: 'athletes', coach: 'coaches', official: 'officials' }[type];
  const { rows } = await c.query(`SELECT department_id FROM ${table} WHERE id = $1`, [id]);
  if (!rows[0]) throw badRequest('Holder not found', { fields: { holder_id: 'Unknown person' } });
  return rows[0].department_id;
}

async function loadDoc(c, req, id, lock = false) {
  const { rows } = await c.query(`SELECT * FROM documents WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
  if (!rows[0]) throw notFound('Document not found');
  assertDeptAccess(req, await holderDept(c, rows[0].holder_type, rows[0].holder_id));
  return rows[0];
}

const country = () => z.union([z.literal(''), z.null(), z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Choose a country')]).optional().transform((v) => v || null);
const FIELDS = { doc_number: optStr(50), issuing_authority: optStr(200), issue_date: optDate(), expiry_date: optDate(), notes: optStr(1000),
  nationality: country(), sport_id: optId(), school_year: optDate() };
/** A passport needs its number and validity date; a licence (certificate) has no number of its own. */
function checkKind(docType, v, ctx) {
  if (docType === 'passport') {
    if (!v.doc_number) ctx.addIssue({ code: 'custom', message: 'Required', path: ['doc_number'] });
    if (!v.expiry_date) ctx.addIssue({ code: 'custom', message: 'Required', path: ['expiry_date'] });
  }
  if (v.issue_date && v.expiry_date && v.expiry_date < v.issue_date) ctx.addIssue({ code: 'custom', message: 'Expiry must be after issue date', path: ['expiry_date'] });
}
const schema = z.object({
  holder_type: z.enum(['athlete', 'coach', 'official']), holder_id: z.coerce.number().int().positive(), doc_type: z.enum(['license', 'passport']), ...FIELDS,
}).superRefine((v, ctx) => checkKind(v.doc_type, v, ctx));

// Multipart form: fields + optional "file" (PDF or image, up to 10 MB).
router.post('/documents', requirePerm('documents.create'), upload(10).single('file'), ah(async (req, res) => {
  const b = parse(schema, req.body);
  const approver = can(req.user, 'documents.approve');
  const saved = req.file ? await saveFile('documents', req.file, ['pdf', 'png', 'jpg', 'webp']) : null;
  try {
    const doc = await withTx(async (c) => {
      assertDeptAccess(req, await holderDept(c, b.holder_type, b.holder_id));
      if (b.sport_id && !(await c.query('SELECT 1 FROM sports WHERE id = $1', [b.sport_id])).rowCount) throw badRequest('Some fields are invalid', { fields: { sport_id: 'Unknown sport' } });
      const { rows } = await c.query(
        `INSERT INTO documents(holder_type, holder_id, doc_type, doc_number, issuing_authority, issue_date, expiry_date, notes,
                               file_key, file_name, file_mime, file_size, file_sha256, created_by, verification, verified_by, verified_at,
                               nationality, sport_id, school_year)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING id`,
        [b.holder_type, b.holder_id, b.doc_type, b.doc_number, b.issuing_authority, b.issue_date, b.expiry_date, b.notes,
          saved?.key ?? null, saved?.name ?? null, saved?.mime ?? null, saved?.size ?? null, saved?.sha256 ?? null, req.user.id,
          // Approvers' own entries are verified directly; everyone else's wait for review.
          approver ? 'verified' : 'requesting', approver ? req.user.id : null, approver ? new Date() : null, b.nationality, b.sport_id, b.school_year]);
      await audit({ req, action: 'document.create', module: 'documents', recordType: 'document', recordId: rows[0].id,
        details: { holder: `${b.holder_type}:${b.holder_id}`, doc_type: b.doc_type, file: Boolean(saved) } }, c);
      const w = [await getSetting('notifications.document_expiry_days'), rows[0].id];
      return (await c.query(`${sel()} WHERE doc.id = $2`, w)).rows[0];
    });
    res.status(201).json(doc);
  } catch (err) { if (saved) await removeFile(saved.key); throw err; }
}));

router.patch('/documents/:id', requirePerm('documents.edit'), upload(10).single('file'), ah(async (req, res) => {
  const id = idParam(req);
  const b = parse(z.object({ ...FIELDS, status: z.enum(['active', 'revoked']) }).partial(), req.body);
  const saved = req.file ? await saveFile('documents', req.file, ['pdf', 'png', 'jpg', 'webp']) : null;
  let oldKey = null;
  try {
    const doc = await withTx(async (c) => {
      const before = await loadDoc(c, req, id, true);
      const merged = { ...before, ...b };
      const problems = {};
      checkKind(before.doc_type, merged, { addIssue: ({ message, path }) => { problems[path[0]] = message; } });
      if (Object.keys(problems).length) throw badRequest('Some fields are invalid', { fields: problems });
      if (b.sport_id) await c.query('SELECT 1 FROM sports WHERE id = $1', [b.sport_id]).then(({ rowCount }) => { if (!rowCount) throw badRequest('Some fields are invalid', { fields: { sport_id: 'Unknown sport' } }); });
      const fields = Object.keys(b);
      const sets = fields.map((f, i) => `${f} = $${i + 2}`);
      const vals = fields.map((f) => b[f]);
      if (saved) {
        oldKey = before.file_key;
        for (const [k, v] of Object.entries({ file_key: saved.key, file_name: saved.name, file_mime: saved.mime, file_size: saved.size, file_sha256: saved.sha256 })) {
          vals.push(v); sets.push(`${k} = $${vals.length + 1}`);
        }
      }
      if (!sets.length) throw badRequest('Nothing to update');
      await c.query(`UPDATE documents SET ${sets.join(', ')} WHERE id = $1`, [id, ...vals]);
      await audit({ req, action: 'document.update', module: 'documents', recordType: 'document', recordId: id,
        details: { holder: `${before.holder_type}:${before.holder_id}`, changes: diff(before, b, fields), fileReplaced: Boolean(saved) } }, c);
      return (await c.query(`${sel()} WHERE doc.id = $2`, [await getSetting('notifications.document_expiry_days'), id])).rows[0];
    });
    if (oldKey) await removeFile(oldKey);
    res.json(doc);
  } catch (err) { if (saved) await removeFile(saved.key); throw err; }
}));

router.get('/documents/:id', requirePerm('documents.view'), ah(async (req, res) => {
  const id = idParam(req);
  await loadDoc(pool, req, id);
  res.json((await pool.query(`${sel()} WHERE doc.id = $2`, [await getSetting('notifications.document_expiry_days'), id])).rows[0]);
}));

router.post('/documents/:id/verify', requirePerm('documents.approve'), ah(async (req, res) => {
  const id = idParam(req);
  const b = parse(z.object({ verification: z.enum(['verified', 'rejected']), reason: optStr(500) }), req.body);
  if (b.verification === 'rejected' && !b.reason) throw badRequest('Give a reason for the rejection', { fields: { reason: 'Required' } });
  await withTx(async (c) => {
    const doc = await loadDoc(c, req, id, true);
    await c.query('UPDATE documents SET verification = $2, verified_by = $3, verified_at = now(), rejection_reason = $4 WHERE id = $1',
      [id, b.verification, req.user.id, b.verification === 'rejected' ? b.reason : null]);
    await audit({ req, action: `document.${b.verification === 'verified' ? 'verify' : 'reject'}`, module: 'documents', recordType: 'document', recordId: id,
      details: { holder: `${doc.holder_type}:${doc.holder_id}`, reason: b.reason } }, c);
  });
  res.json((await pool.query(`${sel()} WHERE doc.id = $2`, [await getSetting('notifications.document_expiry_days'), id])).rows[0]);
}));

router.get('/documents/:id/file', requirePerm('documents.view'), ah(async (req, res) => {
  const id = idParam(req);
  const doc = await loadDoc(pool, req, id);
  if (!doc.file_key) throw notFound('No file is attached to this document');
  await audit({ req, action: 'document.access', module: 'documents', recordType: 'document', recordId: id,
    details: { holder: `${doc.holder_type}:${doc.holder_id}`, download: req.query.download === '1' } });
  sendStored(res, { key: doc.file_key, mime: doc.file_mime, name: doc.file_name, inline: req.query.download !== '1' });
}));

// A small picture of the attached image, for lists (PDFs have none). Audited like any access to the file.
router.get('/documents/:id/preview', requirePerm('documents.view'), ah(async (req, res) => {
  const id = idParam(req);
  const doc = await loadDoc(pool, req, id);
  if (!doc.file_key || !String(doc.file_mime).startsWith('image/')) throw notFound('No picture to preview');
  const buf = await sharp(await fs.readFile(resolveKey(doc.file_key))).rotate().resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).jpeg({ quality: 80 }).toBuffer();
  await audit({ req, action: 'document.access', module: 'documents', recordType: 'document', recordId: id, details: { holder: `${doc.holder_type}:${doc.holder_id}`, preview: true } });
  res.setHeader('Content-Type', 'image/jpeg'); res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buf);
}));

router.delete('/documents/:id', requirePerm('documents.delete'), ah(async (req, res) => {
  const id = idParam(req);
  const key = await withTx(async (c) => {
    const doc = await loadDoc(c, req, id, true);
    await c.query('DELETE FROM documents WHERE id = $1', [id]);
    await audit({ req, action: 'document.delete', module: 'documents', recordType: 'document', recordId: id,
      details: { holder: `${doc.holder_type}:${doc.holder_id}`, doc_type: doc.doc_type, doc_number: doc.doc_number } }, c);
    return doc.file_key;
  });
  await removeFile(key);
  res.status(204).end();
}));

export default router;
