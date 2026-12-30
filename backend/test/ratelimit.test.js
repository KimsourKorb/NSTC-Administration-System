// Rate limits for an office where everyone shares one internet address: colleagues do not block each other,
// while guessing one account's password, guessing across accounts, and flooding the API are still stopped.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

// Small limits for this file only (each test file runs in its own process).
Object.assign(process.env, { LOGIN_RATE_LIMIT: '3', LOGIN_IP_RATE_LIMIT: '8', API_RATE_LIMIT: '6', API_IP_RATE_LIMIT: '1000' });
const { app, request, resetDb, createUser, login, PASSWORD, pool } = await import('./helpers.js');

const OFFICE = '203.0.113.10'; const HOME = '198.51.100.7';
const signIn = (name, password = PASSWORD, from = OFFICE) => request(app).post('/api/auth/login').set('X-Forwarded-For', from).send({ login: name, password });

before(async () => {
  await resetDb();
  for (const u of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta']) await createUser({ username: u, role: 'inspector' });
});
after(() => pool.end());

test('six colleagues behind one address all sign in (more than the per-account limit of 3)', async () => {
  for (const u of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta']) assert.equal((await signIn(u)).status, 200, u);
});

test('wrong passwords for one account are limited, without blocking colleagues', async () => {
  // alpha already signed in once above: two wrong passwords reach the limit of 3 attempts.
  for (let i = 0; i < 2; i++) assert.equal((await signIn('alpha', 'wrong-password')).status, 401);
  const blocked = await signIn('alpha');
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error.message, /this account/);
  assert.equal((await signIn('eta')).status, 200, 'a colleague at the same address is not affected');
  assert.equal((await signIn('alpha', PASSWORD, HOME)).status, 200, 'the same account from another address is not affected');
});

test('guessing across many accounts from one address is stopped', async () => {
  // Failures so far from OFFICE: 2 wrong passwords + 1 blocked attempt. Five more unknown names reach 8.
  for (let i = 0; i < 5; i++) assert.equal((await signIn(`nobody${i}`, 'guess')).status, 401);
  const blocked = await signIn('beta');
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error.message, /failed sign-in attempts from this address/);
  assert.equal((await signIn('beta', PASSWORD, HOME)).status, 200, 'other addresses still sign in');
});

test('API requests are limited per signed-in session, not per address', async () => {
  const a = await login('gamma'); const b = await login('delta'); // both from the same test address
  for (let i = 0; i < 6; i++) assert.equal((await a.get('/api/auth/me')).status, 200);
  const limited = await a.get('/api/auth/me');
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'rate_limited');
  assert.equal((await b.get('/api/auth/me')).status, 200, 'a colleague\'s session has its own allowance');
});
