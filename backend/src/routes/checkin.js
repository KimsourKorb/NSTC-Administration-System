// Check-in with the QR code on the front of the ID card.
//   POST /checkin/scan                    { code, point, meal? }: record a scan (checkin.create)
//   GET  /checkin/today                   today's date, meal times and current meal (checkin.create or checkin.view)
//   GET  /checkin/summary                 per day and per person, for a period (checkin.view)
//   GET  /checkin/scans                   the scans, newest first (checkin.view)
//   GET  /checkin/export?format=xlsx|pdf  the per-person summary (checkin.view)
//   GET  /checkin/codes/:kind/:id         when the person's code was issued (cards.view)
//   POST /checkin/codes/:kind/:id/replace a new code for a lost card; the old card stops working (cards.manage)
//   GET  /checkin/kitchen?date&format    meals served on a day, per meal and organization, for the kitchen (checkin.create or view)
//   GET  /checkin/absences                athletes who missed several training days in a row (checkin.view)
// Organization-scoped users (representatives) only scan and see their own organization's people.
import { Router } from 'express';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, forbidden, notFound } from '../lib/errors.js';
import { parse, z, id as idSchema, page as pageOf } from '../lib/validate.js';
import { requirePerm, deptScope, assertDeptAccess, can } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { getSetting } from '../lib/settings.js';
import { resolveKey } from '../lib/storage.js';
import { sendExport } from '../lib/export.js';
import { notifyUsers } from '../lib/notify.js';
import { CODE_RE, KINDS, MEALS, POINTS, codeHash, localNow, mealTimes, replaceCode } from '../lib/checkin.js';

const router = Router();

const ROLE = {
  athlete: (p) => (p.gender === 'female' ? ['កីឡាការិនី', 'Athlete'] : ['កីឡាករ', 'Athlete']),
  coach: (p) => (p.is_intern ? ['គ្រូជំនួយ', 'Assistant coach'] : ['គ្រូបង្វឹក', 'Coach']),
  official: (p) => ({ inspector: ['អ្នកត្រួតពិនិត្យ', 'Inspector'], manager: ['អ្នកគ្រប់គ្រងក្រុម', 'Manager'], president: ['ប្រធានសហព័ន្ធ', 'President'],
    technical_officer: ['មន្ត្រីបច្ចេកទេស', 'Technical officer'] })[p.role] || ['មន្ត្រី', 'Official'],
};
const LEVEL = { senior: ['ក្រុមកីឡាជម្រើសជាតិ', 'National team'], development: ['ក្រុមកីឡាថ្នាល', 'Development team'] };
const EXTRA = { athlete: 'x.level, NULL::boolean AS is_intern, NULL::text AS role', coach: 'NULL::text AS level, x.is_intern, NULL::text AS role', official: 'NULL::text AS level, NULL::boolean AS is_intern, x.role' };

/** Everyone who can hold a card, in one shape (for reports). */
const PEOPLE = Object.entries(KINDS).map(([kind, table]) => `
  SELECT '${kind}'::text AS kind, x.id, x.full_name_km, x.full_name_en, x.gender, x.status, x.department_id, ${EXTRA[kind]},
         d.name_km AS department_name_km, d.name_en AS department_name_en
    FROM ${table} x LEFT JOIN departments d ON d.id = x.department_id
   ${kind === 'official' ? "WHERE x.role IN ('inspector', 'manager') OR EXISTS (SELECT 1 FROM access_codes a WHERE a.person_type = 'official' AND a.person_id = x.id)" : ''}`).join(' UNION ALL ');

async function loadPerson(kind, id) {
  const { rows: [p] } = await pool.query(
    `SELECT x.id, x.full_name_km, x.full_name_en, x.gender, x.status, x.department_id, x.photo_key, ${EXTRA[kind]},
            d.name_km AS department_name_km, d.name_en AS department_name_en, s.name_km AS sport_name_km, s.name_en AS sport_name_en
       FROM ${KINDS[kind]} x LEFT JOIN departments d ON d.id = x.department_id LEFT JOIN sports s ON s.id = x.sport_id WHERE x.id = $1`, [id]);
  return p || null;
}

/** A small photo for the scan screen (the person's face is how staff catch a borrowed card). */
async function thumb(photoKey) {
  if (!photoKey) return null;
  try {
    const buf = await sharp(await fs.readFile(resolveKey(photoKey)), { limitInputPixels: 80_000_000 }).rotate()
      .resize({ width: 240, height: 300, fit: 'cover', position: 'top' }).flatten({ background: '#ffffff' }).jpeg({ quality: 78 }).toBuffer();
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch { return null; }
}

const personView = async (kind, p) => ({
  kind, id: p.id, full_name_km: p.full_name_km, full_name_en: p.full_name_en, status: p.status,
  role: ROLE[kind](p), team: kind === 'athlete' && LEVEL[p.level] ? LEVEL[p.level] : null,
  sport: [p.sport_name_km || '', p.sport_name_en || ''], organization: [p.department_name_km || '', p.department_name_en || ''],
  photo: await thumb(p.photo_key),
});

/* ---------------------------------------------------------------- scanning */

router.get('/checkin/today', ah(async (req, res) => {
  if (!can(req.user, 'checkin.create') && !can(req.user, 'checkin.view')) throw forbidden();
  const now = await localNow();
  const { times, current } = await mealTimes(now.minute);
  res.json({ date: now.date, timezone: now.timezone, meal_times: times, current_meal: current });
}));

const scanSchema = z.object({
  code: z.string().trim().max(200),
  point: z.enum(POINTS, { message: 'Choose training, meal or dormitory' }),
  meal: z.union([z.literal(''), z.null(), z.enum(MEALS)]).optional().transform((v) => v || null),
});
// A second scan at training or the dormitory within this time is the same visit (a card held in front of the camera).
const REPEAT_MINUTES = 5;

router.post('/checkin/scan', requirePerm('checkin.create'), ah(async (req, res) => {
  const b = parse(scanSchema, req.body);
  const code = b.code.replace(/\s+/g, '');
  if (!CODE_RE.test(code)) return res.json({ result: 'unknown' });
  const { rows: [ac] } = await pool.query('SELECT person_type, person_id, revoked_at FROM access_codes WHERE code_hash = $1', [codeHash(code)]);
  if (!ac) return res.json({ result: 'unknown' });
  const p = await loadPerson(ac.person_type, ac.person_id);
  if (!p) return res.json({ result: 'unknown' });
  // Another organization's card: say so without showing who it is.
  const scope = deptScope(req);
  if (scope !== null && p.department_id !== scope) return res.json({ result: 'other_organization' });
  const person = await personView(ac.person_type, p);
  if (ac.revoked_at) return res.json({ result: 'replaced', person, replaced_at: ac.revoked_at });
  if (!['active', 'pending'].includes(p.status)) return res.json({ result: 'inactive', person });

  const now = await localNow();
  let meal = null;
  if (b.point === 'meal') {
    meal = b.meal || (await mealTimes(now.minute)).current;
    if (!meal) return res.json({ result: 'no_meal', person });
  }
  const key = [ac.person_type, ac.person_id];
  const result = await withTx(async (c) => {
    // One scan at a time per person, so two scanners cannot both serve the same meal.
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`checkin:${key.join(':')}`]);
    if (b.point === 'meal') {
      const { rows: [had] } = await c.query(
        "SELECT scanned_at FROM scans WHERE person_type = $1 AND person_id = $2 AND scan_date = $3 AND point = 'meal' AND meal = $4", [...key, now.date, meal]);
      if (had) return { result: 'already', earlier_at: had.scanned_at };
    } else {
      const { rows: [had] } = await c.query(
        `SELECT scanned_at FROM scans WHERE person_type = $1 AND person_id = $2 AND point = $3 AND scanned_at > now() - make_interval(mins => $4)
          ORDER BY scanned_at DESC LIMIT 1`, [...key, b.point, REPEAT_MINUTES]);
      if (had) return { result: 'repeat', earlier_at: had.scanned_at };
    }
    const { rows: [s] } = await c.query(
      `INSERT INTO scans(person_type, person_id, department_id, point, meal, scan_date, scanned_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, point, meal, scan_date, scanned_at`, [...key, p.department_id, b.point, meal, now.date, req.user.id]);
    return { result: 'ok', scan: s };
  });
  res.json({ ...result, point: b.point, meal, person });
}));

/* ---------------------------------------------------------------- reports */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const periodSchema = z.object({ from: dateStr.optional(), to: dateStr.optional(), department_id: idSchema.optional() });

/** The period asked for (default: the last 7 days) and the organization (forced for scoped users). */
async function period(req) {
  const q = parse(periodSchema.passthrough(), req.query);
  const today = (await localNow()).date;
  const to = q.to || today;
  const from = q.from || new Date(Date.parse(`${to}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);
  if (from > to) throw badRequest('Some fields are invalid', { fields: { from: 'Must be on or before the end date' } });
  if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 366 * 86400000) throw badRequest('Some fields are invalid', { fields: { from: 'Choose at most one year' } });
  const scope = deptScope(req);
  if (scope !== null && q.department_id && q.department_id !== scope) assertDeptAccess(req, q.department_id);
  return { ...q, from, to, department_id: scope ?? q.department_id ?? null };
}

async function summary(q) {
  const { rows: days } = await pool.query(
    `SELECT s.scan_date::text AS date,
            count(*) FILTER (WHERE s.meal = 'breakfast')::int AS breakfast, count(*) FILTER (WHERE s.meal = 'lunch')::int AS lunch,
            count(*) FILTER (WHERE s.meal = 'dinner')::int AS dinner,
            count(DISTINCT s.person_type || ':' || s.person_id) FILTER (WHERE s.point = 'training')::int AS training,
            count(DISTINCT s.person_type || ':' || s.person_id) FILTER (WHERE s.point = 'dormitory')::int AS dormitory
       FROM scans s JOIN (${PEOPLE}) p ON p.kind = s.person_type AND p.id = s.person_id
      WHERE s.scan_date BETWEEN $1 AND $2 AND ($3::int IS NULL OR p.department_id = $3)
      GROUP BY s.scan_date ORDER BY s.scan_date`, [q.from, q.to, q.department_id]);
  // With an organization: all its current people, scanned or not (who missed training shows as 0). Without: those scanned.
  const { rows: people } = await pool.query(
    `WITH s AS (
       SELECT person_type, person_id, count(DISTINCT scan_date) FILTER (WHERE point = 'training')::int AS training_days,
              count(*) FILTER (WHERE point = 'meal')::int AS meals, count(DISTINCT scan_date) FILTER (WHERE point = 'dormitory')::int AS dormitory_days,
              max(scanned_at) AS last_at
         FROM scans WHERE scan_date BETWEEN $1 AND $2 GROUP BY person_type, person_id)
     SELECT p.kind, p.id, p.full_name_km, p.full_name_en, p.gender, p.level, p.is_intern, p.role, p.department_name_km, p.department_name_en,
            coalesce(s.training_days, 0) AS training_days, coalesce(s.meals, 0) AS meals, coalesce(s.dormitory_days, 0) AS dormitory_days, s.last_at
       FROM (${PEOPLE}) p LEFT JOIN s ON s.person_type = p.kind AND s.person_id = p.id
      WHERE CASE WHEN $3::int IS NULL THEN s.person_id IS NOT NULL
                 ELSE p.department_id = $3 AND (p.status IN ('active', 'pending') OR s.person_id IS NOT NULL) END
      ORDER BY array_position(ARRAY['coach','official','athlete'], p.kind), p.full_name_en, p.id`, [q.from, q.to, q.department_id]);
  return {
    from: q.from, to: q.to, department_id: q.department_id, days,
    people: people.map((p) => ({ kind: p.kind, id: p.id, full_name_km: p.full_name_km, full_name_en: p.full_name_en, role: ROLE[p.kind](p),
      organization: [p.department_name_km || '', p.department_name_en || ''], training_days: p.training_days, meals: p.meals, dormitory_days: p.dormitory_days, last_at: p.last_at })),
  };
}

router.get('/checkin/summary', requirePerm('checkin.view'), ah(async (req, res) => { res.json(await summary(await period(req))); }));

router.get('/checkin/scans', requirePerm('checkin.view'), ah(async (req, res) => {
  const q = await period(req);
  const f = parse(z.object({ point: z.enum(POINTS).optional(), page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50) }).passthrough(), req.query);
  const where = `s.scan_date BETWEEN $1 AND $2 AND ($3::int IS NULL OR p.department_id = $3) AND ($4::text IS NULL OR s.point = $4)`;
  const args = [q.from, q.to, q.department_id, f.point ?? null];
  const from = `scans s JOIN (${PEOPLE}) p ON p.kind = s.person_type AND p.id = s.person_id LEFT JOIN users u ON u.id = s.scanned_by`;
  const { rows: [{ n }] } = await pool.query(`SELECT count(*)::int AS n FROM ${from} WHERE ${where}`, args);
  const { rows } = await pool.query(
    `SELECT s.id, s.point, s.meal, s.scanned_at, p.kind, p.id AS person_id, p.full_name_km, p.full_name_en, p.department_name_km, p.department_name_en,
            u.full_name_km AS scanned_by_km, u.full_name_en AS scanned_by_en
       FROM ${from} WHERE ${where} ORDER BY s.scanned_at DESC, s.id DESC LIMIT $5 OFFSET $6`, [...args, f.pageSize, (f.page - 1) * f.pageSize]);
  res.json(pageOf(rows, n, f));
}));

router.get('/checkin/export', requirePerm('checkin.view'), ah(async (req, res) => {
  const q = await period(req);
  const { format } = parse(z.object({ format: z.enum(['xlsx', 'pdf']).default('xlsx') }).passthrough(), req.query);
  const data = await summary(q);
  await audit({ req, action: 'checkin.export', module: 'checkin', details: { from: q.from, to: q.to, department_id: q.department_id, format, people: data.people.length } });
  const days = Math.round((Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / 86400000) + 1;
  return sendExport(res, format, {
    filename: `checkin-${q.from}-${q.to}`, title: 'Attendance and meals',
    meta: [`${q.from} – ${q.to} (${days} days)`, `Meals served: ${data.days.reduce((n, d) => n + d.breakfast + d.lunch + d.dinner, 0)}`],
    columns: [
      { key: 'full_name_km', header: 'ឈ្មោះ', width: 24 }, { key: 'full_name_en', header: 'Name', width: 24 },
      { key: 'role', header: 'Role', width: 14, value: (p) => p.role[1] }, { key: 'organization', header: 'Organization', width: 28, value: (p) => p.organization[1] || p.organization[0] },
      { key: 'training_days', header: 'Training days', width: 14 }, { key: 'meals', header: 'Meals', width: 10 }, { key: 'dormitory_days', header: 'Dormitory days', width: 15 },
      { key: 'last_at', header: 'Last scan', width: 18 },
    ],
    rows: data.people,
  });
}));

/* ---------------------------------------------------------------- codes */

const codeParams = z.object({ kind: z.enum(Object.keys(KINDS)), id: idSchema });

async function codeTarget(req) {
  const { kind, id } = parse(codeParams, req.params);
  const { rows: [p] } = await pool.query(`SELECT id, department_id, full_name_en FROM ${KINDS[kind]} WHERE id = $1`, [id]);
  if (!p) throw notFound();
  assertDeptAccess(req, p.department_id);
  return { kind, id, p };
}

router.get('/checkin/codes/:kind/:id', requirePerm('cards.view'), ah(async (req, res) => {
  const { kind, id } = await codeTarget(req);
  const { rows: [cur] } = await pool.query('SELECT created_at FROM access_codes WHERE person_type = $1 AND person_id = $2 AND revoked_at IS NULL', [kind, id]);
  const { rows: [{ replaced }] } = await pool.query('SELECT count(*)::int AS replaced FROM access_codes WHERE person_type = $1 AND person_id = $2 AND revoked_at IS NOT NULL', [kind, id]);
  res.json({ issued_at: cur?.created_at ?? null, replaced });
}));

router.post('/checkin/codes/:kind/:id/replace', requirePerm('cards.manage'), ah(async (req, res) => {
  const { kind, id, p } = await codeTarget(req);
  await withTx(async (c) => {
    await replaceCode(c, kind, id, req.user.id);
    await audit({ req, action: 'checkin.code_replace', module: 'checkin', recordType: kind, recordId: id, details: { name: p.full_name_en } }, c);
  });
  res.json({ ok: true });
}));

/* ---------------------------------------------------------------- kitchen */

const MEAL_COUNTS = `count(s.id) FILTER (WHERE s.meal = 'breakfast')::int AS breakfast, count(s.id) FILTER (WHERE s.meal = 'lunch')::int AS lunch,
            count(s.id) FILTER (WHERE s.meal = 'dinner')::int AS dinner, count(s.id)::int AS total`;
const ddmmyyyy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');

/** Meals served on one day, per meal and per organization, and the 7 days up to it (for the kitchen to plan). */
async function kitchen(date, departmentId) {
  const { rows: organizations } = await pool.query(
    `SELECT p.department_id AS id, coalesce(p.department_name_km, '') AS name_km, coalesce(p.department_name_en, '') AS name_en, ${MEAL_COUNTS}
       FROM scans s JOIN (${PEOPLE}) p ON p.kind = s.person_type AND p.id = s.person_id
      WHERE s.point = 'meal' AND s.scan_date = $1 AND ($2::int IS NULL OR p.department_id = $2)
      GROUP BY 1, 2, 3 ORDER BY total DESC, name_en`, [date, departmentId]);
  const { rows: week } = await pool.query(
    `SELECT g.d::date::text AS date, ${MEAL_COUNTS}
       FROM generate_series($1::date - 6, $1::date, interval '1 day') AS g(d)
       LEFT JOIN (scans s JOIN (${PEOPLE}) p ON p.kind = s.person_type AND p.id = s.person_id AND ($2::int IS NULL OR p.department_id = $2))
              ON s.scan_date = g.d::date AND s.point = 'meal'
      GROUP BY g.d ORDER BY g.d`, [date, departmentId]);
  const meals = { breakfast: 0, lunch: 0, dinner: 0, total: 0 };
  for (const o of organizations) for (const k of Object.keys(meals)) meals[k] += o[k];
  // Average of the previous days on which meals were served (days the cafeteria was closed would pull it down).
  const served = week.slice(0, -1).filter((d) => d.total > 0);
  const average = { days: served.length };
  for (const k of Object.keys(meals)) average[k] = served.length ? Math.round(served.reduce((n, d) => n + d[k], 0) / served.length) : null;
  return { date, meals, organizations, week, average };
}

router.get('/checkin/kitchen', ah(async (req, res) => {
  if (!can(req.user, 'checkin.create') && !can(req.user, 'checkin.view')) throw forbidden();
  const q = parse(z.object({ date: dateStr.optional(), format: z.enum(['xlsx', 'pdf']).optional() }).passthrough(), req.query);
  const now = await localNow();
  const data = await kitchen(q.date || now.date, deptScope(req));
  if (!q.format) {
    const { times, current } = await mealTimes(now.minute);
    return res.json({ ...data, today: now.date, timezone: now.timezone, meal_times: times, current_meal: data.date === now.date ? current : null });
  }
  const m = data.meals; const a = data.average;
  return sendExport(res, q.format, {
    filename: `cafeteria-${data.date}`, title: 'អាហារដ្ឋាន៖ អាហារបានបម្រើ · Cafeteria: meals served',
    meta: [
      ddmmyyyy(data.date) + (data.date === now.date ? ` (so far, ${String(Math.floor(now.minute / 60)).padStart(2, '0')}:${String(now.minute % 60).padStart(2, '0')})` : ''),
      `Breakfast ${m.breakfast} · Lunch ${m.lunch} · Dinner ${m.dinner} · Total ${m.total}`,
      a.days ? `Average of the previous ${a.days} day(s) with meals: Breakfast ${a.breakfast} · Lunch ${a.lunch} · Dinner ${a.dinner} · Total ${a.total}` : 'No meals in the previous 6 days',
      `Last 7 days: ${data.week.map((d) => `${ddmmyyyy(d.date).slice(0, 5)} ${d.total}`).join(' · ')}`,
    ],
    columns: [
      { key: 'organization', header: 'អង្គភាព · Organization', width: 40, value: (r) => r.name_km || r.name_en || '—' },
      { key: 'breakfast', header: 'ព្រឹក · Breakfast', width: 12 }, { key: 'lunch', header: 'ថ្ងៃត្រង់ · Lunch', width: 12 },
      { key: 'dinner', header: 'ល្ងាច · Dinner', width: 12 }, { key: 'total', header: 'សរុប · Total', width: 12 },
    ],
    rows: [...data.organizations, { name_km: 'សរុប · Total', ...m }],
  });
}));

/* ---------------------------------------------------------------- missed training */

/**
 * Active athletes who missed `min` or more of their organization's training days in a row, up to yesterday.
 * A training day of an organization is a day on which someone of it was scanned at training, so rest days and
 * organizations that do not use the scanner never count. Days before the athlete was registered do not count.
 * @param {{ departmentId?: number|null, min?: number }} [opts]  min: days in a row (System settings when not given)
 */
export async function trainingAbsences({ departmentId = null, min } = {}) {
  const minDays = min ?? await getSetting('checkin.absence_days');
  const now = await localNow();
  if (!minDays) return { min_days: 0, athletes: [] };
  const { rows } = await pool.query(
    `WITH days AS (
       SELECT DISTINCT p.department_id, s.scan_date FROM scans s JOIN (${PEOPLE}) p ON p.kind = s.person_type AND p.id = s.person_id
        WHERE s.point = 'training' AND s.scan_date >= $1::date - 60 AND s.scan_date < $1::date AND p.department_id IS NOT NULL),
     came AS (
       SELECT person_id, max(scan_date) AS last_came FROM scans
        WHERE person_type = 'athlete' AND point = 'training' AND scan_date < $1::date GROUP BY person_id),
     missed AS (
       SELECT a.id, count(*)::int AS missed, min(d.scan_date)::text AS since, c.last_came::text AS last_came,
              (a.created_at AT TIME ZONE $2)::date::text AS joined
         FROM athletes a JOIN days d ON d.department_id = a.department_id LEFT JOIN came c ON c.person_id = a.id
        WHERE a.status = 'active' AND ($3::int IS NULL OR a.department_id = $3)
          AND d.scan_date >= (a.created_at AT TIME ZONE $2)::date AND (c.last_came IS NULL OR d.scan_date > c.last_came)
        GROUP BY a.id, c.last_came, a.created_at)
     SELECT m.*, a.full_name_km, a.full_name_en, a.department_id, dp.name_km AS department_name_km, dp.name_en AS department_name_en
       FROM missed m JOIN athletes a ON a.id = m.id LEFT JOIN departments dp ON dp.id = a.department_id
      WHERE m.missed >= $4 ORDER BY m.missed DESC, a.full_name_en, a.id`, [now.date, now.timezone, departmentId, minDays]);
  return {
    min_days: minDays,
    athletes: rows.map((r) => ({ id: r.id, full_name_km: r.full_name_km, full_name_en: r.full_name_en, department_id: r.department_id,
      organization: [r.department_name_km || '', r.department_name_en || ''], missed: r.missed, since: r.since, last_came: r.last_came, joined: r.joined })),
  };
}

router.get('/checkin/absences', requirePerm('checkin.view'), ah(async (req, res) => {
  const q = parse(z.object({ department_id: idSchema.optional() }).passthrough(), req.query);
  const scope = deptScope(req);
  if (scope !== null && q.department_id && q.department_id !== scope) assertDeptAccess(req, q.department_id);
  res.json(await trainingAbsences({ departmentId: scope ?? q.department_id ?? null }));
}));

const absenceLine = (a) => ({
  en: `${a.full_name_en || a.full_name_km} (${a.organization[1] || a.organization[0]}): ${a.missed} training days in a row${a.last_came ? `, last at training ${ddmmyyyy(a.last_came)}` : ', not at training since registration'}`,
  km: `${a.full_name_km} (${a.organization[0] || a.organization[1]})៖ ខកខាន ${a.missed} ថ្ងៃហ្វឹកហាត់ជាប់គ្នា${a.last_came ? ` ហ្វឹកហាត់ចុងក្រោយ ${ddmmyyyy(a.last_came)}` : ' មិនទាន់មកហ្វឹកហាត់តាំងពីចុះឈ្មោះ'}`,
});
function absenceMessage(list) {
  const lines = list.slice(0, 12).map(absenceLine);
  const more = list.length > 12 ? list.length - 12 : 0;
  return {
    title: list.length === 1 ? `Missed training: ${list[0].full_name_en || list[0].full_name_km}` : `Missed training: ${list.length} athletes`,
    title_km: list.length === 1 ? `ខកខានហ្វឹកហាត់៖ ${list[0].full_name_km}` : `ខកខានហ្វឹកហាត់៖ កីឡាករ ${list.length} នាក់`,
    body: lines.map((l) => l.en).join('\n') + (more ? `\n…and ${more} more` : ''),
    body_km: lines.map((l) => l.km).join('\n') + (more ? `\n…និង ${more} នាក់ទៀត` : ''),
    link: '/checkin/reports',
  };
}

let lastAlerts = 0;
/**
 * Warn about athletes who started missing training (at most once an hour). Each run of missed days is recorded in
 * training_alerts, so it is reported once, even with several server processes. Organization accounts hear about their
 * own athletes; Centre accounts with check-in reports get one message for everyone.
 */
export async function runAbsenceAlerts(logger, { force = false } = {}) {
  if (!force && Date.now() - lastAlerts < 3600_000) return 0;
  lastAlerts = Date.now();
  const { athletes } = await trainingAbsences();
  const fresh = [];
  for (const a of athletes) {
    const { rowCount } = await pool.query('INSERT INTO training_alerts(athlete_id, last_seen, missed) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [a.id, a.last_came ?? a.joined, a.missed]);
    if (rowCount) fresh.push(a);
  }
  if (!fresh.length) return 0;
  const { rows: users } = await pool.query(
    `SELECT DISTINCT u.id, u.department_id, (r.key = 'super_admin' OR r.scope = 'system') AS centre
       FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN role_permissions rp ON rp.role_id = r.id LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE u.status = 'active' AND (r.key = 'super_admin' OR p.code = 'checkin.view')`);
  const byDept = new Map();
  for (const a of fresh) byDept.set(a.department_id, [...(byDept.get(a.department_id) || []), a]);
  for (const [dept, list] of byDept) {
    await notifyUsers(users.filter((u) => !u.centre && u.department_id === dept).map((u) => u.id), absenceMessage(list));
  }
  await notifyUsers(users.filter((u) => u.centre).map((u) => u.id), absenceMessage(fresh));
  logger?.info?.(`check-in: missed-training warning for ${fresh.length} athlete(s)`);
  return fresh.length;
}

/* ---------------------------------------------------------------- retention */

let lastPurge = 0;
/** Scans older than the retention setting are deleted (checked at most once an hour). */
export async function runCheckinPurge(logger) {
  if (Date.now() - lastPurge < 3600_000) return;
  lastPurge = Date.now();
  const days = await getSetting('checkin.retention_days');
  const { rowCount } = await pool.query('DELETE FROM scans WHERE scanned_at < now() - make_interval(days => $1)', [days]);
  if (rowCount) logger?.info?.(`check-in: removed ${rowCount} scans older than ${days} days`);
}

export default router;
