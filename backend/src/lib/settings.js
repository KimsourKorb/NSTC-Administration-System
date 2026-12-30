// System settings with defaults, a short cache, and encryption for sensitive values.
import { pool } from '../db/pool.js';
import { encrypt, decrypt } from './crypto.js';

export const SETTING_DEFS = {
  'institution.name_km': { default: 'មជ្ឈមណ្ឌលជាតិហ្វឹកហ្វឺនកីឡា', type: 'string' },
  'institution.name_en': { default: 'National Sports Training Centre', type: 'string' },
  'institution.logo_url': { default: '/brand/nstc-logo.png', type: 'string' },
  'site.title_km': { default: 'ប្រព័ន្ធចុះឈ្មោះនិងគ្រប់គ្រងក្រុមកីឡាជម្រើសជាតិ', type: 'string' },
  'site.title_en': { default: 'National Team Registration and Management System', type: 'string' },
  'i18n.enabled_languages': { default: ['km', 'en'], type: 'languages' },
  'i18n.default_language': { default: 'km', type: 'language' },
  'locale.timezone': { default: 'Asia/Phnom_Penh', type: 'timezone' },
  'locale.date_format': { default: 'DD/MM/YYYY', type: 'dateformat' },
  'password.min_length': { default: 12, type: 'int', min: 8, max: 128 },
  'password.require_upper': { default: true, type: 'bool' },
  'password.require_lower': { default: true, type: 'bool' },
  'password.require_digit': { default: true, type: 'bool' },
  'password.require_symbol': { default: true, type: 'bool' },
  'password.history_count': { default: 5, type: 'int', min: 0, max: 24 },
  'password.max_age_days': { default: 0, type: 'int', min: 0, max: 730 },
  'lockout.threshold': { default: 5, type: 'int', min: 3, max: 20 },
  'lockout.minutes': { default: 15, type: 'int', min: 1, max: 1440 },
  'session.idle_minutes': { default: 30, type: 'int', min: 5, max: 480 },
  'session.max_hours': { default: 12, type: 'int', min: 1, max: 168 },
  'notifications.event_created': { default: true, type: 'bool' },
  'notifications.event_reminders': { default: true, type: 'bool' },
  'notifications.document_expiry_days': { default: 30, type: 'int', min: 1, max: 365 },
  'notifications.email_enabled': { default: false, type: 'bool' },
  // Read by the backup container before each run (schedule and passphrase live in the deployment environment).
  'backup.enabled': { default: true, type: 'bool' },
  'backup.retention_days': { default: 30, type: 'int', min: 1, max: 3650 },
  'smtp.host': { default: '', type: 'string' },
  'smtp.port': { default: 587, type: 'int', min: 1, max: 65535 },
  'smtp.secure': { default: false, type: 'bool' },
  'smtp.username': { default: '', type: 'string' },
  'smtp.password': { default: null, type: 'secret', sensitive: true },
  'smtp.from': { default: '', type: 'string' },
  // Wording of the official lists (បញ្ជីរាយនាម) that changes every year; edited on the Official lists page.
  'lists.year': { default: 2026, type: 'int', min: 2020, max: 2100 },
  'lists.title_national': { default: 'គុណផលជើងឯកថ្នាក់ជាតិឆ្នាំ២០២៥', type: 'string' },
  'lists.title_international': { default: 'គុណផលស៊ីហ្គេមលើកទី៣២ និងប្រកួតអន្តរជាតិនានា ឆ្នាំ២០២៥', type: 'string' },
  // ASEAN University Games (AUG): the age rule used to count athletes. Edited on the University Games page.
  'aug.name_km': { default: 'ការប្រកួតកីឡាសាកលវិទ្យាល័យអាស៊ាន លើកទី២៣ ឆ្នាំ២០២៨', type: 'string' },
  'aug.name_en': { default: '23rd ASEAN University Games 2028', type: 'string' },
  'aug.age_on': { default: '2028-12-31', type: 'date' },
  'aug.min_age': { default: 18, type: 'int', min: 10, max: 60 },
  'aug.max_age': { default: 27, type: 'int', min: 10, max: 60 },
  // Check-in with the ID card's QR code: cafeteria meal times (24-hour, in the Centre's time zone) and how long scans are kept.
  'checkin.breakfast': { default: '06:00-09:00', type: 'timerange' },
  'checkin.lunch': { default: '11:00-14:00', type: 'timerange' },
  'checkin.dinner': { default: '17:00-20:00', type: 'timerange' },
  'checkin.retention_days': { default: 730, type: 'int', min: 30, max: 3650 },
  // Warn when an athlete misses this many of their organization's training days in a row (0 = no warnings).
  'checkin.absence_days': { default: 3, type: 'int', min: 0, max: 30 },
  // Printed contracts and individual records: the member's photo, in % of the form's photo frame (100 = exactly the
  // frame). The whole photo is printed (never cropped), centred across the frame and standing on its bottom line;
  // larger grows upward and to both sides, with a frame line around the photo itself.
  'forms.photo_scale': { default: 115, type: 'int', min: 100, max: 150 },
  'maintenance.enabled': { default: false, type: 'bool' },
  'maintenance.message': { default: 'The system is under maintenance. Please try again later.', type: 'string' },
};

let cache = null; let cacheAt = 0;
const TTL = 5000;

export function invalidateSettings() { cache = null; }

async function load() {
  if (cache && Date.now() - cacheAt < TTL) return cache;
  const { rows } = await pool.query('SELECT key, value, is_sensitive FROM settings');
  const map = {};
  for (const [k, d] of Object.entries(SETTING_DEFS)) map[k] = d.default;
  for (const r of rows) map[r.key] = r.is_sensitive ? { __encrypted: r.value } : r.value;
  cache = map; cacheAt = Date.now();
  return map;
}

export async function getSetting(key) {
  const map = await load();
  const v = map[key];
  if (v && typeof v === 'object' && v.__encrypted) return decrypt(v.__encrypted);
  return v;
}

/** Settings as shown to administrators: sensitive values are only reported as set / not set. */
export async function listSettings() {
  const map = await load();
  return Object.entries(SETTING_DEFS).map(([key, def]) => {
    const v = map[key];
    return def.sensitive
      ? { key, type: def.type, sensitive: true, isSet: Boolean(v && v.__encrypted) }
      : { key, type: def.type, sensitive: false, value: v, min: def.min, max: def.max };
  });
}

export async function publicSettings() {
  const map = await load();
  const pick = ['institution.name_km', 'institution.name_en', 'institution.logo_url', 'site.title_km', 'site.title_en',
    'i18n.enabled_languages', 'i18n.default_language', 'locale.timezone', 'locale.date_format',
    'maintenance.enabled', 'maintenance.message', 'password.min_length', 'password.require_upper',
    'password.require_lower', 'password.require_digit', 'password.require_symbol'];
  return Object.fromEntries(pick.map((k) => [k, map[k]]));
}

const TIMEZONES = new Set(Intl.supportedValuesOf('timeZone'));

export function validateSetting(key, value) {
  const def = SETTING_DEFS[key];
  if (!def) return `Unknown setting ${key}`;
  switch (def.type) {
    case 'string': return typeof value === 'string' && value.length <= 500 ? null : 'Must be text up to 500 characters';
    case 'secret': return value === null || (typeof value === 'string' && value.length >= 8 && value.length <= 500) ? null : 'Must be at least 8 characters';
    case 'bool': return typeof value === 'boolean' ? null : 'Must be true or false';
    case 'int': return Number.isInteger(value) && value >= def.min && value <= def.max ? null : `Must be a whole number from ${def.min} to ${def.max}`;
    case 'language': return ['km', 'en'].includes(value) ? null : 'Must be km or en';
    case 'languages': return Array.isArray(value) && value.length > 0 && value.every((l) => ['km', 'en'].includes(l)) ? null : 'Choose at least one of km, en';
    case 'timezone': return TIMEZONES.has(value) ? null : 'Unknown time zone';
    case 'date': return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
      && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value) ? null : 'Must be a date (YYYY-MM-DD)';
    case 'timerange': {
      const m = typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
      return m && Number(m[1]) * 60 + Number(m[2]) < Number(m[3]) * 60 + Number(m[4]) ? null : 'Use start-end in 24-hour time, e.g. 06:00-09:00';
    }
    case 'dateformat': return ['DD/MM/YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY', 'DD-MM-YYYY'].includes(value) ? null : 'Unsupported date format';
    default: return 'Unsupported';
  }
}

export async function setSetting(client, key, value, userId) {
  const def = SETTING_DEFS[key];
  if (def.sensitive) {
    if (value === null) { await client.query('DELETE FROM settings WHERE key = $1', [key]); return; }
    value = encrypt(value);
  }
  await client.query(
    `INSERT INTO settings(key, value, is_sensitive, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, $4, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, is_sensitive = EXCLUDED.is_sensitive, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), Boolean(def.sensitive), userId]);
}
