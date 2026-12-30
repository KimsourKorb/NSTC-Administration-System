// Person page: Submitted Form (one per event, new or renewed, with the signed forms sent back) and Test results (លទ្ធផលតេស្ត).
// Added to each people router (athletes, coaches, officials) by peopleRouter().
import { isDeepStrictEqual } from 'node:util';
import multer from 'multer';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, notFound, forbidden } from '../lib/errors.js';
import { parse, z, str, optStr, optDate, idParam, id as idSchema, MAX_INT } from '../lib/validate.js';
import { requirePerm, can } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { saveFile, sendStored, removeFile } from '../lib/storage.js';
import { pruneValue } from '../lib/profile.js';
import { detailsSchema, detailsOf, applyDetails } from '../lib/submissionForm.js';
import { LEVEL_TEAM, isOpenSeason } from '../lib/teamAuto.js';

export const SUBMISSION_SLOTS = ['record_athlete', 'contract_athlete_1', 'contract_athlete_2', 'record_coach', 'personal_form'];
// Training phase of the test: ដំណាក់កាលរៀបចំ (preparation), ដំណាក់កាលត្រៀមប្រកួត (pre-competition) or ដំណាក់កាលប្រកួត (competition).
export const SEQUENCE_TYPES = ['preparation', 'pre_competition', 'competition'];
// Signed forms are scanned: PDF or pictures, up to 20 MB each.
const submissionUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: SUBMISSION_SLOTS.length, fields: 20 } })
  .fields(SUBMISSION_SLOTS.map((name) => ({ name, maxCount: 1 })));

const phase = z.object({ date: optDate(), result: optStr(100) });
const testSchema = z.object({
  sport_type: str(120), discipline: str(120), sequence_type: z.enum(SEQUENCE_TYPES, { message: 'Choose the phase' }),
  year: z.coerce.number({ message: 'Enter a year' }).int('Enter a year').min(1990, 'Enter a year from 1990').max(2100, 'Enter a year up to 2100'),
  // Rows left completely empty are dropped.
  phases: z.array(phase).max(60, 'At most 60 phases').default([]).transform((rows) => rows.filter((r) => r.date || r.result)),
});

export function addPersonRecords(router, { base, kindName, module, table, load, developmentAgeCheck }) {
  const P = (a) => `${module}.${a}`;

  /* ---------- Submitted Form ---------- */
  const SUB = `SELECT s.id, s.year, s.kind, s.details, s.status, s.rejection_reason, s.reviewed_at, s.created_at, s.updated_at,
                      (SELECT json_build_object('id', t.id, 'team', t.team, 'season', t.season) FROM team_programmes t WHERE t.id = s.programme_id) AS programme,
                      COALESCE((SELECT json_agg(json_build_object('slot', f.slot, 'file_name', f.file_name, 'file_mime', f.file_mime, 'file_size', f.file_size,
                                 'uploaded_at', f.uploaded_at) ORDER BY f.slot) FROM form_submission_files f WHERE f.submission_id = s.id), '[]') AS files
                 FROM form_submissions s`;
  const one = async (c, sid) => (await c.query(`${SUB} WHERE s.id = $1`, [sid])).rows[0];
  async function loadSubmission(c, req, id, sid, lock = false) {
    await load(c, req, id);
    const { rows: [s] } = await c.query(`SELECT * FROM form_submissions WHERE id = $1 AND person_type = $2 AND person_id = $3 ${lock ? 'FOR UPDATE' : ''}`, [sid, kindName, id]);
    if (!s) throw notFound('Submission not found');
    return s;
  }
  async function storeFiles(req) {
    const out = [];
    try {
      for (const slot of SUBMISSION_SLOTS) {
        const f = req.files?.[slot]?.[0];
        if (f) out.push({ slot, file: await saveFile('submissions', f, ['pdf', 'png', 'jpg', 'webp']) });
      }
    } catch (err) { await Promise.all(out.map((o) => removeFile(o.file.key).catch(() => {}))); throw err; }
    return out;
  }
  async function putFiles(c, req, sid, stored) {
    const replaced = [];
    for (const { slot, file } of stored) {
      const { rows: [old] } = await c.query('DELETE FROM form_submission_files WHERE submission_id = $1 AND slot = $2 RETURNING file_key', [sid, slot]);
      if (old) replaced.push(old.file_key);
      await c.query(`INSERT INTO form_submission_files(submission_id, slot, file_key, file_name, file_mime, file_size, file_sha256, uploaded_by)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [sid, slot, file.key, file.name, file.mime, file.size, file.sha256, req.user.id]);
    }
    return replaced;
  }

  router.get(`${base}/:id/submissions`, requirePerm(P('view')), ah(async (req, res) => {
    const id = idParam(req);
    await load(pool, req, id);
    const { rows } = await pool.query(`${SUB} WHERE s.person_type = $1 AND s.person_id = $2 ORDER BY s.year DESC, s.id DESC`, [kindName, id]);
    res.json(rows);
  }));

  /* The form of a submission: New submission (blank) or Renew submission (last season's details, for a new event). */

  const TEAM_ORDER = "array_position(ARRAY['national','development','youth_para','national_para'], t.team)";
  router.get(`${base}/:id/submissions/form`, requirePerm(P('edit')), ah(async (req, res) => {
    const id = idParam(req);
    const person = await load(pool, req, id);
    const { rows: events } = await pool.query(
      `SELECT t.id, t.team, t.season, (SELECT s.id FROM form_submissions s WHERE s.programme_id = t.id AND s.person_type = $1 AND s.person_id = $2) AS submission_id
         FROM team_programmes t ORDER BY t.season DESC, ${TEAM_ORDER}`, [kindName, id]);
    const { rows: [last] } = await pool.query(`${SUB} WHERE s.person_type = $1 AND s.person_id = $2 ORDER BY s.year DESC, s.id DESC LIMIT 1`, [kindName, id]);
    const from = last?.programme || events.find((e) => e.team === LEVEL_TEAM[person.level]);
    // Suggested for a renewal: the same team in the latest season that has not been submitted yet.
    const next = events.find((e) => e.team === from?.team && !e.submission_id && (!last || e.season > last.year));
    res.json({ details: detailsOf(kindName, person), events, last: last || null, suggested_id: next?.id ?? null });
  }));

  const formSchema = z.object({ programme_id: z.coerce.number({ message: 'Choose the event' }).int('Choose the event').positive('Choose the event').max(MAX_INT), details: detailsSchema });

  /** Register the person to the event's team. For an athlete, the national or development team of an open season also sets their level. */
  async function joinEvent(c, req, person, event, from) {
    const details = { programme_id: event.id, team: event.team, season: event.season, reason: 'submission' };
    const leave = async (where, params) => {
      const { rows } = await c.query(`DELETE FROM programme_people pp USING team_programmes t WHERE t.id = pp.programme_id AND pp.person_type = $1 AND pp.person_id = $2 AND ${where}
        RETURNING t.id AS programme_id, t.team, t.season`, [kindName, person.id, ...params]);
      for (const t of rows) await audit({ req, action: `${kindName}.team_remove`, module, recordType: kindName, recordId: person.id, details: { ...t, reason: 'submission' } }, c);
    };
    if (from && from.id !== event.id && from.season === event.season) await leave('t.id = $3', [from.id]); // the event was corrected
    const level = kindName === 'athlete' ? Object.keys(LEVEL_TEAM).find((k) => LEVEL_TEAM[k] === event.team) : null;
    const moves = Boolean(level && level !== person.level && await isOpenSeason(c, event.season));
    if (moves) await leave('t.season = $3 AND t.team = $4', [event.season, LEVEL_TEAM[person.level] ?? '']);
    const { rowCount } = await c.query('INSERT INTO programme_people(programme_id, person_type, person_id, added_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [event.id, kindName, person.id, req.user.id]);
    if (rowCount) {
      await audit({ req, action: `${kindName}.team_add`, module, recordType: kindName, recordId: person.id, details }, c);
      if (kindName === 'athlete' && event.team === 'development') await developmentAgeCheck(c, person, event.season);
    }
    return moves ? { level } : {};
  }

  /** Save the form on the person's own record. Returns what the submission keeps: the details as they are now. */
  async function saveDetails(c, req, person, details, mode, extra = {}) {
    if (details.sport_id && !(await c.query('SELECT 1 FROM sports WHERE id = $1', [details.sport_id])).rowCount) throw badRequest('Unknown sport', { fields: { 'details.sport_id': 'Unknown sport' } });
    const next = { ...applyDetails(kindName, person, details, mode), ...extra };
    const was = detailsOf(kindName, person); const now = detailsOf(kindName, { ...person, ...next });
    const cols = Object.keys(next);
    await c.query(`UPDATE ${table} SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [person.id, ...cols.map((k) => next[k])]);
    // As for the profile: the audit trail records which details changed, not their values.
    const changed = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => !isDeepStrictEqual(was[k], now[k]));
    if (extra.level) changed.push('level');
    if (changed.length) await audit({ req, action: `${kindName}.update`, module, recordType: kindName, recordId: person.id, details: { changes: Object.fromEntries(changed.map((k) => [k, true])), reason: 'submission' } }, c);
    return now;
  }

  async function loadEvent(c, eventId) {
    const { rows: [event] } = await c.query('SELECT id, team, season FROM team_programmes WHERE id = $1', [eventId]);
    if (!event) throw badRequest('Unknown event', { fields: { programme_id: 'Choose the event' } });
    return event;
  }
  const required = (details) => { if (!details.marital_status) throw badRequest('Some fields are invalid', { fields: { 'details.marital_status': 'Choose the family status' } }); };
  const oncePerEvent = (err) => (err?.code === '23505' ? badRequest('There is already a submission for this event. Open it to change it.', { fields: { programme_id: 'Already submitted' } }) : err);

  // The same person is updated, never added again. An approver's own submission is accepted directly.
  router.post(`${base}/:id/submissions`, requirePerm(P('edit')), ah(async (req, res) => {
    const id = idParam(req);
    const b = parse(formSchema.extend({ kind: z.enum(['new', 'renew']) }), req.body);
    const approver = can(req.user, P('approve'));
    const sub = await withTx(async (c) => {
      const person = await load(c, req, id, true);
      if (person.status === 'archived') throw badRequest('Restore this record before adding a submission');
      required(b.details);
      const event = await loadEvent(c, b.programme_id);
      const details = await saveDetails(c, req, person, b.details, b.kind, await joinEvent(c, req, person, event));
      const { rows: [s] } = await c.query(
        `INSERT INTO form_submissions(person_type, person_id, year, programme_id, kind, details, status, reviewed_by, reviewed_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [kindName, id, event.season, event.id, b.kind, JSON.stringify(details), approver ? 'accepted' : 'requesting', approver ? req.user.id : null, approver ? new Date() : null, req.user.id]);
      await audit({ req, action: `${kindName}.submission_add`, module, recordType: kindName, recordId: id, details: { submission: s.id, kind: b.kind, team: event.team, season: event.season } }, c);
      return one(c, s.id);
    }).catch((err) => { throw oncePerEvent(err); });
    res.status(201).json(sub);
  }));

  // Correct the event or the details; a correction goes back for review. The person's record follows their latest submission only.
  router.put(`${base}/:id/submissions/:sid`, requirePerm(P('edit')), ah(async (req, res) => {
    const { id, sid } = parse(z.object({ id: idSchema, sid: idSchema }), req.params);
    const b = parse(formSchema, req.body);
    const approver = can(req.user, P('approve'));
    const sub = await withTx(async (c) => {
      const person = await load(c, req, id, true);
      if (person.status === 'archived') throw badRequest('Restore this record before changing a submission');
      const before = await loadSubmission(c, req, id, sid, true);
      if (before.status === 'accepted' && !approver) throw forbidden('This submission has been accepted. Ask an administrator to change it.');
      required(b.details);
      const event = await loadEvent(c, b.programme_id);
      const { rows: [last] } = await c.query('SELECT id FROM form_submissions WHERE person_type = $1 AND person_id = $2 ORDER BY year DESC, id DESC LIMIT 1', [kindName, id]);
      const from = before.programme_id ? await loadEvent(c, before.programme_id) : null;
      const joined = from?.id === event.id ? {} : await joinEvent(c, req, person, event, from);
      const details = last.id === sid ? await saveDetails(c, req, person, b.details, 'edit', joined) : pruneValue(b.details) ?? {};
      if (last.id !== sid && joined.level) await c.query(`UPDATE ${table} SET level = $2 WHERE id = $1`, [id, joined.level]);
      await c.query(`UPDATE form_submissions SET year = $2, programme_id = $3, details = $4, updated_at = now(),
                       status = CASE WHEN $5 THEN status ELSE 'requesting' END, rejection_reason = CASE WHEN $5 THEN rejection_reason ELSE NULL END
                     WHERE id = $1`, [sid, event.season, event.id, JSON.stringify(details), approver]);
      await audit({ req, action: `${kindName}.submission_update`, module, recordType: kindName, recordId: id, details: { submission: sid, team: event.team, season: event.season } }, c);
      return one(c, sid);
    }).catch((err) => { throw oncePerEvent(err); });
    res.json(sub);
  }));

  // Signed forms: add, replace or remove them (`remove`: comma list of slots). Changes go back for review.
  router.patch(`${base}/:id/submissions/:sid`, requirePerm(P('edit')), submissionUpload, ah(async (req, res) => {
    const { id, sid } = parse(z.object({ id: idSchema, sid: idSchema }), req.params);
    const b = parse(z.object({ remove: z.string().max(200).optional() }), req.body);
    const remove = String(b.remove || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (remove.some((s) => !SUBMISSION_SLOTS.includes(s))) throw badRequest('Unknown form');
    const stored = await storeFiles(req);
    const approver = can(req.user, P('approve'));
    let replaced = [];
    try {
      const sub = await withTx(async (c) => {
        const before = await loadSubmission(c, req, id, sid, true);
        if (before.status === 'accepted' && !approver) throw forbidden('This submission has been accepted. Ask an administrator to change it.');
        replaced = await putFiles(c, req, sid, stored);
        for (const slot of remove.filter((s) => !stored.some((x) => x.slot === s))) {
          const { rows: [old] } = await c.query('DELETE FROM form_submission_files WHERE submission_id = $1 AND slot = $2 RETURNING file_key', [sid, slot]);
          if (old) replaced.push(old.file_key);
        }
        await c.query(`UPDATE form_submissions SET updated_at = now(),
                         status = CASE WHEN $2 THEN status ELSE 'requesting' END, rejection_reason = CASE WHEN $2 THEN rejection_reason ELSE NULL END
                       WHERE id = $1`, [sid, approver]);
        await audit({ req, action: `${kindName}.submission_update`, module, recordType: kindName, recordId: id,
          details: { submission: sid, added: stored.map((x) => x.slot), removed: remove } }, c);
        return one(c, sid);
      });
      await Promise.all(replaced.map((k) => removeFile(k).catch(() => {})));
      res.json(sub);
    } catch (err) {
      await Promise.all(stored.map((o) => removeFile(o.file.key).catch(() => {})));
      throw err;
    }
  }));

  router.post(`${base}/:id/submissions/:sid/review`, requirePerm(P('approve')), ah(async (req, res) => {
    const { id, sid } = parse(z.object({ id: idSchema, sid: idSchema }), req.params);
    const b = parse(z.object({ status: z.enum(['accepted', 'rejected']), reason: optStr(500) }), req.body);
    if (b.status === 'rejected' && !b.reason) throw badRequest('Give a reason for the rejection', { fields: { reason: 'Required' } });
    const sub = await withTx(async (c) => {
      await loadSubmission(c, req, id, sid, true);
      await c.query('UPDATE form_submissions SET status = $2, rejection_reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1',
        [sid, b.status, b.status === 'rejected' ? b.reason : null, req.user.id]);
      await audit({ req, action: `${kindName}.submission_${b.status === 'accepted' ? 'accept' : 'reject'}`, module, recordType: kindName, recordId: id, details: { submission: sid, reason: b.reason } }, c);
      return one(c, sid);
    });
    res.json(sub);
  }));

  router.get(`${base}/:id/submissions/:sid/files/:slot`, requirePerm(P('view')), ah(async (req, res) => {
    const { id, sid, slot } = parse(z.object({ id: idSchema, sid: idSchema, slot: z.enum(SUBMISSION_SLOTS) }), req.params);
    await loadSubmission(pool, req, id, sid);
    const { rows: [f] } = await pool.query('SELECT * FROM form_submission_files WHERE submission_id = $1 AND slot = $2', [sid, slot]);
    if (!f) throw notFound('This form was not submitted');
    await audit({ req, action: `${kindName}.submission_access`, module, recordType: kindName, recordId: id, details: { submission: sid, slot } });
    sendStored(res, { key: f.file_key, mime: f.file_mime, name: f.file_name, inline: req.query.download !== '1' });
  }));

  router.delete(`${base}/:id/submissions/:sid`, requirePerm(P('edit')), ah(async (req, res) => {
    const { id, sid } = parse(z.object({ id: idSchema, sid: idSchema }), req.params);
    const keys = await withTx(async (c) => {
      const s = await loadSubmission(c, req, id, sid, true);
      if (s.status === 'accepted' && !can(req.user, P('approve'))) throw forbidden('This submission has been accepted. Ask an administrator to delete it.');
      const { rows } = await c.query('DELETE FROM form_submission_files WHERE submission_id = $1 RETURNING file_key', [sid]);
      await c.query('DELETE FROM form_submissions WHERE id = $1', [sid]);
      await audit({ req, action: `${kindName}.submission_delete`, module, recordType: kindName, recordId: id, details: { submission: sid, year: s.year } }, c);
      return rows.map((r) => r.file_key);
    });
    await Promise.all(keys.map((k) => removeFile(k).catch(() => {})));
    res.status(204).end();
  }));

  /* ---------- Test results ---------- */
  const TEST = 'SELECT id, sport_type, discipline, sequence_type, year, phases, created_at, updated_at FROM person_tests';
  async function loadTest(c, req, id, tid) {
    await load(c, req, id);
    const { rows: [t] } = await c.query(`${TEST} WHERE id = $1 AND person_type = $2 AND person_id = $3`, [tid, kindName, id]);
    if (!t) throw notFound('Test not found');
    return t;
  }

  router.get(`${base}/:id/tests`, requirePerm(P('view')), ah(async (req, res) => {
    const id = idParam(req);
    await load(pool, req, id);
    const { rows } = await pool.query(`${TEST} WHERE person_type = $1 AND person_id = $2 ORDER BY year DESC, sport_type, discipline, array_position($3::text[], sequence_type), id`, [kindName, id, SEQUENCE_TYPES]);
    res.json(rows);
  }));

  router.post(`${base}/:id/tests`, requirePerm(P('edit')), ah(async (req, res) => {
    const id = idParam(req);
    const b = parse(testSchema, req.body);
    const person = await load(pool, req, id);
    if (person.status === 'archived') throw badRequest('Restore this record before adding a test');
    const t = await withTx(async (c) => {
      const { rows: [row] } = await c.query(
        `INSERT INTO person_tests(person_type, person_id, sport_type, discipline, sequence_type, year, phases, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [kindName, id, b.sport_type, b.discipline, b.sequence_type, b.year, JSON.stringify(b.phases), req.user.id]);
      await audit({ req, action: `${kindName}.test_add`, module, recordType: kindName, recordId: id, details: { test: row.id, discipline: b.discipline, year: b.year } }, c);
      return (await c.query(`${TEST} WHERE id = $1`, [row.id])).rows[0];
    });
    res.status(201).json(t);
  }));

  router.put(`${base}/:id/tests/:tid`, requirePerm(P('edit')), ah(async (req, res) => {
    const { id, tid } = parse(z.object({ id: idSchema, tid: idSchema }), req.params);
    const b = parse(testSchema, req.body);
    const t = await withTx(async (c) => {
      await loadTest(c, req, id, tid);
      await c.query(`UPDATE person_tests SET sport_type = $2, discipline = $3, sequence_type = $4, year = $5, phases = $6, updated_at = now() WHERE id = $1`,
        [tid, b.sport_type, b.discipline, b.sequence_type, b.year, JSON.stringify(b.phases)]);
      await audit({ req, action: `${kindName}.test_update`, module, recordType: kindName, recordId: id, details: { test: tid } }, c);
      return (await c.query(`${TEST} WHERE id = $1`, [tid])).rows[0];
    });
    res.json(t);
  }));

  router.delete(`${base}/:id/tests/:tid`, requirePerm(P('edit')), ah(async (req, res) => {
    const { id, tid } = parse(z.object({ id: idSchema, tid: idSchema }), req.params);
    await withTx(async (c) => {
      const t = await loadTest(c, req, id, tid);
      await c.query('DELETE FROM person_tests WHERE id = $1', [tid]);
      await audit({ req, action: `${kindName}.test_delete`, module, recordType: kindName, recordId: id, details: { test: tid, discipline: t.discipline, year: t.year } }, c);
    });
    res.status(204).end();
  }));
}

/** Files and rows to remove when a person is deleted permanently (call inside the delete transaction). */
export async function deletePersonRecords(c, kindName, id) {
  const { rows } = await c.query(
    `DELETE FROM form_submission_files WHERE submission_id IN (SELECT id FROM form_submissions WHERE person_type = $1 AND person_id = $2) RETURNING file_key`, [kindName, id]);
  await c.query('DELETE FROM form_submissions WHERE person_type = $1 AND person_id = $2', [kindName, id]);
  await c.query('DELETE FROM person_tests WHERE person_type = $1 AND person_id = $2', [kindName, id]);
  // Their check-in code and scans.
  await c.query('DELETE FROM access_codes WHERE person_type = $1 AND person_id = $2', [kindName, id]);
  await c.query('DELETE FROM scans WHERE person_type = $1 AND person_id = $2', [kindName, id]);
  return rows.map((r) => r.file_key);
}
