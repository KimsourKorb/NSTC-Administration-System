// Applies migrations/*.sql in order, once each, under an advisory lock. Never drops data.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

const RUNTIME_GRANTS = `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nstc_app') THEN
    GRANT USAGE ON SCHEMA public TO nstc_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nstc_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nstc_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM nstc_app;
    REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM nstc_app;
  END IF;
END $$;`;

export async function migrate({ log = console.log } = {}) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    const { rows: [{ tracked }] } = await client.query("SELECT to_regclass('public.schema_migrations') IS NOT NULL AS tracked");
    const applied = tracked ? (await client.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n : 0;
    if (!applied) {
      // Never install over a database that already holds another application's tables.
      const { rows: foreign } = await client.query(
        // pg_class, not information_schema: the latter hides tables owned by other users.
        `SELECT c.relname AS table_name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm') AND c.relname <> 'schema_migrations' ORDER BY 1 LIMIT 10`);
      if (foreign.length) {
        throw new Error(`This database already contains tables that were not created by NSTC Admin (${foreign.map((t) => t.table_name).join(', ')}). `
          + 'Nothing was changed. Use an empty database (set DATABASE_URL), or for a local development database '
          + 'you no longer need, run: npm run db:setup -- --reset');
      }
    }
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const done = new Set(rows.map((r) => r.name));
    const files = fs.readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        log(`applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }
    await client.query(RUNTIME_GRANTS);
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    client.release();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  migrate()
    .then(() => { console.log('migrations up to date'); return pool.end(); })
    .catch((err) => { console.error(err.message); process.exit(1); });
}
