// The extra details asked for by the contract and the individual record (សលាកបត្រឯកត្តជន), stored in the
// `profile` jsonb column of athletes and coaches. Saving never requires a field; printing a form requires the ones the
// official lists use (lib/requiredDetails.js). Forms print what has been entered
// and leave the rest of the blanks for handwriting.
import { encrypt, decrypt } from './crypto.js';
import { z, optStr, optDate } from './validate.js';

export const year = () => z.union([z.literal(''), z.null(), z.coerce.number().int().min(1950).max(2100)]).optional().transform((v) => (v === '' || v == null ? null : v));
export const num = (min, max) => z.union([z.literal(''), z.null(), z.coerce.number().min(min).max(max)]).optional().transform((v) => (v === '' || v == null ? null : v));
export const choice = (values) => z.union([z.literal(''), z.null(), z.enum(values)]).optional().transform((v) => v || null);

export const BLOOD_GROUPS = ['A', 'B', 'AB', 'O'];
export const LANGUAGE_LEVELS = ['none', 'weak', 'fair', 'good', 'excellent'];
export const OCCUPATIONS = ['student', 'university', 'civil_servant', 'contract_officer', 'private', 'none'];
export const MARITAL = ['single', 'married'];
export const SECTORS = ['public', 'private']; // រដ្ឋ / ឯកជន
export const ENGAGEMENTS = ['agreement', 'volunteer']; // កិច្ចព្រមព្រៀង / ស្ម័គ្រចិត្ត
export const SHIFTS = ['morning', 'evening', 'full_time']; // ព្រឹក / ល្ងាច / ពេញម៉ោង
export const CLASS_DAYS = ['weekday', 'weekend']; // ចន្ទ-សុក្រ / សៅរ៍-អាទិត្យ
export const LIST_SHEETS = ['main', 'records', 'students', 'university', 'civil', 'bank', 'foreign']; // the official lists' sheets

/**
 * The shift as the forms tick it, also from words written before it was a choice ("ព្រឹក", "ព្រឹក.ល្ងាច", "Morning").
 * Same rule as migration 027.
 */
export function shiftOf(v) {
  if (typeof v !== 'string' || SHIFTS.includes(v)) return v;
  const t = v.replace(/[\s\u200b]+/g, '').toLowerCase();
  const am = /ព្រឹក|morning/.test(t); const pm = /ល្ងាច|រសៀល|យប់|evening|afternoon|night/.test(t);
  if ((am && pm) || /ពេញ|full/.test(t)) return 'full_time';
  return am ? 'morning' : pm ? 'evening' : v;
}
/** Class days and shift from one note as the official lists had it ("ព្រឹក" or "សៅរ៍-អាទិត្យ"), for the sample data. */
export const studyTime = (note) => (/សៅរ៍|អាទិត្យ/.test(note) ? { class_days: 'weekend', shift: 'full_time' } : { class_days: 'weekday', shift: shiftOf(note) });
const shift = () => z.preprocess(shiftOf, z.union([z.literal(''), z.null(), z.enum(SHIFTS)], { message: 'Choose morning, evening or full time' }).optional().transform((v) => v || null));

export const place = z.strictObject({
  house: optStr(30), street: optStr(60), village: optStr(80), commune: optStr(80), district: optStr(80), province: optStr(80),
});

// Social accounts are shown as links, so only well-formed values are accepted.
const facebook = () => z.union([z.literal(''), z.null(), z.string().trim().max(200)
  .regex(/^(https?:\/\/)?((www|m|web)\.)?(facebook|fb)\.com\/[A-Za-z0-9._\-/?=&%#]+$/i, 'Enter a Facebook address, e.g. www.facebook.com/name')]).optional().transform((v) => v || null);
const telegram = () => z.union([z.literal(''), z.null(), z.string().trim().max(64)
  .regex(/^(@?[A-Za-z][A-Za-z0-9_]{3,31}|\+?[0-9][0-9 ]{5,19})$/, 'Enter a Telegram username or phone number')]).optional().transform((v) => v || null);

export const profileSchema = z.strictObject({
  // Biography tab
  former_names: optStr(200), occupation_note: optStr(200), spouse_children: optStr(500), birth_city: optStr(200), residence: optStr(200),
  higher_education: optStr(500), foreign_languages: optStr(500), citizenship: optStr(100), current_job: optStr(200), national_league: optStr(200),
  facebook: facebook(), telegram: telegram(),
  // Contract
  ethnicity: optStr(60), father_name: optStr(120), father_job: optStr(120), mother_name: optStr(120), mother_job: optStr(120),
  email: z.union([z.literal(''), z.null(), z.email('Invalid email').max(200)]).optional().transform((v) => v || null), // athletes (coaches have their own e-mail field)
  birth_place: place.optional(), address: place.optional(),
  // Individual record
  blood_group: choice(BLOOD_GROUPS),
  height_cm: num(50, 260), weight_kg: num(15, 300), shoe_size: optStr(10), shirt_size: optStr(10), pants_size: optStr(10),
  discipline: optStr(120),
  best_result: z.strictObject({ result: optStr(120), discipline: optStr(120), competition: optStr(160), venue: optStr(120) }).optional(), // athletes
  started_year: year(), club: optStr(160), national_team_year: year(),
  has_certificates: choice(['yes', 'no']), // coaches
  certificates: z.array(z.strictObject({ name: optStr(160), year: year(), issuer: optStr(160) })).max(3, 'The form has room for 3').optional(),
  education_level: optStr(120),
  foreign_language: optStr(80), language_level: choice(LANGUAGE_LEVELS),
  occupation: choice(OCCUPATIONS),
  // The 2027 records and the official lists of students, university students and civil servants: class (ក្រុម), shift
  // (វេនសិក្សា), class days (ចន្ទ-សុក្រ / សៅរ៍-អាទិត្យ), generation (ជំនាន់), office and general department. Public / private and
  // department are on the lists only; unit (អង្គភាព) is on the 2026 records, which print the office when it is empty.
  school: z.strictObject({ grade: optStr(20), name: optStr(160), academic_year: optStr(20), province: optStr(80),
    class_name: optStr(20), shift: shift(), sector: choice(SECTORS) }).optional(),
  university: z.strictObject({ year: optStr(20), major: optStr(120), name: optStr(160), academic_year: optStr(20), province: optStr(80),
    generation: optStr(20), class_days: choice(CLASS_DAYS), shift: shift(), sector: choice(SECTORS) }).optional(),
  work: z.strictObject({ position: optStr(120), unit: optStr(160), ministry: optStr(160), province: optStr(80),
    office: optStr(160), department: optStr(160), general_department: optStr(160) }).optional(),
  marital_status: choice(MARITAL),
  id_card_no: optStr(30), id_card_expiry: optDate(), passport_no: optStr(30), passport_expiry: optDate(),
  national_championship: z.strictObject({ year: year(), discipline: optStr(120), venue: optStr(120), rank: optStr(60) }).optional(),
  sea_participated: choice(['yes', 'no']),
  sea_games: z.array(z.strictObject({ edition: optStr(20), year: year(), country: optStr(80), result: optStr(80) })).max(3, 'The form has room for 3').optional(),
  para_participated: choice(['yes', 'no']), // ASEAN Para Games (para teams)
  para_games: z.array(z.strictObject({ edition: optStr(20), year: year(), country: optStr(80), result: optStr(80) })).max(3, 'The form has room for 3').optional(),
  intl_participated: choice(['yes', 'no']),
  // Official lists: a record (athletes with one go on the record holders' list), how a foreign coach is engaged,
  // and the ACLEDA account in riel. The account is stored encrypted and shown only to people who may edit the record.
  record: optStr(120),
  // Filled in on the official list forms: the SEA Games / international results as written on the list (when empty,
  // they are made from the SEA Games and international entries), and the "ផ្សេងៗ" (notes) cell of each sheet.
  list_international: optStr(300),
  list_notes: z.strictObject(Object.fromEntries(LIST_SHEETS.map((k) => [k, optStr(200)]))).optional(),
  engagement: choice(ENGAGEMENTS),
  bank_account: z.union([z.literal(''), z.null(), z.string().trim().max(30).regex(/^[0-9][0-9 -]{3,28}[0-9]$/, 'Digits only (spaces and dashes allowed)')])
    .optional().transform((v) => v || null),
  international: z.array(z.strictObject({ competition: optStr(160), year: year(), country: optStr(80), result: optStr(80) })).max(3, 'The form has room for 3').optional(),
}).transform(prune);

/** Drop empty values so the stored JSON only holds what was entered (hoisted: used by the schema above). */
export function pruneValue(value) {
  if (Array.isArray(value)) {
    const rows = value.map(pruneValue).filter((v) => v !== undefined);
    return rows.length ? rows : undefined;
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) { const p = pruneValue(v); if (p !== undefined) out[k] = p; }
    return Object.keys(out).length ? out : undefined;
  }
  return value === null || value === undefined || value === '' ? undefined : value;
}
function prune(value) { return pruneValue(value) ?? {}; }

/** Before storing: the bank account is kept encrypted (bank_account_enc), never in plain text. */
export function sealProfile(profile, previous) {
  if (!profile) return profile;
  const { bank_account: account, ...rest } = profile;
  if (!account) return rest;
  // Unchanged account: keep the stored ciphertext, so saving the form does not count as a change in the audit trail.
  const old = previous?.bank_account_enc;
  if (old) { try { if (decrypt(old) === account) return { ...rest, bank_account_enc: old }; } catch { /* re-encrypt below */ } }
  return { ...rest, bank_account_enc: encrypt(account) };
}

/** Before showing: the bank account in plain text for people who may edit the record, otherwise left out. */
export function openProfile(profile, mayEdit) {
  if (!profile || !profile.bank_account_enc) return profile;
  const { bank_account_enc: sealed, ...rest } = profile;
  if (!mayEdit) return rest;
  try { return { ...rest, bank_account: decrypt(sealed) }; } catch { return rest; }
}
