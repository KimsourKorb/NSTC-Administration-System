// ID card generator (administrators): card designs and printing sheets of cards for an organization's members.
import fs from 'node:fs/promises';
import { Router } from 'express';
import multer from 'multer';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, notFound } from '../lib/errors.js';
import { parse, z, str, optStr, idParam, id as idSchema } from '../lib/validate.js';
import { requirePerm, deptScope, assertDeptAccess } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { sendExport } from '../lib/export.js';
import { saveFile, sendStored, resolveKey, removeFile } from '../lib/storage.js';
import { longDate } from '../lib/formFill.js';
import { renderCards, prepareArtwork, withDefaults, sheetGrid, FONT_KEYS, DEFAULT_LAYOUT } from '../lib/cardRender.js';
import { currentCode } from '../lib/checkin.js';

const router = Router();

// Artwork exported from Photoshop at print resolution is large: accept up to 60 MB per picture.
const artUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024, files: 2, fields: 20 } });
const SIDES = ['front', 'back'];
const TEAMS = ['national', 'development'];
const MAX_CARDS = 200;

/* ---------- validation ---------- */

const frac = z.coerce.number().min(0).max(1);
const textField = z.strictObject({
  show: z.boolean(), x: frac, y: frac, size: z.coerce.number().min(3).max(60), font: z.enum(FONT_KEYS),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #1f5fae'), align: z.enum(['left', 'center', 'right']), bold: z.boolean(),
  prefix: z.string().max(30).optional(),
}).partial();
const photoField = z.strictObject({ show: z.boolean(), x: frac, y: frac, w: frac, h: frac }).partial();
const qrField = z.strictObject({ show: z.boolean(), x: frac, y: frac, w: z.coerce.number().min(0.1).max(1) }).partial();
const layoutSchema = z.strictObject({
  front: z.strictObject({ photo: photoField, qr: qrField, ...Object.fromEntries(Object.keys(DEFAULT_LAYOUT.front).filter((k) => k !== 'photo' && k !== 'qr').map((k) => [k, textField])) }).partial(),
  back: z.strictObject({ validity: textField }).partial(),
}).partial();
const mm = (min, max) => z.coerce.number().min(min).max(max);
const team = z.union([z.literal(''), z.null(), z.enum(TEAMS)]).optional().transform((v) => v || null);
const line = () => optStr(200);

const publicDesign = (d) => {
  const grid = sheetGrid(Number(d.card_width_mm), Number(d.card_height_mm));
  return {
    id: d.id, name: d.name, team: d.team, card_width_mm: Number(d.card_width_mm), card_height_mm: Number(d.card_height_mm),
    has_front: Boolean(d.front_key), has_back: Boolean(d.back_key), layout: withDefaults(d.layout),
    issue_line1: d.issue_line1, issue_line2: d.issue_line2, validity_text: d.validity_text,
    per_sheet: grid.perSheet, columns: grid.cols, rows: grid.rows, fits_a4: grid.fits, updated_at: d.updated_at, created_at: d.created_at,
  };
};

async function loadDesign(designId, client = pool) {
  const { rows } = await client.query('SELECT * FROM card_designs WHERE id = $1 AND is_active', [designId]);
  if (!rows[0]) throw notFound('This card design no longer exists');
  return rows[0];
}

async function storeArtwork(file) {
  let art;
  try { art = await prepareArtwork(file.buffer); } catch { throw badRequest('This picture could not be read. Export the card as PNG or JPEG and try again.'); }
  return saveFile('cards', { buffer: art.buffer, originalname: 'card.jpg' }, ['jpg']);
}

/* ---------- designs ---------- */

router.get('/card-designs', requirePerm('cards.view'), ah(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM card_designs WHERE is_active ORDER BY created_at DESC');
  res.json(rows.map(publicDesign));
}));

// The layout of the Centre's standard card, for "reset" in the design editor.
router.get('/card-designs/defaults', requirePerm('cards.view'), (req, res) => { res.json({ layout: DEFAULT_LAYOUT }); });

router.post('/card-designs', requirePerm('cards.manage'), artUpload.fields([{ name: 'front', maxCount: 1 }, { name: 'back', maxCount: 1 }]), ah(async (req, res) => {
  const b = parse(z.object({ name: str(120), team, card_width_mm: mm(40, 200).default(92), card_height_mm: mm(40, 287).default(137) }), req.body);
  const saved = {};
  try {
    for (const side of SIDES) if (req.files?.[side]?.[0]) saved[side] = await storeArtwork(req.files[side][0]);
    const design = await withTx(async (c) => {
      const { rows: [d] } = await c.query(
        `INSERT INTO card_designs(name, team, card_width_mm, card_height_mm, front_key, back_key, layout, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [b.name, b.team, b.card_width_mm, b.card_height_mm, saved.front?.key ?? null, saved.back?.key ?? null, JSON.stringify(DEFAULT_LAYOUT), req.user.id]);
      await audit({ req, action: 'card_design.create', module: 'cards', recordType: 'card_design', recordId: d.id, details: { name: b.name, team: b.team } }, c);
      return d;
    });
    res.status(201).json(publicDesign(design));
  } catch (err) {
    await Promise.all(Object.values(saved).map((f) => removeFile(f.key).catch(() => {})));
    throw err;
  }
}));

router.patch('/card-designs/:id', requirePerm('cards.manage'), ah(async (req, res) => {
  const designId = idParam(req);
  const b = parse(z.object({
    name: str(120), team, card_width_mm: mm(40, 200), card_height_mm: mm(40, 287), layout: layoutSchema,
    issue_line1: line(), issue_line2: line(), validity_text: line(),
  }).partial(), req.body);
  const design = await withTx(async (c) => {
    const before = await loadDesign(designId, c);
    const patch = { ...b };
    if (b.layout) patch.layout = JSON.stringify(withDefaults({ front: { ...before.layout?.front, ...b.layout.front }, back: { ...before.layout?.back, ...b.layout.back } }));
    const cols = Object.keys(patch);
    if (!cols.length) throw badRequest('Nothing to update');
    const { rows: [d] } = await c.query(
      `UPDATE card_designs SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, [designId, ...cols.map((k) => patch[k])]);
    await audit({ req, action: 'card_design.update', module: 'cards', recordType: 'card_design', recordId: designId, details: { changed: cols } }, c);
    return d;
  });
  res.json(publicDesign(design));
}));

// Replace the artwork of one side.
router.put('/card-designs/:id/artwork/:side', requirePerm('cards.manage'), artUpload.single('file'), ah(async (req, res) => {
  const { id: designId, side } = parse(z.object({ id: idSchema, side: z.enum(SIDES) }), req.params);
  if (!req.file?.buffer?.length) throw badRequest('Choose a picture');
  const before = await loadDesign(designId);
  const file = await storeArtwork(req.file);
  try {
    const design = await withTx(async (c) => {
      const { rows: [d] } = await c.query(`UPDATE card_designs SET ${side}_key = $2, updated_at = now() WHERE id = $1 RETURNING *`, [designId, file.key]);
      await audit({ req, action: 'card_design.artwork', module: 'cards', recordType: 'card_design', recordId: designId, details: { side, sha256: file.sha256 } }, c);
      return d;
    });
    await removeFile(before[`${side}_key`]).catch(() => {});
    res.json(publicDesign(design));
  } catch (err) { await removeFile(file.key).catch(() => {}); throw err; }
}));

router.get('/card-designs/:id/artwork/:side', requirePerm('cards.view'), ah(async (req, res) => {
  const { id: designId, side } = parse(z.object({ id: idSchema, side: z.enum(SIDES) }), req.params);
  const d = await loadDesign(designId);
  if (!d[`${side}_key`]) throw notFound('No artwork uploaded for this side');
  sendStored(res, { key: d[`${side}_key`], mime: 'image/jpeg', name: `card-${designId}-${side}.jpg` });
}));

// Take a design out of use. Its record and the card numbers issued with it are kept.
router.delete('/card-designs/:id', requirePerm('cards.manage'), ah(async (req, res) => {
  const designId = idParam(req);
  const d = await loadDesign(designId);
  await withTx(async (c) => {
    await c.query('UPDATE card_designs SET is_active = false, updated_at = now() WHERE id = $1', [designId]);
    await audit({ req, action: 'card_design.remove', module: 'cards', recordType: 'card_design', recordId: designId, details: { name: d.name } }, c);
  });
  res.json({ ok: true });
}));

/* ---------- members and printing ---------- */

const OFFICIAL_ROLE = { inspector: 'អ្នកត្រួតពិនិត្យ', manager: 'អ្នកគ្រប់គ្រងក្រុម' };
const roleText = (kind, p) => (kind === 'athlete' ? (p.gender === 'female' ? 'កីឡាការិនី' : 'កីឡាករ')
  : kind === 'official' ? OFFICIAL_ROLE[p.role] || '' : (p.is_intern ? 'គ្រូជំនួយ' : 'គ្រូបង្វឹក'));
const PEOPLE = `
  SELECT 'athlete'::text AS kind, x.id, x.full_name_km, x.full_name_en, x.gender, x.date_of_birth, x.level, false AS is_intern, NULL::text AS role, x.status,
         x.department_id, x.photo_key, s.name_km AS sport_name_km FROM athletes x LEFT JOIN sports s ON s.id = x.sport_id
  UNION ALL
  SELECT 'coach', x.id, x.full_name_km, x.full_name_en, x.gender, x.date_of_birth, NULL, x.is_intern, NULL, x.status,
         x.department_id, x.photo_key, s.name_km FROM coaches x LEFT JOIN sports s ON s.id = x.sport_id
  UNION ALL
  -- Inspectors and managers (observers) have cards too.
  SELECT 'official', x.id, x.full_name_km, x.full_name_en, x.gender, x.date_of_birth, NULL, false, x.role, x.status,
         x.department_id, x.photo_key, s.name_km FROM officials x LEFT JOIN sports s ON s.id = x.sport_id WHERE x.role IN ('inspector', 'manager')`;

/**
 * Who still needs a card of this design: no card printed yet, a card printed before cards carried a QR code, or a
 * card whose code was replaced after it was printed (a lost card: the printed one no longer scans).
 */
const CODE_NOW = `(SELECT a.created_at FROM access_codes a WHERE a.person_type = p.kind AND a.person_id = p.id AND a.revoked_at IS NULL)`;
const REASON = `CASE WHEN c.person_id IS NULL THEN 'no_card' WHEN ${CODE_NOW} IS NULL THEN 'no_code'
                     WHEN ${CODE_NOW} > c.printed_at THEN 'code_replaced' END`;
const REASON_TEXT = { no_card: ['មិនទាន់មានប័ណ្ណ', 'No card yet'], no_code: ['ប័ណ្ណគ្មានកូដ QR', 'Card has no QR code'], code_replaced: ['កូដត្រូវបានជំនួស', 'Code was replaced'] };

router.get('/card-designs/:id/missing', requirePerm('cards.view'), ah(async (req, res) => {
  const designId = idParam(req);
  const q = parse(z.object({ department_id: idSchema.optional(), format: z.enum(['xlsx', 'pdf']).optional() }).passthrough(), req.query);
  const design = await loadDesign(designId);
  const scope = deptScope(req);
  if (scope !== null && q.department_id && q.department_id !== scope) assertDeptAccess(req, q.department_id);
  const departmentId = scope ?? q.department_id ?? null;
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT p.kind, p.id, p.full_name_km, p.full_name_en, p.gender, p.level, p.is_intern, p.role, p.status, p.department_id,
              d.name_km AS department_name_km, d.name_en AS department_name_en, (p.photo_key IS NOT NULL) AS has_photo, c.printed_at, ${REASON} AS reason
         FROM (${PEOPLE}) p LEFT JOIN departments d ON d.id = p.department_id
         LEFT JOIN cards c ON c.design_id = $1 AND c.person_type = p.kind AND c.person_id = p.id
        WHERE p.status IN ('active', 'pending') AND ($2::int IS NULL OR p.department_id = $2)) m
      WHERE m.reason IS NOT NULL
      ORDER BY m.department_name_en NULLS LAST, m.department_id, array_position(ARRAY['coach','official','athlete'], m.kind), m.full_name_en, m.id`,
    [designId, departmentId]);
  const people = rows.map((p) => ({
    kind: p.kind, id: p.id, full_name_km: p.full_name_km, full_name_en: p.full_name_en, status: p.status, role: roleText(p.kind, p),
    department_id: p.department_id, organization: [p.department_name_km || '', p.department_name_en || ''], has_photo: p.has_photo,
    reason: p.reason, printed_at: p.printed_at,
  }));
  if (!q.format) return res.json({ design: { id: design.id, name: design.name }, department_id: departmentId, total: people.length, people });
  await audit({ req, action: 'card.missing_export', module: 'cards', recordType: 'card_design', recordId: designId,
    details: { format: q.format, department_id: departmentId, people: people.length } });
  const counts = Object.keys(REASON_TEXT).map((k) => `${REASON_TEXT[k][1]}: ${people.filter((p) => p.reason === k).length}`).join(' · ');
  return sendExport(res, q.format, {
    filename: `no-card-${designId}`, title: `ប័ណ្ណដែលត្រូវបោះពុម្ព · Cards still to print — ${design.name}`,
    meta: [`${people.length} people · ${counts}`, 'Active and pending athletes, coaches, inspectors and managers'],
    columns: [
      { key: 'organization', header: 'អង្គភាព · Organization', width: 26, value: (p) => p.organization[0] || p.organization[1] || '—' },
      { key: 'full_name_km', header: 'ឈ្មោះ', width: 20 }, { key: 'full_name_en', header: 'Name', width: 20 },
      { key: 'role', header: 'តួនាទី · Role', width: 13 },
      { key: 'reason', header: 'មូលហេតុ · Reason', width: 20, value: (p) => REASON_TEXT[p.reason].join(' · ') },
      { key: 'has_photo', header: 'រូបថត · Photo', width: 10, value: (p) => (p.has_photo ? 'មាន · Yes' : 'គ្មាន · No') },
    ],
    rows: people,
  });
}));

// The members of one organization, with what was last printed on their card of this design.
router.get('/card-designs/:id/members', requirePerm('cards.view'), ah(async (req, res) => {
  const designId = idParam(req);
  const { department_id: departmentId } = parse(z.object({ department_id: idSchema }), req.query);
  await loadDesign(designId);
  assertDeptAccess(req, departmentId);
  const { rows } = await pool.query(
    `SELECT p.kind, p.id, p.full_name_km, p.full_name_en, p.gender, p.date_of_birth, p.level, p.is_intern, p.role, p.status, (p.photo_key IS NOT NULL) AS has_photo,
            p.sport_name_km, c.card_no, c.sport_text, c.role_text, c.print_count, c.printed_at, ${REASON} AS needs_card
       FROM (${PEOPLE}) p LEFT JOIN cards c ON c.design_id = $1 AND c.person_type = p.kind AND c.person_id = p.id
      WHERE p.department_id = $2 AND p.status <> 'archived'
      ORDER BY array_position(ARRAY['coach','official','athlete'], p.kind), p.full_name_en, p.id`, [designId, departmentId]);
  const { rows: [{ last }] } = await pool.query(
    `SELECT max(card_no::int) AS last FROM cards WHERE design_id = $1 AND card_no ~ '^[0-9]{1,9}$'`, [designId]);
  res.json({
    last_number: last, // highest number issued with this design, to continue the sequence
    members: rows.map((p) => ({
      kind: p.kind, id: p.id, full_name_km: p.full_name_km, full_name_en: p.full_name_en, gender: p.gender, date_of_birth: p.date_of_birth, level: p.level,
      status: p.status, has_photo: p.has_photo, card_no: p.card_no || '', sport: p.sport_text ?? p.sport_name_km ?? '', role: p.role_text ?? roleText(p.kind, p),
      print_count: p.print_count || 0, printed_at: p.printed_at,
      // null, or why a (new) card is needed: no_card, no_code, code_replaced. Only active and pending people need one.
      needs_card: ['active', 'pending'].includes(p.status) ? p.needs_card : null,
    })),
  });
}));

const toAscii = (v) => String(v ?? '').replace(/[០-៩]/g, (d) => String('០១២៣៤៥៦៧៨៩'.indexOf(d))).trim();
const printSchema = z.object({
  side: z.enum(SIDES), flip: z.boolean().default(false), marks: z.boolean().default(true),
  issue_line1: line(), issue_line2: line(), validity_text: line(),
  items: z.array(z.object({
    kind: z.enum(['athlete', 'coach', 'official']), id: idSchema,
    card_no: z.string().trim().max(12).regex(/^[0-9០-៩A-Za-z/-]*$/, 'Use digits (letters, - and / are allowed)').default(''),
    sport: optStr(80), role: optStr(60),
  })).min(1, 'Choose at least one member').max(MAX_CARDS, `Print at most ${MAX_CARDS} cards at a time`),
});

function sendPdf(res, buffer, name) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.send(buffer);
}
const readArt = async (key) => (key ? fs.readFile(resolveKey(key)).catch(() => null) : null);

// One side of the cards of the chosen members, as A4 sheets. Printing the front records each card's number and wording.
router.post('/card-designs/:id/print', requirePerm('cards.view'), ah(async (req, res) => {
  const designId = idParam(req);
  const b = parse(printSchema, req.body);
  const design = await loadDesign(designId);
  if (!design[`${b.side}_key`]) throw badRequest(`Upload the ${b.side} artwork of this design first`);
  const keyOf = (it) => `${it.kind}:${it.id}`;
  if (new Set(b.items.map(keyOf)).size !== b.items.length) throw badRequest('A member is listed twice');
  const items = b.items.map((it) => ({ ...it, card_no: toAscii(it.card_no) }));

  // A card number belongs to one member of a design.
  const numbered = items.filter((it) => it.card_no);
  const seen = new Map();
  for (const it of numbered) { if (seen.has(it.card_no)) throw badRequest(`Card number ${it.card_no} is used twice in this list`); seen.set(it.card_no, it); }
  if (numbered.length) {
    const { rows: taken } = await pool.query(
      `SELECT c.card_no, c.person_type, c.person_id, p.full_name_km FROM cards c JOIN (${PEOPLE}) p ON p.kind = c.person_type AND p.id = c.person_id
        WHERE c.design_id = $1 AND c.card_no = ANY($2)`, [designId, numbered.map((it) => it.card_no)]);
    const clash = taken.find((t) => keyOf({ kind: t.person_type, id: t.person_id }) !== keyOf(seen.get(t.card_no)));
    if (clash) throw badRequest(`Card number ${clash.card_no} already belongs to ${clash.full_name_km}`);
  }

  const { rows: people } = await pool.query(
    `SELECT * FROM (${PEOPLE}) p WHERE (p.kind, p.id) IN (SELECT * FROM unnest($1::text[], $2::int[]))`, [items.map((it) => it.kind), items.map((it) => it.id)]);
  const byKey = new Map(people.map((p) => [keyOf(p), p]));
  const scope = deptScope(req);
  const cards = [];
  for (const it of items) {
    const p = byKey.get(keyOf(it));
    if (!p || p.status === 'archived') throw badRequest('A chosen member no longer exists. Reload the list.');
    if (scope !== null) assertDeptAccess(req, p.department_id);
    const sport = it.sport ?? p.sport_name_km ?? ''; const role = it.role ?? roleText(p.kind, p);
    cards.push({
      kind: p.kind, id: p.id, card_no: it.card_no, sport, role, name_km: p.full_name_km,
      name_latin: p.full_name_en && p.full_name_en !== p.full_name_km ? p.full_name_en.toUpperCase() : '', dob: longDate(p.date_of_birth),
      photo: b.side === 'front' && p.photo_key ? await fs.readFile(resolveKey(p.photo_key)).catch(() => null) : null,
    });
  }
  // The front carries each person's check-in QR code (issued now for anyone who has none yet).
  let issued = 0;
  if (b.side === 'front') {
    await withTx(async (c) => {
      for (const k of cards) {
        const had = (await c.query('SELECT 1 FROM access_codes WHERE person_type = $1 AND person_id = $2 AND revoked_at IS NULL', [k.kind, k.id])).rowCount;
        k.qr = await currentCode(c, k.kind, k.id, req.user.id);
        if (!had) issued += 1;
      }
    });
  }
  const texts = { issue_line1: b.issue_line1, issue_line2: b.issue_line2, validity_text: b.validity_text };
  const pdf = await renderCards({ design, artwork: await readArt(design[`${b.side}_key`]), side: b.side, items: cards, texts, flip: b.flip, marks: b.marks, title: `${design.name} – ${b.side}` });

  await withTx(async (c) => {
    // The wording of this print run becomes the design's starting point for the next one.
    if (b.side === 'front') await c.query('UPDATE card_designs SET issue_line1 = $2, issue_line2 = $3, updated_at = now() WHERE id = $1', [designId, b.issue_line1, b.issue_line2]);
    else await c.query('UPDATE card_designs SET validity_text = $2, updated_at = now() WHERE id = $1', [designId, b.validity_text]);
    if (b.side === 'front') {
      for (const k of cards) {
        await c.query(
          `INSERT INTO cards(design_id, person_type, person_id, card_no, sport_text, role_text, print_count, printed_at, printed_by)
           VALUES ($1,$2,$3,$4,$5,$6,1,now(),$7)
           ON CONFLICT (design_id, person_type, person_id) DO UPDATE
             SET card_no = EXCLUDED.card_no, sport_text = EXCLUDED.sport_text, role_text = EXCLUDED.role_text,
                 print_count = cards.print_count + 1, printed_at = now(), printed_by = EXCLUDED.printed_by`,
          [designId, k.kind, k.id, k.card_no || null, k.sport || null, k.role || null, req.user.id]);
      }
    }
    await audit({ req, action: 'card.print', module: 'cards', recordType: 'card_design', recordId: designId,
      details: { side: b.side, cards: cards.length, flip: b.flip, ...(b.side === 'front' ? { codes_issued: issued } : {}), members: cards.slice(0, 50).map((k) => `${k.kind}:${k.id}`) } }, c);
  });
  sendPdf(res, pdf, `cards-${b.side}-${new Date().toISOString().slice(0, 10)}.pdf`);
}));

// A test sheet of one side: every detail shows its own name, so positions can be checked before real printing.
router.post('/card-designs/:id/test', requirePerm('cards.view'), ah(async (req, res) => {
  const designId = idParam(req);
  const b = parse(z.object({ side: z.enum(SIDES), flip: z.boolean().default(false), marks: z.boolean().default(true), layout: layoutSchema.optional() }), req.body);
  const design = await loadDesign(designId);
  // An unsaved layout can be tried out before it is kept.
  const layout = b.layout ? withDefaults({ front: { ...design.layout?.front, ...b.layout.front }, back: { ...design.layout?.back, ...b.layout.back } }) : design.layout;
  const grid = sheetGrid(Number(design.card_width_mm), Number(design.card_height_mm));
  // The sample QR code opens nothing: it only shows where the real one will be printed.
  const sample = { card_no: '123', sport: 'ប្រភេទកីឡា', role: 'តួនាទី', name_km: 'គោត្តនាម នាម', name_latin: 'LATIN NAME', dob: '០១ មករា ២០០០', photo: null,
    qr: 'NSTC1.TEST-SHEET-ONLY-0000' };
  const texts = {
    issue_line1: design.issue_line1 || 'ថ្ងៃ… កើត ខែ… ឆ្នាំ… ព.ស.…', issue_line2: design.issue_line2 || 'រាជធានីភ្នំពេញ ថ្ងៃទី… ខែ… ឆ្នាំ…', validity_text: design.validity_text || 'សុពលភាព៖ ថ្ងៃទី… ខែ… ឆ្នាំ…',
  };
  const pdf = await renderCards({ design: { ...design, layout }, artwork: await readArt(design[`${b.side}_key`]), side: b.side,
    items: Array.from({ length: grid.perSheet }, () => sample), texts, flip: b.flip, marks: b.marks, title: `${design.name} – test` });
  sendPdf(res, pdf, `card-test-${b.side}.pdf`);
}));

export default router;
