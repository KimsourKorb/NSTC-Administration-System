// ASEAN University Games (AUG): how many athletes are of age for the Games, per organization and per age,
// for all organizations and for the ones chosen. The age rule (age on a date, youngest and oldest age) is a setting.
//
//   GET /university-games                  counts (?department_ids=1,2,3 to choose organizations; ?format=xlsx for Excel)
//   GET /university-games/settings         the Games name and age rule
//   PUT /university-games/settings         change them (settings.manage)
import { Router } from 'express';
import ExcelJS from 'exceljs';
import { pool, withTx } from '../db/pool.js';
import { ah, forbidden } from '../lib/errors.js';
import { parse, z, isoDate, MAX_INT } from '../lib/validate.js';
import { requirePerm, deptScope, can } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { getSetting, setSetting, invalidateSettings } from '../lib/settings.js';

const router = Router();

/** Athletes counted: everyone on the books (active, or waiting for approval); inactive and archived ones are left out. */
const COUNTED = ['active', 'pending'];

export async function augSettings() {
  const s = {
    name_km: await getSetting('aug.name_km'), name_en: await getSetting('aug.name_en'),
    age_on: await getSetting('aug.age_on'), min_age: await getSetting('aug.min_age'), max_age: await getSetting('aug.max_age'),
  };
  // Born from .. to: the birth dates that give an age from min_age to max_age on age_on (leap days handled by PostgreSQL).
  const { rows: [b] } = await pool.query(
    `SELECT to_char(($1::date - make_interval(years => $3::int + 1))::date + 1, 'YYYY-MM-DD') AS born_from,
            to_char($1::date - make_interval(years => $2::int), 'YYYY-MM-DD') AS born_to`, [s.age_on, s.min_age, s.max_age]);
  return { ...s, ...b };
}

const blank = () => ({ ages: {}, eligible: { m: 0, f: 0, t: 0 }, students: { m: 0, f: 0, t: 0 }, younger: 0, older: 0, no_dob: 0, total: 0 });

function add(bucket, a, s) {
  bucket.total += 1;
  if (a.age === null) { bucket.no_dob += 1; return; }
  if (a.age < s.min_age) { bucket.younger += 1; return; }
  if (a.age > s.max_age) { bucket.older += 1; return; }
  const g = a.gender === 'female' ? 'f' : 'm';
  const cell = bucket.ages[a.age] || (bucket.ages[a.age] = { m: 0, f: 0, t: 0 });
  cell[g] += 1; cell.t += 1;
  bucket.eligible[g] += 1; bucket.eligible.t += 1;
  if (a.occupation === 'university') { bucket.students[g] += 1; bucket.students.t += 1; }
}

/** The counts. A department-scoped user only ever sees their own organization, also in "all organizations". */
async function compute(req, departmentIds) {
  const s = await augSettings();
  const scope = deptScope(req);
  const { rows: athletes } = await pool.query(
    `SELECT a.id, a.athlete_code, a.full_name_km, a.full_name_en, a.gender, to_char(a.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
            CASE WHEN a.date_of_birth IS NULL THEN NULL ELSE date_part('year', age($1::date, a.date_of_birth))::int END AS age,
            a.profile->>'occupation' AS occupation, a.department_id, sp.name_km AS sport_km, sp.name_en AS sport_en
       FROM athletes a LEFT JOIN sports sp ON sp.id = a.sport_id
      WHERE a.status = ANY($2) AND ($3::int IS NULL OR a.department_id = $3)
      ORDER BY a.full_name_en`, [s.age_on, COUNTED, scope]);
  const { rows: depts } = await pool.query(
    `SELECT id, code::text AS code, name_km, name_en FROM departments WHERE ($1::int IS NULL OR id = $1) ORDER BY name_km`, [scope]);
  const byDept = new Map(depts.map((d) => [d.id, { department_id: d.id, code: d.code, name_km: d.name_km, name_en: d.name_en, ...blank() }]));
  const none = { department_id: null, code: '', name_km: 'គ្មានអង្គភាព', name_en: 'No organization', ...blank() };
  const all = blank();
  for (const a of athletes) {
    add(all, a, s);
    add(a.department_id ? byDept.get(a.department_id) : none, a, s);
  }
  const chosen = departmentIds?.length ? departmentIds.filter((id) => byDept.has(id)) : null;
  let rows;
  if (chosen) rows = [...byDept.values()].filter((r) => chosen.includes(r.department_id));
  else rows = [...byDept.values(), ...(none.total ? [none] : [])].filter((r) => r.total > 0);
  let selected = null;
  if (chosen) {
    selected = blank();
    for (const a of athletes) if (chosen.includes(a.department_id)) add(selected, a, s);
  }
  const ages = []; for (let n = s.min_age; n <= s.max_age; n += 1) ages.push(n);
  const shown = new Set(rows.map((r) => r.department_id));
  const eligibleAthletes = athletes.filter((a) => a.age !== null && a.age >= s.min_age && a.age <= s.max_age && shown.has(a.department_id));
  return { settings: s, ages, rows, selected, all, eligibleAthletes, depts: byDept };
}

const IDS = z.string().max(4000).optional().transform((v, ctx) => {
  if (!v) return [];
  const ids = v.split(',').filter(Boolean).map(Number);
  if (ids.some((n) => !Number.isInteger(n) || n <= 0 || n > MAX_INT)) { ctx.addIssue({ code: 'custom', message: 'Invalid organization ids' }); return z.NEVER; }
  return [...new Set(ids)];
});

router.get('/university-games', requirePerm('athletes.view'), ah(async (req, res) => {
  const q = parse(z.object({ department_ids: IDS, format: z.enum(['json', 'xlsx']).optional() }), req.query);
  if (q.format === 'xlsx' && !can(req.user, 'athletes.export')) throw forbidden('You do not have permission to export athletes');
  const r = await compute(req, q.department_ids);
  if (q.format === 'xlsx') {
    await audit({ req, action: 'university_games.export', module: 'athletes', details: { department_ids: q.department_ids, athletes: r.eligibleAthletes.length } });
    return sendWorkbook(res, r);
  }
  res.json({ settings: r.settings, ages: r.ages, rows: r.rows, selected: r.selected, all: r.all,
    editable: can(req.user, 'settings.manage'), may_export: can(req.user, 'athletes.export') });
}));

router.get('/university-games/settings', requirePerm('athletes.view'), ah(async (req, res) => {
  res.json({ ...(await augSettings()), editable: can(req.user, 'settings.manage') });
}));

router.put('/university-games/settings', requirePerm('settings.manage'), ah(async (req, res) => {
  const b = parse(z.object({
    name_km: z.string().trim().min(1, 'Required').max(200), name_en: z.string().trim().min(1, 'Required').max(200),
    age_on: isoDate(), min_age: z.coerce.number().int().min(10).max(60), max_age: z.coerce.number().int().min(10).max(60),
  }).refine((v) => v.min_age <= v.max_age, { message: 'The youngest age must not be above the oldest', path: ['max_age'] }), req.body);
  await withTx(async (c) => {
    for (const k of ['name_km', 'name_en', 'age_on', 'min_age', 'max_age']) await setSetting(c, `aug.${k}`, b[k], req.user.id);
    await audit({ req, action: 'university_games.settings', module: 'settings', details: b }, c);
  });
  invalidateSettings();
  res.json({ ...(await augSettings()), editable: true });
}));

/* ---------------------------------------------------------------- Excel */

const FONT = 'Khmer OS Siemreap';
const dmy = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');
const safe = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

async function sendWorkbook(res, r) {
  const { settings: s, ages } = r;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'NSTC Admin'; wb.created = new Date();
  /** @type {Partial<import('exceljs').Border>} */
  const thin = { style: 'thin' };
  /** @type {Partial<import('exceljs').Borders>} */
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const rule = `អាយុពី ${s.min_age} ដល់ ${s.max_age} ឆ្នាំ គិតត្រឹមថ្ងៃទី ${dmy(s.age_on)} (កើតពី ${dmy(s.born_from)} ដល់ ${dmy(s.born_to)})`;

  // Sheet 1: counts per organization, each age split into ប (male) and ស (female).
  const ws = wb.addWorksheet('ចំនួនតាមអាយុ', { pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const fixed = ['ល.រ', 'អង្គភាព'];
  /** @type {[string, string[]|null][]} */
  const tail = [['គ្រប់អាយុ', ['ប', 'ស', 'សរុប']], ['និស្សិត', ['ប', 'ស', 'សរុប']], ['មិនគ្រប់អាយុ', null], ['លើសអាយុ', null], ['គ្មានថ្ងៃកំណើត', null], ['កីឡាករសរុប', null]];
  const width = fixed.length + ages.length * 2 + 3 + 3 + 4;
  const title = (text, size, bold = true) => {
    const row = ws.addRow([text]); ws.mergeCells(row.number, 1, row.number, width);
    row.getCell(1).font = { name: FONT, size, bold }; row.getCell(1).alignment = { horizontal: 'center' };
  };
  title(`ចំនួនកីឡាករ កីឡាការិនី តាមអាយុ សម្រាប់${s.name_km}`, 13);
  title(rule, 10, false);
  ws.addRow([]);
  const h1 = ws.addRow([]); const h2 = ws.addRow([]);
  let col = 1;
  for (const t of fixed) { h1.getCell(col).value = t; ws.mergeCells(h1.number, col, h2.number, col); col += 1; }
  for (const a of ages) { h1.getCell(col).value = `${a} ឆ្នាំ`; ws.mergeCells(h1.number, col, h1.number, col + 1); h2.getCell(col).value = 'ប'; h2.getCell(col + 1).value = 'ស'; col += 2; }
  for (const [t, sub] of tail) {
    h1.getCell(col).value = t;
    if (sub) { ws.mergeCells(h1.number, col, h1.number, col + sub.length - 1); sub.forEach((x, i) => { h2.getCell(col + i).value = x; }); col += sub.length; }
    else { ws.mergeCells(h1.number, col, h2.number, col); col += 1; }
  }
  for (const row of [h1, h2]) {
    for (let c = 1; c <= width; c += 1) {
      const cell = row.getCell(c);
      cell.font = { name: FONT, size: 9, bold: true }; cell.border = box;
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE3F5' } };
    }
  }
  const line = (no, name, b, bold) => {
    const v = [no, safe(name)];
    for (const a of ages) { const c = b.ages[a] || { m: 0, f: 0 }; v.push(c.m, c.f); }
    v.push(b.eligible.m, b.eligible.f, b.eligible.t, b.students.m, b.students.f, b.students.t, b.younger, b.older, b.no_dob, b.total);
    const row = ws.addRow(v);
    for (let c = 1; c <= width; c += 1) {
      const cell = row.getCell(c);
      cell.font = { name: FONT, size: 9, bold }; cell.border = box;
      cell.alignment = { horizontal: c === 2 ? 'left' : 'center', vertical: 'middle', wrapText: c === 2 };
      if (bold) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
    }
  };
  r.rows.forEach((d, i) => line(i + 1, d.name_km, d, false));
  if (r.selected) line('', `សរុបអង្គភាពដែលបានជ្រើស (${r.rows.length})`, r.selected, true);
  line('', 'សរុបអង្គភាពទាំងអស់', r.all, true);
  ws.getColumn(1).width = 5; ws.getColumn(2).width = 34;
  for (let c = 3; c <= width; c += 1) ws.getColumn(c).width = 5.5;
  for (let c = width - 3; c <= width; c += 1) ws.getColumn(c).width = 9;
  h1.height = 30;
  ws.addRow([]);
  const note = ws.addRow(['ប = ប្រុស   ស = ស្រី   និស្សិត = កីឡាករគ្រប់អាយុ ដែលមុខរបរជានិស្សិត (ព័ត៌មានក្នុងប្រវត្តិរូប)']);
  note.getCell(1).font = { name: FONT, size: 9, italic: true };
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: h2.number }];

  // Sheet 2: the athletes of age, of the organizations shown on sheet 1.
  const ls = wb.addWorksheet('បញ្ជីកីឡាករគ្រប់អាយុ', { pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const lt = ls.addRow([`បញ្ជីកីឡាករ កីឡាការិនី គ្រប់អាយុ សម្រាប់${s.name_km}`]); ls.mergeCells(lt.number, 1, lt.number, 9);
  lt.getCell(1).font = { name: FONT, size: 13, bold: true }; lt.getCell(1).alignment = { horizontal: 'center' };
  const lr = ls.addRow([rule]); ls.mergeCells(lr.number, 1, lr.number, 9);
  lr.getCell(1).font = { name: FONT, size: 10 }; lr.getCell(1).alignment = { horizontal: 'center' };
  ls.addRow([]);
  const head = ls.addRow(['ល.រ', 'គោត្តនាម និងនាម', 'ឈ្មោះឡាតាំង', 'ភេទ', 'ថ្ងៃខែឆ្នាំកំណើត', 'អាយុ', 'អង្គភាព', 'ប្រភេទកីឡា', 'និស្សិត']);
  head.eachCell((cell) => {
    cell.font = { name: FONT, size: 9, bold: true }; cell.border = box; cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE3F5' } };
  });
  const list = [...r.eligibleAthletes].sort((a, b) => (r.depts.get(a.department_id)?.name_km || '').localeCompare(r.depts.get(b.department_id)?.name_km || '')
    || a.age - b.age || a.full_name_en.localeCompare(b.full_name_en));
  list.forEach((a, i) => {
    const row = ls.addRow([i + 1, safe(a.full_name_km), safe(a.full_name_en), a.gender === 'female' ? 'ស' : 'ប', dmy(a.date_of_birth), a.age,
      safe(r.depts.get(a.department_id)?.name_km || 'គ្មានអង្គភាព'), safe(a.sport_km || ''), a.occupation === 'university' ? '✓' : '']);
    row.eachCell({ includeEmpty: true }, (cell, c) => {
      cell.font = { name: FONT, size: 9 }; cell.border = box;
      cell.alignment = { horizontal: [2, 3, 7, 8].includes(c) ? 'left' : 'center', vertical: 'middle' };
    });
  });
  const sum = ls.addRow(['', `សរុប ${list.length} នាក់ (ស ${list.filter((a) => a.gender === 'female').length} នាក់)`]);
  sum.getCell(2).font = { name: FONT, size: 9, bold: true };
  [5, 28, 24, 6, 13, 6, 32, 16, 8].forEach((w, i) => { ls.getColumn(i + 1).width = w; });
  ls.views = [{ state: 'frozen', ySplit: head.number }];

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="university-games-ages.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
}

export default router;
