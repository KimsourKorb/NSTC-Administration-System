import { Router } from 'express';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, notFound, conflict, forbidden } from '../lib/errors.js';
import { parse, z, str, optStr, optEmail, phone, optId, idParam, listQuery, Where, page } from '../lib/validate.js';
import { requirePerm, deptScope, assertDeptAccess } from '../middleware/auth.js';
import { audit, diff } from '../lib/audit.js';
import { sendExport } from '../lib/export.js';
import { upload, saveFile, removeFile } from '../lib/storage.js';
import { photoQuery, sendPhoto } from '../lib/photos.js';

const router = Router();

const SELECT = `
  SELECT d.id, d.code, d.name_km, d.name_en, d.description, d.phone, d.email, d.address, d.status, d.created_at, d.updated_at,
         d.sport_id, sp.name_km AS sport_name_km, sp.name_en AS sport_name_en, d.group_type, d.org_label, (d.logo_key IS NOT NULL) AS has_logo,
         d.is_system, d.system_key,
         d.manager_id, m.full_name_en AS manager_name_en, m.full_name_km AS manager_name_km,
         d.admin_id, a.full_name_en AS admin_name_en, a.full_name_km AS admin_name_km,
         (SELECT count(*)::int FROM athletes x WHERE x.department_id = d.id AND x.status <> 'archived') AS athlete_count,
         (SELECT count(*)::int FROM coaches x WHERE x.department_id = d.id AND x.status <> 'archived') AS coach_count,
         (SELECT count(*)::int FROM users x WHERE x.department_id = d.id) AS user_count
    FROM departments d LEFT JOIN users m ON m.id = d.manager_id LEFT JOIN users a ON a.id = d.admin_id
    LEFT JOIN sports sp ON sp.id = d.sport_id`;

export const GROUP_TYPES = ['core', 'asian_olympic', 'paralympic', 'other'];

const SORTABLE = { id: 'd.id', name: 'COALESCE(d.name_en, d.name_km)', name_km: 'd.name_km', code: 'd.code', group_type: 'd.group_type', org_label: 'd.org_label',
  created_at: 'd.created_at', status: 'd.status', athletes: 'athlete_count' };

function filters(req) {
  const w = new Where();
  const scope = deptScope(req);
  if (scope !== null) w.add('d.id = ?', scope);
  const f = parse(z.object({
    status: z.enum(['active', 'inactive']).optional(), group_type: z.enum(GROUP_TYPES).optional(),
    id: z.coerce.number().int().positive().optional(), sport_id: optId(),
    name: z.string().trim().max(100).optional(), short_name: z.string().trim().max(30).optional(), org_label: z.string().trim().max(100).optional(),
  }), req.query);
  if (f.status) w.add('d.status = ?', f.status);
  if (f.group_type) w.add('d.group_type = ?', f.group_type);
  if (f.id) w.add('d.id = ?', f.id);
  if (f.sport_id) w.add('d.sport_id = ?', f.sport_id);
  if (f.name) { const p = w.param(`%${f.name}%`); w.parts.push(`(d.name_km ILIKE ${p} OR d.name_en ILIKE ${p})`); }
  if (f.short_name) w.add('d.code::text ILIKE ?', `%${f.short_name}%`);
  if (f.org_label) w.add('d.org_label ILIKE ?', `%${f.org_label}%`);
  const q = String(req.query.q || '').trim();
  if (q) { const p = w.param(`%${q}%`); w.parts.push(`(d.name_en ILIKE ${p} OR d.name_km ILIKE ${p} OR d.code::text ILIKE ${p} OR d.org_label ILIKE ${p})`); }
  return w;
}

router.get('/departments', requirePerm('departments.view'), ah(async (req, res) => {
  const q = listQuery(req.query, SORTABLE, 'name');
  const w = filters(req);
  const [{ rows }, { rows: [{ count }] }] = await Promise.all([
    pool.query(`${SELECT} ${w.sql} ORDER BY ${q.orderBy}, d.id LIMIT ${q.pageSize} OFFSET ${q.offset}`, w.params),
    pool.query(`SELECT count(*)::int FROM departments d ${w.sql}`, w.params),
  ]);
  res.json(page(rows, count, q));
}));

// For selects across the app; any signed-in user may list department names.
router.get('/departments/options', ah(async (req, res) => {
  const scope = deptScope(req);
  const { rows } = await pool.query(
    `SELECT id, code, name_km, name_en, status, system_key FROM departments ${scope !== null ? 'WHERE id = $1' : ''} ORDER BY is_system DESC, name_en`, scope !== null ? [scope] : []);
  res.json(rows);
}));

router.get('/departments/export', requirePerm('departments.export'), ah(async (req, res) => {
  const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
  const w = filters(req);
  const { rows } = await pool.query(`${SELECT} ${w.sql} ORDER BY d.name_en`, w.params);
  await audit({ req, action: 'data.export', module: 'departments', details: { format, count: rows.length } });
  await sendExport(res, format, { filename: 'organizations', title: 'Organizations', rows, columns: [
    { key: 'id', header: 'ID', width: 5 }, { key: 'code', header: 'Short name', width: 10 }, { key: 'name_km', header: 'Name (Khmer)', width: 30 }, { key: 'name_en', header: 'Name (English)', width: 26 },
    { key: 'sport_name_en', header: 'Sport', width: 14 }, { key: 'group_type', header: 'Group type', width: 12 }, { key: 'org_label', header: 'Org label', width: 14 },
    { key: 'manager_name_en', header: 'Manager', width: 20 }, { key: 'phone', header: 'Phone', width: 14 }, { key: 'email', header: 'Email', width: 22 },
    { key: 'athlete_count', header: 'Athletes', width: 9 }, { key: 'coach_count', header: 'Coaches', width: 9 }, { key: 'status', header: 'Status', width: 9 }] });
}));

router.get('/departments/:id', requirePerm('departments.view'), ah(async (req, res) => {
  const id = idParam(req);
  assertDeptAccess(req, id);
  const { rows } = await pool.query(`${SELECT} WHERE d.id = $1`, [id]);
  if (!rows[0]) throw notFound('Organization not found');
  res.json(rows[0]);
}));

router.get('/departments/:id/stats', requirePerm('departments.view'), ah(async (req, res) => {
  const id = idParam(req);
  assertDeptAccess(req, id);
  const [ath, coach, docs, bySport, users, events] = await Promise.all([
    pool.query(`SELECT count(*) FILTER (WHERE status <> 'archived')::int AS total,
                       count(*) FILTER (WHERE gender = 'male' AND status <> 'archived')::int AS male,
                       count(*) FILTER (WHERE gender = 'female' AND status <> 'archived')::int AS female,
                       count(*) FILTER (WHERE status = 'pending')::int AS pending,
                       count(*) FILTER (WHERE status = 'archived')::int AS archived
                  FROM athletes WHERE department_id = $1`, [id]),
    pool.query(`SELECT count(*) FILTER (WHERE NOT is_intern AND status <> 'archived')::int AS coaches,
                       count(*) FILTER (WHERE is_intern AND status <> 'archived')::int AS interns FROM coaches WHERE department_id = $1`, [id]),
    pool.query(`SELECT d.doc_type,
                       count(*) FILTER (WHERE d.expiry_date IS NULL OR d.expiry_date >= CURRENT_DATE)::int AS valid,
                       count(*) FILTER (WHERE d.expiry_date < CURRENT_DATE)::int AS expired,
                       count(*) FILTER (WHERE d.expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 30)::int AS expiring
                  FROM documents d JOIN athletes a ON d.holder_type = 'athlete' AND a.id = d.holder_id
                 WHERE a.department_id = $1 AND d.status = 'active' GROUP BY d.doc_type`, [id]),
    pool.query(`SELECT coalesce(s.name_en, 'Unassigned') AS sport_en, coalesce(s.name_km, 'មិនបានកំណត់') AS sport_km, count(*)::int AS total
                  FROM athletes a LEFT JOIN sports s ON s.id = a.sport_id WHERE a.department_id = $1 AND a.status <> 'archived'
                 GROUP BY 1, 2 ORDER BY total DESC`, [id]),
    pool.query(`SELECT status, count(*)::int AS total FROM users WHERE department_id = $1 GROUP BY status`, [id]),
    pool.query('SELECT count(*)::int AS upcoming FROM events WHERE department_id = $1 AND start_at >= now()', [id]),
  ]);
  res.json({ athletes: ath.rows[0], coaches: coach.rows[0], documents: docs.rows, bySport: bySport.rows,
    users: Object.fromEntries(users.rows.map((r) => [r.status, r.total])), upcomingEvents: events.rows[0].upcoming });
}));

const schema = z.object({
  code: z.union([z.literal(''), z.null(), z.string().trim().min(2, 'At least 2 characters').max(30).regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, dash, underscore')])
    .optional().transform((v) => (v ? v.toUpperCase() : null)),
  name_km: str(200), name_en: optStr(200), description: optStr(1000),
  // null is accepted here and checked per route: only built-in organizations may have no sport / group type.
  sport_id: z.union([z.null(), z.coerce.number().int().positive({ message: 'Choose a sport' })]),
  group_type: z.union([z.null(), z.enum(GROUP_TYPES, { message: 'Choose a group type' })]),
  org_label: optStr(100),
  phone: phone(), email: optEmail(), address: optStr(500),
  manager_id: optId(), admin_id: optId(),
});

/** Manager/admin must be active users of this department (or unassigned users, who are then moved into it). */
async function checkLeads(c, deptId, b) {
  for (const f of ['manager_id', 'admin_id']) {
    if (!b[f]) continue;
    const { rows } = await c.query('SELECT id, status, department_id FROM users WHERE id = $1', [b[f]]);
    const u = rows[0];
    if (!u || u.status !== 'active') throw badRequest('Choose an active user', { fields: { [f]: 'Choose an active user' } });
    if (u.department_id && deptId && u.department_id !== deptId) throw badRequest('This user belongs to another department', { fields: { [f]: 'User belongs to another department' } });
  }
}
async function adoptLeads(c, deptId, b) {
  for (const f of ['manager_id', 'admin_id']) {
    if (b[f]) await c.query('UPDATE users SET department_id = $2 WHERE id = $1 AND department_id IS NULL', [b[f], deptId]);
  }
}

router.post('/departments', requirePerm('departments.create'), ah(async (req, res) => {
  if (deptScope(req) !== null) throw forbidden('Department-scoped users cannot create departments');
  const b = parse(schema, req.body);
  const missing = {};
  if (!b.sport_id) missing.sport_id = 'Choose a sport';
  if (!b.group_type) missing.group_type = 'Choose a group type';
  if (Object.keys(missing).length) throw badRequest('Some fields are invalid', { fields: missing });
  const dept = await withTx(async (c) => {
    await checkLeads(c, null, b);
    if (!(await c.query('SELECT 1 FROM sports WHERE id = $1', [b.sport_id])).rowCount) throw badRequest('Unknown sport', { fields: { sport_id: 'Unknown sport' } });
    const { rows } = await c.query(
      `INSERT INTO departments(code, name_km, name_en, description, phone, email, address, manager_id, admin_id, sport_id, group_type, org_label)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [b.code, b.name_km, b.name_en, b.description, b.phone, b.email, b.address, b.manager_id, b.admin_id, b.sport_id, b.group_type, b.org_label]);
    await adoptLeads(c, rows[0].id, b);
    await audit({ req, action: 'department.create', module: 'departments', recordType: 'department', recordId: rows[0].id, details: { code: b.code } }, c);
    return (await c.query(`${SELECT} WHERE d.id = $1`, [rows[0].id])).rows[0];
  });
  res.status(201).json(dept);
}));

router.patch('/departments/:id', requirePerm('departments.edit'), ah(async (req, res) => {
  const id = idParam(req);
  assertDeptAccess(req, id);
  const b = parse(schema.partial(), req.body);
  const dept = await withTx(async (c) => {
    const { rows: [before] } = await c.query('SELECT * FROM departments WHERE id = $1 FOR UPDATE', [id]);
    if (!before) throw notFound('Organization not found');
    await checkLeads(c, id, b);
    if (!before.is_system) {
      const missing = {};
      if ('sport_id' in b && !b.sport_id) missing.sport_id = 'Choose a sport';
      if ('group_type' in b && !b.group_type) missing.group_type = 'Choose a group type';
      if (Object.keys(missing).length) throw badRequest('Some fields are invalid', { fields: missing });
    }
    if (b.sport_id && !(await c.query('SELECT 1 FROM sports WHERE id = $1', [b.sport_id])).rowCount) throw badRequest('Unknown sport', { fields: { sport_id: 'Unknown sport' } });
    const fields = Object.keys(b);
    if (!fields.length) throw badRequest('Nothing to update');
    await c.query(`UPDATE departments SET ${fields.map((f, i) => `${f} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...fields.map((f) => b[f] ?? null)]);
    await adoptLeads(c, id, b);
    const action = (b.manager_id !== undefined && b.manager_id !== before.manager_id) || (b.admin_id !== undefined && b.admin_id !== before.admin_id)
      ? 'department.assign_leads' : 'department.update';
    await audit({ req, action, module: 'departments', recordType: 'department', recordId: id, details: { changes: diff(before, b, fields) } }, c);
    return (await c.query(`${SELECT} WHERE d.id = $1`, [id])).rows[0];
  });
  res.json(dept);
}));

router.post('/departments/:id/status', requirePerm('departments.edit'), ah(async (req, res) => {
  const id = idParam(req);
  if (deptScope(req) !== null) throw forbidden('Department-scoped users cannot change department status');
  const { status } = parse(z.object({ status: z.enum(['active', 'inactive']) }), req.body);
  const dept = await withTx(async (c) => {
    const { rows: [d] } = await c.query('SELECT is_system FROM departments WHERE id = $1 FOR UPDATE', [id]);
    if (!d) throw notFound('Organization not found');
    if (d.is_system && status === 'inactive') throw forbidden('Built-in organizations cannot be deactivated');
    await c.query('UPDATE departments SET status = $2 WHERE id = $1', [id, status]);
    await audit({ req, action: status === 'active' ? 'department.activate' : 'department.deactivate', module: 'departments', recordType: 'department', recordId: id }, c);
    return (await c.query(`${SELECT} WHERE d.id = $1`, [id])).rows[0];
  });
  res.json(dept);
}));

router.delete('/departments/:id', requirePerm('departments.delete'), ah(async (req, res) => {
  const id = idParam(req);
  if (deptScope(req) !== null) throw forbidden();
  let logoKey = null;
  await withTx(async (c) => {
    const { rows: [d] } = await c.query(`SELECT d.code, d.logo_key, d.is_system,
        (SELECT count(*) FROM users WHERE department_id = d.id) + (SELECT count(*) FROM athletes WHERE department_id = d.id)
        + (SELECT count(*) FROM coaches WHERE department_id = d.id) AS refs FROM departments d WHERE d.id = $1`, [id]);
    if (!d) throw notFound('Organization not found');
    if (d.is_system) throw forbidden('Built-in organizations cannot be deleted');
    if (Number(d.refs) > 0) throw conflict('This department still has users, athletes or coaches. Deactivate it instead, or move them first.');
    await c.query('DELETE FROM departments WHERE id = $1', [id]);
    await audit({ req, action: 'department.delete', module: 'departments', recordType: 'department', recordId: id, details: { code: d.code } }, c);
    logoKey = d.logo_key;
  });
  await removeFile(logoKey);
  res.status(204).end();
}));

/* ---------------- logo ---------------- */

router.post('/departments/:id/logo', requirePerm('departments.edit'), upload(2).single('logo'), ah(async (req, res) => {
  const id = idParam(req);
  assertDeptAccess(req, id);
  const saved = await saveFile('logos', req.file, ['png', 'jpg', 'webp']);
  let old;
  await withTx(async (c) => {
    const { rows: [d] } = await c.query('SELECT logo_key FROM departments WHERE id = $1 FOR UPDATE', [id]);
    if (!d) throw notFound('Organization not found');
    old = d.logo_key;
    await c.query('UPDATE departments SET logo_key = $2 WHERE id = $1', [id, saved.key]);
    await audit({ req, action: 'department.logo_update', module: 'departments', recordType: 'department', recordId: id }, c);
  }).catch(async (err) => { await removeFile(saved.key); throw err; });
  await removeFile(old);
  res.json({ ok: true });
}));

// Organization logos are shown wherever organizations are listed, so any signed-in user may load them.
router.get('/departments/:id/logo', ah(async (req, res) => {
  const id = idParam(req);
  const { size } = parse(photoQuery, req.query);
  const { rows: [d] } = await pool.query('SELECT logo_key FROM departments WHERE id = $1', [id]);
  if (!d?.logo_key) throw notFound('No logo');
  await sendPhoto(res, { key: d.logo_key, name: `organization-${id}`, size });
}));

/* ---------------- sports (reference data) ---------------- */

router.get('/sports', ah(async (req, res) => {
  const { rows } = await pool.query(`SELECT s.*, (SELECT count(*)::int FROM athletes a WHERE a.sport_id = s.id AND a.status <> 'archived') AS athlete_count
                                       FROM sports s ORDER BY s.name_en`);
  res.json(rows);
}));

const sportSchema = z.object({ code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/), name_km: str(100), name_en: str(100),
  status: z.enum(['active', 'inactive']).default('active') });

router.post('/sports', requirePerm('sports.create'), ah(async (req, res) => {
  const b = parse(sportSchema, req.body);
  const sport = await withTx(async (c) => {
    const { rows } = await c.query('INSERT INTO sports(code, name_km, name_en, status) VALUES ($1,$2,$3,$4) RETURNING *', [b.code.toUpperCase(), b.name_km, b.name_en, b.status]);
    await audit({ req, action: 'sport.create', module: 'sports', recordType: 'sport', recordId: rows[0].id, details: b }, c);
    return rows[0];
  });
  res.status(201).json(sport);
}));

router.patch('/sports/:id', requirePerm('sports.edit'), ah(async (req, res) => {
  const id = idParam(req);
  const b = parse(sportSchema.partial(), req.body);
  if (b.code) b.code = b.code.toUpperCase();
  const fields = Object.keys(b);
  if (!fields.length) throw badRequest('Nothing to update');
  const sport = await withTx(async (c) => {
    const { rows } = await c.query(`UPDATE sports SET ${fields.map((f, i) => `${f} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [id, ...fields.map((f) => b[f])]);
    if (!rows[0]) throw notFound('Sport not found');
    await audit({ req, action: 'sport.update', module: 'sports', recordType: 'sport', recordId: id, details: b }, c);
    return rows[0];
  });
  res.json(sport);
}));

router.delete('/sports/:id', requirePerm('sports.delete'), ah(async (req, res) => {
  const id = idParam(req);
  await withTx(async (c) => {
    const { rows: [s] } = await c.query(`SELECT code, (SELECT count(*) FROM athletes WHERE sport_id = $1) + (SELECT count(*) FROM coaches WHERE sport_id = $1) AS refs
                                           FROM sports WHERE id = $1`, [id]);
    if (!s) throw notFound('Sport not found');
    if (Number(s.refs) > 0) throw conflict('Athletes or coaches use this sport. Mark it inactive instead.');
    await c.query('DELETE FROM sports WHERE id = $1', [id]);
    await audit({ req, action: 'sport.delete', module: 'sports', recordType: 'sport', recordId: id, details: { code: s.code } }, c);
  });
  res.status(204).end();
}));

export default router;
