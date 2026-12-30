// Session authentication, CSRF, RBAC, department scoping and maintenance mode.
import config from '../config.js';
import { pool } from '../db/pool.js';
import { sha256, randomToken, safeEqual } from '../lib/crypto.js';
import { getSetting } from '../lib/settings.js';
import { HttpError, forbidden, unauthorized } from '../lib/errors.js';
import { audit } from '../lib/audit.js';

export const COOKIE = config.cookieSecure ? '__Host-nstc_sid' : 'nstc_sid';

export function cookieOptions(persistent, maxAgeMs) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: '/',
    ...(persistent ? { maxAge: maxAgeMs } : {}),
  };
}

export async function createSession(client, { userId, mfaVerified, persistent = false, req }) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  const maxHours = await getSetting('session.max_hours');
  const expires = new Date(Date.now() + maxHours * 3600_000);
  const { rows } = await client.query(
    `INSERT INTO sessions(token_hash, user_id, csrf_token, mfa_verified, persistent, ip, user_agent, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [sha256(token), userId, csrf, mfaVerified, persistent, req.ip, req.get('user-agent')?.slice(0, 300) ?? null, expires]);
  return { id: rows[0].id, token, csrf, expires, maxAgeMs: maxHours * 3600_000 };
}

export const mfaRequiredFor = (u) => u.mfaEnabled || (config.mfaEnforced && u.role.requiresMfa);

/** Loads req.user / req.sess from the session cookie. Never throws for anonymous requests. */
export async function loadSession(req, res, next) {
  try {
    const token = req.cookies?.[COOKIE];
    if (!token) return next();
    const idle = await getSetting('session.idle_minutes');
    const { rows } = await pool.query(
      `SELECT s.id AS sid, s.csrf_token, s.mfa_verified, s.persistent, s.expires_at, s.last_seen_at,
              u.id, u.username, u.email, u.full_name_km, u.full_name_en, u.department_id, u.status, u.photo_key,
              u.must_change_password, u.mfa_enabled, u.preferred_language, u.password_changed_at,
              r.id AS role_id, r.key AS role_key, r.name_km AS role_name_km, r.name_en AS role_name_en,
              r.scope, r.is_protected, r.requires_mfa,
              COALESCE((SELECT array_agg(p.code) FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
                         WHERE rp.role_id = r.id), '{}') AS permissions
         FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
          AND s.last_seen_at > now() - make_interval(mins => $2)`,
      [sha256(token), idle]);
    const r = rows[0];
    if (!r || r.status !== 'active') {
      res.clearCookie(COOKIE, cookieOptions(false));
      return next();
    }
    const maxAgeDays = await getSetting('password.max_age_days');
    const passwordExpired = maxAgeDays > 0 && Date.now() - new Date(r.password_changed_at).getTime() > maxAgeDays * 86400_000;
    req.sess = { id: r.sid, csrf: r.csrf_token, mfaVerified: r.mfa_verified, persistent: r.persistent, expiresAt: r.expires_at };
    req.user = {
      id: r.id, username: r.username, email: r.email, fullNameKm: r.full_name_km, fullNameEn: r.full_name_en,
      departmentId: r.department_id, photo: Boolean(r.photo_key), language: r.preferred_language,
      mustChangePassword: r.must_change_password || passwordExpired, mfaEnabled: r.mfa_enabled,
      role: { id: r.role_id, key: r.role_key, nameKm: r.role_name_km, nameEn: r.role_name_en, scope: r.scope,
        isProtected: r.is_protected, requiresMfa: r.requires_mfa },
      isSuperAdmin: r.role_key === 'super_admin',
      permissions: new Set(r.permissions),
    };
    if (Date.now() - new Date(r.last_seen_at).getTime() > 60_000) {
      pool.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [r.sid]).catch(() => {});
    }
    next();
  } catch (err) { next(err); }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Double-submit CSRF check for authenticated state-changing requests, plus an Origin check for everyone. */
export function csrfProtect(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    let host;
    try { host = new URL(origin).host; } catch { host = null; }
    if (host !== req.get('host')) return next(new HttpError(403, 'csrf', 'Cross-origin request blocked'));
  }
  if (req.sess) {
    const header = req.get('x-csrf-token');
    if (!header || !safeEqual(header, req.sess.csrf)) return next(new HttpError(403, 'csrf', 'Invalid or missing CSRF token'));
  }
  next();
}

/** Full authentication: signed in, MFA satisfied, password not pending change. */
export function requireAuth(req, res, next) {
  if (!req.user) return next(unauthorized());
  if (mfaRequiredFor(req.user) && !req.sess.mfaVerified) {
    return next(new HttpError(403, req.user.mfaEnabled ? 'mfa_required' : 'mfa_setup_required', 'Multi-factor authentication is required'));
  }
  if (req.user.mustChangePassword) return next(new HttpError(403, 'password_change_required', 'You must change your password before continuing'));
  next();
}

export const can = (user, code) => Boolean(user && (user.isSuperAdmin || user.permissions.has(code)));

/** Require every listed permission. Denials are audited. */
export function requirePerm(...codes) {
  return (req, res, next) => {
    if (!req.user) return next(unauthorized());
    const missing = codes.filter((c) => !can(req.user, c));
    if (!missing.length) return next();
    audit({ req, action: 'access.denied', module: codes[0].split('.')[0], outcome: 'denied',
      details: { method: req.method, path: req.originalUrl.split('?')[0], missing } })
      .catch(() => {})
      .finally(() => next(forbidden()));
  };
}

export function requireSuperAdmin(req, res, next) {
  if (req.user?.isSuperAdmin) return next();
  next(forbidden('Only a Super Administrator can perform this action'));
}

/**
 * Department scope: null means system-wide. Department-scoped users are limited to their own
 * department; a department-scoped user without a department sees nothing (-1).
 */
export function deptScope(req) {
  const u = req.user;
  if (!u || u.isSuperAdmin || u.role.scope === 'system') return null;
  return u.departmentId ?? -1;
}

/** Throws if a department-scoped user targets another department. */
export function assertDeptAccess(req, departmentId) {
  const scope = deptScope(req);
  if (scope !== null && Number(departmentId) !== scope) throw forbidden('This record belongs to another department');
}

export async function maintenanceGate(req, res, next) {
  try {
    if (!(await getSetting('maintenance.enabled'))) return next();
    if (req.user?.isSuperAdmin) return next();
    const p = req.path;
    if (p.startsWith('/auth/') || p.startsWith('/public/') || p === '/health') return next();
    res.status(503).json({ error: { code: 'maintenance', message: await getSetting('maintenance.message') } });
  } catch (err) { next(err); }
}
