import { hash, verify } from '@node-rs/argon2';
import { getSetting } from './settings.js';
import { badRequest } from './errors.js';

// OWASP-recommended argon2id parameters (m=19 MiB, t=2, p=1).
const OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (pw) => hash(pw, OPTS);
export async function verifyPassword(hashStr, pw) {
  try { return await verify(hashStr, pw); } catch { return false; }
}

// A dummy hash so failed lookups take as long as real verifications (prevents user enumeration by timing).
let dummy;
export async function dummyVerify(pw) {
  dummy ??= await hashPassword('dummy-password-for-timing');
  await verifyPassword(dummy, pw);
}

/** @param {string} pw @param {{ username?: string|null, email?: string|null }} [who] the account, so the password cannot contain it */
export async function checkPolicy(pw, { username, email } = {}) {
  const errors = [];
  const min = await getSetting('password.min_length');
  if (typeof pw !== 'string' || pw.length < min) errors.push(`at least ${min} characters`);
  if (typeof pw === 'string') {
    if (pw.length > 128) errors.push('at most 128 characters');
    if (await getSetting('password.require_upper') && !/[A-Z]/.test(pw)) errors.push('an uppercase letter');
    if (await getSetting('password.require_lower') && !/[a-z]/.test(pw)) errors.push('a lowercase letter');
    if (await getSetting('password.require_digit') && !/\d/.test(pw)) errors.push('a digit');
    if (await getSetting('password.require_symbol') && !/[^A-Za-z0-9]/.test(pw)) errors.push('a symbol');
    const lower = pw.toLowerCase();
    if (username && lower.includes(String(username).toLowerCase())) errors.push('must not contain the username');
    if (email && lower.includes(String(email).split('@')[0].toLowerCase())) errors.push('must not contain the email name');
  }
  if (errors.length) throw badRequest(`Password does not meet the policy: ${errors.join(', ')}`, { field: 'password' });
}

/** Rejects reuse of the last N passwords. */
export async function checkHistory(client, userId, pw) {
  const n = await getSetting('password.history_count');
  if (!n) return;
  const { rows } = await client.query(
    'SELECT password_hash FROM password_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', [userId, n]);
  for (const r of rows) {
    if (await verifyPassword(r.password_hash, pw)) throw badRequest(`Password was used recently. Choose one not among your last ${n}.`, { field: 'password' });
  }
}

export async function setPassword(client, userId, pw, { mustChange = false } = {}) {
  const h = await hashPassword(pw);
  await client.query(
    'UPDATE users SET password_hash = $2, password_changed_at = now(), must_change_password = $3, failed_login_count = 0, locked_until = NULL WHERE id = $1',
    [userId, h, mustChange]);
  await client.query('INSERT INTO password_history(user_id, password_hash) VALUES ($1, $2)', [userId, h]);
}
