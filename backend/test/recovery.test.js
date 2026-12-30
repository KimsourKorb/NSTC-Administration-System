import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { authenticator } from 'otplib';
import config from '../src/config.js';
import { COOKIE } from '../src/middleware/auth.js';
import { app, request, resetDb, createUser, login, pool, PASSWORD } from './helpers.js';

before(async () => { await resetDb(); config.mfaEnforced = true; });
after(async () => { config.mfaEnforced = false; await pool.end(); });

/** Signs in a new administrator, enrols an authenticator, and returns the secret and recovery codes. */
async function enrol(username) {
  await createUser({ username, role: 'system_admin' });
  const s = await login(username);
  const setup = await s.post('/api/auth/mfa/setup');
  const res = await s.post('/api/auth/mfa/enable').send({ code: authenticator.generate(setup.body.secret) });
  assert.equal(res.status, 200);
  return { s, secret: setup.body.secret, codes: res.body.recoveryCodes };
}

test('enrolment returns ten one-time recovery codes, stored only as argon2id hashes', async () => {
  const { codes } = await enrol('rc_enrol');
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const c of codes) assert.match(c, /^[2-9A-HJKMNP-TV-Z]{5}-[2-9A-HJKMNP-TV-Z]{5}$/);
  const { rows } = await pool.query(
    "SELECT code_hash FROM mfa_recovery_codes r JOIN users u ON u.id = r.user_id WHERE u.username = 'rc_enrol'");
  assert.equal(rows.length, 10);
  for (const r of rows) {
    assert.ok(r.code_hash.startsWith('$argon2id$'), 'hashed with argon2id');
    for (const c of codes) assert.ok(!r.code_hash.includes(c.replace('-', '')), 'plain code is not stored');
  }
});

test('a recovery code completes sign-in once, rotates the session, and cannot be used again', async () => {
  const { codes } = await enrol('rc_use');
  const s = await login('rc_use');
  assert.equal(s.next, 'mfa');
  assert.equal((await s.get('/api/users')).body.error.code, 'mfa_required');

  // Lower case and spaces are accepted for the same code.
  const typed = codes[0].toLowerCase().replace('-', ' ');
  const ok = await s.post('/api/auth/mfa/recover').send({ code: typed });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.remaining, 9);
  assert.ok(ok.headers['set-cookie']?.some((c) => c.startsWith(`${COOKIE}=`)), 'session token is rotated');
  assert.equal((await s.get('/api/users')).status, 200);

  // The same code is spent; a fresh sign-in cannot reuse it, but another code works.
  const s2 = await login('rc_use');
  const again = await s2.post('/api/auth/mfa/recover').send({ code: codes[0] });
  assert.equal(again.status, 401);
  assert.equal(again.body.error.code, 'mfa_invalid');
  assert.equal((await s2.get('/api/users')).status, 403);
  assert.equal((await s2.post('/api/auth/mfa/recover').send({ code: codes[1] })).body.remaining, 8);

  const { rows: audits } = await pool.query(
    "SELECT outcome, details FROM audit_logs WHERE action = 'auth.mfa_recovery' AND username = 'rc_use' ORDER BY id");
  assert.deepEqual(audits.map((a) => a.outcome), ['success', 'failure', 'success']);
  const { rows: notes } = await pool.query(
    "SELECT n.title FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = 'rc_use' AND n.title LIKE 'A recovery code%'");
  assert.equal(notes.length, 2, 'the user is told each time a code is used');
});

test('wrong, malformed and concurrent recovery codes are rejected', async () => {
  const { codes } = await enrol('rc_bad');
  const s = await login('rc_bad');
  assert.equal((await s.post('/api/auth/mfa/recover').send({ code: 'ZZZZZ-ZZZZZ' })).status, 401);
  assert.equal((await s.post('/api/auth/mfa/recover').send({ code: '123' })).status, 400);
  assert.equal((await s.post('/api/auth/mfa/recover').send({})).status, 400);

  // Two sign-ins racing with the same code: exactly one wins.
  const a = await login('rc_bad');
  const b = await login('rc_bad');
  const results = await Promise.all([a, b].map((x) => x.post('/api/auth/mfa/recover').send({ code: codes[2] })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
});

test('recovery is refused without a password-verified session or without MFA enrolled', async () => {
  const { codes } = await enrol('rc_anon');
  assert.equal((await request(app).post('/api/auth/mfa/recover').send({ code: codes[0] })).status, 401, 'anonymous is refused');
  await createUser({ username: 'rc_nomfa', role: 'representative' });
  const s = await login('rc_nomfa');
  assert.equal((await s.post('/api/auth/mfa/recover').send({ code: codes[0] })).status, 400);
});

test('codes can be counted and regenerated with the password; old codes stop working', async () => {
  const { s, codes } = await enrol('rc_regen');
  assert.equal((await s.get('/api/auth/mfa/recovery-codes')).body.remaining, 10);

  const wrong = await s.post('/api/auth/mfa/recovery-codes').send({ password: 'not-the-password' });
  assert.equal(wrong.status, 400);
  const res = await s.post('/api/auth/mfa/recovery-codes').send({ password: PASSWORD });
  assert.equal(res.status, 200);
  assert.equal(res.body.recoveryCodes.length, 10);
  assert.notDeepEqual(res.body.recoveryCodes, codes);

  const s2 = await login('rc_regen');
  assert.equal((await s2.post('/api/auth/mfa/recover').send({ code: codes[0] })).status, 401, 'old set is gone');
  // A session that has not finished two-step verification cannot see or replace codes.
  assert.equal((await s2.get('/api/auth/mfa/recovery-codes')).status, 403);
  assert.equal((await s2.post('/api/auth/mfa/recovery-codes').send({ password: PASSWORD })).status, 403);
  assert.equal((await s2.post('/api/auth/mfa/recover').send({ code: res.body.recoveryCodes[0] })).status, 200);

  const { rows } = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'auth.mfa_recovery_codes' AND username = 'rc_regen'");
  assert.equal(rows[0].n, 1);
});

test('moving to a new authenticator replaces the codes, and an administrator MFA reset removes them', async () => {
  const { s, codes } = await enrol('rc_reset');
  const setup = await s.post('/api/auth/mfa/setup');
  const step = Math.floor(Date.now() / 30000);
  await pool.query("UPDATE users SET mfa_last_step = $1 - 5 WHERE username = 'rc_reset'", [step]);
  const res = await s.post('/api/auth/mfa/enable').send({ code: authenticator.generate(setup.body.secret) });
  assert.equal(res.status, 200);
  const s2 = await login('rc_reset');
  assert.equal((await s2.post('/api/auth/mfa/recover').send({ code: codes[0] })).status, 401);
  assert.equal((await s2.post('/api/auth/mfa/recover').send({ code: res.body.recoveryCodes[0] })).status, 200);

  await createUser({ username: 'rc_owner', role: 'super_admin' });
  const admin = await login('rc_owner');
  const adminSetup = await admin.post('/api/auth/mfa/setup');
  await admin.post('/api/auth/mfa/enable').send({ code: authenticator.generate(adminSetup.body.secret) });
  const { rows: [{ id }] } = await pool.query("SELECT id FROM users WHERE username = 'rc_reset'");
  assert.equal((await admin.post(`/api/users/${id}/reset-mfa`)).status, 200);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM mfa_recovery_codes WHERE user_id = $1', [id]);
  assert.equal(rows[0].n, 0);
});
