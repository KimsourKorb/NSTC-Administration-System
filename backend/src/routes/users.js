import { Router } from 'express';
import ExcelJS from 'exceljs';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, forbidden, notFound, conflict } from '../lib/errors.js';
import { parse, z, optStr, optEmail, phone, optId, idParam, listQuery, Where, page } from '../lib/validate.js';
import { requirePerm, deptScope, assertDeptAccess, can } from '../middleware/auth.js';
import { checkPolicy, setPassword, hashPassword } from '../lib/password.js';
import { temporaryPassword, randomToken } from '../lib/crypto.js';
import { audit, diff } from '../lib/audit.js';
import { photoQuery, sendPhoto } from '../lib/photos.js';
import { resolveNames } from '../lib/names.js';
import { sendExport } from '../lib/export.js';
import { upload, saveFile, removeFile, sniff } from '../lib/storage.js';

const router = Router();

const SELECT = `
  SELECT u.id, u.username, u.email, u.full_name_km, u.full_name_en, u.last_name_km, u.given_name_km, u.last_name_en, u.given_name_en, u.phone, u.gender, u.position, u.status,
         u.department_id, d.name_km AS department_name_km, d.name_en AS department_name_en,
         u.role_id, r.key AS role_key, r.name_km AS role_name_km, r.name_en AS role_name_en,
         u.mfa_enabled, u.must_change_password, (u.photo_key IS NOT NULL) AS has_photo,
         u.locked_until, u.last_login_at, host(u.last_login_ip) AS last_login_ip, u.created_at, u.updated_at
    FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN departments d ON d.id = u.department_id`;

const SORTABLE = { name: 'u.full_name_en', username: 'u.username', email: 'u.email', created_at: 'u.created_at',
  last_login_at: 'u.last_login_at', status: 'u.status', role: 'r.name_en', department: 'd.name_en' };

function filters(req) {
  const f = parse(z.object({
    role_id: optId(), department_id: optId(),
    status: z.enum(['pending', 'active', 'inactive', 'suspended']).optional(),
  }), req.query);
  const w = new Where();
  const scope = deptScope(req);
  if (scope !== null) w.add('u.department_id = ?', scope);
  if (f.role_id) w.add('u.role_id = ?', f.role_id);
  if (f.department_id) w.add('u.department_id = ?', f.department_id);
  if (f.status) w.add('u.status = ?', f.status);
  const q = String(req.query.q || '').trim();
  if (q) {
    const p = w.param(`%${q}%`);
    w.parts.push(`(u.full_name_en ILIKE ${p} OR u.full_name_km ILIKE ${p} OR u.username::text ILIKE ${p} OR u.email::text ILIKE ${p} OR d.name_en ILIKE ${p} OR d.name_km ILIKE ${p})`);
  }
  return w;
}

router.get('/users', requirePerm('users.view'), ah(async (req, res) => {
  const q = listQuery(req.query, SORTABLE, 'name');
  const w = filters(req);
  const [{ rows }, { rows: [{ count }] }] = await Promise.all([
    pool.query(`${SELECT} ${w.sql} ORDER BY ${q.orderBy}, u.id LIMIT ${q.pageSize} OFFSET ${q.offset}`, w.params),
    pool.query(`SELECT count(*)::int FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN departments d ON d.id = u.department_id ${w.sql}`, w.params),
  ]);
  res.json(page(rows, count, q));
}));

router.get('/users/options', requirePerm('users.view'), ah(async (req, res) => {
  const w = new Where().add("u.status = 'active'");
  const scope = deptScope(req);
  if (scope !== null) w.add('u.department_id = ?', scope);
  if (req.query.department_id) w.add('u.department_id = ?', Number(req.query.department_id) || 0);
  const { rows } = await pool.query(`SELECT u.id, u.full_name_km, u.full_name_en, u.username, u.department_id FROM users u ${w.sql} ORDER BY u.full_name_en LIMIT 1000`, w.params);
  res.json(rows);
}));

const EXPORT_COLUMNS = [
  { key: 'full_name_km', header: 'Name (Khmer)', width: 22 }, { key: 'full_name_en', header: 'Name (English)', width: 22 },
  { key: 'username', header: 'Username', width: 16 }, { key: 'email', header: 'Email', width: 26 }, { key: 'phone', header: 'Phone', width: 14 },
  { key: 'gender', header: 'Gender', width: 9 }, { key: 'department_name_en', header: 'Department', width: 24 },
  { key: 'position', header: 'Position', width: 18 }, { key: 'role_name_en', header: 'Role', width: 18 }, { key: 'status', header: 'Status', width: 10 },
  { key: 'created_at', header: 'Created', width: 16 }, { key: 'last_login_at', header: 'Last login', width: 16 },
];

router.get('/users/export', requirePerm('users.export'), ah(async (req, res) => {
  const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
  const w = filters(req);
  const { rows } = await pool.query(`${SELECT} ${w.sql} ORDER BY u.full_name_en LIMIT 20000`, w.params);
  await audit({ req, action: 'data.export', module: 'users', details: { format, count: rows.length, filters: req.query } });
  await sendExport(res, format, { filename: `users-${new Date().toISOString().slice(0, 10)}`, title: 'Registered users', columns: EXPORT_COLUMNS, rows,
    meta: [`${rows.length} users`] });
}));

/* ---------------- protection rules ---------------- */

async function loadTarget(client, id, lock = false) {
  const { rows } = await client.query(`SELECT u.*, r.key AS role_key, r.scope AS role_scope FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1 ${lock ? 'FOR UPDATE OF u' : ''}`, [id]);
  if (!rows[0]) throw notFound('User not found');
  return rows[0];
}

/** Non-super-admins may only assign roles whose permissions they hold themselves (no privilege escalation). */
async function assertAssignableRole(client, req, roleId) {
  const { rows } = await client.query('SELECT id, key FROM roles WHERE id = $1', [roleId]);
  if (!rows[0]) throw badRequest('Role not found', { fields: { role_id: 'Unknown role' } });
  if (req.user.isSuperAdmin) return rows[0];
  if (rows[0].key === 'super_admin') throw forbidden('Only a Super Administrator can assign the Super Administrator role');
  const { rows: extra } = await client.query(
    `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = $1 AND NOT (p.code = ANY($2))`,
    [roleId, [...req.user.permissions]]);
  if (extra.length) throw forbidden('You cannot assign a role with permissions you do not hold yourself');
  return rows[0];
}

function assertCanTouch(req, target) {
  if (target.role_key === 'super_admin' && !req.user.isSuperAdmin) throw forbidden('Super Administrator accounts are protected');
  assertDeptAccess(req, target.department_id);
}

async function assertNotLastSuperAdmin(client, target) {
  if (target.role_key !== 'super_admin') return;
  const { rows } = await client.query("SELECT count(*)::int AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key = 'super_admin' AND u.status = 'active' AND u.id <> $1", [target.id]);
  if (rows[0].n === 0) throw conflict('At least one active Super Administrator must remain');
}

/* ---------------- create / update ---------------- */

const baseSchema = {
  full_name_km: optStr(150), full_name_en: optStr(150),
  last_name_km: optStr(80), given_name_km: optStr(80), last_name_en: optStr(80), given_name_en: optStr(80),
  email: optEmail().transform((v) => (v ? v.toLowerCase() : null)), phone: phone(),
  gender: z.enum(['male', 'female', 'other']).optional().nullable(),
  position: optStr(150), department_id: optId(),
  role_id: z.coerce.number().int().positive(),
  preferred_language: z.enum(['km', 'en']).optional(),
};
const createSchema = z.object({
  ...baseSchema,
  // Optional: generated from the English name when omitted (see makeUsername).
  username: z.union([z.literal(''), z.null(), z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,50}$/, '3–50 letters, digits, dot, dash or underscore')])
    .optional().transform((v) => v || null),
  status: z.enum(['pending', 'active']).default('active'),
  password: z.string().max(200).nullish(), // empty or null → generate a temporary one
});
const updateSchema = z.object(baseSchema).partial();

/** Sign-in name from the English name: "Sok Dara" → sok.dara, then sok.dara2, sok.dara3… if taken. */
async function makeUsername(client, b) {
  const source = [b.last_name_en, b.given_name_en].filter(Boolean).join(' ') || b.full_name_en || 'user';
  let base = source.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 40);
  if (base.length < 3) base = `user.${base}`.replace(/\.$/, '');
  // base only contains [a-z0-9.], so it is safe as a LIKE prefix (no % or _ wildcards).
  const { rows } = await client.query("SELECT username::text AS u FROM users WHERE username::text LIKE $1 || '%'", [base]);
  const taken = new Set(rows.map((r) => r.u));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}${n}`)) return `${base}${n}`;
}

router.post('/users', requirePerm('users.create'), ah(async (req, res) => {
  const b = parse(createSchema.extend({ password_confirmation: z.string().max(200).nullish() }), req.body);
  resolveNames(b, req.body);
  const scope = deptScope(req);
  if (scope !== null) b.department_id = b.department_id ?? scope;
  const missing = {};
  const { rows: [role] } = await pool.query('SELECT scope FROM roles WHERE id = $1', [b.role_id]);
  // Organization accounts (department-scoped roles such as Representative) must belong to an organization.
  if (role?.scope === 'department' && !b.department_id) missing.department_id = 'Choose an organization for this role';
  if (b.password && b.password_confirmation != null && b.password !== b.password_confirmation) missing.password_confirmation = 'Passwords do not match';
  if (Object.keys(missing).length) throw badRequest('Some fields are invalid', { fields: missing });
  if (scope !== null || b.department_id) assertDeptAccess(req, b.department_id ?? -2);
  const generated = !b.password;
  const password = b.password || temporaryPassword();
  const user = await withTx(async (c) => {
    await assertAssignableRole(c, req, b.role_id);
    b.username ||= await makeUsername(c, b);
    await checkPolicy(password, { username: b.username, email: b.email });
    const { rows } = await c.query(
      `INSERT INTO users(username, email, full_name_km, full_name_en, last_name_km, given_name_km, last_name_en, given_name_en,
                         phone, gender, position, department_id, role_id, status, password_hash, must_change_password, preferred_language, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'!',true,$15,$16) RETURNING id`,
      [b.username, b.email, b.full_name_km, b.full_name_en, b.last_name_km ?? null, b.given_name_km ?? null, b.last_name_en ?? null, b.given_name_en ?? null,
        b.phone, b.gender ?? null, b.position, b.department_id, b.role_id, b.status, b.preferred_language || 'km', req.user.id]);
    await setPassword(c, rows[0].id, password, { mustChange: true });
    await audit({ req, action: 'user.create', module: 'users', recordType: 'user', recordId: rows[0].id,
      details: { username: b.username, role_id: b.role_id, department_id: b.department_id, status: b.status } }, c);
    return (await c.query(`${SELECT} WHERE u.id = $1`, [rows[0].id])).rows[0];
  });
  res.status(201).json({ user, temporaryPassword: generated ? password : undefined });
}));

router.get('/users/:id', requirePerm('users.view'), ah(async (req, res) => {
  const { rows } = await pool.query(`${SELECT} WHERE u.id = $1`, [idParam(req)]);
  if (!rows[0]) throw notFound('User not found');
  assertDeptAccess(req, rows[0].department_id);
  res.json(rows[0]);
}));

router.patch('/users/:id', requirePerm('users.edit'), ah(async (req, res) => {
  const id = idParam(req);
  const b = parse(updateSchema, req.body);
  const user = await withTx(async (c) => {
    const t = await loadTarget(c, id, true);
    assertCanTouch(req, t);
    resolveNames(b, req.body, t);
    if (b.department_id !== undefined) assertDeptAccess(req, b.department_id ?? -2);
    if (b.role_id !== undefined && b.role_id !== t.role_id) {
      if (t.id === req.user.id) throw forbidden('You cannot change your own role');
      const role = await assertAssignableRole(c, req, b.role_id);
      if (role.key !== 'super_admin') await assertNotLastSuperAdmin(c, t);
    }
    const fields = Object.keys(b);
    if (!fields.length) throw badRequest('Nothing to update');
    const sets = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
    await c.query(`UPDATE users SET ${sets} WHERE id = $1`, [id, ...fields.map((f) => b[f] ?? null)]);
    if (b.role_id !== undefined && b.role_id !== t.role_id) {
      await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
      await audit({ req, action: 'user.role_change', module: 'users', recordType: 'user', recordId: id, details: { from: t.role_id, to: b.role_id } }, c);
    }
    await audit({ req, action: 'user.update', module: 'users', recordType: 'user', recordId: id, details: { changes: diff(t, b, fields) } }, c);
    return (await c.query(`${SELECT} WHERE u.id = $1`, [id])).rows[0];
  });
  res.json(user);
}));

router.post('/users/:id/status', requirePerm('users.edit'), ah(async (req, res) => {
  const id = idParam(req);
  const { status, reason } = parse(z.object({ status: z.enum(['active', 'inactive', 'suspended']), reason: optStr(300) }), req.body);
  const user = await withTx(async (c) => {
    const t = await loadTarget(c, id, true);
    assertCanTouch(req, t);
    if (t.id === req.user.id) throw forbidden('You cannot change the status of your own account');
    if (t.status === 'pending' && status === 'active' && !can(req.user, 'users.approve')) throw forbidden('Approving accounts requires the approve permission');
    if (status !== 'active') {
      await assertNotLastSuperAdmin(c, t);
      await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
    }
    await c.query('UPDATE users SET status = $2, failed_login_count = 0, locked_until = CASE WHEN $2 = \'active\' THEN NULL ELSE locked_until END WHERE id = $1', [id, status]);
    const action = status === 'active' ? (t.status === 'pending' ? 'user.approve' : 'user.activate') : `user.${status === 'inactive' ? 'deactivate' : 'suspend'}`;
    await audit({ req, action, module: 'users', recordType: 'user', recordId: id, details: { from: t.status, to: status, reason } }, c);
    return (await c.query(`${SELECT} WHERE u.id = $1`, [id])).rows[0];
  });
  res.json(user);
}));

router.post('/users/:id/unlock', requirePerm('users.edit'), ah(async (req, res) => {
  const id = idParam(req);
  await withTx(async (c) => {
    const t = await loadTarget(c, id, true);
    assertCanTouch(req, t);
    await c.query('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = $1', [id]);
    await audit({ req, action: 'user.unlock', module: 'users', recordType: 'user', recordId: id }, c);
  });
  res.json({ ok: true });
}));

router.post('/users/:id/reset-password', requirePerm('users.manage'), ah(async (req, res) => {
  const id = idParam(req);
  const password = temporaryPassword();
  await withTx(async (c) => {
    const t = await loadTarget(c, id, true);
    assertCanTouch(req, t);
    if (t.id === req.user.id) throw forbidden('Use "Change password" for your own account');
    await setPassword(c, id, password, { mustChange: true });
    await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
    await audit({ req, action: 'user.password_reset', module: 'users', recordType: 'user', recordId: id }, c);
  });
  // Shown once to the administrator; the user must change it at next sign-in.
  res.json({ temporaryPassword: password });
}));

router.post('/users/:id/reset-mfa', requirePerm('users.manage'), ah(async (req, res) => {
  const id = idParam(req);
  await withTx(async (c) => {
    const t = await loadTarget(c, id, true);
    assertCanTouch(req, t);
    if (t.id === req.user.id) throw forbidden('You cannot reset your own MFA');
    await c.query('UPDATE users SET mfa_enabled = false, mfa_secret_enc = NULL, mfa_pending_secret_enc = NULL, mfa_last_step = NULL WHERE id = $1', [id]);
    await c.query('DELETE FROM mfa_recovery_codes WHERE user_id = $1', [id]);
    await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
    await audit({ req, action: 'user.mfa_reset', module: 'users', recordType: 'user', recordId: id }, c);
  });
  res.json({ ok: true });
}));

router.delete('/users/:id', requirePerm('users.delete'), ah(async (req, res) => {
  const id = idParam(req);
  await withTx(async (c) => {
    const t = await loadTarget(c, id, true);
    assertCanTouch(req, t);
    if (t.id === req.user.id) throw forbidden('You cannot delete your own account');
    await assertNotLastSuperAdmin(c, t);
    await c.query('DELETE FROM users WHERE id = $1', [id]);
    await audit({ req, action: 'user.delete', module: 'users', recordType: 'user', recordId: id,
      details: { username: t.username, email: t.email, full_name_en: t.full_name_en } }, c);
    if (t.photo_key) await removeFile(t.photo_key);
  });
  res.status(204).end();
}));

router.get('/users/:id/activity', requirePerm('users.view'), ah(async (req, res) => {
  const id = idParam(req);
  const t = (await pool.query('SELECT department_id FROM users WHERE id = $1', [id])).rows[0];
  if (!t) throw notFound('User not found');
  assertDeptAccess(req, t.department_id);
  const q = listQuery(req.query, { occurred_at: 'occurred_at' }, 'occurred_at');
  const where = "WHERE user_id = $1 OR (record_type = 'user' AND record_id = $2)";
  const [{ rows }, { rows: [{ count }] }] = await Promise.all([
    pool.query(`SELECT id, occurred_at, user_id, username, action, module, record_type, record_id, outcome, host(ip) AS ip, details
                  FROM audit_logs ${where} ORDER BY occurred_at DESC LIMIT ${q.pageSize} OFFSET ${q.offset}`, [id, String(id)]),
    pool.query(`SELECT count(*)::int FROM audit_logs ${where}`, [id, String(id)]),
  ]);
  res.json(page(rows, count, q));
}));

/* ---------------- photo ---------------- */

router.post('/users/:id/photo', requirePerm('users.edit'), upload(3).single('photo'), ah(async (req, res) => {
  const id = idParam(req);
  const saved = await saveFile('photos', req.file, ['png', 'jpg', 'webp']);
  let old;
  await withTx(async (c) => {
    const t = await loadTarget(c, id, true);
    assertCanTouch(req, t);
    old = t.photo_key;
    await c.query('UPDATE users SET photo_key = $2 WHERE id = $1', [id, saved.key]);
    await audit({ req, action: 'user.photo_update', module: 'users', recordType: 'user', recordId: id }, c);
  }).catch(async (err) => { await removeFile(saved.key); throw err; });
  await removeFile(old);
  res.json({ ok: true });
}));

router.get('/users/:id/photo', ah(async (req, res) => {
  const id = idParam(req);
  const { size } = parse(photoQuery, req.query);
  if (id !== req.user.id && !can(req.user, 'users.view')) throw forbidden();
  const { rows } = await pool.query('SELECT photo_key, department_id FROM users WHERE id = $1', [id]);
  if (!rows[0]?.photo_key) throw notFound('No photo');
  if (id !== req.user.id) assertDeptAccess(req, rows[0].department_id);
  await sendPhoto(res, { key: rows[0].photo_key, name: `user-${id}`, size });
}));

/* ---------------- Excel import ---------------- */

const IMPORT_HEADERS = ['username', 'email', 'full_name_km', 'full_name_en', 'phone', 'gender', 'position', 'department_code', 'role_key'];

router.get('/users/import/template', requirePerm('users.create'), ah(async (req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Users');
  ws.addRow(IMPORT_HEADERS).font = { bold: true };
  ws.columns.forEach((col) => { col.width = 22; });
  const help = wb.addWorksheet('Instructions');
  [
    ['One user per row on the "Users" sheet. Keep the header row.'],
    ['Required: username, full_name_km, full_name_en, role_key. E-mail is optional but must be unique.'],
    ['gender: male, female or other. department_code: a department code from the Departments page.'],
    ['role_key: system_admin, representative or inspector (super_admin is not allowed).'],
    ['Imported accounts are created as "pending". Approve them and reset their password to let them sign in.'],
  ].forEach((r) => help.addRow(r));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="users-import-template.xlsx"');
  await wb.xlsx.write(res); res.end();
}));

router.post('/users/import', requirePerm('users.create'), upload(5).single('file'), ah(async (req, res) => {
  if (!req.file) throw badRequest('Choose an .xlsx file');
  sniff(req.file.buffer, ['xlsx']);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(req.file.buffer); } catch { throw badRequest('The file is not a readable Excel workbook'); }
  const ws = wb.getWorksheet('Users') || wb.worksheets[0];
  if (!ws) throw badRequest('The workbook has no sheets');
  const header = (/** @type {any[]} */ (ws.getRow(1).values) || []).slice(1).map((v) => String(v ?? '').trim().toLowerCase());
  const missing = ['username', 'full_name_km', 'full_name_en', 'role_key'].filter((h) => !header.includes(h));
  if (missing.length) throw badRequest(`Missing columns: ${missing.join(', ')}`);
  const cell = (row, name) => {
    const i = header.indexOf(name); if (i < 0) return '';
    const v = row.getCell(i + 1).value;
    return String(v?.text ?? v?.result ?? v ?? '').trim();
  };
  const rows = [];
  ws.eachRow((row, n) => { if (n > 1 && header.some((h) => cell(row, h))) rows.push({ n, row }); });
  if (!rows.length) throw badRequest('No data rows found');
  if (rows.length > 2000) throw badRequest('Import at most 2,000 users per file');

  const [roles, depts] = await Promise.all([
    pool.query('SELECT id, key FROM roles'), pool.query('SELECT id, code FROM departments'),
  ]);
  const roleBy = new Map(roles.rows.map((r) => [r.key, r.id]));
  const deptBy = new Map(depts.rows.map((d) => [String(d.code).toLowerCase(), d.id]));
  const scope = deptScope(req);
  const errors = []; const valid = []; const seen = new Set();
  const rowSchema = createSchema.omit({ password: true, status: true });
  for (const { n, row } of rows) {
    const raw = Object.fromEntries(IMPORT_HEADERS.map((h) => [h, cell(row, h)]));
    const roleId = roleBy.get(raw.role_key);
    const deptId = raw.department_code ? deptBy.get(raw.department_code.toLowerCase()) : (scope ?? null);
    const problems = [];
    if (!roleId) problems.push(`unknown role_key "${raw.role_key}"`);
    if (raw.role_key === 'super_admin') problems.push('super_admin cannot be imported');
    if (raw.department_code && !deptId) problems.push(`unknown department_code "${raw.department_code}"`);
    if (scope !== null && deptId !== scope) problems.push('department must be your own');
    const r = rowSchema.safeParse({ ...raw, gender: raw.gender || null, role_id: roleId || 0, department_id: deptId });
    if (!r.success) problems.push(...r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
    if (!raw.full_name_km) problems.push('full_name_km: Required');
    if (!raw.full_name_en) problems.push('full_name_en: Required');
    const key = `${raw.username.toLowerCase()}|${raw.email.toLowerCase()}`;
    const ids = [raw.username.toLowerCase(), raw.email.toLowerCase()].filter(Boolean);
    if (ids.some((x) => seen.has(x))) problems.push('duplicate username or email in file');
    ids.forEach((x) => seen.add(x));
    if (problems.length) errors.push({ row: n, username: raw.username, errors: problems });
    else valid.push({ n, data: r.data, key });
  }
  if (valid.length) {
    const { rows: existing } = await pool.query('SELECT username::text, email::text FROM users WHERE username = ANY($1) OR email = ANY($2)',
      [valid.map((v) => v.data.username), valid.map((v) => v.data.email)]);
    const taken = new Set(existing.flatMap((e) => [e.username.toLowerCase(), e.email?.toLowerCase()]).filter(Boolean));
    for (const v of [...valid]) {
      if (taken.has(v.data.username) || taken.has(v.data.email)) {
        errors.push({ row: v.n, username: v.data.username, errors: ['username or email already exists'] });
      }
    }
  }
  if (errors.length) {
    errors.sort((a, b) => a.row - b.row);
    await audit({ req, action: 'user.import', module: 'users', outcome: 'failure', details: { rows: rows.length, errors: errors.length } });
    return res.status(422).json({ error: { code: 'import_invalid', message: `${errors.length} row(s) have problems. Nothing was imported.` }, errors });
  }
  const created = await withTx(async (c) => {
    const checkedRoles = new Set();
    for (const v of valid) {
      if (!checkedRoles.has(v.data.role_id)) { await assertAssignableRole(c, req, v.data.role_id); checkedRoles.add(v.data.role_id); }
      // Unusable random password: the account cannot sign in until an administrator approves it and resets the password.
      const unusable = await hashPassword(randomToken(32));
      await c.query(
        `INSERT INTO users(username, email, full_name_km, full_name_en, phone, gender, position, department_id, role_id, status, password_hash, must_change_password, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,true,$11)`,
        [v.data.username, v.data.email, v.data.full_name_km, v.data.full_name_en, v.data.phone, v.data.gender ?? null, v.data.position,
          v.data.department_id, v.data.role_id, unusable, req.user.id]);
    }
    await audit({ req, action: 'user.import', module: 'users', details: { created: valid.length, file: req.file.originalname?.slice(0, 100) } }, c);
    return valid.length;
  });
  res.status(201).json({ created, message: `${created} user(s) imported as pending.` });
}));

export default router;
