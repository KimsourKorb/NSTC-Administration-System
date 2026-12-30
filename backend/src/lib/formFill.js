// Fills the official forms (contract, individual record) with a person's details.
//
// A form is recognised by its structure: the number of blanks (dotted lines) and tick boxes found by formScan.
// Each layout lists what goes into its blanks, in reading order; a form type can have several (2026, 2027…). The uploaded PDF itself is kept untouched:
// the values are drawn on a transparent layer (pdfkit, which shapes Khmer correctly) and stamped on top (pdf-lib).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { PDFDocument as PdfLib } from 'pdf-lib';
import { scanPdf } from './formScan.js';
import { text as pdfText, fixGlyphMap, prepare } from './pdfText.js';

// Khmer OS Siemreap: the typeface of the official forms (LGPL-2.1+, see assets/fonts/LICENSE-KhmerOS.txt).
const FONT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts/KhmerOSsiemreap.ttf');

/* ---------- what goes where ---------- */

const IDENTITY = ['name_km', 'name_latin', 'gender', 'dob', 'ethnicity', 'nationality'];
const place = (p) => ['house', 'street', 'village', 'commune', 'district', 'province'].map((k) => `${p}_${k}`);
const PERIOD = ['period_months', 'period_days', 'from_day', 'from_month', 'to_day', 'to_month'];
const SIZES = ['height', 'weight', 'shoe', 'shirt', 'pants'];
const OCCUPATION = ['school_grade', 'school_name', 'school_year', 'school_province', 'uni_year', 'uni_major', 'uni_name', 'uni_academic_year', 'uni_province',
  'work_position', 'work_unit', 'work_ministry', 'work_province'];
const PAPERS = ['id_no', 'id_expiry', 'passport_no', 'passport_expiry'];
const rows = (n, keys) => Array.from({ length: n }, (_, i) => keys.map((k) => k.replace('#', i))).flat();
const SEA = rows(3, ['sea#_edition', 'sea#_year', 'sea#_country', 'sea#_result']);
const SKIP = null; // leader dots in front of tick boxes

const BLOOD = ['blood_A', 'blood_B', 'blood_AB', 'blood_O'];
const LANG = ['lang_none', 'lang_weak', 'lang_fair', 'lang_good', 'lang_excellent'];
const OCC = ['occ_student', 'occ_university', 'occ_civil_servant', 'occ_contract_officer', 'occ_private', 'occ_none'];
const MARITAL = ['marital_single', 'marital_married'];
// 2027 forms: the student, university and civil servant lines ask for more, with tick boxes for the shift and class days.
const OCCUPATION_2027 = ['school_class', 'school_year', 'school_name', 'school_province',
  'uni_year', 'uni_generation', 'uni_major', 'uni_academic_year', 'uni_name', 'uni_province',
  'work_position', 'work_office', 'work_general_department', 'work_ministry', 'work_province'];
const shifts = (p) => ['morning', 'evening', 'full_time'].map((s) => `${p}_${s}`);
const STUDY_2027 = [...shifts('school'), 'uni_weekday', 'uni_weekend', ...shifts('uni')];

/** Form types, keyed "<doc_kind>:<person_group>", with the layout of the 2026 forms. `fields` and `checks` follow the reading order of the form. */
export const FORMS = {
  'contract:athlete': { pages: 1, checks: [],
    fields: [...IDENTITY, 'birth_place', 'current_job', ...place('addr'), 'sport', 'father_name', 'father_job', 'mother_name', 'mother_job', 'phone', 'email', ...PERIOD] },
  'contract:coach': { pages: 1, checks: [],
    fields: [...IDENTITY, 'birth_place', 'current_job', ...place('addr'), 'sport', 'phone', 'email', ...PERIOD] },
  'record:athlete': { pages: 2,
    fields: [...IDENTITY, ...place('bp'), SKIP, ...SIZES, 'sport', 'discipline', 'best_result', 'best_discipline', 'best_competition', 'best_venue',
      'started_year', 'club', 'national_year', 'education', 'language', ...OCCUPATION, SKIP, ...PAPERS, ...place('addr'), 'phone', 'email',
      'nat_year', 'nat_discipline', 'nat_venue', 'nat_rank', SKIP, ...SEA, SKIP, ...rows(3, ['intl#_competition', 'intl#_country', 'intl#_result'])],
    checks: [...BLOOD, ...LANG, ...OCC, ...MARITAL, 'sea_yes', 'sea_no', 'intl_yes', 'intl_no'] },
  'record:coach': { pages: 2,
    fields: [...IDENTITY, ...place('bp'), SKIP, ...SIZES, 'sport', 'discipline', 'started_year', 'club', 'national_year',
      SKIP, ...rows(3, ['cert#_name', 'cert#_year', 'cert#_issuer']), 'education', 'language', ...OCCUPATION, SKIP, ...PAPERS, ...place('addr'), 'phone', 'email',
      'nat_year', 'nat_venue', 'nat_rank', SKIP, ...SEA, SKIP, ...rows(3, ['intl#_competition', 'intl#_year', 'intl#_country', 'intl#_result'])],
    checks: [...BLOOD, 'cert_yes', 'cert_no', ...LANG, ...OCC, ...MARITAL, 'sea_yes', 'sea_no', 'intl_yes', 'intl_no'] },
};
export const FORM_KEYS = Object.keys(FORMS);

const RESULTS_ATHLETE = ['nat_year', 'nat_discipline', 'nat_venue', 'nat_rank', ...SEA, ...rows(3, ['intl#_competition', 'intl#_country', 'intl#_result'])];
const RESULTS_COACH = ['nat_year', 'nat_venue', 'nat_rank', ...SEA, ...rows(3, ['intl#_competition', 'intl#_year', 'intl#_country', 'intl#_result'])];
const CONTACT = [...PAPERS, ...place('addr'), 'phone', 'email'];
const recordCoach2027 = (beforeCerts) => [...IDENTITY, ...place('bp'), ...SIZES, 'sport', 'discipline', 'started_year', 'club', 'national_year',
  ...beforeCerts, ...rows(3, ['cert#_name', 'cert#_year', 'cert#_issuer']), 'education', 'language', ...OCCUPATION_2027, ...CONTACT, ...RESULTS_COACH];
/**
 * Every layout the system knows, told apart by the number of blanks and tick boxes. The contracts of 2027 have the same
 * blanks as those of 2026. On the para teams' records the "sea" rows are the ASEAN Para Games (see buildValues).
 */
export const LAYOUTS = [
  ...FORM_KEYS.map((key) => ({ key, ...FORMS[key] })),
  { key: 'record:athlete', pages: 2,
    fields: [...IDENTITY, ...place('bp'), ...SIZES, 'sport', 'discipline', 'best_result', 'best_discipline', 'best_competition', 'best_venue',
      'started_year', 'club', 'national_year', 'education', 'language', ...OCCUPATION_2027, ...CONTACT, ...RESULTS_ATHLETE],
    checks: [...BLOOD, ...LANG, ...OCC, ...STUDY_2027, ...MARITAL, 'sea_yes', 'sea_no', 'intl_yes', 'intl_no'] },
  // The development team's coach record has leader dots in front of the "has a certificate" boxes, the para team's has none.
  ...[[SKIP], []].map((beforeCerts) => ({ key: 'record:coach', pages: 2, fields: recordCoach2027(beforeCerts),
    checks: [...BLOOD, 'cert_yes', 'cert_no', ...LANG, ...OCC, ...STUDY_2027, ...MARITAL, 'sea_yes', 'sea_no', 'intl_yes', 'intl_no'] })),
];
/** The layout of a scanned form: the one of its type with as many blanks and tick boxes. */
const matches = (def, pages) => pages.length === def.pages && pages.reduce((n, p) => n + p.blanks.length, 0) === def.fields.length
  && pages.reduce((n, p) => n + p.boxes.length, 0) === def.checks.length;
export function layoutOf(formKey, pages) {
  const def = LAYOUTS.find((d) => d.key === formKey && matches(d, pages));
  if (!def) throw new Error(`No layout for ${formKey}`);
  return def;
}

/** The para teams: their record asks for the ASEAN Para Games where the others ask for the SEA Games. */
export const PARA_TEAMS = ['youth_para', 'national_para'];

/* ---------- recognising an upload ---------- */

/**
 * Split an uploaded PDF into the forms it contains. One file may hold a single form or several in a row
 * (the Centre keeps the four forms of a team in one document).
 * Returns { forms: [{ key, pages: [from, to], bytes, layout, games }], unrecognised: [{ page, blanks, boxes }] }.
 */
export async function recogniseForms(buffer) {
  let scanned;
  try { scanned = await scanPdf(buffer); } catch { throw Object.assign(new Error('unreadable'), { code: 'unreadable_pdf' }); }
  const src = await PdfLib.load(buffer, { ignoreEncryption: false });
  const forms = []; const unrecognised = [];
  let i = 0;
  while (i < scanned.length) {
    const def = LAYOUTS.find((d) => matches(d, scanned.slice(i, i + d.pages)));
    const hit = def && { key: def.key, len: def.pages };
    if (!hit) { unrecognised.push({ page: i + 1, blanks: scanned[i].blanks.length, boxes: scanned[i].boxes.length }); i += 1; continue; }
    const part = await PdfLib.create();
    const idx = Array.from({ length: hit.len }, (_, k) => i + k);
    (await part.copyPages(src, idx)).forEach((p) => part.addPage(p));
    const bytes = Buffer.from(await part.save());
    const layout = await scanPdf(bytes);
    forms.push({ key: hit.key, pages: [i + 1, i + hit.len], bytes, layout, games: layout.find((p) => p.games)?.games ?? null });
    i += hit.len;
  }
  return { forms, unrecognised };
}

/* ---------- a person's details → what to print ---------- */

const KH_DIGITS = '០១២៣៤៥៦៧៨៩';
export const kh = (v) => String(v).replace(/\d/g, (d) => KH_DIGITS[d]);
const MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
const parts = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(0, 10).split('-').map(Number) : null);
export const longDate = (iso) => { const p = parts(iso); return p ? `${kh(String(p[2]).padStart(2, '0'))} ${MONTHS[p[1] - 1]} ${kh(p[0])}` : ''; };
const shortDate = (iso) => { const p = parts(iso); return p ? kh(`${String(p[2]).padStart(2, '0')}/${String(p[1]).padStart(2, '0')}/${p[0]}`) : ''; };
const OCC_LABEL = { student: 'សិស្ស', university: 'និស្សិត', civil_servant: 'មន្ត្រីរាជការ', contract_officer: 'មន្ត្រីជាប់កិច្ចសន្យា', private: 'ការងារឯកជន', none: 'គ្មានការងារ' };

/** Grade and class as the 2027 form asks for them, "11A" (a grade already written with its class stays as it is). */
const classOf = (sc) => { const g = String(sc.grade || '').trim(); const c = String(sc.class_name || '').trim(); return g && c && !g.toUpperCase().endsWith(c.toUpperCase()) ? `${g}${c}` : g || c; };

function nationalityName(code) {
  if (!code) return '';
  if (code === 'KH') return 'ខ្មែរ';
  try { return new Intl.DisplayNames(['km'], { type: 'region' }).of(code) || code; } catch { return code; }
}

/** Whole months and remaining days from the first to the last day of the training period (both included). */
export function periodLength(startIso, endIso) {
  const s = parts(startIso); const e = parts(endIso);
  if (!s || !e) return null;
  const start = new Date(Date.UTC(s[0], s[1] - 1, s[2])); const end = new Date(Date.UTC(e[0], e[1] - 1, e[2] + 1)); // day after the last day
  if (end <= start) return null;
  let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  const anchor = (m) => { const d = new Date(Date.UTC(s[0], s[1] - 1 + m, 1)); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(s[2], last)); return d; };
  if (anchor(months) > end) months -= 1;
  const days = Math.round((end.getTime() - anchor(months).getTime()) / 86400000);
  return { months, days };
}

/**
 * person: a row of athletes / coaches (with sport_name_km, profile…); template: { team, period_start, period_end };
 * extra: { passport: { doc_number, expiry_date } | null }.
 */
export function buildValues(person, template = {}, extra = {}) {
  const f = person.profile || {};
  const t = {}; const checks = new Set();
  const put = (k, v) => { if (v !== undefined && v !== null && String(v).trim() !== '') t[k] = String(v).trim(); };

  put('name_km', person.full_name_km);
  put('name_latin', person.full_name_en && person.full_name_en !== person.full_name_km ? person.full_name_en.toUpperCase() : '');
  put('gender', person.gender === 'female' ? 'ស្រី' : person.gender === 'male' ? 'ប្រុស' : '');
  put('dob', longDate(person.date_of_birth));
  put('ethnicity', f.ethnicity);
  put('nationality', nationalityName(person.nationality));
  const bp = f.birth_place || {}; const addr = f.address || {};
  for (const k of ['house', 'street', 'village', 'commune', 'district', 'province']) { put(`bp_${k}`, bp[k]); put(`addr_${k}`, addr[k]); }
  put('birth_place', [bp.house && `ផ្ទះលេខ ${bp.house}`, bp.street && `ផ្លូវលេខ ${bp.street}`, bp.village && `ភូមិ${bp.village}`, bp.commune && `ឃុំ/សង្កាត់${bp.commune}`,
    bp.district && `ស្រុក/ខណ្ឌ${bp.district}`, bp.province && `រាជធានី/ខេត្ត${bp.province}`].filter(Boolean).join(' ') || f.birth_city);
  put('current_job', f.current_job || [OCC_LABEL[f.occupation], f.work?.position].filter(Boolean).join(' - '));
  put('sport', person.sport_name_km || person.sport_name_en);
  for (const k of ['father_name', 'father_job', 'mother_name', 'mother_job']) put(k, f[k]);
  put('phone', person.phone);
  put('email', person.email || f.email);

  const len = periodLength(template.period_start, template.period_end);
  if (len) {
    const s = parts(template.period_start); const e = parts(template.period_end);
    put('period_months', kh(len.months)); put('period_days', kh(len.days));
    put('from_day', kh(s[2])); put('from_month', MONTHS[s[1] - 1]); put('to_day', kh(e[2])); put('to_month', MONTHS[e[1] - 1]);
  }

  if (f.blood_group) checks.add(`blood_${f.blood_group}`);
  put('height', f.height_cm != null ? `${kh(f.height_cm)} ស.ម` : ''); put('weight', f.weight_kg != null ? `${kh(f.weight_kg)} គ.ក` : '');
  put('shoe', f.shoe_size); put('shirt', f.shirt_size); put('pants', f.pants_size);
  put('discipline', f.discipline);
  const best = f.best_result || {};
  put('best_result', best.result); put('best_discipline', best.discipline); put('best_competition', best.competition); put('best_venue', best.venue);
  put('started_year', f.started_year != null ? kh(f.started_year) : ''); put('club', f.club); put('national_year', f.national_team_year != null ? kh(f.national_team_year) : '');
  const certs = f.certificates || [];
  certs.slice(0, 3).forEach((c, i) => { put(`cert${i}_name`, c.name); put(`cert${i}_year`, c.year != null ? kh(c.year) : ''); put(`cert${i}_issuer`, c.issuer); });
  const yesNo = (flag, list, key) => { const v = flag || (list.length ? 'yes' : null); if (v) checks.add(`${key}_${v}`); };
  yesNo(f.has_certificates, certs, 'cert');
  put('education', f.education_level || person.qualification);
  put('language', f.foreign_language); if (f.language_level) checks.add(`lang_${f.language_level}`);
  if (f.occupation) checks.add(`occ_${f.occupation}`);
  const sc = f.school || {}; const un = f.university || {}; const wk = f.work || {};
  put('school_grade', sc.grade); put('school_class', classOf(sc)); put('school_name', sc.name); put('school_year', sc.academic_year); put('school_province', sc.province);
  put('uni_year', un.year); put('uni_major', un.major); put('uni_name', un.name); put('uni_academic_year', un.academic_year); put('uni_province', un.province);
  put('uni_generation', un.generation);
  if (sc.shift) checks.add(`school_${sc.shift}`); if (un.shift) checks.add(`uni_${un.shift}`); if (un.class_days) checks.add(`uni_${un.class_days}`);
  put('work_position', wk.position); put('work_unit', wk.unit || wk.office); put('work_office', wk.office || wk.unit); put('work_general_department', wk.general_department); put('work_ministry', wk.ministry); put('work_province', wk.province);
  if (f.marital_status) checks.add(`marital_${f.marital_status}`);
  put('id_no', f.id_card_no || person.national_id); put('id_expiry', shortDate(f.id_card_expiry));
  put('passport_no', f.passport_no || extra.passport?.doc_number); put('passport_expiry', shortDate(f.passport_expiry || (!f.passport_no && extra.passport?.expiry_date) || ''));
  const nat = f.national_championship || {};
  put('nat_year', nat.year != null ? kh(nat.year) : ''); put('nat_discipline', nat.discipline); put('nat_venue', nat.venue); put('nat_rank', nat.rank);
  const para = PARA_TEAMS.includes(template.team);
  const sea = (para ? f.para_games : f.sea_games) || []; const intl = f.international || [];
  sea.slice(0, 3).forEach((r, i) => { put(`sea${i}_edition`, r.edition); put(`sea${i}_year`, r.year != null ? kh(r.year) : ''); put(`sea${i}_country`, r.country); put(`sea${i}_result`, r.result); });
  intl.slice(0, 3).forEach((r, i) => { put(`intl${i}_competition`, r.competition); put(`intl${i}_year`, r.year != null ? kh(r.year) : ''); put(`intl${i}_country`, r.country); put(`intl${i}_result`, r.result); });
  yesNo(para ? f.para_participated : f.sea_participated, sea, 'sea'); yesNo(f.intl_participated, intl, 'intl');
  return { text: t, checks };
}

/** Short Khmer names of the blanks, printed by the layout check so an administrator can see what lands where. */
const LABELS = {
  name_km: 'ឈ្មោះ', name_latin: 'ឡាតាំង', gender: 'ភេទ', dob: 'ថ្ងៃកំណើត', ethnicity: 'ជនជាតិ', nationality: 'សញ្ជាតិ', birth_place: 'ទីកន្លែងកំណើត', current_job: 'មុខរបរ',
  house: 'ផ្ទះ', street: 'ផ្លូវ', village: 'ភូមិ', commune: 'ឃុំ', district: 'ស្រុក', province: 'ខេត្ត', sport: 'កីឡា', father_name: 'ឪពុក', father_job: 'មុខរបរឪពុក',
  mother_name: 'ម្ដាយ', mother_job: 'មុខរបរម្ដាយ', phone: 'ទូរស័ព្ទ', email: 'អ៊ីមែល', period_months: 'ខែ', period_days: 'ថ្ងៃ', from_day: 'ថ្ងៃ', from_month: 'ខែ', to_day: 'ថ្ងៃ', to_month: 'ខែ',
  height: 'កម្ពស់', weight: 'ទម្ងន់', shoe: 'ជើង', shirt: 'អាវ', pants: 'ខោ', discipline: 'វិញ្ញាសា', best_result: 'ឯតទគ្គកម្ម', best_discipline: 'វិញ្ញាសា', best_competition: 'ការប្រកួត',
  best_venue: 'ទីកន្លែង', started_year: 'ឆ្នាំ', club: 'ក្លឹប', national_year: 'ឆ្នាំ', education: 'កម្រិតវប្បធម៌', language: 'ភាសា', school_grade: 'ថ្នាក់', school_name: 'សាលា',
  school_year: 'ឆ្នាំសិក្សា', school_province: 'ខេត្ត', uni_year: 'ឆ្នាំទី', uni_major: 'ឯកទេស', uni_name: 'សាកលវិទ្យាល័យ', uni_academic_year: 'ឆ្នាំសិក្សា', uni_province: 'ខេត្ត',
  work_position: 'តួនាទី', work_unit: 'អង្គភាព', work_ministry: 'ក្រសួង', work_province: 'ខេត្ត', id_no: 'លេខអត្តសញ្ញាណ', id_expiry: 'សុពលភាព', passport_no: 'លេខលិខិតឆ្លងដែន',
  passport_expiry: 'សុពលភាព', nat_year: 'ឆ្នាំ', nat_discipline: 'វិញ្ញាសា', nat_venue: 'ទីកន្លែង', nat_rank: 'ចំណាត់ថ្នាក់',
  school_class: 'ថ្នាក់', uni_generation: 'ជំនាន់', work_office: 'ការិយាល័យ', work_general_department: 'អគ្គនាយកដ្ឋាន',
  edition: 'លើកទី', year: 'ឆ្នាំ', country: 'ប្រទេស', result: 'ចំណាត់ថ្នាក់', competition: 'ការប្រកួត', name: 'សញ្ញាបត្រ', issuer: 'ផ្ដល់ដោយ',
};
const labelOf = (key) => LABELS[key] || LABELS[key.replace(/^(bp|addr|sea\d|intl\d|cert\d)_/, '')] || key;

/** Values for the layout check: every blank shows its own name and every box is ticked. */
export function previewValues(formKey, layout) {
  const def = layoutOf(formKey, layout);
  return { text: Object.fromEntries(def.fields.filter(Boolean).map((k) => [k, labelOf(k)])), checks: new Set(def.checks) };
}

/* ---------- what will stay blank ---------- */

const filledIn = (v) => v !== undefined && v !== null && String(v).trim() !== '';
/**
 * The parts of the forms that are not filled in yet and will stay blank for handwriting, as [{ key, km, en }].
 * Only what applies to the person is listed (a school student has no university); the required details are not repeated
 * here (lib/requiredDetails.js), nor what many people simply do not have (house number, street, e-mail, passport).
 * @param {any} person @param {{ kind: string, para?: boolean }} opts
 */
export function openDetails(person, { kind, para = false }) {
  const f = person.profile || {}; const athlete = kind === 'athlete';
  const all = (o, keys) => keys.every((k) => filledIn(o?.[k]));
  const list = [];
  const need = (ok, key, km, en) => { if (!ok) list.push({ key, km, en }); };
  const taken = (flag, rows) => flag === 'no' || Boolean(rows?.some((r) => filledIn(r?.result))); // "yes" needs at least one entry
  const PLACE = ['village', 'commune', 'district', 'province'];
  need(person.photo_key, 'photo', 'រូបថត', 'Photo');
  need(filledIn(f.ethnicity), 'ethnicity', 'ជនជាតិ', 'Ethnicity');
  need(all(f.birth_place, PLACE), 'birth_place', 'ទីកន្លែងកំណើត', 'Place of birth');
  need(all(f.address, PLACE), 'address', 'អាសយដ្ឋានបច្ចុប្បន្ន', 'Current address');
  if (athlete) need(all(f, ['father_name', 'father_job', 'mother_name', 'mother_job']), 'parents', 'ឪពុកម្ដាយ', 'Parents');
  need(filledIn(f.blood_group), 'blood_group', 'ក្រុមឈាម', 'Blood group');
  need(all(f, ['weight_kg', 'pants_size']), 'sizes', 'ទម្ងន់ និងទំហំខោ', 'Weight and trouser size');
  if (athlete) need(all(f.best_result, ['result', 'discipline', 'competition', 'venue']), 'best_result', 'ឯតទគ្គកម្មល្អបំផុតចុងក្រោយ', 'Latest best result');
  need(all(f, ['started_year', 'club']), 'training', athlete ? 'ឆ្នាំចាប់ផ្ដើមហ្វឹកហាត់ និងក្លឹប' : 'ឆ្នាំចូលបង្ហាត់ និងក្លឹប', athlete ? 'Year training started and club' : 'Year coaching started and club');
  if (!athlete) need(f.has_certificates === 'no' || f.certificates?.some((c) => filledIn(c?.name)), 'certificates', 'សញ្ញាបត្រគ្រូបង្វឹក', 'Coaching certificates');
  need(filledIn(f.education_level) || filledIn(person.qualification), 'education', 'កម្រិតវប្បធម៌', 'Education level');
  need(filledIn(f.language_level), 'language', 'ភាសាបរទេស', 'Foreign language');
  if (f.occupation === 'civil_servant' || f.occupation === 'contract_officer') need(filledIn(f.work?.general_department), 'general_department', 'អគ្គនាយកដ្ឋាន', 'General department');
  need(filledIn(f.marital_status), 'marital_status', 'ស្ថានភាពគ្រួសារ', 'Family status');
  if (!person.nationality || person.nationality === 'KH') need(filledIn(f.id_card_expiry), 'id_card_expiry', 'សុពលភាពអត្តសញ្ញាណប័ណ្ណ', 'ID card valid until');
  need(all(f.national_championship, ['year', 'venue', 'rank']), 'national_championship', 'ប្រកួតជើងឯកទូទាំងប្រទេសចុងក្រោយ', 'Latest national championship');
  if (para) need(taken(f.para_participated, f.para_games), 'para_games', 'កីឡាអាស៊ានប៉ារ៉ាហ្គេម', 'ASEAN Para Games');
  else need(taken(f.sea_participated, f.sea_games), 'sea_games', 'កីឡាស៊ីហ្គេម', 'SEA Games');
  need(taken(f.intl_participated, f.international), 'international', 'ការប្រកួតអន្តរជាតិ', 'International competitions');
  return list;
}

/* ---------- drawing ---------- */

// How much of the line a value may use (Khmer OS Siemreap: ink reaches about 0.95 em above the baseline for
// upper vowels and 0.45 em below for subscript consonants).
const INK_UP = 0.95; const INK_DOWN = 0.45;
const PAD = 3;               // space kept clear at each end of a blank (less in very short blanks)
const MARGIN = 40;           // a blank that ends its line may run into the right margin, up to this distance from the page edge
const MIN_ONE_LINE = 0.72;   // a value on one line may shrink to 72 % of the form's text size…
const MIN_TWO_LINES = 0.55;  // …and, split over two lines, to 55 %
const LEADING = 1.3;         // line spacing of a two-line value, in em
const FRAME_LINE = 0.8;      // the frame line drawn around the printed photo, in points
const BOLD = 0.045;          // outline added to the letters for bold (Khmer OS Siemreap has no bold face), in em

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('km', { granularity: 'word' }) : null;
const KHMER_LETTER = /[\u1780-\u17DD\u19E0-\u19FF]/; // Khmer letters and signs (not Khmer digits ០-៩)
/**
 * Places where a value may be split over two lines: at a space, or between two Khmer words (found with the ICU
 * dictionary). Numbers, dates and Latin words are never split; a school year (2026-2027) may be split after its dash.
 */
export function breakPoints(text) {
  const points = new Set();
  for (let i = 1; i < text.length; i += 1) if (text[i - 1] === ' ' && text[i] !== ' ') points.add(i);
  const years = /^\s*\d{4}\s*[-–]\s*(?=\d{4}\s*$)/.exec(text); if (years) points.add(years[0].length);
  if (segmenter) {
    let at = 0;
    for (const seg of segmenter.segment(text)) {
      at += seg.segment.length;
      if (at < text.length && KHMER_LETTER.test(text[at - 1]) && KHMER_LETTER.test(text[at])) points.add(at);
    }
  }
  return [...points].sort((a, b) => a - b);
}

/** Baseline distance to the nearest line with a blank above and below, per blank; capped at the usual line pitch. */
function lineGaps(blanks) {
  const ys = [...new Set(blanks.map((b) => Math.round(b.y * 2) / 2))].sort((a, b) => b - a);
  const steps = ys.slice(1).map((y, i) => ys[i] - y).filter((d) => d > 6).sort((a, b) => a - b);
  const pitch = steps.length ? steps[Math.floor(steps.length / 2)] : 18.6;
  return (b) => {
    const y = Math.round(b.y * 2) / 2; const k = ys.indexOf(y);
    const above = k > 0 ? ys[k - 1] - y : pitch; const below = k >= 0 && k < ys.length - 1 ? y - ys[k + 1] : pitch;
    return { above: Math.min(above, pitch), below: Math.min(below, pitch) };
  };
}

/**
 * Work out how a value fits its blank, trying in order:
 *   1. one line at the form's text size, inside the blank;
 *   2. the same, letting a blank that ends its line run into the right margin;
 *   3. one line, smaller (down to 72 %);
 *   4. two lines, split between words (down to 55 %), kept clear of the lines above and below;
 *   5. two lines at the smallest size with the end cut off and marked "…" (reported, so it can be shortened).
 * Returns { size, lines: [string], x0, x1 (the span to centre in), cut }.
 */
function fit(doc, value, blank, gap, rightLimit) {
  const base = Math.min(blank.size || 11, 12);
  const pad = Math.min(PAD, blank.w * 0.1);
  const width = (t, size) => doc.fontSize(size).widthOfString(t);
  const inBlank = { x0: blank.x, x1: blank.x + blank.w };
  const wide = { x0: blank.x, x1: Math.max(blank.x + blank.w, rightLimit ?? 0) };
  const room = (span) => Math.max(span.x1 - span.x0 - 2 * pad, 8);
  const w = width(value, base);
  if (w <= room(inBlank)) return { size: base, lines: [value], ...inBlank, cut: false };
  // Running into the margin: start where the blank starts and take only the room needed.
  if (w <= room(wide)) return { size: base, lines: [value], x0: wide.x0, x1: wide.x0 + w + 2 * pad, cut: false };
  const span = wide; const R = room(span);
  const one = (base * R) / w;
  if (one >= base * MIN_ONE_LINE) return { size: Math.floor(one * 20) / 20, lines: [value], ...span, cut: false };
  // Two lines: the block must stay clear of the text on the lines above and below.
  const slot = (gap.above - INK_DOWN * base) + (gap.below - INK_UP * base) - 1;
  const maxTwo = Math.min(base, slot / (LEADING + INK_UP + INK_DOWN));
  let best = null;
  for (const at of breakPoints(value)) {
    const a = value.slice(0, at).trim(); const b = value.slice(at).trim();
    if (!a || !b) continue;
    const longest = Math.max(width(a, 10), width(b, 10)) / 10; // width per point of size
    if (!best || longest < best.longest) best = { lines: [a, b], longest };
  }
  if (best) {
    const size = Math.min(maxTwo, R / best.longest);
    if (size >= base * MIN_TWO_LINES) return { size: Math.floor(size * 20) / 20, lines: best.lines, ...span, cut: false };
  }
  // Nowhere to split, or too long even for two lines.
  if (!best && one >= base * MIN_TWO_LINES) return { size: Math.floor(one * 20) / 20, lines: [value], ...span, cut: false };
  const size = Math.max(base * MIN_TWO_LINES, Math.min(maxTwo, base * MIN_ONE_LINE));
  const lines = []; let rest = value;
  for (let n = 0; n < 2 && rest; n += 1) {
    if (width(rest, size) <= R) { lines.push(rest); rest = ''; break; }
    const pts = breakPoints(rest).filter((at) => width(rest.slice(0, at).trim() + (n === 1 ? '…' : ''), size) <= R);
    let at = pts.length ? pts[pts.length - 1] : 0;
    if (!at) { at = rest.length; while (at > 1 && width(rest.slice(0, at) + (n === 1 ? '…' : ''), size) > R) at -= 1; } // one long word
    lines.push(rest.slice(0, at).trim()); rest = rest.slice(at).trim();
  }
  if (rest) lines[lines.length - 1] += '…';
  return { size, lines, ...span, cut: Boolean(rest) };
}

/**
 * The space the photo may use, in PDF points (y from the bottom). At scale 1 it is the form's frame. Larger, it grows
 * upward and equally to both sides, while its bottom edge stays on the frame's bottom line, so the form's text under
 * the frame stays clear. It is kept on the paper.
 */
export function photoBox(frame, scale = 1, pageW = Infinity, pageH = Infinity) {
  const s = Math.max(1, Number(scale) || 1);
  const w = frame.w * s; const h = frame.h * s;
  const edge = 8; // never closer than this to the paper's edge
  const clamp = (v, size, page) => Math.min(Math.max(v, edge), Math.max(edge, page - edge - size));
  return { x: clamp(frame.x + (frame.w - w) / 2, w, pageW), y: clamp(frame.y, h, pageH), w, h };
}

/**
 * The whole photo, never cropped (a head is never cut off): as large as fits in `box`, keeping its own shape, centred
 * across the box and standing on its bottom line.
 */
export function photoRect(box, imgW, imgH) {
  const ratio = imgW / imgH;
  const w = Math.min(box.w, box.h * ratio); const h = w / ratio;
  return { x: box.x + (box.w - w) / 2, y: box.y, w, h };
}

function overlayPdf(layout, def, values, photo, photoScale) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ autoFirstPage: false, margin: 0, compress: true });
    prepare(doc);
    const chunks = []; const report = { shrunk: [], cut: [] };
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve({ pdf: Buffer.concat(chunks), report })); doc.on('error', reject);
    doc.registerFont('kh', FONT);
    let fieldAt = 0; let boxAt = 0;
    for (const pg of layout) {
      doc.addPage({ size: [pg.width, pg.height], margin: 0 });
      const top = (y) => pg.height - y;
      const gapOf = lineGaps(pg.blanks);
      // A blank with nothing after it on its line may borrow the right margin.
      const lastOnLine = (b) => !b.more && !pg.blanks.some((o) => o !== b && Math.abs(o.y - b.y) <= 2 && o.x > b.x);
      doc.font('kh');
      for (const b of pg.blanks) {
        const key = def.fields[fieldAt]; fieldAt += 1;
        const value = key && values.text[key];
        if (!value) continue;
        const f = fit(doc, value, b, gapOf(b), lastOnLine(b) ? pg.width - MARGIN : null);
        if (f.cut) report.cut.push(key); else if (f.lines.length > 1 || f.size < Math.min(b.size || 11, 12)) report.shrunk.push(key);
        doc.fontSize(f.size);
        const widths = f.lines.map((t) => doc.widthOfString(t));
        // Baselines: one line sits on the dotted line; two lines are centred on it within the free space.
        const lead = f.size * LEADING;
        const baselines = f.lines.length === 1 ? [b.y + 0.6] : (() => {
          const g = gapOf(b); const base = Math.min(b.size || 11, 12);
          const hi = b.y + g.above - INK_DOWN * base - 0.5; const lo = b.y - g.below + INK_UP * base + 0.5; // free band
          const blockTop = (hi + lo) / 2 + (lead + (INK_UP + INK_DOWN) * f.size) / 2;
          const first = blockTop - INK_UP * f.size;
          return [first, first - lead];
        })();
        // Clear the dots behind the text (the rest of the dotted line stays), then write it centred and bold.
        const room = f.x1 - f.x0;
        const clear = Math.min(Math.max(...widths) + 2 * Math.min(PAD, b.w * 0.1), room + 1);
        doc.save().rect(f.x0 + (room - clear) / 2, top(b.y) - 2.8, clear, 3.8).fill('#ffffff').restore();
        doc.save().fillColor('#000000').strokeColor('#000000').lineWidth(f.size * BOLD).lineJoin('round');
        f.lines.forEach((t, i) => pdfText(doc, t, f.x0 + (room - widths[i]) / 2, top(baselines[i]), { lineBreak: false, baseline: 'alphabetic', fill: true, stroke: true }));
        doc.restore();
      }
      for (const r of pg.boxes) {
        const key = def.checks[boxAt]; boxAt += 1;
        if (!key || !values.checks.has(key)) continue;
        const yt = top(r.y + r.h); // top edge
        doc.save().lineWidth(1.4).lineCap('round').lineJoin('round').strokeColor('#000000')
          .moveTo(r.x + r.w * 0.24, yt + r.h * 0.52).lineTo(r.x + r.w * 0.43, yt + r.h * 0.8).lineTo(r.x + r.w * 0.78, yt + r.h * 0.2).stroke().restore();
      }
      if (pg.photo && photo) {
        const f = pg.photo;
        try {
          const img = doc.openImage(photo);
          const r = photoRect(photoBox(f, photoScale, pg.width, pg.height), img.width, img.height);
          // The photo replaces the form's empty frame (its line and any "3 x 4" note inside it) and gets a frame line
          // that follows its own shape.
          doc.save().rect(f.x - 1.5, top(f.y + f.h) - 1.5, f.w + 3, f.h + 3).fill('#ffffff').restore();
          doc.image(img, r.x, top(r.y + r.h), { width: r.w, height: r.h });
          doc.save().lineWidth(FRAME_LINE).strokeColor('#000000').rect(r.x, top(r.y + r.h), r.w, r.h).stroke().restore();
        } catch { /* unsupported image (it is read before anything is drawn): leave the frame empty */ }
      }
    }
    fixGlyphMap(doc);
    doc.end();
  });
}

/**
 * Fill a stored form. templateBytes: the uploaded PDF; layout: its scan; values: { text, checks };
 * photo: PNG / JPEG buffer or null. Returns the finished PDF as a Buffer.
 * @param {{ formKey: string, templateBytes: Uint8Array|ArrayBuffer, layout: any, values: { text: any, checks: Set<string> },
 *   photo?: Buffer|null, photoScale?: number, title?: string }} opts  photoScale: 1 = the frame's size; title: the PDF's title
 */
export async function fillForm({ formKey, templateBytes, layout, values, photo = null, photoScale = 1, title }) {
  const def = layoutOf(formKey, layout);
  const { pdf: overlay, report } = await overlayPdf(layout, def, values, photo, photoScale);
  const out = await PdfLib.load(templateBytes);
  const stamped = await out.embedPdf(overlay, layout.map((_, i) => i));
  out.getPages().forEach((pageRef, i) => { if (stamped[i]) pageRef.drawPage(stamped[i], { x: 0, y: 0 }); });
  if (title) out.setTitle(title);
  out.setProducer('NSTC'); out.setCreator('NSTC');
  return { pdf: Buffer.from(await out.save()), report: { shrunk: report.shrunk, cut: report.cut.map((k) => ({ key: k, label: labelOf(k) })) } };
}
