import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { authenticator } from 'otplib';
import config from '../src/config.js';
import { app, resetDb, createUser, login, pool, request, PASSWORD } from './helpers.js';

before(resetDb);
after(() => pool.end());

test('login succeeds and /auth/me returns the user with permissions', async () => {
  await createUser({ username: 'owner' });
  const s = await login('owner');
  const me = await s.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.username, 'owner');
  assert.deepEqual(me.body.user.permissions, ['*']);
  assert.equal(me.body.next, null);
});

test('wrong password and unknown users get the same generic error', async () => {
  const a = await request(app).post('/api/auth/login').send({ login: 'owner', password: 'nope' });
  const b = await request(app).post('/api/auth/login').send({ login: 'nobody', password: 'nope' });
  assert.equal(a.status, 401); assert.equal(b.status, 401);
  assert.equal(a.body.error.message, b.body.error.message);
});

test('account locks after repeated failures, then rejects even the right password', async () => {
  await createUser({ username: 'victim', role: 'representative' });
  for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').send({ login: 'victim', password: 'wrong' });
  const locked = await request(app).post('/api/auth/login').send({ login: 'victim', password: PASSWORD });
  assert.equal(locked.status, 401);
  const { rows } = await pool.query("SELECT locked_until FROM users WHERE username = 'victim'");
  assert.ok(new Date(rows[0].locked_until) > new Date());
  const logs = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'auth.lockout' AND username = 'victim'");
  assert.equal(logs.rows[0].n, 1);
});

test('inactive accounts cannot sign in', async () => {
  await createUser({ username: 'sleeper', role: 'representative', status: 'inactive' });
  const r = await request(app).post('/api/auth/login').send({ login: 'sleeper', password: PASSWORD });
  assert.equal(r.status, 401);
});

test('state-changing requests require the CSRF token', async () => {
  const s = await login('owner');
  const noToken = await s.agent.post('/api/departments').send({ code: 'NOCSRF', name_km: 'x', name_en: 'x' });
  assert.equal(noToken.status, 403);
  assert.equal(noToken.body.error.code, 'csrf');
  const crossOrigin = await s.post('/api/departments').set('Origin', 'https://evil.example').send({ code: 'EVIL', name_km: 'x', name_en: 'x' });
  assert.equal(crossOrigin.status, 403);
});

test('anonymous requests to protected endpoints get 401', async () => {
  const r = await request(app).get('/api/users');
  assert.equal(r.status, 401);
});

test('logout revokes the session', async () => {
  const s = await login('owner');
  assert.equal((await s.post('/api/auth/logout')).status, 204);
  assert.equal((await s.get('/api/auth/me')).status, 401);
});

test('MFA: enrolment is required for admin roles, codes cannot be replayed', async () => {
  config.mfaEnforced = true;
  try {
    await createUser({ username: 'mfaadmin', role: 'system_admin' });
    const s = await login('mfaadmin');
    assert.equal(s.next, 'mfa_setup');
    assert.equal((await s.get('/api/users')).body.error.code, 'mfa_setup_required');

    const setup = await s.post('/api/auth/mfa/setup');
    assert.equal(setup.status, 200);
    assert.match(setup.body.qrDataUrl, /^data:image\/png;base64,/);
    const bad = await s.post('/api/auth/mfa/enable').send({ code: '000000' });
    assert.equal(bad.status, 401);
    const code = authenticator.generate(setup.body.secret);
    assert.equal((await s.post('/api/auth/mfa/enable').send({ code })).status, 200);
    assert.equal((await s.get('/api/users')).status, 200);

    // A new sign-in needs the code; the code just used is rejected as a replay.
    const s2 = await login('mfaadmin');
    assert.equal(s2.next, 'mfa');
    assert.equal((await s2.post('/api/auth/mfa/verify').send({ code })).status, 401);
    const { rows } = await pool.query("SELECT mfa_secret_enc FROM users WHERE username = 'mfaadmin'");
    assert.ok(rows[0].mfa_secret_enc.startsWith('v1.'), 'secret is stored encrypted');
    await pool.query("UPDATE users SET mfa_last_step = mfa_last_step - 2 WHERE username = 'mfaadmin'");
    const fresh = authenticator.generate(setup.body.secret);
    assert.equal((await s2.post('/api/auth/mfa/verify').send({ code: fresh })).status, 200);
    assert.equal((await s2.get('/api/users')).status, 200);
  } finally { config.mfaEnforced = false; }
});

test('must-change-password blocks the API until the password is changed, and enforces policy and history', async () => {
  await createUser({ username: 'newbie', role: 'representative', mustChange: true });
  const s = await login('newbie');
  assert.equal(s.next, null);
  assert.equal((await s.get('/api/auth/me')).body.next, 'change_password');
  assert.equal((await s.get('/api/dashboard/summary')).body.error.code, 'password_change_required');
  const weak = await s.post('/api/auth/password').send({ currentPassword: PASSWORD, newPassword: 'short' });
  assert.equal(weak.status, 400);
  const reuse = await s.post('/api/auth/password').send({ currentPassword: PASSWORD, newPassword: PASSWORD });
  assert.equal(reuse.status, 400);
  assert.match(reuse.body.error.message, /used recently/);
  const ok = await s.post('/api/auth/password').send({ currentPassword: PASSWORD, newPassword: 'Another-Strong#Pass2' });
  assert.equal(ok.status, 200);
  assert.equal((await s.get('/api/dashboard/summary')).status, 200);
});

test('forgot password answers the same for unknown users and notifies administrators for real ones', async () => {
  const a = await request(app).post('/api/auth/forgot').send({ login: 'ghost' });
  const b = await request(app).post('/api/auth/forgot').send({ login: 'newbie' });
  assert.equal(a.status, 202); assert.equal(b.status, 202);
  assert.equal(a.body.message, b.body.message);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = 'owner' AND n.title = 'Password reset requested'");
  assert.equal(rows[0].n, 1);
});
