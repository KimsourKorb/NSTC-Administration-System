// Audit log (read-only) and system settings.
import { Router } from 'express';
import fs from 'node:fs/promises';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest, notFound } from '../lib/errors.js';
import { parse, z, optDate, optId, listQuery, page } from '../lib/validate.js';
import { requirePerm } from '../middleware/auth.js';
import { audit, verifyChain } from '../lib/audit.js';
import { sendExport } from '../lib/export.js';
import { listSettings, validateSetting, setSetting, invalidateSettings, SETTING_DEFS, getSetting } from '../lib/settings.js';
import { upload, saveFile, resolveKey, removeFile } from '../lib/storage.js';

const router = Router();

/* ---------------- audit ---------------- */

function auditFilters(query) {
  const f = parse(z.object({
    user_id: optId(), module: z.string().max(40).optional(), action: z.string().max(60).optional(),
    outcome: z.enum(['success', 'failure', 'denied']).optional(), from: optDate(), to: optDate(),
    record_type: z.string().max(40).optional(), record_id: z.string().max(40).optional(), q: z.string().trim().max(100).optional(),
  }), query);
  const params = []; const parts = [];
  const add = (sql, v) => { params.push(v); parts.push(sql.replace('?', `$${params.length}`)); };
  if (f.user_id) add('user_id = ?', f.user_id);
  if (f.module) add('module = ?', f.module);
  if (f.action) add('action = ?', f.action);
  if (f.outcome) add('outcome = ?', f.outcome);
  if (f.from) add('occurred_at >= ?::date', f.from);
  if (f.to) add('occurred_at < ?::date + 1', f.to);
  if (f.record_type) add('record_type = ?', f.record_type);
  if (f.record_id) add('record_id = ?', f.record_id);
  if (f.q) { params.push(`%${f.q}%`); parts.push(`(username ILIKE $${params.length} OR action ILIKE $${params.length} OR host(ip) ILIKE $${params.length})`); }
  return { where: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
}

router.get('/audit', requirePerm('audit.view'), ah(async (req, res) => {
  const q = listQuery(req.query, { occurred_at: 'occurred_at' }, 'occurred_at');
  const { where, params } = auditFilters(req.query);
  const [{ rows }, { rows: [{ count }] }] = await Promise.all([
    pool.query(`SELECT id, occurred_at, user_id, username, action, module, record_type, record_id, outcome, host(ip) AS ip, user_agent, details
                  FROM audit_logs ${where} ORDER BY occurred_at ${req.query.dir === 'asc' ? 'ASC' : 'DESC'}, id DESC LIMIT ${q.pageSize} OFFSET ${q.offset}`, params),
    pool.query(`SELECT count(*)::int FROM audit_logs ${where}`, params),
  ]);
  res.json(page(rows, count, q));
}));

router.get('/audit/facets', requirePerm('audit.view'), ah(async (req, res) => {
  const [m, a] = await Promise.all([
    pool.query('SELECT DISTINCT module FROM audit_logs ORDER BY 1'),
    pool.query('SELECT DISTINCT action FROM audit_logs ORDER BY 1'),
  ]);
  res.json({ modules: m.rows.map((r) => r.module), actions: a.rows.map((r) => r.action) });
}));

router.get('/audit/verify', requirePerm('audit.view'), ah(async (req, res) => {
  const result = await verifyChain();
  await audit({ req, action: 'audit.verify', module: 'audit', outcome: result.valid ? 'success' : 'failure', details: result });
  res.json(result);
}));

router.get('/audit/export', requirePerm('audit.export'), ah(async (req, res) => {
  const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
  const { where, params } = auditFilters(req.query);
  const { rows } = await pool.query(`SELECT to_char(occurred_at, 'YYYY-MM-DD HH24:MI:SS') AS time, username, action, module, record_type, record_id, outcome, host(ip) AS ip
                                       FROM audit_logs ${where} ORDER BY occurred_at DESC LIMIT 50000`, params);
  await audit({ req, action: 'data.export', module: 'audit', details: { format, count: rows.length } });
  await sendExport(res, format, { filename: 'audit-log', title: 'Audit log', rows, meta: [`${rows.length} entries`], columns: [
    { key: 'time', header: 'Time', width: 15 }, { key: 'username', header: 'User', width: 12 }, { key: 'action', header: 'Action', width: 18 },
    { key: 'module', header: 'Module', width: 10 }, { key: 'record_type', header: 'Record', width: 9 }, { key: 'record_id', header: 'ID', width: 6 },
    { key: 'outcome', header: 'Outcome', width: 8 }, { key: 'ip', header: 'IP', width: 12 }] });
}));

/* ---------------- settings ---------------- */

router.get('/settings', requirePerm('settings.view'), ah(async (req, res) => {
  res.json(await listSettings());
}));

router.put('/settings', requirePerm('settings.manage'), ah(async (req, res) => {
  const body = parse(z.record(z.string(), z.unknown()), req.body);
  const errors = {};
  for (const [k, v] of Object.entries(body)) {
    const e = validateSetting(k, v);
    if (e) errors[k] = e;
    else if (SETTING_DEFS[k].sensitive && !req.user.isSuperAdmin) errors[k] = 'Only a Super Administrator can change this value';
  }
  if (!Object.keys(body).length) throw badRequest('Nothing to update');
  if (Object.keys(errors).length) throw badRequest('Some settings are invalid', { fields: errors });
  if (body['i18n.default_language'] || body['i18n.enabled_languages']) {
    const langs = body['i18n.enabled_languages'] ?? await getSetting('i18n.enabled_languages');
    const def = body['i18n.default_language'] ?? await getSetting('i18n.default_language');
    if (!langs.includes(def)) throw badRequest('The default language must be enabled', { fields: { 'i18n.default_language': 'Must be one of the enabled languages' } });
  }
  await withTx(async (c) => {
    const before = await listSettings();
    for (const [k, v] of Object.entries(body)) await setSetting(c, k, v, req.user.id);
    const changes = Object.fromEntries(Object.entries(body).map(([k, v]) => {
      if (SETTING_DEFS[k].sensitive) return [k, { changed: true }]; // never log secret values
      return [k, { from: before.find((s) => s.key === k)?.value, to: v }];
    }));
    await audit({ req, action: 'settings.update', module: 'settings', details: { changes } }, c);
    if ('maintenance.enabled' in body) {
      await audit({ req, action: body['maintenance.enabled'] ? 'maintenance.enable' : 'maintenance.disable', module: 'settings' }, c);
    }
  });
  invalidateSettings();
  res.json(await listSettings());
}));

router.post('/settings/logo', requirePerm('settings.manage'), upload(2).single('logo'), ah(async (req, res) => {
  const saved = await saveFile('public', req.file, ['png', 'jpg', 'webp']);
  const old = await pool.query("SELECT value FROM settings WHERE key = 'institution.logo_key'");
  await withTx(async (c) => {
    await c.query(`INSERT INTO settings(key, value, updated_by) VALUES ('institution.logo_key', $1::jsonb, $2)
                   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(saved.key), req.user.id]);
    await setSetting(c, 'institution.logo_url', `/api/public/logo?v=${Date.now()}`, req.user.id);
    await audit({ req, action: 'settings.logo_update', module: 'settings', details: { size: saved.size } }, c);
  });
  if (old.rows[0]) await removeFile(old.rows[0].value);
  invalidateSettings();
  res.json({ logoUrl: await getSetting('institution.logo_url') });
}));

router.delete('/settings/logo', requirePerm('settings.manage'), ah(async (req, res) => {
  const old = await pool.query("SELECT value FROM settings WHERE key = 'institution.logo_key'");
  await withTx(async (c) => {
    await c.query("DELETE FROM settings WHERE key IN ('institution.logo_key', 'institution.logo_url')");
    await audit({ req, action: 'settings.logo_reset', module: 'settings' }, c);
  });
  if (old.rows[0]) await removeFile(old.rows[0].value);
  invalidateSettings();
  res.json({ logoUrl: await getSetting('institution.logo_url') });
}));

// Public: the institution logo shown on the sign-in page.
export async function serveLogo(req, res, next) {
  try {
    const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'institution.logo_key'");
    if (!rows[0]) throw notFound('No custom logo');
    const abs = resolveKey(rows[0].value);
    await fs.access(abs);
    const ext = abs.split('.').pop();
    res.type(ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(abs);
  } catch (err) { next(err); }
}

/* ---------------- backup status (read-only; the backup job runs in its own container) ---------------- */

router.get('/settings/backups', requirePerm('settings.view'), ah(async (req, res) => {
  const dir = process.env.BACKUP_DIR;
  if (!dir) return res.json({ configured: false, files: [] });
  let files = [];
  try {
    const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.enc'));
    files = await Promise.all(names.map(async (n) => { const s = await fs.stat(`${dir}/${n}`); return { name: n, size: s.size, createdAt: s.mtime }; }));
    files.sort((a, b) => b.createdAt - a.createdAt);
  } catch { /* directory not mounted */ }
  res.json({ configured: true, files: files.slice(0, 30) });
}));

export default router;
