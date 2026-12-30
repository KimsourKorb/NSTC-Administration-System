import { Router } from 'express';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, forbidden, notFound, conflict } from '../lib/errors.js';
import { parse, z, str, optStr, idParam } from '../lib/validate.js';
import { requirePerm } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { MODULES } from '../lib/rbac.js';

const router = Router();

const ROLE_SELECT = `
  SELECT r.id, r.key, r.name_km, r.name_en, r.description, r.scope, r.is_system, r.is_protected, r.requires_mfa, r.created_at, r.updated_at,
         (SELECT count(*)::int FROM users u WHERE u.role_id = r.id) AS user_count,
         COALESCE((SELECT array_agg(p.code ORDER BY p.code) FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = r.id), '{}') AS permissions
    FROM roles r`;

router.get('/permissions', requirePerm('roles.view'), ah(async (req, res) => {
  const { rows } = await pool.query('SELECT id, module, action, code FROM permissions ORDER BY module, id');
  res.json({ modules: Object.keys(MODULES), actions: ['view', 'create', 'edit', 'delete', 'approve', 'export', 'manage'], permissions: rows });
}));

router.get('/roles', requirePerm('roles.view'), ah(async (req, res) => {
  const { rows } = await pool.query(`${ROLE_SELECT} ORDER BY r.is_system DESC, r.id`);
  res.json(rows);
}));

// Lightweight list for role pickers.
router.get('/roles/options', ah(async (req, res) => {
  const { rows } = await pool.query('SELECT id, key, name_km, name_en, scope FROM roles ORDER BY id');
  res.json(req.user.isSuperAdmin ? rows : rows.filter((r) => r.key !== 'super_admin'));
}));

router.get('/roles/:id', requirePerm('roles.view'), ah(async (req, res) => {
  const { rows } = await pool.query(`${ROLE_SELECT} WHERE r.id = $1`, [idParam(req)]);
  if (!rows[0]) throw notFound('Role not found');
  res.json(rows[0]);
}));

const roleSchema = z.object({
  key: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,49}$/, 'Lowercase letters, digits and underscores'),
  name_km: str(100), name_en: str(100), description: optStr(500),
  scope: z.enum(['system', 'department']),
  requires_mfa: z.boolean().default(false),
  permissions: z.array(z.string().max(60)).max(200).default([]),
});

async function validPermissionIds(client, req, codes) {
  const unique = [...new Set(codes)];
  const { rows } = await client.query('SELECT id, code FROM permissions WHERE code = ANY($1)', [unique]);
  if (rows.length !== unique.length) {
    const known = new Set(rows.map((r) => r.code));
    throw badRequest('Unknown permissions', { fields: { permissions: unique.filter((c) => !known.has(c)).join(', ') } });
  }
  // Prevent privilege escalation: only grant permissions you hold.
  if (!req.user.isSuperAdmin) {
    const notHeld = unique.filter((c) => !req.user.permissions.has(c));
    if (notHeld.length) throw forbidden(`You cannot grant permissions you do not hold: ${notHeld.join(', ')}`);
  }
  return rows.map((r) => r.id);
}

router.post('/roles', requirePerm('roles.create', 'roles.manage'), ah(async (req, res) => {
  const b = parse(roleSchema, req.body);
  const role = await withTx(async (c) => {
    const ids = await validPermissionIds(c, req, b.permissions);
    const { rows } = await c.query(
      'INSERT INTO roles(key, name_km, name_en, description, scope, requires_mfa) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [b.key, b.name_km, b.name_en, b.description, b.scope, b.requires_mfa]);
    await c.query('INSERT INTO role_permissions(role_id, permission_id) SELECT $1, unnest($2::int[])', [rows[0].id, ids]);
    await audit({ req, action: 'role.create', module: 'roles', recordType: 'role', recordId: rows[0].id, details: { key: b.key, permissions: b.permissions } }, c);
    return (await c.query(`${ROLE_SELECT} WHERE r.id = $1`, [rows[0].id])).rows[0];
  });
  res.status(201).json(role);
}));

async function loadEditable(c, req, id) {
  const { rows } = await c.query('SELECT * FROM roles WHERE id = $1 FOR UPDATE', [id]);
  const r = rows[0];
  if (!r) throw notFound('Role not found');
  if (r.is_protected) throw forbidden('The Super Administrator role is protected and cannot be modified');
  if (req.user.role.id === r.id && !req.user.isSuperAdmin) throw forbidden('You cannot modify your own role');
  return r;
}

router.patch('/roles/:id', requirePerm('roles.edit'), ah(async (req, res) => {
  const id = idParam(req);
  const b = parse(roleSchema.omit({ permissions: true }).partial(), req.body);
  const role = await withTx(async (c) => {
    const r = await loadEditable(c, req, id);
    if (r.is_system && b.key && b.key !== r.key) throw forbidden('Built-in role keys cannot change');
    const fields = Object.keys(b);
    if (!fields.length) throw badRequest('Nothing to update');
    await c.query(`UPDATE roles SET ${fields.map((f, i) => `${f} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...fields.map((f) => b[f] ?? null)]);
    await audit({ req, action: 'role.update', module: 'roles', recordType: 'role', recordId: id,
      details: Object.fromEntries(fields.map((f) => [f, { from: r[f], to: b[f] }])) }, c);
    return (await c.query(`${ROLE_SELECT} WHERE r.id = $1`, [id])).rows[0];
  });
  res.json(role);
}));

router.put('/roles/:id/permissions', requirePerm('roles.manage'), ah(async (req, res) => {
  const id = idParam(req);
  const { permissions } = parse(z.object({ permissions: z.array(z.string().max(60)).max(200) }), req.body);
  const role = await withTx(async (c) => {
    const r = await loadEditable(c, req, id);
    const before = (await c.query('SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = $1', [id])).rows.map((x) => x.code);
    const ids = await validPermissionIds(c, req, permissions);
    // Non-super-admins also cannot remove permissions they do not hold.
    if (!req.user.isSuperAdmin) {
      const removedNotHeld = before.filter((p) => !permissions.includes(p) && !req.user.permissions.has(p));
      if (removedNotHeld.length) throw forbidden(`You cannot remove permissions you do not hold: ${removedNotHeld.join(', ')}`);
    }
    await c.query('DELETE FROM role_permissions WHERE role_id = $1', [id]);
    await c.query('INSERT INTO role_permissions(role_id, permission_id) SELECT $1, unnest($2::int[])', [id, ids]);
    const added = permissions.filter((p) => !before.includes(p));
    const removed = before.filter((p) => !permissions.includes(p));
    await audit({ req, action: 'role.permissions_change', module: 'roles', recordType: 'role', recordId: id, details: { role: r.key, added, removed } }, c);
    return (await c.query(`${ROLE_SELECT} WHERE r.id = $1`, [id])).rows[0];
  });
  res.json(role);
}));

router.delete('/roles/:id', requirePerm('roles.delete'), ah(async (req, res) => {
  const id = idParam(req);
  await withTx(async (c) => {
    const r = await loadEditable(c, req, id);
    if (r.is_system) throw forbidden('Built-in roles cannot be deleted');
    const { rows } = await c.query('SELECT count(*)::int AS n FROM users WHERE role_id = $1', [id]);
    if (rows[0].n) throw conflict(`This role is assigned to ${rows[0].n} user(s). Reassign them first.`);
    await c.query('DELETE FROM roles WHERE id = $1', [id]);
    await audit({ req, action: 'role.delete', module: 'roles', recordType: 'role', recordId: id, details: { key: r.key } }, c);
  });
  res.status(204).end();
}));

export default router;
