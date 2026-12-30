// Importing people from the previous NSTC system or a spreadsheet (administrators).
//   GET  /imports/people/fields     fields that can be imported, for the column matching screen
//   GET  /imports/people/template   an Excel template with the expected columns and an instructions sheet
//   POST /imports/people            check the file (dry run) or, with commit=true, import it in one transaction
import { Router } from 'express';
import ExcelJS from 'exceljs';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest } from '../lib/errors.js';
import { parse, z } from '../lib/validate.js';
import { requirePerm } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { joinLevelTeam } from '../lib/teamAuto.js';
import { upload } from '../lib/storage.js';
import { sha256Hex } from '../lib/crypto.js';
import { FIELDS, FIELD_KEYS, ROLES, parseSheet, guessMapping, checkRows, nameKey } from '../lib/importPeople.js';

const router = Router();

const optionsSchema = z.object({
  default_role: z.union([z.literal(''), z.null(), z.enum(Object.keys(ROLES))]).optional().transform((v) => v || null),
  default_level: z.enum(['senior', 'development']).default('senior'),
  default_state: z.enum(['active', 'pending', 'inactive']).default('active'),
  on_existing: z.enum(['skip', 'update']).default('skip'),
  create_organizations: z.boolean().default(false),
  create_sports: z.boolean().default(false),
});
const json = (raw, fallback) => { if (raw == null || raw === '') return fallback; try { return JSON.parse(raw); } catch { throw badRequest('Malformed request'); } };

/** Departments, sports and the people already in the system, for matching. */
async function lookups(c) {
  const [orgs, sports, people] = await Promise.all([
    c.query('SELECT id, code, name_km, name_en FROM departments'),
    c.query('SELECT id, code, name_km, name_en FROM sports'),
    c.query(`SELECT 'athletes' AS t, id, legacy_id, full_name_km, date_of_birth FROM athletes
             UNION ALL SELECT 'coaches', id, legacy_id, full_name_km, date_of_birth FROM coaches
             UNION ALL SELECT 'officials', id, legacy_id, full_name_km, date_of_birth FROM officials`),
  ]);
  const index = (rows) => { const m = new Map(); for (const r of rows) for (const k of [r.name_km, r.name_en, r.code]) if (k && !m.has(nameKey(k))) m.set(nameKey(k), r.id); return m; };
  const byLegacy = new Map(); const byName = new Map();
  for (const p of people.rows) {
    const rec = { table: p.t, id: p.id, legacy_id: p.legacy_id };
    if (p.legacy_id) byLegacy.set(p.legacy_id, rec);
    const key = `${p.t}:${nameKey(p.full_name_km)}:${p.date_of_birth || ''}`;
    if (!byName.has(key)) byName.set(key, rec);
  }
  return { orgs: index(orgs.rows), sports: index(sports.rows), existing: { byLegacy, byName } };
}

/** A short unique code (letters and digits) from a name, e.g. "Cambodia Wrestling Federation" → "CWF". */
async function uniqueCode(c, table, name) {
  const words = String(name).normalize('NFKD').replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  let base = words.length > 1 ? words.map((w) => w[0]).join('').toUpperCase() : (words[0] || '').toUpperCase().slice(0, 8);
  if (base.length < 2) base = table === 'departments' ? 'ORG' : 'SPORT';
  base = base.slice(0, 24);
  const { rows } = await c.query(`SELECT code::text FROM ${table} WHERE code ILIKE $1`, [`${base}%`]);
  const taken = new Set(rows.map((r) => r.code.toUpperCase()));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base}${n}`)) return `${base}${n}`;
}

const COLUMNS = {
  athletes: ['legacy_id', 'full_name_km', 'full_name_en', 'last_name_km', 'given_name_km', 'last_name_en', 'given_name_en', 'gender', 'date_of_birth', 'national_id', 'phone', 'address',
    'department_id', 'sport_id', 'joined_on', 'status', 'level', 'nationality'],
  coaches: ['legacy_id', 'full_name_km', 'full_name_en', 'last_name_km', 'given_name_km', 'last_name_en', 'given_name_en', 'gender', 'date_of_birth', 'phone', 'email',
    'department_id', 'sport_id', 'joined_on', 'status', 'is_intern', 'nationality'],
  officials: ['legacy_id', 'role', 'job_title', 'full_name_km', 'full_name_en', 'last_name_km', 'given_name_km', 'last_name_en', 'given_name_en', 'gender', 'date_of_birth', 'phone', 'email', 'address',
    'department_id', 'sport_id', 'joined_on', 'status', 'nationality'],
};

router.get('/imports/people/fields', requirePerm('imports.manage'), (req, res) => {
  res.json({ fields: FIELDS.map(({ key, km, en }) => ({ key, km, en })), roles: Object.keys(ROLES) });
});

router.get('/imports/people/template', requirePerm('imports.manage'), ah(async (req, res) => {
  const wb = new ExcelJS.Workbook(); wb.creator = 'NSTC';
  const ws = wb.addWorksheet('People');
  const cols = ['ID', 'Name In Khmer', 'Name In English', 'Gender', 'Date of Birth', 'Role', 'Athlete Type', 'State', 'Sport', 'Organization', 'Phone', 'E-mail', 'Nationality', 'National ID', 'Address', 'Joined on'];
  ws.addRow(cols).font = { bold: true };
  ws.addRow(['3193', 'ធឿន ដានី', 'THOEUN DANY', 'ប្រុស', '11/05/1995', 'គ្រូជំនួយ', '', 'verified', 'Wrestling', 'Cambodia Wrestling Federation', '012 345 678', '', 'KH', '', '', '01/01/2024']);
  ws.addRow(['3194', 'ទួន ស្រីភីន', 'TUON SREYPHIN', 'Female', '2000-04-02', 'Athlete', 'ឈុតធំ', 'requesting', 'Kickboxing', 'Cambodia Kickboxing Federation', '', '', 'Cambodia', '010203040', 'Phnom Penh', '']);
  ws.columns.forEach((c, i) => { c.width = Math.max(12, cols[i].length + 4); });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const help = wb.addWorksheet('Instructions');
  help.columns = [{ width: 22 }, { width: 100 }];
  const lines = [
    ['Column', 'What to write (Khmer or English; column names may be in Khmer or English too)'],
    ['ID', 'The person\'s ID in the previous system. Importing the same file again then updates these people instead of adding them twice.'],
    ['Name In Khmer / English', 'Family name first, e.g. "ធឿន ដានី" / "THOEUN DANY". Separate columns for last and given names are also accepted.'],
    ['Gender', 'ប្រុស / ស្រី, Male / Female, M / F'],
    ['Date of Birth', 'dd/mm/yyyy (e.g. 11/05/1995), yyyy-mm-dd, "11 May 1995", "១១ ឧសភា ១៩៩៥", or an Excel date'],
    ['Role', 'Athlete (កីឡាករ, កីឡាការិនី), Coach (គ្រូបង្វឹក), Intern / assistant coach (គ្រូជំនួយ), Inspector (អ្នកត្រួតពិនិត្យ), Manager (អ្នកគ្រប់គ្រង), President (ប្រធានសហព័ន្ធ), Technical officer / referee (អាជ្ញាកណ្ដាល)'],
    ['Athlete Type', 'ឈុតធំ / Senior, ថ្នាល / Development (athletes only)'],
    ['State', 'verified / active, requesting / pending, inactive'],
    ['Sport, Organization', 'Written as in this system (Khmer or English name, or the code). Unknown names are listed in the check and can be created.'],
    ['Nationality', 'KH, Cambodia, ខ្មែរ … (Cambodia when empty)'],
  ];
  lines.forEach((l, i) => { const row = help.addRow(l); if (i === 0) row.font = { bold: true }; row.alignment = { wrapText: true, vertical: 'top' }; });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''nstc-people-import-template.xlsx");
  res.setHeader('Cache-Control', 'no-store');
  await wb.xlsx.write(res); res.end();
}));

router.post('/imports/people', requirePerm('imports.manage'), upload(10).single('file'), ah(async (req, res) => {
  if (!req.file?.buffer?.length) throw badRequest('Choose an Excel (.xlsx) or CSV file');
  const { commit } = parse(z.object({ commit: z.enum(['true', 'false']).default('false') }), req.body);
  const options = parse(optionsSchema, json(req.body.options, {}));
  let sheet;
  try { sheet = await parseSheet(req.file.buffer); } catch (err) { throw badRequest(err.message || 'The file could not be read'); }
  // Column matching: as sent by the page, or guessed from the header names.
  const sent = json(req.body.mapping, null);
  let mapping;
  if (sent) {
    mapping = {};
    for (const [k, v] of Object.entries(sent)) {
      if (!FIELD_KEYS.includes(k)) throw badRequest(`Unknown field ${k}`);
      if (v === null || v === '') continue;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n >= sheet.headers.length) throw badRequest(`Column for ${k} is not in the file`);
      mapping[k] = n;
    }
  } else mapping = guessMapping(sheet.headers);
  if (mapping.name_km === undefined && mapping.name_en === undefined && mapping.last_name_km === undefined && mapping.last_name_en === undefined) {
    // Still return the headers so the page can show the matching screen.
    return res.json({ headers: sheet.headers, mapping, total: sheet.rows.length, needsMapping: true, summary: null, rows: [], new_organizations: [], new_sports: [] });
  }

  const report = (checked, extra = {}) => {
    const summary = { create: 0, update: 0, skip: 0, error: 0, warnings: 0 };
    // warnings: rows that will be imported (or skipped) but deserve a look; rows with errors are counted as errors only
    for (const r of checked.rows) { summary[r.status] += 1; if (r.warnings.length && r.status !== 'error') summary.warnings += 1; }
    return {
      headers: sheet.headers, mapping, total: sheet.rows.length, summary,
      new_organizations: checked.newOrganizations, new_sports: checked.newSports,
      rows: checked.rows.map((r) => ({ line: r.line, status: r.status, role: r.role, name_km: r.data.full_name_km, name_en: r.data.full_name_en,
        legacy_id: r.data.legacy_id || null, existing_id: r.existingId, errors: r.errors, warnings: r.warnings })),
      ...extra,
    };
  };

  if (commit !== 'true') return res.json(report(checkRows(sheet.rows, mapping, options, await lookups(pool))));

  // Import: one transaction, one import at a time; the check is repeated inside so it sees the latest data.
  const fileHash = sha256Hex(req.file.buffer);
  const result = await withTx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('nstc.import.people'))");
    const look = await lookups(c);
    const checked = checkRows(sheet.rows, mapping, options, look);
    const orgIds = new Map(); const sportIds = new Map();
    for (const name of checked.newOrganizations) {
      const { rows: [o] } = await c.query(`INSERT INTO departments(code, name_km, name_en, group_type) VALUES ($1,$2,$3,'other') RETURNING id`, [await uniqueCode(c, 'departments', name), name, name]);
      orgIds.set(nameKey(name), o.id);
    }
    for (const name of checked.newSports) {
      const { rows: [s] } = await c.query('INSERT INTO sports(code, name_km, name_en) VALUES ($1,$2,$3) RETURNING id', [await uniqueCode(c, 'sports', name), name, name]);
      sportIds.set(nameKey(name), s.id);
    }
    let created = 0; let updated = 0; let teamJoins = 0;
    for (const r of checked.rows) {
      if (r.status !== 'create' && r.status !== 'update') continue;
      const d = { ...r.data };
      if (d.department_new) d.department_id = orgIds.get(d.department_new);
      if (d.sport_new) d.sport_id = sportIds.get(d.sport_new);
      const cols = COLUMNS[r.table].filter((k) => d[k] !== undefined && d[k] !== null && d[k] !== '');
      if (r.status === 'create') {
        const { rows: [added] } = await c.query(
          `INSERT INTO ${r.table}(${cols.join(', ')}, created_by) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}) RETURNING id, status${r.table === 'athletes' ? ', level' : ''}`,
          [...cols.map((k) => d[k]), req.user.id]);
        created += 1;
        // Athletes join the team of their level, as when they are added one by one.
        if (r.table === 'athletes') teamJoins += (await joinLevelTeam(c, added, { userId: req.user.id })).joined.length;
      } else {
        // Update only what the file holds; values that came from defaults never overwrite stored ones.
        const upd = cols.filter((k) => !r.defaulted.includes(k) && k !== 'role' && k !== 'job_title');
        const prev = r.table === 'athletes' && upd.includes('level') ? (await c.query('SELECT level FROM athletes WHERE id = $1', [r.existingId])).rows[0] : null;
        if (upd.length) await c.query(`UPDATE ${r.table} SET ${upd.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [r.existingId, ...upd.map((k) => d[k])]);
        updated += 1;
        // A new level moves the athlete to that level's team.
        if (prev && prev.level !== d.level) {
          const { rows: [after] } = await c.query('SELECT id, status, level FROM athletes WHERE id = $1', [r.existingId]);
          teamJoins += (await joinLevelTeam(c, after, { from: prev.level, userId: req.user.id })).joined.length;
        }
      }
    }
    const rep = report(checked, { committed: true, created, updated, team_joins: teamJoins });
    await audit({ req, action: 'import.people', module: 'imports', details: {
      file: String(req.file.originalname || '').slice(0, 150), sha256: fileHash, rows: sheet.rows.length, created, updated, team_joins: teamJoins,
      skipped: rep.summary.skip, errors: rep.summary.error, new_organizations: checked.newOrganizations.length, new_sports: checked.newSports.length, options } }, c);
    return rep;
  });
  res.json(result);
}));

export default router;
