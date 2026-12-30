import nodemailer from 'nodemailer';
import { pool } from '../db/pool.js';
import { getSetting } from './settings.js';

let transportKey = null; let transport = null;
async function mailer() {
  if (!(await getSetting('notifications.email_enabled'))) return null;
  const host = await getSetting('smtp.host');
  if (!host) return null;
  const cfg = { host, port: await getSetting('smtp.port'), secure: await getSetting('smtp.secure'),
    auth: (await getSetting('smtp.username')) ? { user: await getSetting('smtp.username'), pass: (await getSetting('smtp.password')) || '' } : undefined };
  const key = JSON.stringify(cfg);
  if (key !== transportKey) { transport = nodemailer.createTransport({ ...cfg, connectionTimeout: 10_000 }); transportKey = key; }
  return transport;
}

/** E-mail copies are best effort: failures are logged and never block the request. Each person gets their own language. */
async function emailCopies(ids, { title, body, link, title_km: titleKm, body_km: bodyKm }) {
  try {
    const t = await mailer();
    if (!t) return;
    const from = (await getSetting('smtp.from')) || (await getSetting('smtp.username'));
    const site = await getSetting('institution.name_en');
    const { rows } = await pool.query("SELECT email, preferred_language FROM users WHERE id = ANY($1) AND status = 'active' AND email IS NOT NULL", [ids]);
    await Promise.allSettled(rows.map((r) => {
      const km = r.preferred_language === 'km' && titleKm;
      const [t1, b1] = km ? [titleKm, bodyKm ?? body] : [title, body];
      return t.sendMail({ from, to: r.email, subject: `[${site}] ${t1}`,
        text: `${t1}\n\n${b1 || ''}${link ? `\n\n${km ? 'បើកក្នុងប្រព័ន្ធ' : 'Open in the system'}: ${link}` : ''}\n` });
    }));
  } catch (err) {
    console.error('notification e-mail failed:', err.message);
  }
}

/**
 * Insert one notification per user id (deduplicated) and, when SMTP is configured, send e-mail copies.
 * `title`/`body` are English; `title_km`/`body_km` the Khmer, shown when the screen is in Khmer.
 */
export async function notifyUsers(userIds, { title, body = null, link = null, title_km: titleKm = null, body_km: bodyKm = null }, client = pool) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return 0;
  await client.query(
    'INSERT INTO notifications(user_id, title, body, link, title_km, body_km) SELECT unnest($1::int[]), $2, $3, $4, $5, $6',
    [ids, title, body, link, titleKm, bodyKm]);
  setImmediate(() => { emailCopies(ids, { title, body, link, title_km: titleKm, body_km: bodyKm }); });
  return ids.length;
}

/** Notify every active user whose role holds the permission (super admins always included). */
export async function notifyPermissionHolders(code, msg, client = pool) {
  const { rows } = await client.query(
    `SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id = u.role_id
      LEFT JOIN role_permissions rp ON rp.role_id = r.id LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE u.status = 'active' AND (r.key = 'super_admin' OR p.code = $1)`, [code]);
  return notifyUsers(rows.map((r) => r.id), msg, client);
}
