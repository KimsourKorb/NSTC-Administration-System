// Reports: one definition per report type, rendered as JSON (on-screen / print), Excel or PDF.
import { Router } from 'express';
import { pool } from '../db/pool.js';
import { ah, notFound, forbidden } from '../lib/errors.js';
import { parse, z, optDate, optId } from '../lib/validate.js';
import { requirePerm, deptScope, can } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { sendExport } from '../lib/export.js';

const router = Router();

const C = (key, header, width) => ({ key, header, width });

/**
 * Each report: title, the date column the date filter applies to, the department column, columns and SQL.
 * `{WHERE}` is replaced with the generated filter clause (always starting with AND).
 */
const REPORTS = {
  users: {
    title: 'User report', dateCol: 'u.created_at', deptCol: 'u.department_id', requires: 'users.view',
    sql: `SELECT u.full_name_km, u.full_name_en, u.username, u.email, d.name_en AS department, r.name_en AS role, u.status,
                 to_char(u.created_at, 'YYYY-MM-DD') AS created, to_char(u.last_login_at, 'YYYY-MM-DD HH24:MI') AS last_login
            FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN departments d ON d.id = u.department_id WHERE true {WHERE} ORDER BY u.full_name_en`,
    columns: [C('full_name_km', 'Name (Khmer)', 18), C('full_name_en', 'Name (English)', 18), C('username', 'Username', 12), C('email', 'Email', 20),
      C('department', 'Department', 18), C('role', 'Role', 14), C('status', 'Status', 8), C('created', 'Created', 10), C('last_login', 'Last login', 13)],
  },
  departments: {
    title: 'Department report', dateCol: 'd.created_at', deptCol: 'd.id', requires: 'departments.view',
    sql: `SELECT d.code, d.name_km, d.name_en, m.full_name_en AS manager, d.status,
                 (SELECT count(*) FROM users x WHERE x.department_id = d.id)::int AS users,
                 (SELECT count(*) FROM athletes x WHERE x.department_id = d.id AND x.status <> 'archived')::int AS athletes,
                 (SELECT count(*) FROM coaches x WHERE x.department_id = d.id AND x.status <> 'archived')::int AS coaches
            FROM departments d LEFT JOIN users m ON m.id = d.manager_id WHERE true {WHERE} ORDER BY d.name_en`,
    columns: [C('code', 'Code', 8), C('name_km', 'Name (Khmer)', 24), C('name_en', 'Name (English)', 24), C('manager', 'Manager', 16), C('status', 'Status', 8),
      C('users', 'Users', 7), C('athletes', 'Athletes', 8), C('coaches', 'Coaches', 8)],
  },
  athletes: {
    title: 'Athlete report', dateCol: 'a.joined_on', deptCol: 'a.department_id', requires: 'athletes.view',
    sql: `SELECT a.athlete_code, a.full_name_km, a.full_name_en, a.gender, a.date_of_birth, d.name_en AS department, s.name_en AS sport, a.joined_on, a.status
            FROM athletes a LEFT JOIN departments d ON d.id = a.department_id LEFT JOIN sports s ON s.id = a.sport_id
           WHERE a.status <> 'archived' {WHERE} ORDER BY d.name_en NULLS LAST, a.full_name_en`,
    columns: [C('athlete_code', 'Code', 8), C('full_name_km', 'Name (Khmer)', 18), C('full_name_en', 'Name (English)', 18), C('gender', 'Gender', 7),
      C('date_of_birth', 'Born', 10), C('department', 'Department', 20), C('sport', 'Sport', 12), C('joined_on', 'Joined', 10), C('status', 'Status', 8)],
  },
  coaches: {
    title: 'Coach report', dateCol: 'c.joined_on', deptCol: 'c.department_id', requires: 'coaches.view',
    sql: `SELECT c.coach_code, c.full_name_km, c.full_name_en, c.gender, CASE WHEN c.is_intern THEN 'Intern' ELSE 'Coach' END AS type,
                 d.name_en AS department, s.name_en AS sport, c.qualification, c.joined_on, c.status,
                 (SELECT count(*) FROM athletes a WHERE a.coach_id = c.id AND a.status <> 'archived')::int AS athletes
            FROM coaches c LEFT JOIN departments d ON d.id = c.department_id LEFT JOIN sports s ON s.id = c.sport_id
           WHERE c.status <> 'archived' {WHERE} ORDER BY d.name_en NULLS LAST, c.full_name_en`,
    columns: [C('coach_code', 'Code', 8), C('full_name_km', 'Name (Khmer)', 16), C('full_name_en', 'Name (English)', 16), C('gender', 'Gender', 7), C('type', 'Type', 7),
      C('department', 'Department', 18), C('sport', 'Sport', 12), C('athletes', 'Athletes', 7), C('joined_on', 'Joined', 10), C('status', 'Status', 8)],
  },
  gender: {
    title: 'Gender statistics', dateCol: 'a.joined_on', deptCol: 'a.department_id', requires: 'athletes.view',
    sql: `SELECT coalesce(d.name_en, 'Unassigned') AS department, coalesce(d.name_km, '') AS department_km,
                 count(*) FILTER (WHERE a.gender = 'male')::int AS male, count(*) FILTER (WHERE a.gender = 'female')::int AS female, count(*)::int AS total,
                 round(100.0 * count(*) FILTER (WHERE a.gender = 'female') / nullif(count(*), 0), 1) AS female_pct
            FROM athletes a LEFT JOIN departments d ON d.id = a.department_id WHERE a.status <> 'archived' {WHERE}
           GROUP BY 1, 2 ORDER BY total DESC`,
    columns: [C('department_km', 'Department (Khmer)', 24), C('department', 'Department (English)', 24), C('male', 'Male', 8), C('female', 'Female', 8),
      C('total', 'Total', 8), C('female_pct', 'Female %', 8)],
    totals: ['male', 'female', 'total'],
  },
  growth: {
    title: 'Annual growth report', dateCol: 'joined_on', deptCol: 'department_id', requires: 'athletes.view',
    sql: `SELECT year, male, female, male + female AS athletes, coaches, interns,
                 sum(male + female) OVER (ORDER BY year)::int AS cumulative_athletes
            FROM (SELECT y::int AS year, sum(m)::int AS male, sum(f)::int AS female, sum(co)::int AS coaches, sum(i)::int AS interns FROM (
                    SELECT date_part('year', joined_on) y, (gender='male')::int m, (gender='female')::int f, 0 co, 0 i FROM athletes WHERE status <> 'archived' {WHERE}
                    UNION ALL
                    SELECT date_part('year', joined_on), 0, 0, (NOT is_intern)::int, is_intern::int FROM coaches WHERE status <> 'archived' {WHERE}
                  ) t GROUP BY y) g ORDER BY year`,
    columns: [C('year', 'Year', 8), C('male', 'Male athletes', 10), C('female', 'Female athletes', 10), C('athletes', 'New athletes', 10),
      C('cumulative_athletes', 'Cumulative athletes', 12), C('coaches', 'New coaches', 10), C('interns', 'New intern coaches', 12)],
  },
  licenses: {
    title: 'Licence report', dateCol: 'doc.expiry_date', deptCol: 'COALESCE(a.department_id, c.department_id, o.department_id)', requires: 'documents.view', docType: 'license',
  },
  passports: {
    title: 'Passport report', dateCol: 'doc.expiry_date', deptCol: 'COALESCE(a.department_id, c.department_id, o.department_id)', requires: 'documents.view', docType: 'passport',
  },
  events: {
    title: 'Event report', dateCol: 'e.start_at', deptCol: 'e.department_id', requires: 'events.view',
    sql: `SELECT to_char(e.start_at, 'YYYY-MM-DD HH24:MI') AS start, to_char(e.end_at, 'YYYY-MM-DD HH24:MI') AS end, e.title, e.category, e.location,
                 d.name_en AS department, (SELECT count(*) FROM event_participants p WHERE p.event_id = e.id)::int AS participants
            FROM events e LEFT JOIN departments d ON d.id = e.department_id WHERE true {WHERE} ORDER BY e.start_at`,
    columns: [C('start', 'Start', 12), C('end', 'End', 12), C('title', 'Title', 24), C('category', 'Category', 10), C('location', 'Location', 16),
      C('department', 'Department', 18), C('participants', 'Participants', 9)],
  },
};

for (const key of ['licenses', 'passports']) {
  Object.assign(REPORTS[key], {
    sql: `SELECT doc.doc_number, doc.holder_type, COALESCE(a.full_name_km, c.full_name_km, o.full_name_km) AS holder_km, COALESCE(a.full_name_en, c.full_name_en, o.full_name_en) AS holder_en,
                 d.name_en AS department, doc.issuing_authority, doc.issue_date, doc.expiry_date, doc.verification,
                 CASE WHEN doc.status = 'revoked' THEN 'revoked' WHEN doc.expiry_date < CURRENT_DATE THEN 'expired'
                      WHEN doc.expiry_date <= CURRENT_DATE + 30 THEN 'expiring' ELSE 'valid' END AS validity
            FROM documents doc
            LEFT JOIN athletes a ON doc.holder_type = 'athlete' AND a.id = doc.holder_id
            LEFT JOIN coaches c ON doc.holder_type = 'coach' AND c.id = doc.holder_id
            LEFT JOIN officials o ON doc.holder_type = 'official' AND o.id = doc.holder_id
            LEFT JOIN departments d ON d.id = COALESCE(a.department_id, c.department_id, o.department_id)
           WHERE doc.doc_type = '${REPORTS[key].docType}' {WHERE} ORDER BY doc.expiry_date NULLS LAST`,
    columns: [C('doc_number', 'Number', 12), C('holder_type', 'Holder type', 8), C('holder_km', 'Holder (Khmer)', 16), C('holder_en', 'Holder (English)', 16),
      C('department', 'Department', 16), C('issuing_authority', 'Issued by', 14), C('issue_date', 'Issued', 10), C('expiry_date', 'Expires', 10), C('validity', 'Status', 8), C('verification', 'Verification', 9)],
  });
}

router.get('/reports', requirePerm('reports.view'), (req, res) => {
  res.json(Object.entries(REPORTS).map(([key, r]) => ({ key, title: r.title, available: can(req.user, r.requires) })));
});

router.get('/reports/:type', requirePerm('reports.view'), ah(async (req, res) => {
  const R = REPORTS[req.params.type];
  if (!R) throw notFound('Unknown report');
  if (!can(req.user, R.requires)) throw forbidden(`This report needs the ${R.requires} permission`);
  const f = parse(z.object({ from: optDate(), to: optDate(), department_id: optId(), format: z.enum(['json', 'xlsx', 'pdf']).default('json') }), req.query);
  if (f.format !== 'json' && !can(req.user, 'reports.export')) throw forbidden('Exporting reports needs the reports.export permission');
  const params = []; const parts = [];
  if (f.from) { params.push(f.from); parts.push(`${R.dateCol} >= $${params.length}::date`); }
  if (f.to) { params.push(f.to); parts.push(`${R.dateCol} < ($${params.length}::date + 1)`); }
  const scope = deptScope(req);
  if (scope !== null) { params.push(scope); parts.push(`${R.deptCol} = $${params.length}`); }
  if (f.department_id) { params.push(f.department_id); parts.push(`${R.deptCol} = $${params.length}`); }
  const where = parts.map((p) => ` AND ${p}`).join('');
  const { rows } = await pool.query(R.sql.replaceAll('{WHERE}', where) + ' LIMIT 50000', params);
  let deptName = null;
  if (f.department_id || scope !== null) deptName = (await pool.query('SELECT name_en FROM departments WHERE id = $1', [f.department_id || scope])).rows[0]?.name_en;
  const meta = [
    `Period: ${f.from || 'beginning'} to ${f.to || 'today'}`,
    `Department: ${deptName || 'All departments'}`,
    `${rows.length} row(s)`,
  ];
  const outRows = [...rows];
  if (R.totals && rows.length) {
    const total = Object.fromEntries(R.columns.map((c) => [c.key, '']));
    total[R.columns[0].key] = 'Total';
    for (const k of R.totals) total[k] = rows.reduce((s, r) => s + Number(r[k] || 0), 0);
    outRows.push(total);
  }
  if (f.format !== 'json') {
    await audit({ req, action: 'report.export', module: 'reports', details: { report: req.params.type, format: f.format, rows: rows.length, from: f.from, to: f.to, department_id: f.department_id } });
  }
  await sendExport(res, f.format, { filename: `${req.params.type}-report-${new Date().toISOString().slice(0, 10)}`, title: R.title, columns: R.columns, rows: outRows, meta });
}));

export default router;
