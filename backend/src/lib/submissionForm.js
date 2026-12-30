// The form of a submission (New submission / Renew submission on a person's page): the details that change from season to
// season, as one flat form. They live on the person's record (phone, sport and `profile`), so a submission updates the
// person instead of making a second one, and the submission keeps a copy of what was filled in for its event.
import { z, optStr, optId, phone } from './validate.js';
import { MARITAL, OCCUPATIONS, choice, num, place, pruneValue, year } from './profile.js';

export const WORKING = ['civil_servant', 'contract_officer', 'private'];

// Khmer digits are common on this form (១៦៨, ២០១៨): these boxes are kept with 0–9.
const NUMERIC = ['height_cm', 'weight_kg', 'shoe_size', 'shirt_size', 'pants_size', 'phone', 'started_year', 'national_team_year', 'year'];
const latin = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k,
  typeof v === 'string' && NUMERIC.includes(k) ? v.trim().replace(/[០-៩]/g, (d) => String(d.charCodeAt(0) - 0x17e0)) : latin(v)])) : o);

export const detailsSchema = z.preprocess(latin, z.strictObject({
  height_cm: num(50, 260), weight_kg: num(15, 300), shoe_size: optStr(10), shirt_size: optStr(10), pants_size: optStr(10),
  sport_id: optId(), discipline: optStr(120), address: place.optional(),
  marital_status: z.enum(MARITAL, { message: 'Choose the family status' }), phone: phone(),
  started_year: year(), club: optStr(160), national_team_year: year(),
  occupation: choice(OCCUPATIONS), position: optStr(120), workplace: optStr(160), study_level: optStr(20), academic_year: optStr(20),
  certificate: z.strictObject({ name: optStr(160), year: year(), issuer: optStr(160) }).optional(), // coaches and officials
  best_result: z.strictObject({ result: optStr(120), competition: optStr(160), venue: optStr(120) }).optional(), // athletes
  sea_participated: choice(['yes', 'no']), sea_last: z.strictObject({ year: year(), result: optStr(80) }).optional(),
  national_championship: z.strictObject({ year: year(), venue: optStr(120), rank: optStr(60) }).optional(),
}));

/** Where someone works: the office (ការិយាល័យ) of civil servants, the unit of the others. */
const workKey = (p) => (p.occupation === 'private' ? 'unit' : 'office');
const workplace = (p) => p.work?.[workKey(p)] || p.work?.unit || p.work?.office;
const blank = (v) => v === undefined || v === null || v === '';
/** The entry of the latest year (the last one when no year is given). */
const latest = (rows = []) => rows.reduce((best, r) => (!best || (r.year ?? 0) >= (best.year ?? 0) ? r : best), undefined);
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => !blank(o?.[k])).map((k) => [k, o[k]]));

/** The form filled in from the person's record as it is now. */
export function detailsOf(kind, person) {
  const p = person.profile || {};
  const study = p.occupation === 'student' ? { workplace: p.school?.name, study_level: p.school?.grade, academic_year: p.school?.academic_year }
    : p.occupation === 'university' ? { workplace: p.university?.name, study_level: p.university?.year, academic_year: p.university?.academic_year } : {};
  const work = WORKING.includes(p.occupation) ? { position: p.work?.position, workplace: workplace(p) } : {};
  return pruneValue({
    ...pick(p, ['height_cm', 'weight_kg', 'shoe_size', 'shirt_size', 'pants_size', 'discipline', 'marital_status', 'started_year', 'club', 'national_team_year',
      'occupation', 'sea_participated']),
    sport_id: person.sport_id, phone: person.phone, address: pick(p.address, ['house', 'street', 'village', 'commune', 'district', 'province']), ...study, ...work,
    ...(kind === 'athlete' ? { best_result: pick(p.best_result, ['result', 'competition', 'venue']) } : { certificate: pick(latest(p.certificates), ['name', 'year', 'issuer']) }),
    sea_last: pick(latest(p.sea_games), ['year', 'result']), national_championship: pick(p.national_championship, ['year', 'venue', 'rank']),
  }) ?? {};
}

/**
 * The person's record after the form: { phone, sport_id, profile }. Everything the form does not ask for is kept.
 * @param {string} kind @param {any} person @param {Record<string, any>} d
 * @param {'new'|'renew'|'edit'} mode a new submission starts empty: boxes left empty keep what the record has. In a renewal
 *   or an edit the boxes show what the record has, so emptying one clears it. An edit corrects entries, it never adds one.
 */
export function applyDetails(kind, person, d, mode) {
  const keepBlank = mode === 'new';
  const p = structuredClone(person.profile || {});
  const value = (now, next) => (blank(next) ? (keepBlank ? now : undefined) : next);
  const group = (now, next, keys) => ({ ...(now || {}), ...Object.fromEntries(keys.map((k) => [k, value(now?.[k], next?.[k])])) });
  /** The latest entry of a list: corrected in place, or a new entry when `isNew` says it is another one. The record has room for 3: the oldest makes way. */
  const inList = (rows = [], next, keys, isNew) => {
    const now = latest(rows);
    const given = pick(next, keys);
    if (!Object.keys(given).length) return keepBlank ? rows : rows.filter((r) => r !== now);
    if (now && mode !== 'edit' && isNew(now, given)) {
      const oldest = rows.reduce((a, r) => ((r.year ?? 0) < (a.year ?? 0) ? r : a));
      return [...(rows.length < 3 ? rows : rows.filter((r) => r !== oldest)), given];
    }
    return now ? rows.map((r) => (r === now ? group(now, given, keys) : r)) : [given];
  };

  for (const k of ['height_cm', 'weight_kg', 'shoe_size', 'shirt_size', 'pants_size', 'discipline', 'marital_status', 'started_year', 'club', 'national_team_year',
    'occupation', 'sea_participated']) p[k] = value(p[k], d[k]);
  p.address = group(p.address, d.address, ['house', 'street', 'village', 'commune', 'district', 'province']);

  // Only the details of the chosen occupation are kept, as on the "Fill in details" page.
  if (p.occupation === 'student') {
    const s = group({ name: p.school?.name, grade: p.school?.grade, academic_year: p.school?.academic_year }, { name: d.workplace, grade: d.study_level, academic_year: d.academic_year }, ['name', 'grade', 'academic_year']);
    p.school = { ...(p.school || {}), ...s };
  } else delete p.school;
  if (p.occupation === 'university') {
    const s = group({ name: p.university?.name, year: p.university?.year, academic_year: p.university?.academic_year }, { name: d.workplace, year: d.study_level, academic_year: d.academic_year }, ['name', 'year', 'academic_year']);
    p.university = { ...(p.university || {}), ...s };
  } else delete p.university;
  if (WORKING.includes(p.occupation)) p.work = group({ ...(p.work || {}), [workKey(p)]: workplace(p) }, { position: d.position, [workKey(p)]: d.workplace }, ['position', workKey(p)]);
  else delete p.work;

  if (kind === 'athlete') p.best_result = group(p.best_result, d.best_result, ['result', 'competition', 'venue']);
  else {
    p.certificates = inList(p.certificates, d.certificate, ['name', 'year', 'issuer'], (now, next) => !blank(next.name) && !blank(now.name) && next.name !== now.name && next.year !== now.year);
    if (d.certificate?.name) p.has_certificates = 'yes';
  }
  p.sea_games = inList(p.sea_games, d.sea_last, ['year', 'result'], (now, next) => !blank(next.year) && !blank(now.year) && next.year !== now.year);
  p.national_championship = group(p.national_championship, d.national_championship, ['year', 'venue', 'rank']);
  return { phone: value(person.phone, d.phone) ?? null, sport_id: d.sport_id ?? person.sport_id, profile: pruneValue(p) ?? {} };
}
