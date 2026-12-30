// Person names: forms send last and given names; imports and older clients send full names.
// Full names "<last> <given>" are always stored for display, search and exports.
import { badRequest } from './errors.js';

export const NAME_PARTS = ['last_name_km', 'given_name_km', 'last_name_en', 'given_name_en'];
const join = (a, b) => [a, b].filter(Boolean).join(' ').trim() || null;

/**
 * Normalises `b` (validated body) in place. `sent` is the raw request body (the validator fills absent
 * optional fields with null), `current` the stored record when updating. Throws with field errors.
 */
export function resolveNames(b, sent, current = {}) {
  for (const k of [...NAME_PARTS, 'full_name_km', 'full_name_en']) if (!(k in sent)) delete b[k];
  const splitMode = NAME_PARTS.some((k) => k in sent);
  if (splitMode) {
    const m = Object.fromEntries(NAME_PARTS.map((k) => [k, k in b ? b[k] : current[k] ?? null]));
    const missing = NAME_PARTS.filter((k) => !m[k]);
    if (missing.length) throw badRequest('Some fields are invalid', { fields: Object.fromEntries(missing.map((k) => [k, 'Required'])) });
    Object.assign(b, m, { full_name_km: join(m.last_name_km, m.given_name_km), full_name_en: join(m.last_name_en, m.given_name_en) });
  } else {
    const missing = ['full_name_km', 'full_name_en'].filter((k) => (k in b || !current.id) && !b[k]);
    if (missing.length) throw badRequest('Some fields are invalid', { fields: Object.fromEntries(missing.map((k) => [k, 'Required'])) });
  }
}
