// Creates the first Super Administrator from environment variables (no default credentials exist).
//   SUPERADMIN_USERNAME, SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD, SUPERADMIN_NAME_EN, SUPERADMIN_NAME_KM
import { pool, withTx } from './pool.js';
import { migrate } from './migrate.js';
import { seed } from './seed.js';
import { checkPolicy, setPassword } from '../lib/password.js';
import { audit } from '../lib/audit.js';

const e = process.env;
async function main() {
  for (const k of ['SUPERADMIN_USERNAME', 'SUPERADMIN_EMAIL', 'SUPERADMIN_PASSWORD']) {
    if (!e[k]) throw new Error(`Set ${k}`);
  }
  await migrate(); await seed();
  await checkPolicy(e.SUPERADMIN_PASSWORD, { username: e.SUPERADMIN_USERNAME, email: e.SUPERADMIN_EMAIL });
  await withTx(async (c) => {
    const role = (await c.query("SELECT id FROM roles WHERE key = 'super_admin'")).rows[0];
    const exists = await c.query('SELECT id FROM users WHERE username = $1 OR email = $2', [e.SUPERADMIN_USERNAME, e.SUPERADMIN_EMAIL]);
    if (exists.rows[0]) throw new Error('A user with that username or email already exists');
    const { rows } = await c.query(
      `INSERT INTO users(username, email, full_name_km, full_name_en, role_id, status, password_hash)
       VALUES ($1,$2,$3,$4,$5,'active','!') RETURNING id`,
      [e.SUPERADMIN_USERNAME, e.SUPERADMIN_EMAIL, e.SUPERADMIN_NAME_KM || e.SUPERADMIN_NAME_EN || e.SUPERADMIN_USERNAME,
        e.SUPERADMIN_NAME_EN || e.SUPERADMIN_USERNAME, role.id]);
    await setPassword(c, rows[0].id, e.SUPERADMIN_PASSWORD);
    await audit({ userId: rows[0].id, username: e.SUPERADMIN_USERNAME, action: 'superadmin.bootstrap', module: 'users',
      recordType: 'user', recordId: rows[0].id, details: { via: 'cli' } }, c);
    console.log(`Super Administrator "${e.SUPERADMIN_USERNAME}" created (id ${rows[0].id}). MFA enrolment is required at first sign-in.`);
  });
}
main().then(() => pool.end()).catch((err) => { console.error(err.message); process.exit(1); });
