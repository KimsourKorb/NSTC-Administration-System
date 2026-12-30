// Official lists (បញ្ជីរាយនាម) of a federation's coaches, assistant coaches and athletes, as one Excel workbook with the
// sheets of the Centre's template: main list, record holders, school students, university students, civil servants,
// ACLEDA accounts and foreign coaches. The layout (columns, widths, fonts, two-row headers) follows the template.
import ExcelJS from 'exceljs';

// The team programmes of a season (team_programmes.team) and how they are written on the lists.
export const TEAMS = ['national', 'development', 'youth_para', 'national_para'];
const PARA = ['youth_para', 'national_para'];
const KM_DIGITS = '០១២៣៤៥៦៧៨៩';
export const kmNum = (v) => String(v).replace(/[0-9]/g, (d) => KM_DIGITS[d]);
const TEAM_TITLE = { national: 'ក្រុមកីឡាជម្រើសជាតិ', development: 'ក្រុមកីឡាថ្នាល', youth_para: 'ក្រុមយុវជនពិការ', national_para: 'ក្រុមជម្រើសជាតិជនពិការ' };
const TEAM_SHORT = { national: 'ជម្រើសជាតិ', development: 'ថ្នាល', youth_para: 'យុវជនពិការ', national_para: 'ជម្រើសជាតិជនពិការ' };
const SECTOR = { public: 'រដ្ឋ', private: 'ឯកជន' };
const SHIFT = { morning: 'ព្រឹក', evening: 'ល្ងាច', full_time: 'ពេញម៉ោង' };
const CLASS_DAYS = { weekday: 'ចន្ទ-សុក្រ', weekend: 'សៅរ៍-អាទិត្យ' };
const CIVIL = ['civil_servant', 'contract_officer'];
const ROLE_ORDER = { coach: 0, assistant: 1, athlete: 2 };
const countryKm = new Intl.DisplayNames(['km'], { type: 'region' });
// The Khmer country name, without the invisible word-break spaces (U+200B) the locale data puts between words.
const countryName = (code) => { try { return countryKm.of(code).replace(/\u200b/g, ''); } catch { return code; } };

const role = (p) => (p.kind === 'athlete' ? 'athlete' : p.is_intern ? 'assistant' : 'coach');
export const roleText = (p) => ({ athlete: p.gender === 'female' ? 'កីឡាការិនី' : 'កីឡាករ', assistant: 'គ្រូជំនួយ', coach: 'គ្រូបង្វឹក' })[role(p)];
const gender = (p) => (p.gender === 'female' ? 'ស' : 'ប');
const dmy = (d) => {
  if (!d) return '';
  const s = d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10);
  const [y, m, day] = s.split('-');
  return y && m && day ? `${day}.${m}.${y}` : '';
};
/** Family name and given name in two cells, as on the template (from the separate fields, or split at the first space). */
function nameParts(p) {
  if (p.last_name_km || p.given_name_km) return [p.last_name_km || '', p.given_name_km || ''];
  const [first, ...rest] = String(p.full_name_km || '').trim().split(/\s+/);
  return [first || '', rest.join(' ')];
}
const nationalResult = (f) => {
  const n = f.national_championship;
  if (!n || !n.rank) return '';
  return n.discipline && n.discipline !== f.discipline ? `${n.rank} (${n.discipline})` : n.rank;
};
const games = (name, rows) => (rows || []).filter((g) => g.result).map((g) => `${name}${g.edition ? kmNum(g.edition) : ''}${g.year ? ` (${g.year})` : ''}៖ ${g.result}`);
export const internationalResults = (f) => [
  ...games('ស៊ីហ្គេម', f.sea_games), ...games('អាស៊ានប៉ារ៉ាហ្គេម', f.para_games),
  ...(f.international || []).filter((g) => g.result).map((g) => `${g.competition || 'អន្តរជាតិ'}${g.year ? ` (${g.year})` : ''}៖ ${g.result}`),
].join('; ');

/* ---------------------------------------------------------------- the sheets */
// Each column: header label, width, value from a person, and optionally a group header (two-row header),
// a smaller header font, text alignment and wrapping. "name" is the two-cell family / given name column.
/**
 * @typedef {object} Column
 * @property {string} label
 * @property {boolean} [name]  the two-cell family / given name column (uses widths, not width or value)
 * @property {number[]} [widths]
 * @property {number} [width]
 * @property {(p: any) => any} [value]
 * @property {string} [group]  header shared with the neighbouring columns of the same group
 * @property {number} [headSize]
 * @property {Align} [align]
 * @property {boolean} [wrap]
 * @property {number} [size]
 */
/** @type {Column} */
const NAME = { name: true, label: 'គោត្តនាម-នាម', widths: [6.4, 8.6] };
/** @returns {Column} @param {string} label @param {number} width @param {(p: any) => any} value @param {Partial<Column>} [opts] */
const col = (label, width, value, opts = {}) => ({ label, width, value, ...opts });
const note = (key) => (p) => p.f.list_notes?.[key] || '';

function sheets({ titles, combined }) {
  const sport = combined ? [col('ប្រភេទកីឡា', 9.4, (p) => p.sport_km || '')] : [];
  const results = [
    col(titles.national, 12.9, (p) => nationalResult(p.f), { headSize: 8, wrap: true }),
    col(titles.international, 17, (p) => p.f.list_international || internationalResults(p.f), { headSize: 7, wrap: true, size: 8 }),
    col('កម្ពស់\n(cm)', 4.9, (p) => p.f.height_cm ?? '', { headSize: 8 }),
    col('សម្លៀកបំពាក់', 7.9, (p) => p.f.shirt_size || '', { group: 'ទំហំ', headSize: 7 }),
    col('ស្បែកជើង', 6.4, (p) => p.f.shoe_size || '', { group: 'ទំហំ', headSize: 7 }),
    col('លេខអត្ត\nសញ្ញាណប័ណ្ណ', 12.6, (p) => p.f.id_card_no || p.national_id || ''),
    col('លេខទូរស័ព្ទ', 10.6, (p) => p.phone || ''),
    col('ផ្សេងៗ', 7.1, note('main')),
  ];
  const basics = [col('ឈ្មោះឡាតាំង', 16.9, (p) => String(p.full_name_en || '').toUpperCase(), { align: 'left' }),
    col('ភេទ', 3.6, gender), col('តួនាទី', 7.9, roleText), ...sport];
  const person = [col('ភេទ', 4.1, gender), col('តួនាទី', 7.9, roleText), col('ប្រភេទកីឡា', 9.6, (p) => p.sport_km || ''), col('ថ្ងៃខែឆ្នាំកំណើត', 10.5, (p) => dmy(p.date_of_birth))];
  const resultsFor = (key) => [...results.slice(0, -1), col('ផ្សេងៗ', 7.1, note(key))];
  return [
    { key: 'main', name: 'បញ្ជីរាយនាម', title: [titles.main], include: () => true,
      form: ['occupation', 'discipline', 'national_rank', 'international', 'height_cm', 'shirt_size', 'shoe_size', 'id_card_no', 'phone', 'note'],
      columns: [NAME, ...basics, col('វិញ្ញាសា', 7.4, (p) => p.f.discipline || ''), ...resultsFor('main')] },
    { key: 'records', name: 'បញ្ជីរាយនាមកីឡាមានកំណត់ត្រា', title: [titles.main, 'កីឡាករ កីឡាការិនីដែលមានកំណត់ត្រា'],
      include: (p) => p.kind === 'athlete' && Boolean(p.f.record), formInclude: (p) => p.kind === 'athlete',
      form: ['discipline', 'record', 'national_rank', 'international', 'note'],
      columns: [NAME, ...basics, col('វិញ្ញាសា', 7.3, (p) => p.f.discipline || ''), col('កំណត់ត្រា', 8, (p) => p.f.record || '', { wrap: true }), ...resultsFor('records')] },
    { key: 'students', name: 'បញ្ជីសិស្ស', title: [titles.main, 'ជាសិស្សកំពុងសិក្សានៅតាមគ្រឹះស្ថានសិក្សារដ្ឋ និងឯកជន'], include: (p) => p.f.occupation === 'student',
      form: ['school.name', 'school.province', 'school.grade', 'school.class_name', 'school.shift', 'school.academic_year', 'school.sector', 'phone', 'note'],
      columns: [NAME, ...person,
        col('គ្រឹះស្ថានសិក្សា', 14, (p) => p.f.school?.name || '', { align: 'left', wrap: true }),
        col('រាជធានី/ខេត្ត', 9.1, (p) => p.f.school?.province || '', { headSize: 8 }),
        col('ថ្នាក់ទី', 5, (p) => p.f.school?.grade || '', { headSize: 8 }),
        col('ក្រុម', 5.1, (p) => p.f.school?.class_name || '', { headSize: 8 }),
        col('វេន\nសិក្សា', 8, (p) => SHIFT[p.f.school?.shift] || '', { headSize: 8 }),
        col('ឆ្នាំសិក្សា', 9.1, (p) => p.f.school?.academic_year || ''),
        col('លេខទូរស័ព្ទ', 10, (p) => p.phone || ''),
        col('រដ្ឋ/ឯកជន', 7.9, (p) => SECTOR[p.f.school?.sector] || '', { headSize: 8 }),
        col('ផ្សេងៗ', 9.6, note('students'))] },
    { key: 'university', name: 'បញ្ជីនិស្សិត', title: [titles.main, 'ជានិស្សិតកំពុងសិក្សានៅតាមគ្រឹះស្ថានឧត្តមសិក្សារដ្ឋ និងឯកជន'], include: (p) => p.f.occupation === 'university',
      form: ['university.name', 'university.province', 'university.major', 'university.year', 'university.generation', 'university.class_days', 'university.shift', 'university.academic_year', 'university.sector', 'phone', 'note'],
      columns: [NAME, ...person,
        col('គ្រឹះស្ថានឧត្តមសិក្សា', 16.9, (p) => p.f.university?.name || '', { align: 'left', wrap: true }),
        col('រាជធានី/ខេត្ត', 9.1, (p) => p.f.university?.province || '', { headSize: 8 }),
        col('ឯកទេស', 8.7, (p) => p.f.university?.major || '', { wrap: true }),
        col('ឆ្នាំទី', 3.9, (p) => p.f.university?.year || '', { headSize: 8 }),
        col('ជំនាន់', 4.4, (p) => p.f.university?.generation || '', { headSize: 8 }),
        col('ថ្នាក់', 11, (p) => CLASS_DAYS[p.f.university?.class_days] || '', { headSize: 8 }),
        col('វេន\nសិក្សា', 8, (p) => SHIFT[p.f.university?.shift] || '', { headSize: 8 }),
        col('ឆ្នាំសិក្សា', 9.1, (p) => p.f.university?.academic_year || ''),
        col('លេខទូរស័ព្ទ', 10.6, (p) => p.phone || ''),
        col('រដ្ឋ/ឯកជន', 6.6, (p) => SECTOR[p.f.university?.sector] || '', { headSize: 8 }),
        col('ផ្សេងៗ', 8.4, note('university'))] },
    { key: 'civil', name: 'បញ្ជីមន្ត្រីរាជការ កងកម្លាំង', title: [titles.main, 'ជាមន្ត្រីរាជការ កងកម្លាំង'], include: (p) => CIVIL.includes(p.f.occupation),
      form: ['work.position', 'work.office', 'work.department', 'work.general_department', 'work.ministry', 'work.province', 'phone', 'note'],
      columns: [NAME, col('ភេទ', 4.1, gender), col('តួនាទី', 8, roleText), col('ប្រភេទកីឡា', 9.6, (p) => p.sport_km || ''),
        col('តួនាទី', 9, (p) => p.f.work?.position || '', { group: 'អង្គភាព', wrap: true }),
        col('ការិយាល័យ', 18.6, (p) => p.f.work?.office || p.f.work?.unit || '', { group: 'អង្គភាព', wrap: true }),
        col('នាយកដ្ឋាន', 14.6, (p) => p.f.work?.department || '', { group: 'អង្គភាព', wrap: true }),
        col('អគ្គនាយកដ្ឋាន', 17.6, (p) => p.f.work?.general_department || '', { group: 'អង្គភាព', wrap: true }),
        col('ក្រសួង', 14.6, (p) => p.f.work?.ministry || '', { group: 'អង្គភាព', wrap: true }),
        col('រាជធានី/ខេត្ត', 9.1, (p) => p.f.work?.province || '', { group: 'អង្គភាព', headSize: 8 }),
        col('លេខទូរស័ព្ទ', 10.9, (p) => p.phone || ''), col('ផ្សេងៗ', 7.9, note('civil'))] },
    { key: 'bank', name: 'បញ្ជីគណនីយអេស៊ីលីដា', bank: true, size: 10,
      title: [`បញ្ជីគណនីអេស៊ីលីដា ប្រាក់រៀល របស់គ្រូបង្វឹក គ្រូជំនួយ កីឡាករ កីឡាការិនី ${titles.teamYear}`], include: () => true,
      form: ['id_card_no', 'bank_account', 'note'],
      columns: [{ ...NAME, widths: [7.1, 10.3] }, col('ឈ្មោះឡាតាំង', 15, (p) => String(p.full_name_en || '').toUpperCase(), { align: 'left' }),
        col('ភេទ', 4.6, gender), col('តួនាទី', 8.9, roleText), col('ថ្ងៃខែឆ្នាំកំណើត', 12.4, (p) => dmy(p.date_of_birth)),
        col('លេខអត្តសញ្ញាណប័ណ្ណ', 20.6, (p) => p.f.id_card_no || p.national_id || ''),
        col('គណនីអេស៊ីលីដាប្រាក់រៀល', 21.4, (p) => p.f.bank_account || ''),
        col(`ជម្រើសជាតិ/ថ្នាល${kmNum(titles.year)}`, 22.6, () => titles.teamShort), col('ផ្សេងៗ', 7.4, note('bank'))] },
    { key: 'foreign', name: 'បញ្ជីគ្រូបង្វឹកបរទេស', size: 10, title: [`បញ្ជីរាយនាមគ្រូបង្វឹកបរទេស ${titles.teamYear}`],
      include: (p) => p.kind === 'coach' && p.nationality && p.nationality !== 'KH',
      form: ['passport_no', 'passport_expiry', 'engagement', 'note'],
      columns: [{ ...NAME, widths: [6.9, 9] }, col('ឈ្មោះឡាតាំង', 16.6, (p) => String(p.full_name_en || '').toUpperCase(), { align: 'left' }),
        col('ភេទ', 5, gender), col('សញ្ជាតិ', 9, (p) => countryName(p.nationality), { wrap: true }),
        col('ថ្ងៃខែឆ្នាំកំណើត', 12.1, (p) => dmy(p.date_of_birth)),
        col('លិខិតឆ្លងដែនលេខ', 16.1, (p) => p.f.passport_no || p.passport_no || ''),
        col('សុពលភាព\nលិខិតឆ្លងដែន', 15.4, (p) => dmy(p.f.passport_expiry || p.passport_expiry)),
        col('កិច្ចព្រមព្រៀង', 12.1, (p) => (p.f.engagement === 'agreement' ? '✓' : ''), { group: 'ក្របខ័ណ្ឌ' }),
        col('ស្ម័គ្រចិត្ត', 10.6, (p) => (p.f.engagement === 'volunteer' ? '✓' : ''), { group: 'ក្របខ័ណ្ឌ' }),
        col('ផ្សេងៗ', 18.3, note('foreign'))] },
  ];
}

/** The people of a list, in the order of the template: by sport, then coaches, assistant coaches, athletes, then name. */
export function sortPeople(people) {
  return [...people].sort((a, b) => String(a.sport_km || '￿').localeCompare(String(b.sport_km || '￿'), 'km')
    || ROLE_ORDER[role(a)] - ROLE_ORDER[role(b)] || String(a.full_name_km).localeCompare(String(b.full_name_km), 'km') || a.id - b.id);
}

/** Who lands on which sheet, and what is missing: shown on the page before downloading. */
export function summarize(people, { mayReadBank, titles, combined }) {
  return sheets({ titles, combined }).filter((s) => !s.bank || mayReadBank).map((s) => {
    const rows = people.filter(s.include);
    return { key: s.key, name: s.name, count: rows.length, women: rows.filter((p) => p.gender === 'female').length,
      ...(s.bank ? { missing_account: rows.filter((p) => !p.f.bank_account).length } : {}) };
  });
}

/** @type {Partial<import('exceljs').Border>} */
const thin = { style: 'thin', color: { argb: 'FF000000' } };
/** @type {Partial<import('exceljs').Borders>} */
const BORDER = { top: thin, left: thin, bottom: thin, right: thin };
/** @type {import('exceljs').Fill} */
const HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDEBF7' } };
/** @typedef {import('exceljs').Alignment['horizontal']} Align */
const SIEMREAP = 'Khmer OS Siemreap'; const MOUL = 'Khmer OS Moul Light';

/**
 * The workbook. people: rows with kind, names, gender, date_of_birth, phone, nationality, level, is_intern, national_id,
 * sport_km, passport_no / passport_expiry, and f = the person's profile (bank account already opened if allowed).
 * letterhead: the organization's Khmer name, or null for the Centre's own letterhead (lists of every organization).
 */
export async function buildWorkbook({ people, titles, letterhead, institution, mayReadBank }) {
  const combined = !letterhead;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'NSTC'; wb.created = new Date();
  for (const s of sheets({ titles, combined })) {
    if (s.bank && !mayReadBank) continue;
    const rows = sortPeople(people.filter(s.include));
    const widths = s.columns.flatMap((c) => (c.name ? c.widths : [c.width]));
    const last = widths.length + 1; // + លរ
    const ws = wb.addWorksheet(s.name, {
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }, horizontalCentered: true },
    });
    ws.columns = [{ width: s.size === 10 ? 5.4 : 3.9 }, ...widths.map((w) => ({ width: w }))];
    const size = s.size || 9;
    let r = 1;
    /** @param {string} text @param {{ font?: string, sz?: number, align?: Align, height?: number, bold?: boolean }} [o] */
    const line = (text, { font = MOUL, sz = 12, align = 'center', height = 25.5, bold = false } = {}) => {
      ws.mergeCells(r, 1, r, last);
      const c = ws.getCell(r, 1);
      c.value = text; c.font = { name: font, size: sz, bold }; c.alignment = { horizontal: align, vertical: 'middle', wrapText: true };
      ws.getRow(r).height = height; r += 1;
    };
    if (combined) {
      line('ព្រះរាជាណាចក្រកម្ពុជា', { sz: 12, height: 24 });
      line('ជាតិ សាសនា ព្រះមហាក្សត្រ', { sz: 11, height: 22 });
      for (const t of ['ក្រសួងអប់រំ យុវជន និងកីឡា', 'អគ្គនាយកដ្ឋានកីឡា', institution]) line(t, { sz: 10, align: 'left', height: 20 });
    } else {
      line(letterhead, { sz: 14, height: 29 });
    }
    r += 1;
    s.title.forEach((t, i) => line(t, { sz: 12, height: i === 0 ? 30 : 25.5 }));

    // Header: one row, or two when a column belongs to a group (ទំហំ, អង្គភាព, ក្របខ័ណ្ឌ).
    const twoRows = s.columns.some((c) => c.group);
    const h1 = r; const h2 = twoRows ? r + 1 : r;
    const head = (row, colNo, text, sz = size) => {
      const c = ws.getCell(row, colNo);
      c.value = text; c.font = { name: SIEMREAP, size: sz, bold: true }; c.fill = HEAD_FILL; c.border = BORDER;
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    };
    const mark = (r1, c1, r2, c2) => { for (let y = r1; y <= r2; y++) for (let x = c1; x <= c2; x++) { const c = ws.getCell(y, x); c.border = BORDER; c.fill = HEAD_FILL; } };
    head(h1, 1, 'លរ'); if (twoRows) ws.mergeCells(h1, 1, h2, 1);
    let x = 2;
    for (let i = 0; i < s.columns.length; i++) {
      const c = s.columns[i];
      if (c.name) { head(h1, x, c.label); mark(h1, x, h2, x + 1); ws.mergeCells(h1, x, h2, x + 1); x += 2; continue; }
      if (c.group) {
        let n = 0; while (s.columns[i + n]?.group === c.group) n += 1;
        head(h1, x, c.group); mark(h1, x, h1, x + n - 1); if (n > 1) ws.mergeCells(h1, x, h1, x + n - 1);
        for (let k = 0; k < n; k++) head(h2, x + k, s.columns[i + k].label, s.columns[i + k].headSize ?? size);
        x += n; i += n - 1; continue;
      }
      head(h1, x, c.label, c.headSize ?? size); if (twoRows) { mark(h1, x, h2, x); ws.mergeCells(h1, x, h2, x); }
      x += 1;
    }
    ws.getRow(h1).height = twoRows ? 24 : 34.5; if (twoRows) ws.getRow(h2).height = 24;
    r = h2 + 1;
    ws.views = [{ state: 'frozen', ySplit: h2 }];
    ws.pageSetup.printTitlesRow = `${h1}:${h2}`;

    // Body.
    rows.forEach((p, i) => {
      const cells = [i + 1];
      /** @type {Align[]} */
      const aligns = ['center']; const wraps = [false]; const sizes = [size];
      for (const c of s.columns) {
        if (c.name) { const [a, b] = nameParts(p); cells.push(a, b); aligns.push('left', 'left'); wraps.push(false, false); sizes.push(size, size); continue; }
        cells.push(c.value(p)); aligns.push(c.align || 'center'); wraps.push(Boolean(c.wrap)); sizes.push(c.size || size);
      }
      const row = ws.getRow(r);
      cells.forEach((v, k) => {
        const cell = row.getCell(k + 1);
        cell.value = v === null || v === undefined ? '' : v;
        cell.font = { name: SIEMREAP, size: sizes[k] };
        cell.border = BORDER;
        cell.alignment = { horizontal: aligns[k], vertical: 'middle', wrapText: wraps[k] };
        if (typeof cell.value === 'string' && /^[0-9 +-]+$/.test(cell.value)) cell.numFmt = '@'; // phone, ID and account numbers stay as typed
      });
      row.height = 19; r += 1;
    });

    // Total, as on the template: សរុបចំនួន … នាក់ ស្រី … នាក់
    r += 1;
    ws.mergeCells(r, 1, r, Math.min(last, 8));
    const t = ws.getCell(r, 1);
    t.value = `សរុបចំនួន ${kmNum(rows.length)} នាក់  ស្រី ${kmNum(rows.filter((p) => p.gender === 'female').length)} នាក់`;
    t.font = { name: SIEMREAP, size: 10, bold: true }; t.alignment = { horizontal: 'left', vertical: 'middle' };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * Titles of this year's lists, from the settings: the year and the two championship column headings.
 * @param {{ year: any, team: string, national?: string, international?: string }} t
 */
export function listTitles({ year, national, international, team }) {
  const teamYear = `${TEAM_TITLE[team]}ឆ្នាំ${kmNum(year)}`;
  // The heading set by the administrators names the SEA Games; the para teams go to the ASEAN Para Games.
  const abroad = PARA.includes(team) ? 'គុណផលអាស៊ានប៉ារ៉ាហ្គេម និងប្រកួតអន្តរជាតិនានា' : international;
  return { year, national, international: abroad, teamYear, teamShort: TEAM_SHORT[team],
    main: `បញ្ជីរាយនាមគ្រូបង្វឹក គ្រូជំនួយ កីឡាករ កីឡាការិនី ${teamYear}` };
}

/** The sheets as the fill-in forms use them: key, name, which people, and the fields each form edits. */
export function sheetDefs(titles, combined = false) {
  return sheets({ titles, combined }).map((s) => ({ key: s.key, name: s.name, bank: Boolean(s.bank), form: s.form,
    include: s.include, formInclude: s.formInclude || s.include }));
}

/*
 * The fields the forms can edit. `path`: where it is kept in the person's profile (shared with the contract and the
 * individual record where they overlap), or `column` for a column of the person's own record. Labels are shown as is.
 */
const opt = (pairs) => pairs.map(([value, km, en]) => ({ value, km, en }));
const SHIFT_OPTIONS = opt([['morning', 'ព្រឹក', 'Morning'], ['evening', 'ល្ងាច', 'Evening'], ['full_time', 'ពេញម៉ោង', 'Full time']]);
export const FIELDS = {
  occupation: { path: 'occupation', km: 'មុខរបរ', en: 'Occupation', type: 'select', width: 9,
    options: opt([['student', 'សិស្ស', 'School student'], ['university', 'និស្សិត', 'University student'], ['civil_servant', 'មន្ត្រីរាជការ', 'Civil servant'],
      ['contract_officer', 'មន្ត្រីជាប់កិច្ចសន្យា', 'Contract officer'], ['private', 'ការងារឯកជន', 'Private sector'], ['none', 'គ្មានការងារ', 'No occupation']]),
    hint: ['កំណត់ថាត្រូវនៅក្នុងសន្លឹកសិស្ស និស្សិត ឬមន្ត្រីរាជការ', 'Decides the students, university and civil servants sheets'] },
  discipline: { path: 'discipline', km: 'វិញ្ញាសា', en: 'Discipline', max: 120, width: 7 },
  record: { path: 'record', km: 'កំណត់ត្រា', en: 'Record', max: 120, width: 8 },
  national_rank: { path: 'national_championship.rank', km: 'គុណផលជើងឯកថ្នាក់ជាតិ', en: 'National championship result', max: 60, width: 9 },
  international: { path: 'list_international', km: 'គុណផលស៊ីហ្គេម និងអន្តរជាតិ', en: 'SEA Games and international results', max: 300, width: 14 },
  height_cm: { path: 'height_cm', km: 'កម្ពស់ (cm)', en: 'Height (cm)', type: 'number', min: 50, max: 260, width: 5 },
  shirt_size: { path: 'shirt_size', km: 'ទំហំសម្លៀកបំពាក់', en: 'Clothing size', max: 10, width: 5 },
  shoe_size: { path: 'shoe_size', km: 'ទំហំស្បែកជើង', en: 'Shoe size', max: 10, width: 5 },
  id_card_no: { path: 'id_card_no', km: 'លេខអត្តសញ្ញាណប័ណ្ណ', en: 'ID card number', max: 30, width: 9 },
  phone: { column: 'phone', km: 'លេខទូរស័ព្ទ', en: 'Phone', max: 20, width: 8 },
  'school.name': { path: 'school.name', km: 'គ្រឹះស្ថានសិក្សា', en: 'School', max: 160, width: 12 },
  'school.province': { path: 'school.province', km: 'រាជធានី/ខេត្ត', en: 'Capital / province', max: 80, width: 8 },
  'school.grade': { path: 'school.grade', km: 'ថ្នាក់ទី', en: 'Grade', max: 20, width: 4 },
  'school.class_name': { path: 'school.class_name', km: 'ក្រុម', en: 'Class', max: 20, width: 4 },
  'school.shift': { path: 'school.shift', km: 'វេនសិក្សា', en: 'Shift', type: 'select', width: 9, options: SHIFT_OPTIONS },
  'school.academic_year': { path: 'school.academic_year', km: 'ឆ្នាំសិក្សា', en: 'School year', max: 20, width: 6 },
  'school.sector': { path: 'school.sector', km: 'រដ្ឋ/ឯកជន', en: 'Public / private', type: 'select', width: 6, options: opt([['public', 'រដ្ឋ', 'Public'], ['private', 'ឯកជន', 'Private']]) },
  'university.name': { path: 'university.name', km: 'គ្រឹះស្ថានឧត្តមសិក្សា', en: 'University', max: 160, width: 12 },
  'university.province': { path: 'university.province', km: 'រាជធានី/ខេត្ត', en: 'Capital / province', max: 80, width: 8 },
  'university.major': { path: 'university.major', km: 'ឯកទេស', en: 'Major', max: 120, width: 8 },
  'university.year': { path: 'university.year', km: 'ឆ្នាំទី', en: 'Year', max: 20, width: 4 },
  'university.generation': { path: 'university.generation', km: 'ជំនាន់', en: 'Generation', max: 20, width: 4 },
  'university.class_days': { path: 'university.class_days', km: 'ថ្នាក់', en: 'Class days', type: 'select', width: 11, options: opt([['weekday', 'ចន្ទ-សុក្រ', 'Mon–Fri'], ['weekend', 'សៅរ៍-អាទិត្យ', 'Sat–Sun']]) },
  'university.shift': { path: 'university.shift', km: 'វេនសិក្សា', en: 'Shift', type: 'select', width: 9, options: SHIFT_OPTIONS },
  'university.academic_year': { path: 'university.academic_year', km: 'ឆ្នាំសិក្សា', en: 'School year', max: 20, width: 6 },
  'university.sector': { path: 'university.sector', km: 'រដ្ឋ/ឯកជន', en: 'Public / private', type: 'select', width: 6, options: opt([['public', 'រដ្ឋ', 'Public'], ['private', 'ឯកជន', 'Private']]) },
  'work.position': { path: 'work.position', km: 'តួនាទី', en: 'Position', max: 120, width: 7 },
  'work.office': { path: 'work.office', km: 'ការិយាល័យ', en: 'Office', max: 160, width: 10 },
  'work.department': { path: 'work.department', km: 'នាយកដ្ឋាន', en: 'Department', max: 160, width: 10 },
  'work.general_department': { path: 'work.general_department', km: 'អគ្គនាយកដ្ឋាន', en: 'General department', max: 160, width: 10 },
  'work.ministry': { path: 'work.ministry', km: 'ក្រសួង', en: 'Ministry', max: 160, width: 9 },
  'work.province': { path: 'work.province', km: 'រាជធានី/ខេត្ត', en: 'Capital / province', max: 80, width: 8 },
  bank_account: { path: 'bank_account', km: 'គណនីអេស៊ីលីដាប្រាក់រៀល', en: 'ACLEDA account (riel)', max: 30, width: 10, sensitive: true },
  passport_no: { path: 'passport_no', km: 'លិខិតឆ្លងដែនលេខ', en: 'Passport number', max: 30, width: 9 },
  passport_expiry: { path: 'passport_expiry', km: 'សុពលភាពលិខិតឆ្លងដែន', en: 'Passport valid until', type: 'date', width: 8 },
  engagement: { path: 'engagement', km: 'ក្របខ័ណ្ឌ', en: 'Engagement', type: 'select', width: 8, options: opt([['agreement', 'កិច្ចព្រមព្រៀង', 'Agreement'], ['volunteer', 'ស្ម័គ្រចិត្ត', 'Volunteer']]) },
  note: { km: 'ផ្សេងៗ', en: 'Notes', max: 200, width: 8 }, // kept per sheet: list_notes.<sheet>
};
export const fieldPath = (key, sheet) => (key === 'note' ? `list_notes.${sheet}` : FIELDS[key].path);
export const readPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
export function writePath(obj, path, value) {
  const [head, ...rest] = path.split('.');
  const copy = { ...(obj || {}) };
  copy[head] = rest.length ? writePath(copy[head], rest.join('.'), value) : value;
  return copy;
}

/** Age in whole years on a date (YYYY-MM-DD). */
export function ageOn(dob, onDate) {
  if (!dob) return null;
  const d = dob instanceof Date ? `${dob.getFullYear()}-${String(dob.getMonth() + 1).padStart(2, '0')}-${String(dob.getDate()).padStart(2, '0')}` : String(dob).slice(0, 10);
  const [y, m, day] = d.split('-').map(Number); const [Y, M, D] = onDate.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < day) ? 1 : 0);
}
/** Development team athletes outside the season's age range, counted on 1 January of the season. */
export function ageAlert(person, season) {
  if (person.kind !== 'athlete' || !season || (season.dev_min_age == null && season.dev_max_age == null)) return null;
  const age = ageOn(person.date_of_birth, `${season.season}-01-01`);
  if (age == null) return { age: null, reason: 'no_birth_date' };
  if (season.dev_min_age != null && age < season.dev_min_age) return { age, reason: 'too_young' };
  if (season.dev_max_age != null && age > season.dev_max_age) return { age, reason: 'too_old' };
  return null;
}

