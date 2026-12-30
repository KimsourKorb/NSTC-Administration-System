// Append-only, hash-chained audit log. Each row's hash covers its content and the previous hash,
// so any edit or deletion made directly in the database breaks verification (GET /api/audit/verify).
import { pool } from '../db/pool.js';
import { sha256Hex } from './crypto.js';

const LOCK = 727002;

// Key-sorted JSON so the hash does not depend on jsonb's internal key ordering.
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

function canonical(row) {
  return stable([row.occurred_at, row.user_id, row.username, row.action, row.module, row.record_type,
    row.record_id, row.outcome, row.ip, row.details, row.prev_hash]);
}

/**
 * @typedef {object} AuditEntry
 * @property {any} [req]  the request: the signed-in user, IP address and browser are taken from it
 * @property {number|string|null} [userId]
 * @property {string|null} [username]
 * @property {string} action
 * @property {string} module
 * @property {string|null} [recordType]
 * @property {number|string|null} [recordId]
 * @property {string} [outcome]  'success' unless given
 * @property {any} [details]
 */

/**
 * @param {AuditEntry} e
 * @param {import('pg').PoolClient} [client]  pass the transaction client to make the audit row atomic with the change
 */
export async function audit(e, client) {
  const req = e.req;
  const user = req?.user;
  const row = {
    user_id: e.userId ?? user?.id ?? null,
    username: e.username ?? user?.username ?? null,
    action: e.action,
    module: e.module,
    record_type: e.recordType ?? null,
    record_id: e.recordId != null ? String(e.recordId) : null,
    outcome: e.outcome || 'success',
    ip: req?.ip ?? null,
    user_agent: req?.get?.('user-agent')?.slice(0, 300) ?? null,
    details: JSON.parse(JSON.stringify(e.details ?? {})),
  };
  const run = async (c) => {
    await c.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    const prev = await c.query('SELECT hash FROM audit_logs ORDER BY id DESC LIMIT 1');
    row.prev_hash = prev.rows[0]?.hash ?? 'GENESIS';
    row.occurred_at = new Date().toISOString();
    row.hash = sha256Hex(canonical(row));
    await c.query(
      `INSERT INTO audit_logs (occurred_at, user_id, username, action, module, record_type, record_id, outcome, ip, user_agent, details, prev_hash, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [row.occurred_at, row.user_id, row.username, row.action, row.module, row.record_type, row.record_id,
        row.outcome, row.ip, row.user_agent, row.details, row.prev_hash, row.hash]);
  };
  if (client) return run(client);
  const c = await pool.connect();
  try { await c.query('BEGIN'); await run(c); await c.query('COMMIT'); }
  catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err; }
  finally { c.release(); }
}

/** Walk the chain and report the first broken link. */
export async function verifyChain() {
  const { rows } = await pool.query(
    `SELECT id, to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS occurred_at, user_id, username, action, module,
            record_type, record_id, outcome, host(ip) AS ip, details, prev_hash, hash
       FROM audit_logs ORDER BY id`);
  let prev = 'GENESIS';
  for (const r of rows) {
    if (r.prev_hash !== prev || sha256Hex(canonical(r)) !== r.hash) {
      return { valid: false, checked: rows.length, brokenAt: r.id };
    }
    prev = r.hash;
  }
  return { valid: true, checked: rows.length };
}

/** Field-level diff for audit details; never includes secrets. */
export function diff(before, after, fields) {
  const changes = {};
  for (const f of fields) {
    const a = before?.[f] ?? null; const b = after?.[f] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[f] = { from: a, to: b };
  }
  return changes;
}
