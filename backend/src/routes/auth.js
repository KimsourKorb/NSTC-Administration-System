import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import config from '../config.js';
import { pool, withTx } from '../db/pool.js';
import { ah, HttpError, unauthorized, badRequest } from '../lib/errors.js';
import { parse, z } from '../lib/validate.js';
import { verifyPassword, dummyVerify, checkPolicy, checkHistory, setPassword } from '../lib/password.js';
import { encrypt, decrypt, randomToken, sha256 } from '../lib/crypto.js';
import { getSetting, publicSettings } from '../lib/settings.js';
import { audit } from '../lib/audit.js';
import { notifyPermissionHolders, notifyUsers } from '../lib/notify.js';
import { replaceRecoveryCodes, consumeRecoveryCode, remainingRecoveryCodes, normalise } from '../lib/recoveryCodes.js';
import { COOKIE, cookieOptions, createSession, mfaRequiredFor } from '../middleware/auth.js';

authenticator.options = { window: 1, step: 30 };
const router = Router();

const limitOpts = { windowMs: 15 * 60_000, standardHeaders: /** @type {const} */ ('draft-7'), legacyHeaders: false };
const address = (req) => ipKeyGenerator(req.ip);
const loginName = (req) => String(req.body?.login ?? '').trim().toLowerCase().slice(0, 200);
// Colleagues in one office share an internet address, so sign-in attempts are counted per address and sign-in name …
const loginLimiter = rateLimit({ ...limitOpts, limit: config.loginRateLimit, keyGenerator: (req) => `${address(req)}|${loginName(req)}`,
  message: { error: { code: 'rate_limited', message: 'Too many sign-in attempts for this account. Try again in 15 minutes.' } } });
// … and only failed attempts count towards the limit per address, which stops guessing across many accounts.
const loginAddressLimiter = rateLimit({ ...limitOpts, limit: config.loginIpRateLimit, skipSuccessfulRequests: true,
  message: { error: { code: 'rate_limited', message: 'Too many failed sign-in attempts from this address. Try again in 15 minutes.' } } });
const forgotLimiter = rateLimit({ ...limitOpts, limit: config.loginRateLimit,
  message: { error: { code: 'rate_limited', message: 'Too many requests from this address. Try again in 15 minutes.' } } });
// Six-digit codes are counted per account (the session is already signed in with the password), wherever they come from.
const mfaLimiter = rateLimit({ ...limitOpts, windowMs: 5 * 60_000, limit: config.isTest ? 1000 : 10,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : address(req)),
  message: { error: { code: 'rate_limited', message: 'Too many verification attempts. Wait 5 minutes.' } } });

const GENERIC = 'Invalid username or password, or the account is locked or inactive.';

function nextStep(user, sess) {
  if (mfaRequiredFor(user) && !sess.mfaVerified) return user.mfaEnabled ? 'mfa' : 'mfa_setup';
  if (user.mustChangePassword) return 'change_password';
  return null;
}

export function meResponse(req) {
  const u = req.user;
  return {
    user: {
      id: u.id, username: u.username, email: u.email, fullNameKm: u.fullNameKm, fullNameEn: u.fullNameEn,
      departmentId: u.departmentId, role: u.role, isSuperAdmin: u.isSuperAdmin, mfaEnabled: u.mfaEnabled,
      language: u.language, hasPhoto: u.photo,
      permissions: u.isSuperAdmin ? ['*'] : [...u.permissions].sort(),
    },
    csrfToken: req.sess.csrf,
    next: nextStep(u, req.sess),
  };
}

router.get('/public/settings', ah(async (req, res) => res.json(await publicSettings())));

router.post('/auth/login', loginAddressLimiter, loginLimiter, ah(async (req, res) => {
  const body = parse(z.object({ login: z.string().trim().min(1).max(200), password: z.string().min(1).max(200), remember: z.boolean().optional() }), req.body);
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.status, u.password_hash, u.failed_login_count, u.locked_until, u.mfa_enabled, r.requires_mfa
       FROM users u JOIN roles r ON r.id = u.role_id WHERE u.username = $1 OR u.email = $1`, [body.login]);
  const u = rows[0];
  if (!u) {
    await dummyVerify(body.password);
    await audit({ req, username: body.login.slice(0, 100), action: 'auth.login', module: 'auth', outcome: 'failure', details: { reason: 'unknown_user' } });
    throw unauthorized(GENERIC);
  }
  const base = { req, userId: u.id, username: u.username, action: 'auth.login', module: 'auth', recordType: 'user', recordId: u.id };
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    await dummyVerify(body.password);
    await audit({ ...base, outcome: 'failure', details: { reason: 'locked', lockedUntil: u.locked_until } });
    throw unauthorized(GENERIC);
  }
  const ok = await verifyPassword(u.password_hash, body.password);
  if (!ok) {
    const threshold = await getSetting('lockout.threshold');
    const minutes = await getSetting('lockout.minutes');
    const count = u.failed_login_count + 1;
    // Progressive lockout: each further block of failures doubles the lock, capped at 24 hours.
    const blocks = Math.floor(count / threshold);
    const lockMin = blocks > 0 && count % threshold === 0 ? Math.min(minutes * 2 ** (blocks - 1), 1440) : 0;
    await pool.query(`UPDATE users SET failed_login_count = $2, locked_until = CASE WHEN $3 > 0 THEN now() + make_interval(mins => $3) ELSE locked_until END WHERE id = $1`,
      [u.id, count, lockMin]);
    await audit({ ...base, outcome: 'failure', details: { reason: 'bad_password', failedCount: count, lockedMinutes: lockMin || undefined } });
    if (lockMin) await audit({ ...base, action: 'auth.lockout', details: { minutes: lockMin } });
    throw unauthorized(GENERIC);
  }
  if (u.status !== 'active') {
    await audit({ ...base, outcome: 'failure', details: { reason: `status_${u.status}` } });
    throw unauthorized(GENERIC);
  }
  const needsMfa = u.mfa_enabled || (config.mfaEnforced && u.requires_mfa);
  const session = await withTx(async (c) => {
    await c.query('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now(), last_login_ip = $2 WHERE id = $1', [u.id, req.ip]);
    const s = await createSession(c, { userId: u.id, mfaVerified: !needsMfa, persistent: Boolean(body.remember), req });
    await audit({ ...base, details: { mfaPending: needsMfa } }, c);
    return s;
  });
  res.cookie(COOKIE, session.token, cookieOptions(Boolean(body.remember), session.maxAgeMs));
  res.json({ csrfToken: session.csrf, next: needsMfa ? (u.mfa_enabled ? 'mfa' : 'mfa_setup') : null });
}));

router.post('/auth/logout', ah(async (req, res) => {
  if (req.sess) {
    await pool.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [req.sess.id]);
    await audit({ req, action: 'auth.logout', module: 'auth', recordType: 'user', recordId: req.user.id });
  }
  res.clearCookie(COOKIE, cookieOptions(false));
  res.status(204).end();
}));

router.get('/auth/me', ah(async (req, res) => {
  if (!req.user) throw unauthorized();
  res.json(meResponse(req));
}));

const requireSession = (req, res, next) => (req.user ? next() : next(unauthorized()));

/** Rotate the session token after a privilege change (MFA completed) to prevent session fixation. */
async function rotate(req, res, client) {
  const token = randomToken(32);
  await client.query('UPDATE sessions SET token_hash = $2, mfa_verified = true WHERE id = $1', [req.sess.id, sha256(token)]);
  res.cookie(COOKIE, token, cookieOptions(req.sess.persistent, Math.max(0, new Date(req.sess.expiresAt).getTime() - Date.now())));
}

async function checkTotp(client, userId, secret, code, lastStep) {
  const delta = authenticator.checkDelta(code, secret);
  if (delta === null) return false;
  const step = Math.floor(Date.now() / 30000) + delta;
  if (lastStep && step <= lastStep) return false; // replayed code
  await client.query('UPDATE users SET mfa_last_step = $2 WHERE id = $1', [userId, step]);
  return true;
}

const codeSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') });

router.post('/auth/mfa/verify', mfaLimiter, requireSession, ah(async (req, res) => {
  const { code } = parse(codeSchema, req.body);
  if (!req.user.mfaEnabled) throw badRequest('MFA is not enrolled for this account');
  await withTx(async (c) => {
    const { rows } = await c.query('SELECT mfa_secret_enc, mfa_last_step FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
    const ok = await checkTotp(c, req.user.id, decrypt(rows[0].mfa_secret_enc), code, rows[0].mfa_last_step);
    if (!ok) throw new HttpError(401, 'mfa_invalid', 'The code is incorrect or has already been used');
    await rotate(req, res, c);
    await audit({ req, action: 'auth.mfa_verify', module: 'auth', recordType: 'user', recordId: req.user.id }, c);
  }).catch(async (err) => {
    if (err.code === 'mfa_invalid') await audit({ req, action: 'auth.mfa_verify', module: 'auth', recordType: 'user', recordId: req.user.id, outcome: 'failure' });
    throw err;
  });
  res.json({ ok: true, next: req.user.mustChangePassword ? 'change_password' : null });
}));

router.post('/auth/mfa/setup', mfaLimiter, requireSession, ah(async (req, res) => {
  // Allowed for first enrolment, or for re-enrolment from an already verified session.
  if (req.user.mfaEnabled && !req.sess.mfaVerified) throw new HttpError(403, 'mfa_required', 'Verify your current code first');
  const secret = authenticator.generateSecret(20);
  await pool.query('UPDATE users SET mfa_pending_secret_enc = $2 WHERE id = $1', [req.user.id, encrypt(secret)]);
  const issuer = 'NSTC Admin';
  const uri = authenticator.keyuri(req.user.username, issuer, secret);
  res.json({ secret, otpauthUrl: uri, qrDataUrl: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
}));

router.post('/auth/mfa/enable', mfaLimiter, requireSession, ah(async (req, res) => {
  const { code } = parse(codeSchema, req.body);
  if (req.user.mfaEnabled && !req.sess.mfaVerified) throw new HttpError(403, 'mfa_required', 'Verify your current code first');
  const recoveryCodes = await withTx(async (c) => {
    const { rows } = await c.query('SELECT mfa_pending_secret_enc FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
    if (!rows[0].mfa_pending_secret_enc) throw badRequest('Start MFA setup first');
    const secret = decrypt(rows[0].mfa_pending_secret_enc);
    if (!(await checkTotp(c, req.user.id, secret, code, null))) throw new HttpError(401, 'mfa_invalid', 'The code is incorrect. Check the time on your phone and try again.');
    await c.query('UPDATE users SET mfa_enabled = true, mfa_secret_enc = mfa_pending_secret_enc, mfa_pending_secret_enc = NULL WHERE id = $1', [req.user.id]);
    await rotate(req, res, c);
    await audit({ req, action: 'auth.mfa_enrol', module: 'auth', recordType: 'user', recordId: req.user.id }, c);
    // A new authenticator gets a new set of recovery codes; any old ones stop working.
    return replaceRecoveryCodes(c, req.user.id);
  });
  res.json({ ok: true, recoveryCodes, next: req.user.mustChangePassword ? 'change_password' : null });
}));

const recoverySchema = z.object({ code: z.string().trim().min(1).max(40)
  .refine((v) => /^[A-Z0-9]{10}$/.test(normalise(v)), 'Enter a recovery code, such as ABCDE-23456') });

/** Second step with a one-time recovery code instead of the authenticator app, for a lost or broken phone. */
router.post('/auth/mfa/recover', mfaLimiter, requireSession, ah(async (req, res) => {
  const { code } = parse(recoverySchema, req.body);
  if (!req.user.mfaEnabled) throw badRequest('MFA is not enrolled for this account');
  const base = { req, action: 'auth.mfa_recovery', module: 'auth', recordType: 'user', recordId: req.user.id };
  const remaining = await withTx(async (c) => {
    const left = await consumeRecoveryCode(c, req.user.id, code);
    if (left === null) throw new HttpError(401, 'mfa_invalid', 'The recovery code is incorrect or has already been used');
    await rotate(req, res, c);
    await audit({ ...base, details: { remaining: left } }, c);
    await notifyUsers([req.user.id], {
      title: 'A recovery code was used to sign in',
      body: `${left} recovery code(s) left. If this was not you, change your password and ask an administrator to reset your two-step verification.`,
      title_km: 'បានប្រើលេខកូដសង្គ្រោះ ដើម្បីចូលប្រព័ន្ធ',
      body_km: `នៅសល់លេខកូដសង្គ្រោះ ${left}។ បើមិនមែនជាអ្នកទេ សូមប្ដូរពាក្យសម្ងាត់ ហើយស្នើអ្នកគ្រប់គ្រងឲ្យកំណត់ការផ្ទៀងផ្ទាត់ពីរជំហានឡើងវិញ។`,
      link: '/account',
    }, c);
    return left;
  }).catch(async (err) => {
    if (err.code === 'mfa_invalid') await audit({ ...base, outcome: 'failure' });
    throw err;
  });
  res.json({ ok: true, remaining, next: req.user.mustChangePassword ? 'change_password' : null });
}));

const requireMfaVerified = (req, res, next) => {
  if (!req.user.mfaEnabled) return next(badRequest('Two-step verification is not turned on'));
  if (!req.sess.mfaVerified) return next(new HttpError(403, 'mfa_required', 'Complete MFA first'));
  return next();
};

router.get('/auth/mfa/recovery-codes', requireSession, requireMfaVerified, ah(async (req, res) => {
  res.json({ remaining: await remainingRecoveryCodes(pool, req.user.id) });
}));

/** A new set of codes, shown once. Asks for the password again, because the codes are as good as the phone. */
router.post('/auth/mfa/recovery-codes', mfaLimiter, requireSession, requireMfaVerified, ah(async (req, res) => {
  const { password } = parse(z.object({ password: z.string().min(1).max(200) }), req.body);
  const recoveryCodes = await withTx(async (c) => {
    const { rows } = await c.query('SELECT password_hash FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
    if (!(await verifyPassword(rows[0].password_hash, password))) {
      throw badRequest('The password is incorrect', { fields: { password: 'Incorrect password' } });
    }
    const codes = await replaceRecoveryCodes(c, req.user.id);
    await audit({ req, action: 'auth.mfa_recovery_codes', module: 'auth', recordType: 'user', recordId: req.user.id }, c);
    return codes;
  });
  res.json({ recoveryCodes });
}));

router.post('/auth/password', requireSession, ah(async (req, res) => {
  if (mfaRequiredFor(req.user) && !req.sess.mfaVerified) throw new HttpError(403, 'mfa_required', 'Complete MFA first');
  const body = parse(z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) }), req.body);
  await withTx(async (c) => {
    const { rows } = await c.query('SELECT password_hash FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
    if (!(await verifyPassword(rows[0].password_hash, body.currentPassword))) {
      throw badRequest('The current password is incorrect', { fields: { currentPassword: 'Incorrect password' } });
    }
    await checkPolicy(body.newPassword, { username: req.user.username, email: req.user.email });
    await checkHistory(c, req.user.id, body.newPassword);
    await setPassword(c, req.user.id, body.newPassword);
    await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [req.user.id, req.sess.id]);
    await audit({ req, action: 'auth.password_change', module: 'auth', recordType: 'user', recordId: req.user.id }, c);
  });
  res.json({ ok: true });
}));

router.post('/auth/forgot', forgotLimiter, ah(async (req, res) => {
  const { login } = parse(z.object({ login: z.string().trim().min(1).max(200) }), req.body);
  const { rows } = await pool.query("SELECT id, username, full_name_en, full_name_km FROM users WHERE (username = $1 OR email = $1) AND status = 'active'", [login]);
  if (rows[0]) {
    const u = rows[0];
    await notifyPermissionHolders('users.manage', {
      title: 'Password reset requested',
      body: `${u.full_name_en} (${u.username}) asked for a password reset from the sign-in page. Verify their identity before resetting it.`,
      title_km: 'មានសំណើកំណត់ពាក្យសម្ងាត់ឡើងវិញ',
      body_km: `${u.full_name_km || u.full_name_en} (${u.username}) បានស្នើកំណត់ពាក្យសម្ងាត់ឡើងវិញ ពីទំព័រចូលប្រព័ន្ធ។ សូមផ្ទៀងផ្ទាត់អត្តសញ្ញាណរបស់គាត់ មុនពេលកំណត់ឡើងវិញ។`,
      link: `/users/${u.id}`,
    });
    await audit({ req, userId: u.id, username: u.username, action: 'auth.password_reset_request', module: 'auth', recordType: 'user', recordId: u.id });
  }
  // Same answer whether or not the account exists.
  res.status(202).json({ message: 'If the account exists, an administrator has been asked to reset the password.' });
}));

router.patch('/auth/preferences', requireSession, ah(async (req, res) => {
  const { language } = parse(z.object({ language: z.enum(['km', 'en']) }), req.body);
  await pool.query('UPDATE users SET preferred_language = $2 WHERE id = $1', [req.user.id, language]);
  res.json({ ok: true });
}));

export default router;
