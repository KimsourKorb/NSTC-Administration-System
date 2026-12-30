// Athletes, coaches and officials (presidents, technical officers, inspectors, managers) share one implementation;
// each kind declares its own fields.
// Flexible per-sport data lives in the `attributes` jsonb column.
import { Router } from 'express';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, notFound } from '../lib/errors.js';
import { parse, z, str, optStr, optEmail, phone, optDate, optId, idParam, id as idSchema, listQuery, Where, page } from '../lib/validate.js';
import { requirePerm, deptScope, assertDeptAccess, can } from '../middleware/auth.js';
import { audit, diff } from '../lib/audit.js';
import { sendExport } from '../lib/export.js';
import { upload, saveFile, sendStored, removeFile, resolveKey } from '../lib/storage.js';
import { photoQuery, sendPhoto } from '../lib/photos.js';
import { resolveNames } from '../lib/names.js';
import { profileSchema, sealProfile, openProfile } from '../lib/profile.js';
import { ageAlert } from '../lib/officialLists.js';
import { notifyPermissionHolders } from '../lib/notify.js';
import { joinLevelTeam } from '../lib/teamAuto.js';
import { addPersonRecords, deletePersonRecords } from './personRecords.js';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'node:fs/promises';

// Media pictures: up to 20 images of 15 MB each per request.
const mediaUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 20, fields: 30 } }).array('files', 20);
// Up to 10 attachments of 10 MB each per request.
const multiUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 10, fields: 10 } }).array('files', 10);

const attributes = z.record(z.string().max(60), z.union([z.string().max(500), z.number(), z.boolean(), z.null()]))
  .refine((o) => Object.keys(o).length <= 50, 'At most 50 custom fields').default({});

/** Fields every kind shares: names (full or last/given), nationality. */
const NAME_FIELDS = {
  full_name_km: optStr(150), full_name_en: optStr(150),
  last_name_km: optStr(80), given_name_km: optStr(80), last_name_en: optStr(80), given_name_en: optStr(80),
  nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Choose a country').optional(),
};
export const OFFICIAL_ROLES = ['president', 'technical_officer', 'inspector', 'manager'];
/** Presidents and technical officers have their own registration form, with a job title per role. */
export const FEDERATION_ROLES = ['president', 'technical_officer'];
export const JOB_TITLES = {
  president: ['federation_president', 'vice_president', 'secretary_general'],
  technical_officer: ['international_referee', 'national_referee', 'judge', 'technical_delegate'],
};
const experiences = z.array(z.object({
  title: str(200), organizer: optStr(200), location: optStr(200), start_date: optDate(), end_date: optDate(), notes: optStr(500),
})).max(50, 'At most 50 entries');

const KINDS = {
  athlete: {
    table: 'athletes', path: 'athletes', module: 'athletes', codeCol: 'athlete_code',
    fields: {
      athlete_code: z.union([z.literal(''), z.null(), z.string().trim().max(30).regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, dash')]).optional().transform((v) => v || null),
      ...NAME_FIELDS, gender: z.enum(['male', 'female']),
      date_of_birth: optDate(), national_id: optStr(30), phone: phone(), address: optStr(500),
      department_id: optId(), sport_id: optId(), coach_id: optId(), joined_on: optDate(), attributes,
      profile: profileSchema.optional(), // details for the contract and the individual record
      // ឈុតធំ (senior / national team) or ថ្នាល (development squad)
      level: z.union([z.literal(''), z.null(), z.enum(['senior', 'development'])]).optional().transform((v) => v || null),
    },
    extraSelect: `, x.national_id, x.address, x.coach_id, x.level, x.profile, c.full_name_en AS coach_name_en, c.full_name_km AS coach_name_km`,
    extraJoin: 'LEFT JOIN coaches c ON c.id = x.coach_id',
    exportCols: [{ key: 'athlete_code', header: 'Code', width: 10 }, { key: 'coach_name_en', header: 'Coach', width: 18 }],
    title: 'Athletes',
  },
  coach: {
    table: 'coaches', path: 'coaches', module: 'coaches', codeCol: 'coach_code',
    fields: {
      coach_code: z.union([z.literal(''), z.null(), z.string().trim().max(30).regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, dash')]).optional().transform((v) => v || null),
      ...NAME_FIELDS, gender: z.enum(['male', 'female']),
      date_of_birth: optDate(), phone: phone(), email: optEmail(), department_id: optId(), sport_id: optId(),
      is_intern: z.boolean().default(false), qualification: optStr(300), joined_on: optDate(), attributes,
      profile: profileSchema.optional(),
      // The team the coach works with: ជម្រើសជាតិ (senior / national team) or ថ្នាល (development squad).
      level: z.union([z.literal(''), z.null(), z.enum(['senior', 'development'])]).optional().transform((v) => v || null),
    },
    extraSelect: `, x.email, x.is_intern, x.qualification, x.profile, x.level,
      (SELECT count(*)::int FROM athletes a WHERE a.coach_id = x.id AND a.status <> 'archived') AS athlete_count`,
    extraJoin: '',
    exportCols: [{ key: 'coach_code', header: 'Code', width: 10 }, { key: 'is_intern', header: 'Intern', width: 8 }, { key: 'qualification', header: 'Qualification', width: 20 }],
    title: 'Coaches',
  },
  official: {
    table: 'officials', path: 'officials', module: 'officials', codeCol: 'official_code',
    fields: {
      official_code: z.union([z.literal(''), z.null(), z.string().trim().max(30).regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, dash')]).optional().transform((v) => v || null),
      role: z.enum(OFFICIAL_ROLES, { message: 'Choose a role' }),
      ...NAME_FIELDS, gender: z.enum(['male', 'female']),
      date_of_birth: optDate(), phone: phone(), email: optEmail(), department_id: optId(), sport_id: optId(),
      qualification: optStr(300), joined_on: optDate(), attributes,
      job_title: z.union([z.null(), z.enum([...JOB_TITLES.president, ...JOB_TITLES.technical_officer])]).optional(),
      place_of_birth: optStr(200), current_job: optStr(200), address: optStr(500), statement: optStr(4000),
      course_experiences: experiences.optional(), competition_experiences: experiences.optional(),
      profile: profileSchema.optional(),
    },
    extraSelect: `, x.role, x.email, x.qualification, x.profile, x.job_title, x.place_of_birth, x.current_job, x.address, x.statement,
      x.course_experiences, x.competition_experiences,
      (SELECT count(*)::int FROM official_attachments oa WHERE oa.official_id = x.id) AS attachment_count`,
    extraJoin: '',
    exportCols: [{ key: 'official_code', header: 'Code', width: 10 }, { key: 'role', header: 'Role', width: 10 }, { key: 'job_title', header: 'Job title', width: 14 },
      { key: 'phone', header: 'Phone', width: 12 }, { key: 'address', header: 'Address', width: 22 }],
    title: 'Presidents, technical officers, inspectors and managers',
  },
};

export const KIND_TABLES = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.table]));
export const KIND_MODULES = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.module]));

/** JSON with sorted keys: the database returns jsonb keys in its own order, so compare values, not key order. */
const canon = (v) => JSON.stringify(v, (k, val) => (val && typeof val === 'object' && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([x], [y]) => (x < y ? -1 : 1))) : val));

/** These tables have no SQL array columns: JS arrays are JSON (jsonb), which the driver would otherwise send as SQL arrays. */
const dbValue = (v) => (Array.isArray(v) ? JSON.stringify(v) : v);

function checkJobTitle(role, jobTitle, errors) {
  if (FEDERATION_ROLES.includes(role)) {
    if (jobTitle && !JOB_TITLES[role].includes(jobTitle)) errors.job_title = 'This job title does not belong to the role';
  } else if (jobTitle) errors.job_title = 'Only presidents and technical officers have a job title';
}

export function peopleRouter(kindName) {
  const K = KINDS[kindName];
  const router = Router();
  const base = `/${K.path}`;
  const P = (a) => `${K.module}.${a}`;
  /** A record as sent to the browser: the bank account only for people who may edit it. */
  const present = (req, rec) => (rec && rec.profile ? { ...rec, profile: openProfile(rec.profile, can(req.user, P('edit'))) } : rec);

  const SELECT = `
    SELECT x.id, x.${K.codeCol}, x.full_name_km, x.full_name_en, x.last_name_km, x.given_name_km, x.last_name_en, x.given_name_en, x.nationality,
           x.gender, x.date_of_birth,
           date_part('year', age(x.date_of_birth))::int AS age, x.phone, x.department_id, d.name_km AS department_name_km, d.name_en AS department_name_en,
           x.sport_id, s.name_km AS sport_name_km, s.name_en AS sport_name_en, x.joined_on, x.status, x.attributes,
           (x.photo_key IS NOT NULL) AS has_photo, x.archived_at, x.created_at, x.updated_at ${K.extraSelect}
      FROM ${K.table} x LEFT JOIN departments d ON d.id = x.department_id LEFT JOIN sports s ON s.id = x.sport_id ${K.extraJoin}`;

  const SORTABLE = { id: 'x.id', name: 'x.full_name_en', code: `x.${K.codeCol}`, joined_on: 'x.joined_on', age: 'x.date_of_birth', department: 'd.name_en', sport: 's.name_en', status: 'x.status', created_at: 'x.created_at' };

  function filters(req) {
    const f = parse(z.object({
      gender: z.enum(['male', 'female']).optional(), department_id: optId(), sport_id: optId(),
      status: z.enum(['pending', 'active', 'inactive', 'archived', 'all']).optional(),
      age_min: z.coerce.number().int().min(0).max(120).optional(), age_max: z.coerce.number().int().min(0).max(120).optional(),
      is_intern: z.enum(['true', 'false']).optional(), coach_id: optId(),
      level: z.enum(['senior', 'development']).optional(), role: z.enum(OFFICIAL_ROLES).optional(),
      joined_from: optDate(), joined_to: optDate(),
      id: z.coerce.number().int().positive().optional(), name: z.string().trim().max(100).optional(), phone: z.string().trim().max(30).optional(),
      job_title: z.string().trim().max(40).optional(), organization: z.string().trim().max(100).optional(), address: z.string().trim().max(100).optional(),
    }), req.query);
    const w = new Where();
    const scope = deptScope(req);
    if (scope !== null) w.add('x.department_id = ?', scope);
    if (f.gender) w.add('x.gender = ?', f.gender);
    if (f.department_id) w.add('x.department_id = ?', f.department_id);
    if (f.sport_id) w.add('x.sport_id = ?', f.sport_id);
    if (!f.status) w.add("x.status <> 'archived'"); else if (f.status !== 'all') w.add('x.status = ?', f.status);
    if (f.age_min != null) w.add("x.date_of_birth <= CURRENT_DATE - make_interval(years => ?)", f.age_min);
    if (f.age_max != null) w.add("x.date_of_birth > CURRENT_DATE - make_interval(years => ?)", f.age_max + 1);
    if (f.is_intern && K.table === 'coaches') w.add('x.is_intern = ?', f.is_intern === 'true');
    if (f.coach_id && K.table === 'athletes') w.add('x.coach_id = ?', f.coach_id);
    if (f.level && K.table !== 'officials') w.add('x.level = ?', f.level);
    if (f.role && K.table === 'officials') w.add('x.role = ?', f.role);
    if (f.joined_from) w.add('x.joined_on >= ?', f.joined_from);
    if (f.joined_to) w.add('x.joined_on <= ?', f.joined_to);
    // Column filters of the original list pages.
    if (f.id) w.add('x.id = ?', f.id);
    if (f.name) { const p = w.param(`%${f.name}%`); w.parts.push(`(x.full_name_km ILIKE ${p} OR x.full_name_en ILIKE ${p})`); }
    if (f.phone) w.add('x.phone ILIKE ?', `%${f.phone}%`);
    if (f.organization) { const p = w.param(`%${f.organization}%`); w.parts.push(`(d.name_km ILIKE ${p} OR d.name_en ILIKE ${p})`); }
    if (f.job_title && K.table === 'officials') w.add('x.job_title = ?', f.job_title);
    if (f.address && K.table !== 'coaches') w.add('x.address ILIKE ?', `%${f.address}%`);
    const q = String(req.query.q || '').trim();
    if (q) { const p = w.param(`%${q}%`); w.parts.push(`(x.full_name_en ILIKE ${p} OR x.full_name_km ILIKE ${p} OR x.${K.codeCol}::text ILIKE ${p} OR x.phone ILIKE ${p})`); }
    return w;
  }

  router.get(base, requirePerm(P('view')), ah(async (req, res) => {
    const q = listQuery(req.query, SORTABLE, 'name');
    const w = filters(req);
    const [{ rows }, { rows: [{ count }] }] = await Promise.all([
      pool.query(`${SELECT} ${w.sql} ORDER BY ${q.orderBy}, x.id LIMIT ${q.pageSize} OFFSET ${q.offset}`, w.params),
      pool.query(`SELECT count(*)::int FROM ${K.table} x LEFT JOIN departments d ON d.id = x.department_id LEFT JOIN sports s ON s.id = x.sport_id ${w.sql}`, w.params),
    ]);
    // Lists do not carry the profile (ID numbers, family details); it is returned with the single record only.
    res.json(page(rows.map(({ profile, ...r }) => r), count, q));
  }));

  router.get(`${base}/options`, requirePerm(P('view')), ah(async (req, res) => {
    const w = new Where().add("x.status = 'active'");
    const scope = deptScope(req);
    if (scope !== null) w.add('x.department_id = ?', scope);
    const { rows } = await pool.query(`SELECT x.id, x.full_name_km, x.full_name_en, x.department_id FROM ${K.table} x ${w.sql} ORDER BY x.full_name_en LIMIT 2000`, w.params);
    res.json(rows);
  }));

  router.get(`${base}/export`, requirePerm(P('export')), ah(async (req, res) => {
    const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
    const w = filters(req);
    const { rows } = await pool.query(`${SELECT} ${w.sql} ORDER BY x.full_name_en LIMIT 20000`, w.params);
    await audit({ req, action: 'data.export', module: K.module, details: { format, count: rows.length, filters: req.query } });
    await sendExport(res, format, { filename: `${K.path}-${new Date().toISOString().slice(0, 10)}`, title: K.title, rows, meta: [`${rows.length} records`],
      columns: [...K.exportCols.slice(0, 1), { key: 'full_name_km', header: 'Name (Khmer)', width: 20 }, { key: 'full_name_en', header: 'Name (English)', width: 20 },
        { key: 'gender', header: 'Gender', width: 8 }, { key: 'date_of_birth', header: 'Date of birth', width: 12 }, { key: 'department_name_en', header: 'Department', width: 22 },
        { key: 'sport_name_en', header: 'Sport', width: 14 }, ...K.exportCols.slice(1), { key: 'joined_on', header: 'Joined', width: 11 }, { key: 'status', header: 'Status', width: 9 }] });
  }));

  async function load(client, req, id, lock = false) {
    const { rows } = await client.query(`SELECT * FROM ${K.table} WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
    if (!rows[0]) throw notFound();
    assertDeptAccess(req, rows[0].department_id);
    return rows[0];
  }

  router.get(`${base}/:id`, requirePerm(P('view')), ah(async (req, res) => {
    const id = idParam(req);
    const { rows } = await pool.query(`${SELECT} WHERE x.id = $1`, [id]);
    if (!rows[0]) throw notFound();
    assertDeptAccess(req, rows[0].department_id);
    const docs = can(req.user, 'documents.view')
      ? (await pool.query(`SELECT id, doc_type, doc_number, issue_date, expiry_date, status, verification, (file_key IS NOT NULL) AS has_file
                             FROM documents WHERE holder_type = $1 AND holder_id = $2 ORDER BY doc_type, expiry_date DESC NULLS LAST`, [kindName, id])).rows
      : undefined;
    res.json({ ...present(req, rows[0]), documents: docs });
  }));

  router.get(`${base}/:id/history`, requirePerm(P('view')), ah(async (req, res) => {
    const id = idParam(req);
    await load(pool, req, id);
    const { rows } = await pool.query(
      `SELECT id, occurred_at, username, action, outcome, details FROM audit_logs
        WHERE (record_type = $1 AND record_id = $2) OR (record_type IN ('document', 'medal') AND details->>'holder' = $3)
        ORDER BY occurred_at DESC LIMIT 200`, [kindName, String(id), `${kindName}:${id}`]);
    res.json(rows);
  }));

  async function checkRefs(c, b) {
    if (b.department_id) {
      const { rows } = await c.query('SELECT status FROM departments WHERE id = $1', [b.department_id]);
      if (!rows[0]) throw badRequest('Unknown department', { fields: { department_id: 'Unknown department' } });
    }
    if (b.sport_id && !(await c.query('SELECT 1 FROM sports WHERE id = $1', [b.sport_id])).rowCount) throw badRequest('Unknown sport', { fields: { sport_id: 'Unknown sport' } });
    if (b.coach_id && !(await c.query('SELECT 1 FROM coaches WHERE id = $1', [b.coach_id])).rowCount) throw badRequest('Unknown coach', { fields: { coach_id: 'Unknown coach' } });
    if (b.date_of_birth && new Date(b.date_of_birth) > new Date()) throw badRequest('Date of birth is in the future', { fields: { date_of_birth: 'Must be in the past' } });
  }

  const createSchema = z.object({ ...K.fields, status: z.enum(['pending', 'active']).optional() });

  router.post(base, requirePerm(P('create')), ah(async (req, res) => {
    const b = parse(createSchema, req.body);
    const federation = K.table === 'officials' && FEDERATION_ROLES.includes(b.role);
    // The president / technical officer form asks for the Khmer name only; the English name falls back to it.
    if (federation && b.full_name_km && !b.full_name_en && !('last_name_km' in req.body)) { b.full_name_en = b.full_name_km; req.body.full_name_en = b.full_name_km; }
    resolveNames(b, req.body);
    const missing = {};
    if (federation) {
      // Required by the president / technical officer form: organization, job title, phone.
      if (!b.department_id && deptScope(req) === null) missing.department_id = 'Choose an organization';
      if (!b.phone) missing.phone = 'Required';
      if (!b.job_title) missing.job_title = 'Choose a job title';
    } else if (!b.date_of_birth) missing.date_of_birth = 'Required'; // Create Person form
    if (K.table === 'athletes' && !b.level) missing.level = 'Choose the athlete type';
    if (K.table === 'officials') checkJobTitle(b.role, b.job_title ?? null, missing);
    if (Object.keys(missing).length) throw badRequest('Some fields are invalid', { fields: missing });
    if (!b.nationality) delete b.nationality;
    const scope = deptScope(req);
    if (scope !== null) { b.department_id = b.department_id ?? scope; assertDeptAccess(req, b.department_id); }
    // Records entered without approval rights start as pending.
    b.status = can(req.user, P('approve')) ? (b.status || 'active') : 'pending';
    if (!b.joined_on) delete b.joined_on;
    if (b.profile) b.profile = sealProfile(b.profile);
    const rec = await withTx(async (c) => {
      await checkRefs(c, b);
      const cols = Object.keys(b);
      const { rows } = await c.query(
        `INSERT INTO ${K.table}(${cols.join(', ')}, created_by) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}) RETURNING id`,
        [...cols.map((k) => dbValue(b[k])), req.user.id]);
      await audit({ req, action: `${kindName}.create`, module: K.module, recordType: kindName, recordId: rows[0].id,
        details: { name: b.full_name_en, department_id: b.department_id, status: b.status } }, c);
      // The athlete joins the team of their level (senior → national, development → development).
      if (K.table === 'athletes') await autoTeam(c, req, { ...b, id: rows[0].id }, null);
      return (await c.query(`${SELECT} WHERE x.id = $1`, [rows[0].id])).rows[0];
    });
    res.status(201).json(present(req, rec));
  }));

  router.patch(`${base}/:id`, requirePerm(P('edit')), ah(async (req, res) => {
    const id = idParam(req);
    const b = parse(z.object(K.fields).partial(), req.body);
    if ('department_id' in b) assertDeptAccess(req, b.department_id ?? -2);
    const rec = await withTx(async (c) => {
      const before = await load(c, req, id, true);
      if (before.status === 'archived') throw badRequest('Restore this record before editing it');
      resolveNames(b, req.body, before);
      if (b.profile) b.profile = sealProfile(b.profile, before.profile);
      if ('date_of_birth' in req.body && !b.date_of_birth) throw badRequest('Some fields are invalid', { fields: { date_of_birth: 'Required' } });
      if (K.table === 'athletes' && 'level' in req.body && !b.level) throw badRequest('Some fields are invalid', { fields: { level: 'Choose the athlete type' } });
      if (K.table === 'officials' && ('role' in b || 'job_title' in b)) {
        const role = b.role ?? before.role;
        // Moving between the two forms is not allowed: a president stays on the president form, and so on.
        if (FEDERATION_ROLES.includes(role) !== FEDERATION_ROLES.includes(before.role)) throw badRequest('This person is registered on another form', { fields: { role: 'Cannot change' } });
        const errs = {};
        checkJobTitle(role, 'job_title' in b ? b.job_title : before.job_title, errs);
        if (Object.keys(errs).length) throw badRequest('Some fields are invalid', { fields: errs });
      }
      const fields = Object.keys(b).filter((k) => !(k === 'joined_on' && !b[k]) && !(k === 'nationality' && !b[k]));
      if (!fields.length) throw badRequest('Nothing to update');
      await checkRefs(c, b);
      await c.query(`UPDATE ${K.table} SET ${fields.map((f, i) => `${f} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...fields.map((f) => dbValue(b[f]))]);
      const changes = diff(before, b, fields);
      // The profile holds ID numbers and family details: the audit trail records which parts changed, not their values.
      if (changes.profile) {
        const [from, to] = [changes.profile.from || {}, changes.profile.to || {}];
        changes.profile = { changed: [...new Set([...Object.keys(from), ...Object.keys(to)])].filter((k) => canon(from[k]) !== canon(to[k])) };
      }
      await audit({ req, action: `${kindName}.update`, module: K.module, recordType: kindName, recordId: id, details: { changes } }, c);
      // A new level moves the athlete to that level's team.
      if (K.table === 'athletes' && b.level && b.level !== before.level) await autoTeam(c, req, { ...before, ...b, id }, before.level);
      return (await c.query(`${SELECT} WHERE x.id = $1`, [id])).rows[0];
    });
    res.json(present(req, rec));
  }));

  const transition = (path, perm, from, to, action) => router.post(`${base}/:id/${path}`, requirePerm(P(perm)), ah(async (req, res) => {
    const id = idParam(req);
    const { reason } = parse(z.object({ reason: optStr(300) }), req.body || {});
    const rec = await withTx(async (c) => {
      const before = await load(c, req, id, true);
      if (!from.includes(before.status)) throw badRequest(`Cannot ${path} a record that is ${before.status}`);
      await c.query(`UPDATE ${K.table} SET status = $2, archived_at = CASE WHEN $2 = 'archived' THEN now() ELSE NULL END WHERE id = $1`, [id, to]);
      await audit({ req, action: `${kindName}.${action}`, module: K.module, recordType: kindName, recordId: id, details: { from: before.status, to, reason } }, c);
      return (await c.query(`${SELECT} WHERE x.id = $1`, [id])).rows[0];
    });
    res.json(present(req, rec));
  }));
  transition('approve', 'approve', ['pending'], 'active', 'approve');
  transition('archive', 'edit', ['pending', 'active', 'inactive'], 'archived', 'archive');
  transition('restore', 'edit', ['archived'], 'active', 'restore');
  transition('deactivate', 'edit', ['active'], 'inactive', 'deactivate');
  transition('activate', 'approve', ['inactive'], 'active', 'activate');

  router.delete(`${base}/:id`, requirePerm(P('delete')), ah(async (req, res) => {
    const id = idParam(req);
    const files = await withTx(async (c) => {
      const before = await load(c, req, id, true);
      if (before.status !== 'archived') throw badRequest('Archive the record before deleting it permanently');
      const { rows: docs } = await c.query('DELETE FROM documents WHERE holder_type = $1 AND holder_id = $2 RETURNING file_key', [kindName, id]);
      await c.query('DELETE FROM medals WHERE person_type = $1 AND person_id = $2', [kindName, id]);
      await c.query('DELETE FROM event_people WHERE person_type = $1 AND person_id = $2', [kindName, id]);
      await c.query('DELETE FROM programme_people WHERE person_type = $1 AND person_id = $2', [kindName, id]);
      // Their bank book scan goes with them (the file is removed after the transaction, with the documents').
      docs.push(...(await c.query('DELETE FROM bank_proofs WHERE person_type = $1 AND person_id = $2 RETURNING file_key', [kindName, id])).rows);
      const attachments = K.table === 'officials'
        ? (await c.query('DELETE FROM official_attachments WHERE official_id = $1 RETURNING file_key', [id])).rows.map((r) => r.file_key) : [];
      docs.push(...attachments.map((file_key) => ({ file_key })));
      const { rows: media } = await c.query('DELETE FROM person_media WHERE person_type = $1 AND person_id = $2 RETURNING file_key, thumb_key', [kindName, id]);
      docs.push(...media.flatMap((m) => [{ file_key: m.file_key }, { file_key: m.thumb_key }]));
      docs.push(...(await deletePersonRecords(c, kindName, id)).map((file_key) => ({ file_key })));
      await c.query(`DELETE FROM ${K.table} WHERE id = $1`, [id]);
      await audit({ req, action: `${kindName}.delete`, module: K.module, recordType: kindName, recordId: id,
        details: { name: before.full_name_en, documentsRemoved: docs.length } }, c);
      return [before.photo_key, ...docs.map((d) => d.file_key)];
    });
    await Promise.all(files.map(removeFile));
    res.status(204).end();
  }));

  /* ---- medals: recorded by staff, accepted or rejected by approvers ---- */

  const MEDAL_SELECT = `SELECT m.id, m.medal, m.competition, m.event_id, e.title AS event_title, m.year, m.notes, m.status,
      m.reviewed_at, ru.full_name_en AS reviewed_by_name, m.created_at FROM medals m
      LEFT JOIN events e ON e.id = m.event_id LEFT JOIN users ru ON ru.id = m.reviewed_by`;

  router.get(`${base}/:id/medals`, requirePerm(P('view')), ah(async (req, res) => {
    const id = idParam(req);
    await load(pool, req, id);
    const { rows } = await pool.query(`${MEDAL_SELECT} WHERE m.person_type = $1 AND m.person_id = $2 ORDER BY m.year DESC, m.id DESC`, [kindName, id]);
    res.json(rows);
  }));

  router.post(`${base}/:id/medals`, requirePerm(P('edit')), ah(async (req, res) => {
    const id = idParam(req);
    const b = parse(z.object({
      medal: z.enum(['gold', 'silver', 'bronze']), competition: str(200), event_id: optId(),
      year: z.coerce.number().int().min(1950).max(2100), notes: optStr(1000),
    }), req.body);
    const row = await withTx(async (c) => {
      await load(c, req, id, true);
      // Approvers' own entries are accepted directly; others wait for review.
      const status = can(req.user, P('approve')) ? 'accepted' : 'requesting';
      const { rows } = await c.query(
        `INSERT INTO medals(person_type, person_id, medal, competition, event_id, year, notes, status, reviewed_by, reviewed_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [kindName, id, b.medal, b.competition, b.event_id, b.year, b.notes, status, status === 'accepted' ? req.user.id : null, status === 'accepted' ? new Date() : null, req.user.id]);
      await audit({ req, action: 'medal.create', module: K.module, recordType: 'medal', recordId: rows[0].id,
        details: { holder: `${kindName}:${id}`, medal: b.medal, competition: b.competition, year: b.year, status } }, c);
      return (await c.query(`${MEDAL_SELECT} WHERE m.id = $1`, [rows[0].id])).rows[0];
    });
    res.status(201).json(row);
  }));

  router.post(`${base}/:id/medals/:medalId/review`, requirePerm(P('approve')), ah(async (req, res) => {
    const id = idParam(req);
    const medalId = parse(z.object({ medalId: z.coerce.number().int().positive() }), req.params).medalId;
    const { status } = parse(z.object({ status: z.enum(['accepted', 'rejected']) }), req.body);
    const row = await withTx(async (c) => {
      await load(c, req, id);
      const { rowCount } = await c.query('UPDATE medals SET status = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1 AND person_type = $2 AND person_id = $5',
        [medalId, kindName, status, req.user.id, id]);
      if (!rowCount) throw notFound('Medal not found');
      await audit({ req, action: `medal.${status === 'accepted' ? 'accept' : 'reject'}`, module: K.module, recordType: 'medal', recordId: medalId, details: { holder: `${kindName}:${id}` } }, c);
      return (await c.query(`${MEDAL_SELECT} WHERE m.id = $1`, [medalId])).rows[0];
    });
    res.json(row);
  }));

  router.delete(`${base}/:id/medals/:medalId`, requirePerm(P('edit')), ah(async (req, res) => {
    const id = idParam(req);
    const medalId = parse(z.object({ medalId: z.coerce.number().int().positive() }), req.params).medalId;
    await withTx(async (c) => {
      await load(c, req, id);
      const { rows: [m] } = await c.query('SELECT status FROM medals WHERE id = $1 AND person_type = $2 AND person_id = $3', [medalId, kindName, id]);
      if (!m) throw notFound('Medal not found');
      if (m.status === 'accepted' && !can(req.user, P('approve'))) throw badRequest('Accepted medals can only be removed by an approver');
      await c.query('DELETE FROM medals WHERE id = $1', [medalId]);
      await audit({ req, action: 'medal.delete', module: K.module, recordType: 'medal', recordId: medalId, details: { holder: `${kindName}:${id}` } }, c);
    });
    res.status(204).end();
  }));

  /* ---- event participation ---- */

  router.get(`${base}/:id/events`, requirePerm(P('view')), ah(async (req, res) => {
    const id = idParam(req);
    await load(pool, req, id);
    const { rows } = await pool.query(
      `SELECT e.id, e.title, e.category, e.start_at, e.end_at, e.location FROM event_people ep JOIN events e ON e.id = ep.event_id
        WHERE ep.person_type = $1 AND ep.person_id = $2 ORDER BY e.start_at DESC`, [kindName, id]);
    res.json(rows);
  }));

  router.post(`${base}/:id/events`, requirePerm(P('edit')), ah(async (req, res) => {
    const id = idParam(req);
    const { event_id } = parse(z.object({ event_id: z.coerce.number().int().positive() }), req.body);
    await withTx(async (c) => {
      await load(c, req, id);
      if (!(await c.query('SELECT 1 FROM events WHERE id = $1', [event_id])).rowCount) throw badRequest('Unknown event', { fields: { event_id: 'Unknown event' } });
      await c.query('INSERT INTO event_people(event_id, person_type, person_id, added_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [event_id, kindName, id, req.user.id]);
      await audit({ req, action: `${kindName}.event_add`, module: K.module, recordType: kindName, recordId: id, details: { event_id } }, c);
    });
    res.status(201).json({ ok: true });
  }));

  router.delete(`${base}/:id/events/:eventId`, requirePerm(P('edit')), ah(async (req, res) => {
    const id = idParam(req);
    const eventId = parse(z.object({ eventId: z.coerce.number().int().positive() }), req.params).eventId;
    await withTx(async (c) => {
      await load(c, req, id);
      await c.query('DELETE FROM event_people WHERE event_id = $1 AND person_type = $2 AND person_id = $3', [eventId, kindName, id]);
      await audit({ req, action: `${kindName}.event_remove`, module: K.module, recordType: kindName, recordId: id, details: { event_id: eventId } }, c);
    });
    res.status(204).end();
  }));

  /* ---- team programmes (ក្រុមកីឡាជម្រើសជាតិ (2026) …) ---- */

  router.get(`${base}/:id/teams`, requirePerm(P('view')), ah(async (req, res) => {
    const id = idParam(req);
    await load(pool, req, id);
    const { rows } = await pool.query(
      `SELECT t.id, t.team, t.season, pp.added_at FROM programme_people pp JOIN team_programmes t ON t.id = pp.programme_id
        WHERE pp.person_type = $1 AND pp.person_id = $2 ORDER BY t.season DESC, t.id`, [kindName, id]);
    res.json(rows);
  }));

  router.post(`${base}/:id/teams`, requirePerm(P('edit')), ah(async (req, res) => {
    const id = idParam(req);
    const { programme_id } = parse(z.object({ programme_id: z.coerce.number().int().positive() }), req.body);
    await withTx(async (c) => {
      const before = await load(c, req, id);
      if (before.status === 'archived') throw badRequest('Restore this record before adding it to a team');
      const { rows: [t] } = await c.query('SELECT team, season FROM team_programmes WHERE id = $1', [programme_id]);
      if (!t) throw badRequest('Unknown team', { fields: { programme_id: 'Unknown team' } });
      const { rowCount } = await c.query('INSERT INTO programme_people(programme_id, person_type, person_id, added_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
        [programme_id, kindName, id, req.user.id]);
      if (!rowCount) return; // already on this team (athletes join their level's team automatically)
      await audit({ req, action: `${kindName}.team_add`, module: K.module, recordType: kindName, recordId: id, details: { programme_id, ...t } }, c);
      if (kindName === 'athlete' && t.team === 'development') await developmentAgeCheck(c, { ...before, id }, t.season);
    });
    res.status(201).json({ ok: true });
  }));

  router.delete(`${base}/:id/teams/:programmeId`, requirePerm(P('edit')), ah(async (req, res) => {
    const id = idParam(req);
    const { programmeId } = parse(z.object({ programmeId: z.coerce.number().int().positive() }), req.params);
    await withTx(async (c) => {
      await load(c, req, id);
      const { rowCount } = await c.query('DELETE FROM programme_people WHERE programme_id = $1 AND person_type = $2 AND person_id = $3', [programmeId, kindName, id]);
      if (!rowCount) throw notFound('Not on this team');
      await audit({ req, action: `${kindName}.team_remove`, module: K.module, recordType: kindName, recordId: id, details: { programme_id: programmeId } }, c);
    });
    res.status(204).end();
  }));

  /* ---- attachments (presidents and technical officers) ---- */

  if (K.table === 'officials') {
    const ATT = 'SELECT id, file_name, file_mime, file_size, created_at FROM official_attachments';
    router.get(`${base}/:id/attachments`, requirePerm(P('view')), ah(async (req, res) => {
      const id = idParam(req);
      await load(pool, req, id);
      res.json((await pool.query(`${ATT} WHERE official_id = $1 ORDER BY id`, [id])).rows);
    }));

    router.post(`${base}/:id/attachments`, requirePerm(P('edit')), multiUpload, ah(async (req, res) => {
      const id = idParam(req);
      if (!req.files?.length) throw badRequest('Choose at least one file');
      const saved = [];
      try {
        for (const f of req.files) saved.push(await saveFile('attachments', f, ['pdf', 'png', 'jpg', 'webp']));
        await withTx(async (c) => {
          await load(c, req, id, true);
          for (const f of saved) {
            await c.query(`INSERT INTO official_attachments(official_id, file_key, file_name, file_mime, file_size, file_sha256, uploaded_by)
                           VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, f.key, f.name, f.mime, f.size, f.sha256, req.user.id]);
          }
          await audit({ req, action: 'official.attachments_add', module: K.module, recordType: kindName, recordId: id, details: { files: saved.map((f) => f.name) } }, c);
        });
      } catch (err) { await Promise.all(saved.map((f) => removeFile(f.key))); throw err; }
      res.status(201).json((await pool.query(`${ATT} WHERE official_id = $1 ORDER BY id`, [id])).rows);
    }));

    router.get(`${base}/:id/attachments/:attId/file`, requirePerm(P('view')), ah(async (req, res) => {
      const id = idParam(req);
      const attId = parse(z.object({ attId: z.coerce.number().int().positive() }), req.params).attId;
      await load(pool, req, id);
      const { rows: [a] } = await pool.query('SELECT * FROM official_attachments WHERE id = $1 AND official_id = $2', [attId, id]);
      if (!a) throw notFound('Attachment not found');
      await audit({ req, action: 'official.attachment_access', module: K.module, recordType: kindName, recordId: id, details: { attachment: attId } });
      sendStored(res, { key: a.file_key, mime: a.file_mime, name: a.file_name, inline: req.query.download !== '1' });
    }));

    router.delete(`${base}/:id/attachments/:attId`, requirePerm(P('edit')), ah(async (req, res) => {
      const id = idParam(req);
      const attId = parse(z.object({ attId: z.coerce.number().int().positive() }), req.params).attId;
      const key = await withTx(async (c) => {
        await load(c, req, id, true);
        const { rows: [a] } = await c.query('DELETE FROM official_attachments WHERE id = $1 AND official_id = $2 RETURNING file_key, file_name', [attId, id]);
        if (!a) throw notFound('Attachment not found');
        await audit({ req, action: 'official.attachment_delete', module: K.module, recordType: kindName, recordId: id, details: { file: a.file_name } }, c);
        return a.file_key;
      });
      await removeFile(key);
      res.status(204).end();
    }));
  }

  router.post(`${base}/:id/photo`, requirePerm(P('edit')), upload(3).single('photo'), ah(async (req, res) => {
    const id = idParam(req);
    const saved = await saveFile('photos', req.file, ['png', 'jpg', 'webp']);
    let old;
    await withTx(async (c) => {
      const before = await load(c, req, id, true);
      old = before.photo_key;
      await c.query(`UPDATE ${K.table} SET photo_key = $2 WHERE id = $1`, [id, saved.key]);
      await audit({ req, action: `${kindName}.photo_update`, module: K.module, recordType: kindName, recordId: id }, c);
    }).catch(async (err) => { await removeFile(saved.key); throw err; });
    await removeFile(old);
    res.json({ ok: true });
  }));

  addPersonRecords(router, { base, kindName, module: K.module, table: K.table, load, developmentAgeCheck });

  /* ---- media pictures ---- */
  const MEDIA = 'SELECT id, file_name, file_size, width, height, caption, created_at FROM person_media';
  router.get(`${base}/:id/media`, requirePerm(P('view')), ah(async (req, res) => {
    const id = idParam(req);
    await load(pool, req, id);
    const { rows } = await pool.query(`${MEDIA} WHERE person_type = $1 AND person_id = $2 ORDER BY created_at DESC, id DESC`, [kindName, id]);
    res.json(rows);
  }));

  router.post(`${base}/:id/media`, requirePerm(P('edit')), mediaUpload, ah(async (req, res) => {
    const id = idParam(req);
    if (!req.files?.length) throw badRequest('Choose at least one picture');
    const { captions } = parse(z.object({ captions: z.union([z.string(), z.array(z.string())]).optional() }), req.body || {});
    const caps = [].concat(captions ?? []);
    const before = await load(pool, req, id);
    if (before.status === 'archived') throw badRequest('Restore this record before adding pictures');
    const stored = [];
    try {
      for (const [i, f] of req.files.entries()) {
        const file = await saveFile('media', f, ['png', 'jpg', 'webp']);
        let meta; let thumb;
        try {
          const img = sharp(f.buffer, { limitInputPixels: 120_000_000 }).rotate();
          meta = await img.metadata();
          thumb = await img.resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer();
        } catch { await removeFile(file.key); throw badRequest(`${f.originalname || 'A file'} is not a readable picture`); }
        const t = await saveFile('media', { buffer: thumb, originalname: 'thumb.jpg' }, ['jpg']);
        const portrait = [5, 6, 7, 8].includes(meta.orientation); // EXIF-rotated photos swap width and height
        stored.push({ file, thumb: t, width: portrait ? meta.height : meta.width, height: portrait ? meta.width : meta.height, caption: String(caps[i] ?? '').trim().slice(0, 300) || null });
      }
      const rows = await withTx(async (c) => {
        const out = [];
        for (const m of stored) {
          const { rows: [row] } = await c.query(
            `INSERT INTO person_media(person_type, person_id, file_key, thumb_key, file_name, file_mime, file_size, file_sha256, width, height, caption, uploaded_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, file_name, file_size, width, height, caption, created_at`,
            [kindName, id, m.file.key, m.thumb.key, m.file.name, m.file.mime, m.file.size, m.file.sha256, m.width, m.height, m.caption, req.user.id]);
          out.push(row);
        }
        await audit({ req, action: `${kindName}.media_add`, module: K.module, recordType: kindName, recordId: id, details: { count: out.length } }, c);
        return out;
      });
      res.status(201).json(rows);
    } catch (err) {
      await Promise.all(stored.flatMap((m) => [removeFile(m.file.key), removeFile(m.thumb.key)]).map((p) => p.catch(() => {})));
      throw err;
    }
  }));

  router.get(`${base}/:id/media/:mediaId/:size`, requirePerm(P('view')), ah(async (req, res) => {
    const { id, mediaId, size } = parse(z.object({ id: idSchema, mediaId: idSchema, size: z.enum(['thumb', 'full']) }), req.params);
    await load(pool, req, id);
    const { rows: [m] } = await pool.query('SELECT * FROM person_media WHERE id = $1 AND person_type = $2 AND person_id = $3', [mediaId, kindName, id]);
    if (!m) throw notFound('Picture not found');
    if (size === 'thumb') return sendStored(res, { key: m.thumb_key, mime: 'image/jpeg', name: `thumb-${m.id}.jpg` });
    sendStored(res, { key: m.file_key, mime: m.file_mime, name: m.file_name, inline: req.query.download !== '1' });
  }));

  router.delete(`${base}/:id/media/:mediaId`, requirePerm(P('edit')), ah(async (req, res) => {
    const { id, mediaId } = parse(z.object({ id: idSchema, mediaId: idSchema }), req.params);
    const keys = await withTx(async (c) => {
      await load(c, req, id);
      const { rows: [m] } = await c.query('DELETE FROM person_media WHERE id = $1 AND person_type = $2 AND person_id = $3 RETURNING file_key, thumb_key, file_name', [mediaId, kindName, id]);
      if (!m) throw notFound('Picture not found');
      await audit({ req, action: `${kindName}.media_remove`, module: K.module, recordType: kindName, recordId: id, details: { file: m.file_name } }, c);
      return [m.file_key, m.thumb_key];
    });
    await Promise.all(keys.map((k) => removeFile(k).catch(() => {})));
    res.status(204).end();
  }));

  // Use one of the media pictures as the profile photo (a copy, so either can be removed independently).
  router.post(`${base}/:id/media/:mediaId/use-as-photo`, requirePerm(P('edit')), ah(async (req, res) => {
    const { id, mediaId } = parse(z.object({ id: idSchema, mediaId: idSchema }), req.params);
    await load(pool, req, id);
    const { rows: [m] } = await pool.query('SELECT * FROM person_media WHERE id = $1 AND person_type = $2 AND person_id = $3', [mediaId, kindName, id]);
    if (!m) throw notFound('Picture not found');
    const saved = await saveFile('photos', { buffer: await fs.readFile(resolveKey(m.file_key)), originalname: m.file_name }, ['png', 'jpg', 'webp']);
    let old;
    await withTx(async (c) => {
      const before = await load(c, req, id, true);
      old = before.photo_key;
      await c.query(`UPDATE ${K.table} SET photo_key = $2 WHERE id = $1`, [id, saved.key]);
      await audit({ req, action: `${kindName}.photo_update`, module: K.module, recordType: kindName, recordId: id, details: { from_media: m.id } }, c);
    }).catch(async (err) => { await removeFile(saved.key); throw err; });
    await removeFile(old);
    res.json({ ok: true });
  }));

  router.get(`${base}/:id/photo`, requirePerm(P('view')), ah(async (req, res) => {
    const id = idParam(req);
    const { size } = parse(photoQuery, req.query);
    const rec = await load(pool, req, id);
    if (!rec.photo_key) throw notFound('No photo');
    await sendPhoto(res, { key: rec.photo_key, name: `${kindName}-${id}`, size });
  }));

  return router;
}

/** Development team: tell the administrators when an athlete is outside the season's age range. */
async function developmentAgeCheck(c, athlete, seasonYear) {
  const { rows: [season] } = await c.query('SELECT season, dev_min_age, dev_max_age FROM list_seasons WHERE season = $1', [seasonYear]);
  const alert = ageAlert({ kind: 'athlete', date_of_birth: athlete.date_of_birth }, season);
  if (!alert) return;
  const range = `${season.dev_min_age ?? '…'}–${season.dev_max_age ?? '…'}`;
  await notifyPermissionHolders('lists.manage', {
    title: `Age check, development team ${seasonYear}: ${athlete.full_name_km}`,
    body: alert.age == null ? 'No date of birth entered.' : `${alert.age} years old on 1 January ${seasonYear}; the range is ${range}.`,
    title_km: `ពិនិត្យអាយុ ក្រុមកីឡាថ្នាល ${seasonYear}៖ ${athlete.full_name_km}`,
    body_km: alert.age == null ? 'មិនទាន់បញ្ចូលថ្ងៃខែឆ្នាំកំណើត។' : `អាយុ ${alert.age} ឆ្នាំ គិតត្រឹមថ្ងៃទី ១ មករា ${seasonYear}។ ជួរអាយុគឺ ${range} ឆ្នាំ។`,
    link: `/athletes/${athlete.id}` }, c);
}

/** An athlete joins (or moves to) the team of their level; recorded in the audit trail as automatic. */
async function autoTeam(c, req, athlete, from) {
  const { joined, left } = await joinLevelTeam(c, athlete, { from, userId: req.user.id });
  for (const t of left) {
    await audit({ req, action: 'athlete.team_remove', module: 'athletes', recordType: 'athlete', recordId: athlete.id, details: { ...t, automatic: true, reason: 'level' } }, c);
  }
  for (const t of joined) {
    await audit({ req, action: 'athlete.team_add', module: 'athletes', recordType: 'athlete', recordId: athlete.id, details: { ...t, automatic: true } }, c);
    if (t.team === 'development') await developmentAgeCheck(c, athlete, t.season);
  }
}
