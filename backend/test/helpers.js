import request from 'supertest';
import { pool, withTx } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';
import { setPassword } from '../src/lib/password.js';
import { invalidateSettings } from '../src/lib/settings.js';
import { createApp } from '../src/app.js';
import config from '../src/config.js';

export const app = createApp();
export const PASSWORD = 'Strong-Test#Pass1';

/** Wipes the TEST database (refuses to run against anything not named *_test). */
export async function resetDb() {
  const { rows } = await pool.query('SELECT current_database() AS db');
  if (!rows[0].db.endsWith('_test')) throw new Error(`Refusing to reset non-test database ${rows[0].db}`);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate({ log: () => {} });
  await seed({ log: () => {} });
  invalidateSettings();
  config.mfaEnforced = false;
}

/** @param {{ username: string, role?: string, departmentId?: number|null, status?: string, mustChange?: boolean, email?: string }} u */
export async function createUser({ username, role = 'super_admin', departmentId = null, status = 'active', mustChange = false, email }) {
  return withTx(async (c) => {
    const { rows: [r] } = await c.query('SELECT id FROM roles WHERE key = $1', [role]);
    const { rows } = await c.query(
      `INSERT INTO users(username, email, full_name_km, full_name_en, role_id, department_id, status, password_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'!') RETURNING id`,
      [username, email || `${username}@example.gov.kh`, `ឈ្មោះ ${username}`, `Name ${username}`, r.id, departmentId, status]);
    await setPassword(c, rows[0].id, PASSWORD, { mustChange });
    return rows[0].id;
  });
}

/** A supertest agent that keeps the session cookie and sends the CSRF header. */
export async function login(username, password = PASSWORD) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ login: username, password });
  if (res.status !== 200) throw new Error(`login failed for ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  const csrf = res.body.csrfToken;
  const wrap = (method) => (url) => agent[method](url).set('x-csrf-token', csrf);
  return { agent, csrf, next: res.body.next, get: (url) => agent.get(url), post: wrap('post'), patch: wrap('patch'), put: wrap('put'), del: wrap('delete') };
}

/** Id of a general-purpose sport for test organizations (created on first use). */
export async function testSportId() {
  const { rows } = await pool.query(`INSERT INTO sports(code, name_km, name_en) VALUES ('GEN', 'ទូទៅ', 'General')
                                      ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id`);
  return rows[0].id;
}

export async function makeDepartment(s, code, name = code) {
  const res = await s.post('/api/departments').send({ code, name_km: `អង្គភាព ${name}`, name_en: `Department ${name}`,
    sport_id: await testSportId(), group_type: 'other', org_label: 'សហព័ន្ធ' });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body.id;
}

export const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
export { pool, request };
