// Dashboard statistics. Every number is computed from the database and respects department scope.
import { Router } from 'express';
import { pool } from '../db/pool.js';
import { ah } from '../lib/errors.js';
import { listQuery, page } from '../lib/validate.js';
import { requirePerm, deptScope } from '../middleware/auth.js';

const router = Router();

/**
 * Returns [sqlFragment, params] restricting `col` to the caller's department when scoped.
 * @param {import('express').Request} req @param {string} col @param {any[]} [params] @returns {[string, any[]]}
 */
function scoped(req, col, params = []) {
  const s = deptScope(req);
  if (s === null) return ['', params];
  params.push(s);
  return [` AND ${col} = $${params.length}`, params];
}

router.get('/dashboard/summary', requirePerm('dashboard.view'), ah(async (req, res) => {
  const [aW, aP] = scoped(req, 'department_id');
  const [cW, cP] = scoped(req, 'department_id');
  const [uW, uP] = scoped(req, 'department_id');
  const [dW, dP] = scoped(req, 'id');
  const [ath, coach, users, depts] = await Promise.all([
    pool.query(`SELECT count(*) FILTER (WHERE status <> 'archived')::int AS total,
                       count(*) FILTER (WHERE status <> 'archived' AND gender = 'male')::int AS male,
                       count(*) FILTER (WHERE status <> 'archived' AND gender = 'female')::int AS female,
                       count(*) FILTER (WHERE status = 'pending')::int AS pending
                  FROM athletes WHERE true ${aW}`, aP),
    pool.query(`SELECT count(*) FILTER (WHERE status <> 'archived' AND NOT is_intern)::int AS coaches,
                       count(*) FILTER (WHERE status <> 'archived' AND is_intern)::int AS interns,
                       count(*) FILTER (WHERE status = 'pending')::int AS pending
                  FROM coaches WHERE true ${cW}`, cP),
    pool.query(`SELECT count(*) FILTER (WHERE status = 'active')::int AS active, count(*) FILTER (WHERE status = 'pending')::int AS pending,
                       count(*)::int AS total FROM users WHERE true ${uW}`, uP),
    pool.query(`SELECT count(*) FILTER (WHERE status = 'active')::int AS active, count(*)::int AS total FROM departments WHERE true ${dW}`, dP),
  ]);
  const a = ath.rows[0]; const c = coach.rows[0]; const u = users.rows[0]; const d = depts.rows[0];
  res.json({
    totalAthletes: a.total, maleAthletes: a.male, femaleAthletes: a.female,
    totalCoaches: c.coaches, internCoaches: c.interns,
    totalDepartments: d.active, allDepartments: d.total,
    activeUsers: u.active, totalUsers: u.total,
    pendingApprovals: a.pending + c.pending + u.pending,
    pendingBreakdown: { athletes: a.pending, coaches: c.pending, users: u.pending },
  });
}));

router.get('/dashboard/charts', requirePerm('dashboard.view'), ah(async (req, res) => {
  const [w1, p1] = scoped(req, 'x.department_id');
  const [w2, p2] = scoped(req, 'department_id');
  const [w3, p3] = scoped(req, 'department_id');
  const [w4, p4] = scoped(req, 'department_id');
  const [w6, p6] = scoped(req, 'd.id');
  const [growth, trend, coachBySport, docs, byDept] = await Promise.all([
    pool.query(`SELECT y::int AS year, sum(male)::int AS male, sum(female)::int AS female, sum(coach)::int AS coach, sum(intern)::int AS intern FROM (
                  SELECT date_part('year', joined_on) AS y, (gender = 'male')::int AS male, (gender = 'female')::int AS female, 0 AS coach, 0 AS intern
                    FROM athletes x WHERE status <> 'archived' ${w1}
                  UNION ALL
                  SELECT date_part('year', joined_on), 0, 0, (NOT is_intern)::int, is_intern::int FROM coaches x WHERE status <> 'archived' ${w1}
                ) t GROUP BY y ORDER BY y`, p1),
    pool.query(`SELECT to_char(m, 'YYYY-MM') AS month,
                       (SELECT count(*)::int FROM athletes WHERE date_trunc('month', created_at) = m ${w2}) AS athletes,
                       (SELECT count(*)::int FROM coaches WHERE date_trunc('month', created_at) = m ${w2}) AS coaches
                  FROM generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') m`, p2),
    pool.query(`SELECT coalesce(s.name_en, 'Unassigned') AS sport_en, coalesce(s.name_km, 'មិនបានកំណត់') AS sport_km,
                       count(*) FILTER (WHERE NOT c.is_intern)::int AS coaches, count(*) FILTER (WHERE c.is_intern)::int AS interns
                  FROM coaches c LEFT JOIN sports s ON s.id = c.sport_id WHERE c.status <> 'archived' ${w3.replace('department_id', 'c.department_id')}
                 GROUP BY 1, 2 ORDER BY count(*) DESC LIMIT 15`, p3),
    pool.query(`WITH people AS (SELECT id, department_id FROM athletes WHERE status <> 'archived' ${w4})
                SELECT t.doc_type,
                       (SELECT count(*) FROM people)::int AS athletes,
                       count(DISTINCT doc.holder_id) FILTER (WHERE doc.status = 'active' AND (doc.expiry_date IS NULL OR doc.expiry_date >= CURRENT_DATE))::int AS valid,
                       count(DISTINCT doc.holder_id) FILTER (WHERE doc.status = 'active' AND doc.expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 30)::int AS expiring,
                       count(DISTINCT doc.holder_id) FILTER (WHERE doc.status = 'active' AND doc.expiry_date < CURRENT_DATE)::int AS expired
                  FROM (VALUES ('license'), ('passport')) t(doc_type)
                  LEFT JOIN documents doc ON doc.doc_type = t.doc_type AND doc.holder_type = 'athlete' AND doc.holder_id IN (SELECT id FROM people)
                 GROUP BY t.doc_type ORDER BY t.doc_type`, p4),
    pool.query(`SELECT * FROM (SELECT d.id, d.name_en, d.name_km,
                       (SELECT count(*)::int FROM athletes a WHERE a.department_id = d.id AND a.status <> 'archived' AND a.gender = 'male') AS male,
                       (SELECT count(*)::int FROM athletes a WHERE a.department_id = d.id AND a.status <> 'archived' AND a.gender = 'female') AS female,
                       (SELECT count(*)::int FROM coaches c WHERE c.department_id = d.id AND c.status <> 'archived' AND NOT c.is_intern) AS coach,
                       (SELECT count(*)::int FROM coaches c WHERE c.department_id = d.id AND c.status <> 'archived' AND c.is_intern) AS intern
                  FROM departments d WHERE d.status = 'active' ${w6}) t ORDER BY male + female DESC, name_en LIMIT 60`, p6),
  ]);
  res.json({ growthByYear: growth.rows, registrationTrend: trend.rows, coachesBySport: coachBySport.rows, documents: docs.rows,
    byDepartment: byDept.rows.filter((r) => r.male + r.female + r.coach + r.intern > 0) });
}));

// Department overview table: totals and licence / passport / gender coverage.
router.get('/dashboard/departments', requirePerm('dashboard.view'), ah(async (req, res) => {
  const q = listQuery(req.query, { name: 'd.name_en', athletes: 'total_athletes' }, 'name');
  const params = [];
  let where = "WHERE d.status = 'active'";
  const s = deptScope(req);
  if (s !== null) { params.push(s); where += ` AND d.id = $${params.length}`; }
  if (q.q) { params.push(`%${q.q}%`); where += ` AND (d.name_en ILIKE $${params.length} OR d.name_km ILIKE $${params.length} OR d.code::text ILIKE $${params.length})`; }
  const sql = `
    SELECT d.id, d.code, d.name_km, d.name_en, st.total_athletes, st.female, st.male,
           CASE WHEN st.total_athletes = 0 THEN 0 ELSE round(100.0 * st.with_license / st.total_athletes)::int END AS license_pct,
           CASE WHEN st.total_athletes = 0 THEN 0 ELSE round(100.0 * st.with_passport / st.total_athletes)::int END AS passport_pct,
           CASE WHEN st.total_athletes = 0 THEN 0 ELSE round(100.0 * st.female / st.total_athletes)::int END AS female_pct
      FROM departments d
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS total_athletes,
               count(*) FILTER (WHERE a.gender = 'female')::int AS female, count(*) FILTER (WHERE a.gender = 'male')::int AS male,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM documents x WHERE x.holder_type = 'athlete' AND x.holder_id = a.id AND x.doc_type = 'license'
                                              AND x.status = 'active' AND (x.expiry_date IS NULL OR x.expiry_date >= CURRENT_DATE)))::int AS with_license,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM documents x WHERE x.holder_type = 'athlete' AND x.holder_id = a.id AND x.doc_type = 'passport'
                                              AND x.status = 'active' AND (x.expiry_date IS NULL OR x.expiry_date >= CURRENT_DATE)))::int AS with_passport
          FROM athletes a WHERE a.department_id = d.id AND a.status <> 'archived') st
      ${where}`;
  const [{ rows }, { rows: [{ count }] }] = await Promise.all([
    pool.query(`${sql} ORDER BY ${q.orderBy}, d.id LIMIT ${q.pageSize} OFFSET ${q.offset}`, params),
    pool.query(`SELECT count(*)::int FROM departments d ${where}`, params),
  ]);
  res.json(page(rows, count, q));
}));

export default router;
