import { Router } from 'express';
import { pool, withTx } from '../db/pool.js';
import { ah, notFound, forbidden } from '../lib/errors.js';
import { parse, z, str, optStr, optId, idParam, listQuery, page } from '../lib/validate.js';
import { requirePerm, deptScope, can } from '../middleware/auth.js';
import { audit, diff } from '../lib/audit.js';
import { notifyUsers } from '../lib/notify.js';
import { getSetting } from '../lib/settings.js';

const router = Router();

const SELECT = `
  SELECT e.id, e.title, e.description, e.category, e.location, e.start_at, e.end_at, e.all_day, e.department_id,
         d.name_km AS department_name_km, d.name_en AS department_name_en, e.reminder_minutes, e.created_by,
         cu.full_name_en AS created_by_name, e.created_at, e.updated_at,
         COALESCE((SELECT json_agg(json_build_object('id', u.id, 'full_name_en', u.full_name_en, 'full_name_km', u.full_name_km) ORDER BY u.full_name_en)
                     FROM event_participants ep JOIN users u ON u.id = ep.user_id WHERE ep.event_id = e.id), '[]') AS participants
    FROM events e LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN users cu ON cu.id = e.created_by`;

/** Department-scoped users see events of their department, system-wide events, and events they take part in. */
function visibility(req, params) {
  const scope = deptScope(req);
  if (scope === null) return '';
  params.push(scope, req.user.id);
  return ` AND (e.department_id IS NULL OR e.department_id = $${params.length - 1}
               OR EXISTS (SELECT 1 FROM event_participants ep WHERE ep.event_id = e.id AND ep.user_id = $${params.length}))`;
}

// Calendar feed for a date range (month, week or day view).
router.get('/events', requirePerm('events.view'), ah(async (req, res) => {
  const f = parse(z.object({
    start: z.iso.datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)), end: z.iso.datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)),
    category: z.enum(['general', 'competition', 'training', 'meeting']).optional(), department_id: optId(),
  }), req.query);
  const params = [f.start, f.end];
  let sql = `${SELECT} WHERE e.start_at < $2::timestamptz AND e.end_at >= $1::timestamptz`;
  if (f.category) { params.push(f.category); sql += ` AND e.category = $${params.length}`; }
  if (f.department_id) { params.push(f.department_id); sql += ` AND e.department_id = $${params.length}`; }
  sql += visibility(req, params);
  const { rows } = await pool.query(`${sql} ORDER BY e.start_at LIMIT 2000`, params);
  res.json(rows);
}));

// Paginated list (for the events table and reports).
router.get('/events/list', requirePerm('events.view'), ah(async (req, res) => {
  const q = listQuery(req.query, { start_at: 'e.start_at', title: 'e.title', category: 'e.category' }, 'start_at');
  const params = [];
  let where = 'WHERE true';
  if (req.query.upcoming === '1') where += ' AND e.end_at >= now()';
  if (q.q) { params.push(`%${q.q}%`); where += ` AND (e.title ILIKE $${params.length} OR e.location ILIKE $${params.length})`; }
  where += visibility(req, params);
  const [{ rows }, { rows: [{ count }] }] = await Promise.all([
    pool.query(`${SELECT} ${where} ORDER BY ${q.orderBy} LIMIT ${q.pageSize} OFFSET ${q.offset}`, params),
    pool.query(`SELECT count(*)::int FROM events e ${where}`, params),
  ]);
  res.json(page(rows, count, q));
}));

async function load(c, req, id, lock = false) {
  const params = [id];
  const vis = visibility(req, params);
  const { rows } = await c.query(`SELECT e.* FROM events e WHERE e.id = $1 ${vis} ${lock ? 'FOR UPDATE OF e' : ''}`, params);
  if (!rows[0]) throw notFound('Event not found');
  return rows[0];
}

/** Edit/delete: managers of events may change any visible event; others only their own. */
function assertCanChange(req, ev) {
  if (can(req.user, 'events.manage') || ev.created_by === req.user.id) return;
  const scope = deptScope(req);
  if (scope !== null && ev.department_id === scope) return;
  throw forbidden('You can only change events you created or events of your department');
}

router.get('/events/:id', requirePerm('events.view'), ah(async (req, res) => {
  const id = idParam(req);
  await load(pool, req, id);
  res.json((await pool.query(`${SELECT} WHERE e.id = $1`, [id])).rows[0]);
}));

const schema = z.object({
  title: str(200), description: optStr(4000), location: optStr(300),
  category: z.enum(['general', 'competition', 'training', 'meeting']).default('general'),
  start_at: z.iso.datetime({ offset: true }), end_at: z.iso.datetime({ offset: true }), all_day: z.boolean().default(false),
  department_id: optId(), reminder_minutes: z.union([z.null(), z.coerce.number().int().min(0).max(43200)]).optional().default(null),
  participant_ids: z.array(z.coerce.number().int().positive()).max(500).default([]),
  notify: z.boolean().default(true),
}).refine((v) => new Date(v.end_at) >= new Date(v.start_at), { message: 'End must be after start', path: ['end_at'] });

async function setParticipants(c, eventId, ids) {
  await c.query('DELETE FROM event_participants WHERE event_id = $1', [eventId]);
  if (!ids.length) return [];
  const { rows } = await c.query(
    `INSERT INTO event_participants(event_id, user_id) SELECT $1, u.id FROM users u WHERE u.id = ANY($2) AND u.status = 'active' RETURNING user_id`, [eventId, ids]);
  return rows.map((r) => r.user_id);
}

/** Recipients: participants, plus the department's administrator and manager. */
async function recipients(c, ev, participantIds) {
  const ids = [...participantIds];
  if (ev.department_id) {
    const { rows } = await c.query('SELECT manager_id, admin_id FROM departments WHERE id = $1', [ev.department_id]);
    if (rows[0]) ids.push(rows[0].manager_id, rows[0].admin_id);
  }
  return ids;
}

const fmtWhen = (ev, locale = 'en-GB') => new Date(ev.start_at).toLocaleString(locale, { timeZone: 'Asia/Phnom_Penh', dateStyle: 'medium', ...(ev.all_day ? {} : { timeStyle: 'short', hourCycle: 'h23' }) });
const fmtWhenKm = (ev) => fmtWhen(ev, 'km-KH');

router.post('/events', requirePerm('events.create'), ah(async (req, res) => {
  const b = parse(schema, req.body);
  const scope = deptScope(req);
  if (scope !== null) {
    if (b.department_id && b.department_id !== scope) throw forbidden('You can only create events for your department');
    b.department_id = scope;
  }
  const ev = await withTx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO events(title, description, category, location, start_at, end_at, all_day, department_id, reminder_minutes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [b.title, b.description, b.category, b.location, b.start_at, b.end_at, b.all_day, b.department_id, b.reminder_minutes, req.user.id]);
    const parts = await setParticipants(c, rows[0].id, b.participant_ids);
    if (b.notify && await getSetting('notifications.event_created')) {
      await notifyUsers((await recipients(c, rows[0], parts)).filter((x) => x !== req.user.id),
        { title: `New event: ${b.title}`, body: `${fmtWhen(rows[0])}${b.location ? ` · ${b.location}` : ''}`, link: `/events?event=${rows[0].id}`,
          title_km: `ព្រឹត្តិការណ៍ថ្មី៖ ${b.title}`, body_km: `${fmtWhenKm(rows[0])}${b.location ? ` · ${b.location}` : ''}` }, c);
    }
    await audit({ req, action: 'event.create', module: 'events', recordType: 'event', recordId: rows[0].id, details: { title: b.title, participants: parts.length } }, c);
    return (await c.query(`${SELECT} WHERE e.id = $1`, [rows[0].id])).rows[0];
  });
  res.status(201).json(ev);
}));

router.patch('/events/:id', requirePerm('events.edit'), ah(async (req, res) => {
  const id = idParam(req);
  const ev = await withTx(async (c) => {
    const before = await load(c, req, id, true);
    assertCanChange(req, before);
    const b = parse(schema, { ...before, start_at: new Date(before.start_at).toISOString(), end_at: new Date(before.end_at).toISOString(),
      participant_ids: (await c.query('SELECT user_id FROM event_participants WHERE event_id = $1', [id])).rows.map((r) => r.user_id), ...req.body });
    const scope = deptScope(req);
    if (scope !== null && b.department_id !== scope) throw forbidden('You can only assign events to your department');
    const timeChanged = new Date(b.start_at).getTime() !== new Date(before.start_at).getTime();
    await c.query(
      `UPDATE events SET title=$2, description=$3, category=$4, location=$5, start_at=$6, end_at=$7, all_day=$8, department_id=$9, reminder_minutes=$10,
              reminder_sent_at = CASE WHEN $11 THEN NULL ELSE reminder_sent_at END WHERE id = $1`,
      [id, b.title, b.description, b.category, b.location, b.start_at, b.end_at, b.all_day, b.department_id, b.reminder_minutes, timeChanged]);
    const parts = await setParticipants(c, id, b.participant_ids);
    if (b.notify && 'notify' in req.body && await getSetting('notifications.event_created')) {
      await notifyUsers((await recipients(c, { ...before, ...b }, parts)).filter((x) => x !== req.user.id),
        { title: `Event updated: ${b.title}`, body: fmtWhen(b), link: `/events?event=${id}`, title_km: `ព្រឹត្តិការណ៍បានកែប្រែ៖ ${b.title}`, body_km: fmtWhenKm(b) }, c);
    }
    await audit({ req, action: 'event.update', module: 'events', recordType: 'event', recordId: id,
      details: { changes: diff(before, b, ['title', 'category', 'location', 'start_at', 'end_at', 'department_id']) } }, c);
    return (await c.query(`${SELECT} WHERE e.id = $1`, [id])).rows[0];
  });
  res.json(ev);
}));

router.delete('/events/:id', requirePerm('events.delete'), ah(async (req, res) => {
  const id = idParam(req);
  await withTx(async (c) => {
    const ev = await load(c, req, id, true);
    assertCanChange(req, ev);
    const parts = (await c.query('SELECT user_id FROM event_participants WHERE event_id = $1', [id])).rows.map((r) => r.user_id);
    await c.query('DELETE FROM events WHERE id = $1', [id]);
    if (new Date(ev.end_at) > new Date()) {
      await notifyUsers(parts.filter((x) => x !== req.user.id), { title: `Event cancelled: ${ev.title}`, body: fmtWhen(ev), title_km: `ព្រឹត្តិការណ៍ត្រូវបានលុបចោល៖ ${ev.title}`, body_km: fmtWhenKm(ev) }, c);
    }
    await audit({ req, action: 'event.delete', module: 'events', recordType: 'event', recordId: id, details: { title: ev.title } }, c);
  });
  res.status(204).end();
}));

/* ---------------- notifications (own) ---------------- */

router.get('/notifications', ah(async (req, res) => {
  const q = listQuery(req.query, { created_at: 'created_at' }, 'created_at');
  const [{ rows }, { rows: [counts] }] = await Promise.all([
    pool.query(`SELECT id, title, body, title_km, body_km, link, read_at, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${q.pageSize} OFFSET ${q.offset}`, [req.user.id]),
    pool.query('SELECT count(*)::int AS total, count(*) FILTER (WHERE read_at IS NULL)::int AS unread FROM notifications WHERE user_id = $1', [req.user.id]),
  ]);
  res.json({ ...page(rows, counts.total, q), unread: counts.unread });
}));

router.post('/notifications/:id/read', ah(async (req, res) => {
  await pool.query('UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL', [idParam(req), req.user.id]);
  res.json({ ok: true });
}));

router.post('/notifications/read-all', ah(async (req, res) => {
  await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  res.json({ ok: true });
}));

/** Background job: send due event reminders and daily document-expiry alerts. */
export async function runReminders(log) {
  if (await getSetting('notifications.event_reminders')) {
    await withTx(async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM events WHERE reminder_minutes IS NOT NULL AND reminder_sent_at IS NULL AND start_at > now()
            AND start_at - make_interval(mins => reminder_minutes) <= now() FOR UPDATE SKIP LOCKED LIMIT 200`);
      for (const ev of rows) {
        const parts = (await c.query('SELECT user_id FROM event_participants WHERE event_id = $1', [ev.id])).rows.map((r) => r.user_id);
        await notifyUsers([...(await recipients(c, ev, parts)), ev.created_by], { title: `Reminder: ${ev.title}`, body: `Starts ${fmtWhen(ev)}`, link: `/events?event=${ev.id}`,
          title_km: `រំលឹក៖ ${ev.title}`, body_km: `ចាប់ផ្ដើម ${fmtWhenKm(ev)}` }, c);
        await c.query('UPDATE events SET reminder_sent_at = now() WHERE id = $1', [ev.id]);
      }
      if (rows.length) log.info({ count: rows.length }, 'event reminders sent');
    });
  }
}

export default router;
