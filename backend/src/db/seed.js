// Seeds reference data only: the permission catalogue and default roles. Idempotent; never touches user data.
// Existing roles keep any permission changes administrators have made (only missing roles are created).
import { pool, withTx } from './pool.js';
import { migrate } from './migrate.js';
import { MODULES, DEFAULT_ROLES, ALL_PERMISSIONS, SYSTEM_ORGANIZATIONS } from '../lib/rbac.js';

export async function seed({ log = console.log } = {}) {
  await withTx(async (c) => {
    for (const [module, actions] of Object.entries(MODULES)) {
      for (const action of actions) {
        await c.query('INSERT INTO permissions(module, action) VALUES ($1,$2) ON CONFLICT (module, action) DO NOTHING', [module, action]);
      }
    }
    for (const r of DEFAULT_ROLES) {
      const { rows } = await c.query(
        `INSERT INTO roles(key, name_km, name_en, description, scope, is_system, is_protected, requires_mfa)
         VALUES ($1,$2,$3,$4,$5,true,$6,$7) ON CONFLICT (key) DO NOTHING RETURNING id`,
        [r.key, r.name_km, r.name_en, r.description, r.scope, Boolean(r.is_protected), Boolean(r.requires_mfa)]);
      if (rows[0]) {
        await c.query(`INSERT INTO role_permissions(role_id, permission_id)
                       SELECT $1, id FROM permissions WHERE code = ANY($2) ON CONFLICT DO NOTHING`, [rows[0].id, r.permissions]);
        log(`created role ${r.key}`);
      }
    }
    // Built-in organizations: created once (by stable key), never overwritten, so administrators may rename them.
    for (const o of SYSTEM_ORGANIZATIONS) {
      if ((await c.query('SELECT 1 FROM departments WHERE system_key = $1', [o.system_key])).rowCount) continue;
      const codeTaken = (await c.query('SELECT 1 FROM departments WHERE code = $1', [o.code])).rowCount > 0;
      await c.query(
        `INSERT INTO departments(system_key, code, name_km, name_en, org_label, description) VALUES ($1,$2,$3,$4,$5,$6)`,
        [o.system_key, codeTaken ? null : o.code, o.name_km, o.name_en, o.org_label, o.description]);
      log(`created organization ${o.name_en}`);
    }
    // The protected super admin role always holds every permission, including ones added by later releases.
    await c.query(`INSERT INTO role_permissions(role_id, permission_id)
                   SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.key = 'super_admin' AND p.code = ANY($1)
                   ON CONFLICT DO NOTHING`, [ALL_PERMISSIONS]);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  migrate()
    .then(() => seed())
    .then(() => { console.log('seed complete'); return pool.end(); })
    .catch((err) => { console.error(err); process.exit(1); });
}
