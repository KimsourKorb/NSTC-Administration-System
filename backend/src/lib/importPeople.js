// Importing people (athletes, coaches, intern coaches, inspectors, managers, presidents, technical officers) from a
// spreadsheet: the "Download Excel" list of the previous NSTC system, or the template of this system.
//   parseSheet()   Excel (.xlsx) or CSV → header row + data rows
//   guessMapping() which column holds which field, from the header names (Khmer or English)
//   checkRows()    every row → what would happen (create / update / skip / error) and why
// The route runs the check (dry run) and, when asked, writes the result in one transaction.
import ExcelJS from 'exceljs';
import { COUNTRY_CODES } from './countries.js';

export const MAX_ROWS = 10000;
const MAX_COLS = 80;

/* ---------- reading the file ---------- */

const KH_DIGITS = '០១២៣៤៥៦៧៨៩';
const toAsciiDigits = (s) => String(s).replace(/[០-៩]/g, (d) => String(KH_DIGITS.indexOf(d)));
const cellValue = (v) => {
  if (v == null) return '';
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('result' in v) return cellValue(v.result);                       // formula
    if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return cellValue(v.text);                           // hyperlink
    if ('error' in v) return '';
    return '';
  }
  return v;
};

function parseCsv(text) {
  const t = text.replace(/^﻿/, '');
  const first = t.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
      if (rows.length > MAX_ROWS + 50) break;
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** { headers: string[], rows: { line, cells: any[] }[] } — `line` is the row number as shown in Excel. */
export async function parseSheet(buffer) {
  let grid;
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  if (isZip) {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buffer); } catch { throw Object.assign(new Error('This Excel file could not be read. Save it as .xlsx and try again.'), { status: 400 }); }
    // The first sheet that has data.
    const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
    if (!ws) throw Object.assign(new Error('The file has no data'), { status: 400 });
    grid = [];
    ws.eachRow({ includeEmpty: true }, (r, n) => {
      if (n > MAX_ROWS + 50) return;
      const cells = [];
      for (let c = 1; c <= Math.min(ws.columnCount, MAX_COLS); c += 1) cells.push(cellValue(r.getCell(c).value));
      grid[n - 1] = cells;
    });
    grid = Array.from(grid, (r) => r || []);
  } else {
    const text = buffer.toString('utf8');
    if (text.includes('\u0000')) throw Object.assign(new Error('Upload an Excel (.xlsx) or CSV file'), { status: 400 });
    grid = parseCsv(text).map((r) => r.slice(0, MAX_COLS));
  }
  const filled = (r) => r.filter((v) => String(v instanceof Date ? 'd' : v).trim() !== '').length;
  // Header row: the first row with at least two filled cells (titles above the table are skipped).
  const h = grid.findIndex((r) => filled(r) >= 2);
  if (h < 0) throw Object.assign(new Error('No header row found: the first row of the table must hold the column names'), { status: 400 });
  const headers = grid[h].map((v, i) => String(v instanceof Date ? '' : v).trim() || `Column ${i + 1}`);
  const rows = [];
  for (let i = h + 1; i < grid.length; i += 1) {
    if (!filled(grid[i])) continue;
    rows.push({ line: i + 1, cells: headers.map((_, c) => grid[i][c] ?? '') });
  }
  if (rows.length > MAX_ROWS) throw Object.assign(new Error(`The file has more than ${MAX_ROWS} rows. Split it into smaller files.`), { status: 400 });
  return { headers, rows };
}

/* ---------- columns ---------- */

/** Fields that can be imported. `aliases` are header names (compared without spaces, punctuation or case). */
export const FIELDS = [
  { key: 'legacy_id', km: 'លេខសម្គាល់ក្នុងប្រព័ន្ធចាស់', en: 'ID in the previous system', aliases: ['id', 'no', 'oldid', 'legacyid', 'លេខ', 'លេខសម្គាល់', 'អត្តលេខ'] },
  { key: 'name_km', km: 'គោត្តនាម-នាម (ខ្មែរ)', en: 'Name in Khmer', aliases: ['nameinkhmer', 'khmername', 'fullnamekm', 'namekm', 'fullnameinkhmer', 'ឈ្មោះជាខ្មែរ', 'គោត្តនាមនាម', 'ឈ្មោះ', 'នាម'] },
  { key: 'name_en', km: 'ឈ្មោះ (ឡាតាំង)', en: 'Name in English', aliases: ['nameinenglish', 'englishname', 'latinname', 'fullnameen', 'nameen', 'fullnameinenglish', 'name', 'ឈ្មោះជាអង់គ្លេស', 'អក្សរឡាតាំង'] },
  { key: 'last_name_km', km: 'នាមត្រកូល (ខ្មែរ)', en: 'Last name in Khmer', aliases: ['lastnameinkhmer', 'lastnamekm', 'នាមត្រកូលជាខ្មែរ', 'នាមត្រកូលជាភាសាខ្មែរ'] },
  { key: 'given_name_km', km: 'នាមខ្លួន (ខ្មែរ)', en: 'Given name in Khmer', aliases: ['givennameinkhmer', 'givennamekm', 'firstnameinkhmer', 'នាមខ្លួនជាខ្មែរ', 'នាមខ្លួនជាភាសាខ្មែរ'] },
  { key: 'last_name_en', km: 'នាមត្រកូល (ឡាតាំង)', en: 'Last name in English', aliases: ['lastnameinenglish', 'lastnameen', 'lastname', 'surname', 'familyname', 'នាមត្រកូលជាអង់គ្លេស'] },
  { key: 'given_name_en', km: 'នាមខ្លួន (ឡាតាំង)', en: 'Given name in English', aliases: ['givennameinenglish', 'givennameen', 'givenname', 'firstname', 'នាមខ្លួនជាអង់គ្លេស'] },
  { key: 'gender', km: 'ភេទ', en: 'Gender', aliases: ['gender', 'sex', 'ភេទ'] },
  { key: 'date_of_birth', km: 'ថ្ងៃខែឆ្នាំកំណើត', en: 'Date of birth', aliases: ['dateofbirth', 'dob', 'birthdate', 'birthday', 'ថ្ងៃខែឆ្នាំកំណើត', 'ថ្ងៃកំណើត'] },
  { key: 'role', km: 'តួនាទី', en: 'Role', aliases: ['role', 'type', 'position', 'តួនាទី', 'ប្រភេទសមាជិក'] },
  { key: 'level', km: 'ប្រភេទកីឡាករ (ឈុតធំ / ថ្នាល)', en: 'Athlete type (senior / development)', aliases: ['level', 'athletetype', 'team', 'ប្រភេទកីឡាករ', 'កម្រិត', 'ក្រុម'] },
  { key: 'state', km: 'ស្ថានភាព', en: 'State', aliases: ['state', 'status', 'ស្ថានភាព'] },
  { key: 'sport', km: 'ប្រភេទកីឡា', en: 'Sport (competition)', aliases: ['competition', 'sport', 'sporttype', 'discipline', 'ប្រភេទកីឡា', 'កីឡា'] },
  { key: 'organization', km: 'អង្គភាព', en: 'Organization', aliases: ['organization', 'organisation', 'department', 'federation', 'club', 'អង្គភាព', 'សហព័ន្ធ'] },
  { key: 'phone', km: 'លេខទូរស័ព្ទ', en: 'Phone', aliases: ['phone', 'phonenumber', 'telephone', 'mobile', 'tel', 'ទូរស័ព្ទ', 'លេខទូរស័ព្ទ'] },
  { key: 'email', km: 'អ៊ីមែល', en: 'E-mail', aliases: ['email', 'emailaddress', 'អ៊ីមែល'] },
  { key: 'nationality', km: 'សញ្ជាតិ', en: 'Nationality', aliases: ['nationality', 'country', 'សញ្ជាតិ'] },
  { key: 'national_id', km: 'លេខអត្តសញ្ញាណប័ណ្ណ', en: 'National ID', aliases: ['nationalid', 'idcard', 'idcardnumber', 'អត្តសញ្ញាណប័ណ្ណ', 'លេខអត្តសញ្ញាណប័ណ្ណ'] },
  { key: 'address', km: 'អាសយដ្ឋាន', en: 'Address', aliases: ['address', 'currentaddress', 'អាសយដ្ឋាន'] },
  { key: 'joined_on', km: 'ថ្ងៃចូល', en: 'Joined on', aliases: ['joinedon', 'joined', 'datejoined', 'createdat', 'created', 'កាលបរិច្ឆេទបង្កើត', 'ថ្ងៃចូល'] },
];
export const FIELD_KEYS = FIELDS.map((f) => f.key);
const norm = (s) => String(s ?? '').toLowerCase().replace(/[\s​﻿._\-/:()*#]+/g, '');

/** { field: column index } guessed from the headers. */
export function guessMapping(headers) {
  const n = headers.map(norm);
  const map = {}; const used = new Set();
  for (const pass of ['exact', 'contains']) {
    for (const f of FIELDS) {
      if (map[f.key] !== undefined) continue;
      const i = n.findIndex((h, idx) => !used.has(idx) && f.aliases.some((a) => (pass === 'exact' ? h === norm(a) : norm(a).length >= 4 && h.includes(norm(a)))));
      if (i >= 0) { map[f.key] = i; used.add(i); }
    }
  }
  return map;
}

/* ---------- values ---------- */

const text = (v) => {
  if (v instanceof Date) return '';
  return toAsciiDigitsIfNumeric(String(v ?? '').replace(/[​﻿]+/g, ' ').replace(/\s+/g, ' ').trim());
};
// Keep Khmer digits in names and addresses; only purely numeric values (IDs, phones) become 0-9.
const toAsciiDigitsIfNumeric = (s) => (/^[\s0-9០-៩+().-]+$/.test(s) ? toAsciiDigits(s) : s);

const pick = (v, table) => {
  const k = norm(v);
  if (!k) return undefined;
  for (const [value, words] of Object.entries(table)) if (words.some((w) => norm(w) === k)) return value;
  return null; // filled in, but not understood
};
const GENDERS = { male: ['male', 'm', 'man', 'boy', 'ប្រុស', 'ប', 'បុរស'], female: ['female', 'f', 'woman', 'girl', 'ស្រី', 'ស', 'នារី'] };
export const ROLES = {
  athlete: ['athlete', 'athletes', 'កីឡាករ', 'កីឡាការិនី', 'កីឡាករកីឡាការិនី', 'player'],
  coach: ['coach', 'headcoach', 'គ្រូបង្វឹក', 'គ្រូ'],
  intern_coach: ['interncoach', 'assistantcoach', 'assistant', 'intern', 'គ្រូជំនួយ', 'គ្រូបង្វឹកជំនួយ', 'គ្រូបង្វឹកកម្មសិក្សា', 'កម្មសិក្សា'],
  inspector: ['inspector', 'អ្នកត្រួតពិនិត្យ'],
  manager: ['manager', 'teammanager', 'អ្នកគ្រប់គ្រង', 'អ្នកគ្រប់គ្រងក្រុម'],
  president: ['president', 'federationpresident', 'ប្រធាន', 'ប្រធានសហព័ន្ធ'],
  technical_officer: ['technicalofficer', 'referee', 'judge', 'umpire', 'មន្ត្រីបច្ចេកទេស', 'អាជ្ញាកណ្ដាល', 'អាជ្ញាកណ្តាល'],
};
const LEVELS = { senior: ['senior', 'seniorteam', 'national', 'nationalteam', 'ឈុតធំ', 'ជម្រើសជាតិ', 'ក្រុមជម្រើសជាតិ'], development: ['development', 'developmentsquad', 'developmentteam', 'junior', 'youth', 'ថ្នាល', 'ក្រុមកីឡាថ្នាល'] };
const STATES = { active: ['verified', 'active', 'បានផ្ទៀងផ្ទាត់', 'សកម្ម'], pending: ['requesting', 'pending', 'កំពុងស្នើ', 'រង់ចាំ'], inactive: ['inactive', 'អសកម្ម'], archived: ['archived', 'បណ្ណសារ'] };

const MONTHS = {
  1: ['january', 'jan', 'មករា'], 2: ['february', 'feb', 'កុម្ភៈ', 'កុម្ភះ'], 3: ['march', 'mar', 'មីនា'], 4: ['april', 'apr', 'មេសា'],
  5: ['may', 'ឧសភា'], 6: ['june', 'jun', 'មិថុនា'], 7: ['july', 'jul', 'កក្កដា'], 8: ['august', 'aug', 'សីហា'],
  9: ['september', 'sep', 'sept', 'កញ្ញា'], 10: ['october', 'oct', 'តុលា'], 11: ['november', 'nov', 'វិច្ឆិកា'], 12: ['december', 'dec', 'ធ្នូ'],
};
const monthOf = (w) => { const k = norm(w); for (const [m, ws] of Object.entries(MONTHS)) if (ws.some((x) => norm(x) === k)) return Number(m); return null; };
const iso = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || y > 2100 || t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};
/**
 * A date written in any of the usual ways → 'YYYY-MM-DD', or null when it cannot be read.
 * Day comes before month (dd/mm/yyyy, as used in Cambodia) unless the year comes first (yyyy-mm-dd).
 */
export function parseDate(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v).trim())) { // Excel serial day number
    const n = Number(v); if (n < 1 || n > 80000) return null;
    const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000);
    return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  const s = toAsciiDigits(String(v ?? '')).trim().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!s) return undefined;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})(?: .*)?$/.exec(s);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2}) ([^\d\s]+) (\d{4})$/.exec(s);                     // 15 កញ្ញា 1980, 11 May 1995
  if (m && monthOf(m[2])) return iso(+m[3], monthOf(m[2]), +m[1]);
  m = /^([^\d\s]+) (\d{1,2}) (\d{4})$/.exec(s);                     // May 11 1995
  if (m && monthOf(m[1])) return iso(+m[3], monthOf(m[1]), +m[2]);
  return null;
}

let countryNames;
function countryCode(v) {
  const s = text(v);
  if (!s) return undefined;
  if (/^[A-Za-z]{2}$/.test(s) && COUNTRY_CODES.includes(s.toUpperCase())) return s.toUpperCase();
  if (['ខ្មែរ', 'កម្ពុជា', 'cambodian', 'khmer'].some((w) => norm(w) === norm(s))) return 'KH';
  if (!countryNames) {
    countryNames = new Map();
    for (const lang of ['en', 'km']) {
      let dn; try { dn = new Intl.DisplayNames([lang], { type: 'region' }); } catch { continue; }
      for (const c of COUNTRY_CODES) { const name = dn.of(c); if (name) countryNames.set(norm(name), c); }
    }
  }
  return countryNames.get(norm(s)) ?? null;
}

/* ---------- checking rows ---------- */

export const TABLE_OF = { athlete: 'athletes', coach: 'coaches', intern_coach: 'coaches', inspector: 'officials', manager: 'officials', president: 'officials', technical_officer: 'officials' };
export const KIND_OF = { athletes: 'athlete', coaches: 'coach', officials: 'official' };
export const nameKey = (s) => norm(s);

/**
 * rows: parsed rows; mapping: { field: column }; options: { default_role, default_level, default_state, on_existing: 'skip'|'update',
 * create_organizations, create_sports }; lookups: { orgs: Map(normName → id), sports: Map, existing: { byLegacy: Map('table:id' → row), byName: Map } }.
 */
export function checkRows(rows, mapping, options, lookups) {
  const get = (cells, key) => (mapping[key] === undefined || mapping[key] === null || mapping[key] === '' ? '' : cells[Number(mapping[key])]);
  const seenLegacy = new Map(); const seenPerson = new Map();
  const newOrgs = new Map(); const newSports = new Map();
  const out = rows.map(({ line, cells }) => {
    const errors = []; const warnings = [];
    const d = {}; const defaulted = [];
    // names
    const lastKm = text(get(cells, 'last_name_km')); const givenKm = text(get(cells, 'given_name_km'));
    const lastEn = text(get(cells, 'last_name_en')); const givenEn = text(get(cells, 'given_name_en'));
    d.full_name_km = text(get(cells, 'name_km')) || [lastKm, givenKm].filter(Boolean).join(' ');
    d.full_name_en = text(get(cells, 'name_en')) || [lastEn, givenEn].filter(Boolean).join(' ');
    if (!d.full_name_km && d.full_name_en) { d.full_name_km = d.full_name_en; defaulted.push('full_name_km'); warnings.push('No Khmer name: the English name is used'); }
    if (!d.full_name_km) errors.push('Name is missing');
    if (d.full_name_km && !d.full_name_en) { d.full_name_en = d.full_name_km; defaulted.push('full_name_en'); warnings.push('No English name: the Khmer name is used'); }
    if (d.full_name_km.length > 150 || d.full_name_en.length > 150) errors.push('Name is longer than 150 characters');
    const split = (full) => { const p = full.split(' '); return [p[0] || null, p.slice(1).join(' ') || null]; };
    [d.last_name_km, d.given_name_km] = lastKm || givenKm ? [lastKm || null, givenKm || null] : split(d.full_name_km);
    [d.last_name_en, d.given_name_en] = lastEn || givenEn ? [lastEn || null, givenEn || null] : split(d.full_name_en);
    // role → table
    const rawRole = get(cells, 'role');
    let role = pick(rawRole, ROLES);
    if (role === undefined) role = options.default_role || undefined;
    if (role === null) errors.push(`Role "${text(rawRole)}" is not known`);
    else if (!role) errors.push('Role is missing (choose a default role)');
    const table = role ? TABLE_OF[role] : null;
    // gender
    const g = pick(get(cells, 'gender'), GENDERS);
    if (g === undefined) errors.push('Gender is missing'); else if (g === null) errors.push(`Gender "${text(get(cells, 'gender'))}" is not known`); else d.gender = g;
    // dates
    const dob = parseDate(get(cells, 'date_of_birth'));
    if (dob === null) errors.push(`Date of birth "${text(get(cells, 'date_of_birth')) || String(get(cells, 'date_of_birth'))}" cannot be read`);
    else if (dob === undefined) warnings.push('No date of birth'); else if (dob > new Date().toISOString().slice(0, 10)) errors.push('Date of birth is in the future'); else d.date_of_birth = dob;
    const joined = parseDate(get(cells, 'joined_on'));
    if (joined === null) warnings.push('Joined date cannot be read: today is used'); else if (joined) d.joined_on = joined;
    // athlete level
    if (role === 'athlete') {
      let lv = pick(get(cells, 'level'), LEVELS);
      if (lv === null) { warnings.push(`Athlete type "${text(get(cells, 'level'))}" is not known: the default is used`); lv = undefined; }
      if (!lv) defaulted.push('level');
      d.level = lv || options.default_level || 'senior';
    }
    // state
    let st = pick(get(cells, 'state'), STATES);
    if (st === null) { warnings.push(`State "${text(get(cells, 'state'))}" is not known: the default is used`); st = undefined; }
    if (!st) defaulted.push('status');
    d.status = st || options.default_state || 'active';
    // organization and sport
    const orgName = text(get(cells, 'organization'));
    if (orgName) {
      const id = lookups.orgs.get(nameKey(orgName));
      if (id) d.department_id = id;
      else if (options.create_organizations) { newOrgs.set(nameKey(orgName), orgName); d.department_new = nameKey(orgName); }
      else warnings.push(`Organization "${orgName}" not found: left empty`);
    } else warnings.push('No organization');
    const sportName = text(get(cells, 'sport'));
    if (sportName) {
      const id = lookups.sports.get(nameKey(sportName));
      if (id) d.sport_id = id;
      else if (options.create_sports) { newSports.set(nameKey(sportName), sportName); d.sport_new = nameKey(sportName); }
      else warnings.push(`Sport "${sportName}" not found: left empty`);
    }
    // contact and identity
    const phone = text(get(cells, 'phone'));
    if (phone) { if (/^\+?[0-9 ()-]{6,20}$/.test(phone)) d.phone = phone; else warnings.push(`Phone "${phone}" is not a phone number: left empty`); }
    const email = text(get(cells, 'email')).toLowerCase();
    if (email) { if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 200) d.email = email; else warnings.push(`E-mail "${email}" is not valid: left empty`); }
    const nat = countryCode(get(cells, 'nationality'));
    if (nat === null) warnings.push(`Nationality "${text(get(cells, 'nationality'))}" is not known: Cambodia is used`);
    if (!nat) defaulted.push('nationality');
    d.nationality = nat || 'KH';
    const nid = text(get(cells, 'national_id')); if (nid) d.national_id = nid.slice(0, 30);
    const addr = text(get(cells, 'address')); if (addr) d.address = addr.slice(0, 500);
    const legacy = text(get(cells, 'legacy_id'));
    if (legacy) { if (legacy.length > 60) errors.push('ID is longer than 60 characters'); else d.legacy_id = legacy; }
    // role-specific columns
    if (role === 'coach' || role === 'intern_coach') d.is_intern = role === 'intern_coach';
    if (table === 'officials') {
      d.role = role;
      if (role === 'president') d.job_title = 'federation_president';
      if (role === 'technical_officer') d.job_title = 'national_referee';
    }
    if (table === 'athletes') delete d.email; // athletes keep their e-mail in the profile, not imported here
    if (table !== 'athletes') { delete d.national_id; if (table === 'coaches') delete d.address; }

    // duplicates inside the file
    let status = errors.length ? 'error' : 'create'; let existingId = null; let existingTable = null;
    if (!errors.length) {
      if (d.legacy_id) {
        if (seenLegacy.has(d.legacy_id)) { status = 'error'; errors.push(`Same ID as row ${seenLegacy.get(d.legacy_id)}`); } else seenLegacy.set(d.legacy_id, line);
      }
      const personKey = `${table}:${nameKey(d.full_name_km)}:${d.date_of_birth || ''}`;
      if (status !== 'error' && seenPerson.has(personKey)) { status = 'skip'; warnings.push(`Same person as row ${seenPerson.get(personKey)}: skipped`); }
      else seenPerson.set(personKey, line);
    }
    // already in the system
    if (status === 'create') {
      const byLegacy = d.legacy_id ? lookups.existing.byLegacy.get(d.legacy_id) : null;
      const match = byLegacy || lookups.existing.byName.get(`${table}:${nameKey(d.full_name_km)}:${d.date_of_birth || ''}`);
      if (match) {
        if (match.table !== table) { status = 'error'; errors.push(`Already in the system as ${KIND_OF[match.table]} #${match.id}: the role cannot be changed by import`); }
        else {
          existingId = match.id; existingTable = match.table;
          if (options.on_existing === 'update') status = 'update';
          else { status = 'skip'; warnings.push(`Already in the system (#${match.id}): skipped`); }
          if (!byLegacy && d.legacy_id && match.legacy_id && match.legacy_id !== d.legacy_id) warnings.push(`The existing record has another ID (${match.legacy_id})`);
        }
      }
    }
    return { line, status, table, role, data: d, defaulted, existingId: existingId && existingTable === table ? existingId : null, errors, warnings };
  });
  return { rows: out, newOrganizations: [...newOrgs.values()], newSports: [...newSports.values()] };
}
