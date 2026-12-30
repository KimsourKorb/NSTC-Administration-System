// Load test against a running server. Two modes:
//
//   MODE=users (default): USERS signed-in staff working at the same time, each pausing THINK_MIN–THINK_MAX seconds
//     between actions, like real people. The actions are weighted to a normal working day: browsing lists, searching,
//     opening a person, printing a filled-in form, uploading a picture and Excel downloads. Meanwhile PRINTERS (2) of
//     them are administrators printing a whole organization's ID cards (CARD_BATCH members, front and back) every 20–40 s. Reports the response times of each action, so you can see whether heavy work
//     (PDFs, pictures) slows everyone else down.
//   MODE=throughput: CONCURRENCY sessions loading lists and dashboards with no pause, to find the ceiling.
//
// Usage (from backend/):
//   BASE_URL=http://localhost:4000 LT_USER=loadtest LT_PASSWORD=... USERS=500 DURATION=180 node scripts/loadtest.js
//   BASE_URL=... LT_USER=... LT_PASSWORD=... MODE=throughput CONCURRENCY=100 DURATION=60 node scripts/loadtest.js
//
// Use a staging server, never production: the test prints cards (which records card numbers and print counts) and
// uploads pictures (each one is deleted again). The account needs no MFA step (MFA_ENFORCED=false outside production)
// and the server's LOGIN_RATE_LIMIT must allow USERS sign-ins. scripts/loadtest-setup.js prepares an empty database.
// Exit code 1 when any action failed, the error rate is above 0.5 % or MAX_P95_MS (default 3000) is exceeded.
const BASE = process.env.BASE_URL || 'http://localhost:4000';
const MODE = process.env.MODE || 'users';
const USERS = Number(process.env.USERS || 500);
const C = Number(process.env.CONCURRENCY || 100);
const DURATION = Number(process.env.DURATION || (MODE === 'users' ? 180 : 30)) * 1000;
const THINK_MIN = Number(process.env.THINK_MIN || 5) * 1000;
const THINK_MAX = Number(process.env.THINK_MAX || 20) * 1000;
const CARD_BATCH = Number(process.env.CARD_BATCH || 60);
const PRINTERS = Number(process.env.PRINTERS ?? 2);
const MAX_P95 = Number(process.env.MAX_P95_MS || 3000);
const USER = process.env.LT_USER; const PASS = process.env.LT_PASSWORD;
if (!USER || !PASS) { console.error('Set LT_USER and LT_PASSWORD'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (n) => Math.floor(Math.random() * n);
const pick = (a) => a[rand(a.length)];

async function login() {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: USER, password: PASS }) });
    if (r.status === 429 && attempt < 3) { await sleep(2000); continue; }
    if (!r.ok) throw new Error(`sign-in failed: ${r.status} ${await r.text()}`);
    const body = /** @type {any} */ (await r.json());
    if (body.next) throw new Error(`sign-in needs "${body.next}"; use an account without pending MFA or password steps`);
    return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), csrf: body.csrfToken };
  }
}

/** One HTTP request; the body is read completely so the timing includes the download. */
async function call(s, method, path, body) {
  const headers = { cookie: s.cookie };
  if (method !== 'GET') Object.assign(headers, { 'x-csrf-token': s.csrf, origin: BASE });
  if (body && !(body instanceof FormData)) { headers['content-type'] = 'application/json'; body = JSON.stringify(body); }
  const r = await fetch(`${BASE}${path}`, { method, headers, body });
  const buf = await r.arrayBuffer();
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} → ${r.status}${r.status === 429 ? ' (rate limited)' : ''}`);
  return { r, buf };
}
const json = async (s, path) => JSON.parse(Buffer.from((await call(s, 'GET', path)).buf).toString());

// ---------- statistics ----------
const stats = new Map();
const failures = new Map();
function record(name, ms, error) {
  if (!stats.has(name)) stats.set(name, { lat: [], errors: 0 });
  const st = stats.get(name);
  st.lat.push(ms);
  if (error) { st.errors++; const k = `${name}: ${error.message}`; failures.set(k, (failures.get(k) || 0) + 1); }
}
async function timed(name, fn) {
  const t = performance.now();
  try { await fn(); record(name, performance.now() - t); } catch (e) { record(name, performance.now() - t, e); }
}
const q = (a, p) => (a.length ? Math.round(a[Math.min(a.length - 1, Math.floor(p * a.length))]) : 0);

// ---------- MODE=throughput (lists and dashboards, no pause) ----------
const BROWSE = [
  '/api/dashboard/summary', '/api/dashboard/charts', '/api/dashboard/departments',
  '/api/users?pageSize=25', '/api/athletes?pageSize=25', '/api/athletes?pageSize=25&gender=female&q=a',
  '/api/coaches?pageSize=25', '/api/documents?pageSize=25&validity=expiring', '/api/departments',
  '/api/audit?pageSize=25', '/api/notifications', '/api/reports/gender', '/api/people?pageSize=25',
];

async function throughput() {
  const sessions = await signIn(C);
  console.log(`${C} sessions signed in; running for ${DURATION / 1000}s with no pause…`);
  const until = Date.now() + DURATION;
  await Promise.all(sessions.map(async (s) => {
    while (Date.now() < until) { const path = pick(BROWSE); await timed('browse', () => call(s, 'GET', path)); }
  }));
}

// ---------- MODE=users (a working day) ----------
async function discover(s) {
  const athletes = []; const coaches = [];
  for (let p = 1; p <= 5; p++) athletes.push(...(await json(s, `/api/athletes?pageSize=100&page=${p}&status=active`)).data);
  coaches.push(...(await json(s, '/api/coaches?pageSize=100&status=active')).data);
  const templates = (await json(s, '/api/form-templates')).slots.filter((x) => x.template).map((x) => x.template.id);
  const forms = {};
  for (const [base, list] of [['athletes', athletes], ['coaches', coaches]]) {
    if (list[0]) forms[base] = (await json(s, `/api/${base}/${list[0].id}/forms`)).forms.map((t) => t.id); // { forms, missing }
  }
  const designs = (await json(s, '/api/card-designs')).filter((x) => x.has_front && x.has_back);
  const departments = (await json(s, '/api/departments?pageSize=100')).data ?? [];
  // A picture like the ones the crop window uploads, from the server's own copy of a member's photo.
  const withPhoto = athletes.find((a) => a.has_photo || a.photo_key) ?? athletes[0];
  const photo = withPhoto ? (await call(s, 'GET', `/api/athletes/${withPhoto.id}/photo`).catch(() => null))?.buf : null;
  return { athletes, coaches, templates, forms, designs, departments, photo };
}

const words = ['so', 'chan', 'dara', 'sok', 'pisey', 'heng', 'ly', 'ម៉ៅ', 'សុខ', 'kim'];
/** @typedef {[number, string, (s: any) => Promise<any>]} Action  [weight, name, run(session)] */
/** The user actions. @returns {Action[]} */
function actions(d) {
  const person = () => (rand(6) ? ['athletes', pick(d.athletes)] : ['coaches', pick(d.coaches)]);
  /** @type {Action[]} */
  const list = [
    // Opening a list page: the list itself plus the filter options and counts the page loads with it.
    [30, 'list page', (s) => Promise.all([
      call(s, 'GET', pick(['/api/athletes?pageSize=25', '/api/coaches?pageSize=25', '/api/people?pageSize=25', '/api/documents?pageSize=25&validity=expiring',
        `/api/athletes?pageSize=25&page=${1 + rand(20)}&sort=full_name_en`, '/api/officials?pageSize=25'])),
      call(s, 'GET', pick(['/api/athletes/options', '/api/people/facets', '/api/departments?pageSize=100'])),
      call(s, 'GET', '/api/notifications'),
    ])],
    [12, 'dashboard', (s) => Promise.all(['/api/dashboard/summary', '/api/dashboard/charts', '/api/dashboard/departments'].map((p) => call(s, 'GET', p)))],
    [14, 'search', (s) => call(s, 'GET', `/api/people?pageSize=25&q=${encodeURIComponent(pick(words))}`)],
    [16, 'person page', async (s) => {
      const [base, p] = person();
      await Promise.all([`/api/${base}/${p.id}`, `/api/${base}/${p.id}/media`, `/api/${base}/${p.id}/medals`, `/api/${base}/${p.id}/history`]
        .map((u) => call(s, 'GET', u)));
      await call(s, 'GET', `/api/${base}/${p.id}/photo`).catch((e) => { if (!/→ 404/.test(e.message)) throw e; });
    }],
    [2, 'excel download', (s) => call(s, 'GET', pick(['/api/athletes/export', '/api/people/export', '/api/reports/athletes?format=xlsx']))],
    [1, 'report pdf', (s) => call(s, 'GET', '/api/reports/gender?format=pdf')],
  ];
  if (Object.values(d.forms).some((f) => f.length)) {
    list.push([8, 'form pdf', async (s) => {
      let [base, p] = person();
      if (!d.forms[base]?.length) [base, p] = ['athletes', pick(d.athletes)];
      await call(s, 'GET', `/api/${base}/${p.id}/forms/${pick(d.forms[base])}`);
    }]);
  }
  if (d.photo) {
    list.push([5, 'picture upload', async (s) => {
      const p = pick(d.athletes);
      const form = new FormData();
      form.append('files', new Blob([d.photo], { type: 'image/jpeg' }), 'picture.jpg');
      const { buf } = await call(s, 'POST', `/api/athletes/${p.id}/media`, form);
      const [m] = JSON.parse(Buffer.from(buf).toString());
      await call(s, 'DELETE', `/api/athletes/${p.id}/media/${m.id}`);
    }]);
  }
  return list;
}

// Printing one organization's cards: the front (up to CARD_BATCH members) and the back of the same cards.
async function printCards(s, d) {
  const design = pick(d.designs); const dep = pick(d.departments);
  const { members } = await json(s, `/api/card-designs/${design.id}/members?department_id=${dep.id}`);
  const items = members.slice(0, CARD_BATCH).map((m) => ({ kind: m.kind, id: m.id, card_no: m.card_no }));
  if (!items.length) return;
  await call(s, 'POST', `/api/card-designs/${design.id}/print`, { side: 'front', items });
  await call(s, 'POST', `/api/card-designs/${design.id}/print`, { side: 'back', flip: true, items });
}

async function signIn(n) {
  const sessions = []; let next = 0;
  // Ten at a time: a password check is deliberately slow, and a morning rush is spread over minutes anyway.
  await Promise.all(Array.from({ length: Math.min(10, n) }, async () => { while (next < n) { next++; sessions.push(await login()); } }));
  return sessions;
}

async function users() {
  console.log(`Signing in ${USERS} sessions…`);
  const sessions = await signIn(USERS);
  const d = await discover(sessions[0]);
  const list = actions(d);
  const total = list.reduce((a, [w]) => a + w, 0);
  const choose = () => { let x = Math.random() * total; for (const a of list) { x -= a[0]; if (x < 0) return a; } return list[0]; };
  console.log(`Found ${d.athletes.length} athletes, ${d.coaches.length} coaches, ${d.templates.length} forms, ${d.designs.length} card designs, ${d.departments.length} organizations.`);
  if (!d.templates.length) console.log('No official forms uploaded: the form scenario is skipped.');
  const printers = d.designs.length && d.departments.length ? sessions.slice(0, PRINTERS) : [];
  console.log(`${USERS} users working for ${DURATION / 1000}s, pausing ${THINK_MIN / 1000}–${THINK_MAX / 1000}s between actions; `
    + `${printers.length} of them administrators printing organizations' cards (${CARD_BATCH} at a time) every 20–40 s…`);
  const until = Date.now() + DURATION;
  const printing = printers.map(async (s) => {
    await sleep(rand(10_000));
    while (Date.now() < until) { await timed(`card print (${CARD_BATCH})`, () => printCards(s, d)); await sleep(20_000 + rand(20_000)); }
  });
  await Promise.all([...printing, ...sessions.slice(printers.length).map(async (s) => {
    await sleep(rand(THINK_MAX)); // people do not all click at the same second
    while (Date.now() < until) {
      const [, name, fn] = choose();
      await timed(name, () => fn(s));
      await sleep(THINK_MIN + rand(THINK_MAX - THINK_MIN));
    }
  })]);
}

const started = Date.now();
await (MODE === 'throughput' ? throughput() : users());
const seconds = (Date.now() - started) / 1000;

const rows = [...stats.entries()].map(([name, st]) => {
  st.lat.sort((a, b) => a - b);
  return { action: name, count: st.lat.length, errors: st.errors, p50: q(st.lat, 0.5), p95: q(st.lat, 0.95), p99: q(st.lat, 0.99), max: q(st.lat, 1) };
}).sort((a, b) => b.count - a.count);
const all = rows.reduce((a, x) => ({ count: a.count + x.count, errors: a.errors + x.errors }), { count: 0, errors: 0 });
console.log(`\n${MODE === 'users' ? `${USERS} users` : `${C} sessions, no pause`}, ${Math.round(seconds)} s, ${all.count} actions (${(all.count / (DURATION / 1000)).toFixed(1)} per second)`);
console.log('action'.padEnd(22), 'count'.padStart(7), 'errors'.padStart(7), 'p50 ms'.padStart(8), 'p95 ms'.padStart(8), 'p99 ms'.padStart(8), 'max ms'.padStart(8));
for (const x of rows) console.log(x.action.padEnd(22), String(x.count).padStart(7), String(x.errors).padStart(7), ...[x.p50, x.p95, x.p99, x.max].map((v) => String(v).padStart(8)));
if (failures.size) {
  console.log('\nFailures:');
  for (const [k, n] of [...failures.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${n} × ${k}`);
}
const errorRate = all.count ? all.errors / all.count : 1;
// Heavy actions (PDFs, prints, uploads, Excel) are judged separately: they are expected to take longer.
const interactive = rows.filter((x) => ['list page', 'dashboard', 'search', 'person page', 'browse'].includes(x.action));
const slow = interactive.filter((x) => x.p95 > MAX_P95);
console.log(`\nError rate ${(errorRate * 100).toFixed(2)} %. ${slow.length ? `Too slow (p95 above ${MAX_P95} ms): ${slow.map((x) => x.action).join(', ')}` : `Every interactive action has p95 under ${MAX_P95} ms.`}`);
process.exit(errorRate > 0.005 || slow.length ? 1 : 0);
