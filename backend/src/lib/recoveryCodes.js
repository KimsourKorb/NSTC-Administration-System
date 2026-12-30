import crypto from 'node:crypto';
import { hashPassword, verifyPassword } from './password.js';

// Ten codes of ten characters (50 bits each) from an alphabet without look-alikes (no 0/O, 1/I/L, U).
export const CODE_COUNT = 10;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 10;

function generate() {
  let s = '';
  for (let i = 0; i < LENGTH; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/** Upper case, without spaces or dashes, so "abcde fghij" and "ABCDE-FGHIJ" are the same code. */
export const normalise = (code) => String(code).toUpperCase().replace(/[\s-]/g, '');

/** Replaces the user's codes with a fresh set. Returns the plain codes, which are shown once and never stored. */
export async function replaceRecoveryCodes(client, userId) {
  const codes = Array.from({ length: CODE_COUNT }, generate);
  const hashes = await Promise.all(codes.map((c) => hashPassword(normalise(c))));
  await client.query('DELETE FROM mfa_recovery_codes WHERE user_id = $1', [userId]);
  await client.query('INSERT INTO mfa_recovery_codes(user_id, code_hash) SELECT $1, unnest($2::text[])', [userId, hashes]);
  return codes;
}

/**
 * Uses up one unused code if it matches. Rows are locked so the same code cannot be spent twice at once.
 * Returns the number of codes left, or null if the code is wrong or already used.
 */
export async function consumeRecoveryCode(client, userId, code) {
  const plain = normalise(code);
  const { rows } = await client.query(
    'SELECT id, code_hash FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL ORDER BY id FOR UPDATE', [userId]);
  let match = null;
  // Every unused hash is checked, so the time taken does not show which code matched.
  for (const r of rows) if ((await verifyPassword(r.code_hash, plain)) && !match) match = r;
  if (!match) return null;
  await client.query('UPDATE mfa_recovery_codes SET used_at = now() WHERE id = $1', [match.id]);
  return rows.length - 1;
}

export async function remainingRecoveryCodes(client, userId) {
  const { rows } = await client.query('SELECT count(*)::int AS n FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL', [userId]);
  return rows[0].n;
}
