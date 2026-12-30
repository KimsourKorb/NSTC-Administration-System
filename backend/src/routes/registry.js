// People registry: one searchable list of athletes, coaches, inspectors and managers,
// with the advanced search of the original NSTC system. Presidents and technical officers have their own pages
// and are not part of it. Each kind is only included when the caller may view it.
import { Router } from 'express';
import { pool } from '../db/pool.js';
import { ah, forbidden } from '../lib/errors.js';
import { parse, z, optDate, optId, listQuery, page, MAX_INT } from '../lib/validate.js';
import { deptScope, can } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { sendExport } from '../lib/export.js';

const router = Router();

const ROLES = ['athlete', 'coach', 'intern_coach', 'inspector', 'manager'];
const STATE = { verified: 'active', requesting: 'pending' };
const list = (v, allowed) => String(v || '').split(',').map((x) => x.trim()).filter((x) => allowed.includes(x));

const NAME_COLS = 'x.full_name_km, x.full_name_en, x.last_name_km, x.given_name_km, x.last_name_en, x.given_name_en';

function sources(req) {
  const parts = [];
  if (can(req.user, 'athletes.view')) {
    parts.push(`SELECT 'athlete'::text AS kind, x.id, x.athlete_code::text AS code, ${NAME_COLS}, x.gender, x.date_of_birth, x.phone,
      NULL::text AS email, x.department_id, x.sport_id, x.status, x.level, 'athlete'::text AS role, (x.photo_key IS NOT NULL) AS has_photo, x.created_at FROM athletes x`);
  }
  if (can(req.user, 'coaches.view')) {
    parts.push(`SELECT 'coach', x.id, x.coach_code::text, ${NAME_COLS}, x.gender, x.date_of_birth, x.phone, x.email::text, x.department_id, x.sport_id,
      x.status, NULL, CASE WHEN x.is_intern THEN 'intern_coach' ELSE 'coach' END, (x.photo_key IS NOT NULL), x.created_at FROM coaches x`);
  }
  if (can(req.user, 'officials.view')) {
    parts.push(`SELECT 'official', x.id, x.official_code::text, ${NAME_COLS}, x.gender, x.date_of_birth, x.phone, x.email::text, x.department_id, x.sport_id,
      x.status, NULL, x.role, (x.photo_key IS NOT NULL), x.created_at FROM officials x WHERE x.role IN ('inspector', 'manager')`);
  }
  if (!parts.length) throw forbidden('You do not have permission to view people');
  return parts.join('\nUNION ALL\n');
}

const BASE = (src) => `
  WITH p AS (${src})
  SELECT p.*, date_part('year', age(p.date_of_birth))::int AS age, date_part('year', p.created_at)::int AS created_year,
         d.name_km AS department_name_km, d.name_en AS department_name_en, s.name_km AS sport_name_km, s.name_en AS sport_name_en,
         lic.verification AS license_status, med.status AS medal_status, COALESCE(medc.accepted, 0) AS medal_count
    FROM p
    LEFT JOIN departments d ON d.id = p.department_id
    LEFT JOIN sports s ON s.id = p.sport_id
    LEFT JOIN LATERAL (SELECT verification FROM documents WHERE holder_type = p.kind AND holder_id = p.id AND doc_type = 'license' AND status = 'active'
                        ORDER BY (verification = 'verified') DESC, created_at DESC LIMIT 1) lic ON true
    LEFT JOIN LATERAL (SELECT status FROM medals WHERE person_type = p.kind AND person_id = p.id ORDER BY created_at DESC LIMIT 1) med ON true
    LEFT JOIN LATERAL (SELECT count(*)::int AS accepted FROM medals WHERE person_type = p.kind AND person_id = p.id AND status = 'accepted') medc ON true`;

/** Khmer keyboards type a zero-width space between words; treat it, and runs of spaces, as one space. */
export const clean = (v) => String(v).replace(/[\s​﻿]+/g, ' ').trim();
/** The same normalisation in SQL, applied to the stored names. */
const N = (col) => `regexp_replace(COALESCE(${col}, ''), '[[:space:]\\u200B\\uFEFF]+', ' ', 'g')`;
/** Escape LIKE wildcards so "%", "_" and "\" are searched literally. */
export const likeEsc = (v) => String(v).replace(/[\\%_]/g, (c) => `\\${c}`);
const contains = (v) => `%${likeEsc(v)}%`;
const digits = (v) => String(v).replace(/\D/g, '');
const PHONE_DIGITS = "regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g')";

// Text filters are normalised and cut to a safe length instead of failing the whole request.
const text = (max = 100) => z.string().optional().transform((v) => (v == null ? undefined : clean(v).slice(0, max) || undefined));
// Number column filters (ID, age): anything that is not a whole number in range matches nobody instead of an error.
const whole = (max) => z.string().optional().transform((v) => {
  const t = String(v ?? '').trim();
  if (!t) return undefined;
  const n = /^\d{1,10}$/.test(t) ? Number(t) : NaN;
  return Number.isInteger(n) && n <= max ? n : -1;
});
// Choice filters ignore values they do not know.
const choice = (values) => z.enum(values).optional().catch(undefined);

function filters(req) {
  const f = parse(z.object({
    last_name_km: text(80), given_name_km: text(80), last_name_en: text(80), given_name_en: text(80),
    name_km: text(), name_en: text(), date_of_birth: optDate(), email: text(), phone: text(30),
    role: z.string().max(200).optional(), created_on: optDate(), created_year: z.coerce.number().int().min(1900).max(2100).optional().catch(undefined),
    event_id: optId(), programme_id: optId(), department_id: optId(), gender: z.string().max(60).optional(), state: z.string().max(60).optional(),
    level: choice(['senior', 'development']), license: choice(['verified', 'requesting', 'rejected', 'none']),
    medal: choice(['accepted', 'requesting', 'rejected']), id: whole(MAX_INT), age: whole(150),
    competition: text(), organization: text(), include_archived: z.enum(['true', 'false']).optional(),
  }), req.query);
  const params = []; const where = [];
  const add = (sql, ...vals) => { let s = sql; for (const v of vals) { params.push(v); s = s.replace('?', `$${params.length}`); } where.push(s); };
  const scope = deptScope(req);
  if (scope !== null) add('department_id = ?', scope);
  if (f.include_archived !== 'true') where.push("status <> 'archived'");
  // Conditions apply to the outer row alias `r` (qualified where a subquery could shadow id / kind).
  // Family / given name: use the stored name part when the record has one. Older records only have the full name
  // "<family> <given>", so fall back to its first word (family) or the words after it (given).
  const part = (col, full, which, v) => add(
    `(CASE WHEN COALESCE(${col}, '') <> '' THEN ${N(col)} ILIKE ? ELSE ${N(full)} ILIKE ? END)`,
    contains(v), which === 'family' ? `${likeEsc(v)}%` : `% %${likeEsc(v)}%`,
  );
  if (f.last_name_km) part('last_name_km', 'full_name_km', 'family', f.last_name_km);
  if (f.given_name_km) part('given_name_km', 'full_name_km', 'given', f.given_name_km);
  if (f.last_name_en) part('last_name_en', 'full_name_en', 'family', f.last_name_en);
  if (f.given_name_en) part('given_name_en', 'full_name_en', 'given', f.given_name_en);
  if (f.name_km) add(`${N('full_name_km')} ILIKE ?`, contains(f.name_km));
  if (f.name_en) add(`${N('full_name_en')} ILIKE ?`, contains(f.name_en));
  if (f.date_of_birth) add('date_of_birth = ?', f.date_of_birth);
  if (f.email) add('email ILIKE ?', contains(f.email));
  if (f.phone) {
    // "012 345 678", "012-345-678" and "012345678" are the same number.
    const d = digits(f.phone);
    if (d) add(`${PHONE_DIGITS} LIKE ?`, `%${d}%`);
    else add('phone ILIKE ?', contains(f.phone));
  }
  const roles = list(f.role, ROLES);
  if (roles.length) add('role = ANY(?)', roles);
  if (f.created_on) add('created_at::date = ?::date', f.created_on);
  if (f.created_year) add('created_year = ?', f.created_year);
  if (f.event_id) add('EXISTS (SELECT 1 FROM event_people ep WHERE ep.event_id = ? AND ep.person_type = r.kind AND ep.person_id = r.id)', f.event_id);
  if (f.programme_id) add('EXISTS (SELECT 1 FROM programme_people pp WHERE pp.programme_id = ? AND pp.person_type = r.kind AND pp.person_id = r.id)', f.programme_id);
  if (f.department_id) add('department_id = ?', f.department_id);
  const genders = list(f.gender, ['male', 'female']);
  if (genders.length) add('gender = ANY(?)', genders);
  const states = list(f.state, Object.keys(STATE)).map((s) => STATE[s]);
  if (states.length) add('status = ANY(?)', states);
  if (f.level) add('level = ?', f.level);
  if (f.license === 'none') where.push('license_status IS NULL');
  else if (f.license) add('license_status = ?', f.license);
  if (f.medal) add('EXISTS (SELECT 1 FROM medals m WHERE m.person_type = r.kind AND m.person_id = r.id AND m.status = ?)', f.medal);
  if (f.id != null) add('r.id = ?', f.id);
  if (f.age != null) add('age = ?', f.age);
  if (f.competition) add('(sport_name_en ILIKE ? OR sport_name_km ILIKE ?)', contains(f.competition), contains(f.competition));
  if (f.organization) add('(department_name_en ILIKE ? OR department_name_km ILIKE ?)', contains(f.organization), contains(f.organization));
  const q = clean(req.query.q || '').slice(0, 100);
  if (q) {
    // Full name in either language and either order ("Sok Dara" or "Dara Sok"), code, phone (ignoring spaces), e-mail.
    const d = digits(q);
    const byPhone = d.length >= 3 && d.length === q.replace(/[\s+()-]/g, '').length;
    add(`(${N('full_name_km')} ILIKE ? OR ${N('full_name_en')} ILIKE ? OR code ILIKE ? OR phone ILIKE ? OR email ILIKE ?
          OR (${N('given_name_en')} || ' ' || ${N('last_name_en')}) ILIKE ? OR (${N('given_name_km')} || ' ' || ${N('last_name_km')}) ILIKE ?
          ${byPhone ? `OR ${PHONE_DIGITS} LIKE ?` : ''})`,
    ...Array(7).fill(contains(q)), ...(byPhone ? [`%${d}%`] : []));
  }
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

// Sort keys of the table columns. Organization and competition have Khmer and English keys so the order matches
// the names on screen; age sorts by age itself (youngest first when ascending); role and state follow the on-screen order.
const SORTABLE = {
  id: 'r.id', name_km: 'full_name_km', name_en: 'full_name_en', date_of_birth: 'date_of_birth', age: 'age', gender: 'gender',
  role: "CASE role WHEN 'athlete' THEN 1 WHEN 'coach' THEN 2 WHEN 'intern_coach' THEN 3 WHEN 'inspector' THEN 4 WHEN 'manager' THEN 5 ELSE 6 END",
  organization: 'department_name_en', organization_km: 'department_name_km', competition: 'sport_name_en', competition_km: 'sport_name_km',
  state: "CASE status WHEN 'active' THEN 1 WHEN 'pending' THEN 2 WHEN 'inactive' THEN 3 ELSE 4 END",
  license: "CASE license_status WHEN 'verified' THEN 1 WHEN 'requesting' THEN 2 WHEN 'rejected' THEN 3 END",
  medal: 'medal_count', created_at: 'created_at',
};

router.get('/people', ah(async (req, res) => {
  const q = listQuery(req.query, SORTABLE, 'created_at');
  const { where, params } = filters(req);
  const sql = `SELECT * FROM (${BASE(sources(req))}) r ${where}`;
  const [{ rows }, { rows: [{ count }] }] = await Promise.all([
    pool.query(`${sql} ORDER BY ${q.orderBy}, r.kind, r.id LIMIT ${q.pageSize} OFFSET ${q.offset}`, params),
    pool.query(`SELECT count(*)::int FROM (${sql}) c`, params),
  ]);
  res.json(page(rows, count, q));
}));

router.get('/people/facets', ah(async (req, res) => {
  const src = sources(req);
  const scope = deptScope(req);
  const [years, events, programmes] = await Promise.all([
    pool.query(`SELECT DISTINCT date_part('year', created_at)::int AS y FROM (${src}) p ${scope !== null ? 'WHERE department_id = $1' : ''} ORDER BY 1 DESC`, scope !== null ? [scope] : []),
    can(req.user, 'events.view')
      ? pool.query(`SELECT e.id, e.title, e.start_at FROM events e ${scope !== null ? 'WHERE e.department_id IS NULL OR e.department_id = $1' : ''} ORDER BY e.start_at DESC LIMIT 300`, scope !== null ? [scope] : [])
      : { rows: [] },
    pool.query("SELECT id, team, season FROM team_programmes ORDER BY season DESC, array_position(ARRAY['national','development','youth_para','national_para'], team)"),
  ]);
  res.json({ years: years.rows.map((r) => r.y), events: events.rows, programmes: programmes.rows });
}));

const ROLE_LABEL = { athlete: 'Athlete', coach: 'Coach', intern_coach: 'Intern coach', president: 'President', technical_officer: 'Technical officer', inspector: 'Inspector', manager: 'Manager' };

router.get('/people/export', ah(async (req, res) => {
  const kinds = ['athletes', 'coaches', 'officials'].filter((m) => can(req.user, `${m}.view`));
  if (!kinds.some((m) => can(req.user, `${m}.export`))) throw forbidden('You do not have permission to export people');
  const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
  // The download follows the order on screen.
  const q = listQuery({ sort: req.query.sort, dir: req.query.dir }, SORTABLE, 'created_at');
  const { where, params } = filters(req);
  const { rows } = await pool.query(`SELECT * FROM (${BASE(sources(req))}) r ${where} ORDER BY ${q.orderBy}, r.kind, r.id LIMIT 20000`, params);
  await audit({ req, action: 'data.export', module: 'people', details: { format, count: rows.length, filters: req.query } });
  await sendExport(res, format, { filename: `people-${new Date().toISOString().slice(0, 10)}`, title: 'People', rows, meta: [`${rows.length} people`], columns: [
    { key: 'id', header: 'ID', width: 6 }, { key: 'full_name_km', header: 'Name in Khmer', width: 18 }, { key: 'full_name_en', header: 'Name in English', width: 18 },
    { key: 'gender', header: 'Gender', width: 8 }, { key: 'date_of_birth', header: 'Date of birth', width: 11 }, { key: 'age', header: 'Age', width: 5 },
    { key: 'status', header: 'State', width: 9, value: (r) => (r.status === 'active' ? 'verified' : r.status === 'pending' ? 'requesting' : r.status) },
    { key: 'role', header: 'Role', width: 10, value: (r) => ROLE_LABEL[r.role] || r.role }, { key: 'sport_name_en', header: 'Competition', width: 14 },
    { key: 'department_name_en', header: 'Organization', width: 22 }, { key: 'license_status', header: 'License', width: 10 }, { key: 'medal_status', header: 'Medal', width: 10 },
    { key: 'created_at', header: 'Created', width: 11, value: (r) => new Date(r.created_at).toISOString().slice(0, 10) }] });
}));

export default router;
