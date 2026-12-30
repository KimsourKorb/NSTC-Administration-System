// Check-in codes: the QR code printed on the front of a person's ID card, and the meal times of the cafeteria.
//
// A code is "NSTC1." followed by 22 random characters (128 bits): it says nothing about the person, so a stranger who
// scans a card learns nothing, and it cannot be guessed. The database searches by its SHA-256 and keeps the code itself
// encrypted, so a reprinted card can carry the same code. Replacing a code (lost card) ends the old one at once.
import { encrypt, decrypt, randomToken, sha256Hex } from './crypto.js';
import { getSetting } from './settings.js';

export const CODE_PREFIX = 'NSTC1.';
export const CODE_RE = /^NSTC1\.[A-Za-z0-9_-]{22}$/;
export const KINDS = { athlete: 'athletes', coach: 'coaches', official: 'officials' };
export const MEALS = ['breakfast', 'lunch', 'dinner'];
export const POINTS = ['training', 'meal', 'dormitory'];

export const codeHash = (code) => sha256Hex(String(code));
const newCode = () => `${CODE_PREFIX}${randomToken(16)}`;

async function insertCode(c, kind, id, userId) {
  const code = newCode();
  await c.query('INSERT INTO access_codes(person_type, person_id, code_hash, code_enc, created_by) VALUES ($1,$2,$3,$4,$5)',
    [kind, id, codeHash(code), encrypt(code), userId]);
  return code;
}

/** The person's current code, issued now if they have none. */
export async function currentCode(c, kind, id, userId = null) {
  const { rows: [row] } = await c.query('SELECT code_enc FROM access_codes WHERE person_type = $1 AND person_id = $2 AND revoked_at IS NULL', [kind, id]);
  if (row) return decrypt(row.code_enc);
  return insertCode(c, kind, id, userId);
}

/** End the person's code and issue a new one (the old card no longer scans). */
export async function replaceCode(c, kind, id, userId) {
  await c.query('UPDATE access_codes SET revoked_at = now(), revoked_by = $3 WHERE person_type = $1 AND person_id = $2 AND revoked_at IS NULL', [kind, id, userId]);
  return insertCode(c, kind, id, userId);
}

/** "HH:MM-HH:MM" (24-hour), start before end. */
export function parseRange(v) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(String(v || ''));
  if (!m) return null;
  const start = Number(m[1]) * 60 + Number(m[2]); const end = Number(m[3]) * 60 + Number(m[4]);
  return start < end ? { start, end } : null;
}

/** The date (YYYY-MM-DD) and minute of the day at the Centre, in its time zone. */
export async function localNow(now = new Date()) {
  const tz = await getSetting('locale.timezone');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute), timezone: tz };
}

/** The meal times from the settings, and which meal is being served at `minute` (null between meals). */
export async function mealTimes(minute) {
  const times = {};
  for (const m of MEALS) times[m] = await getSetting(`checkin.${m}`);
  const current = MEALS.find((m) => { const r = parseRange(times[m]); return r && minute >= r.start && minute < r.end; }) || null;
  return { times, current };
}
