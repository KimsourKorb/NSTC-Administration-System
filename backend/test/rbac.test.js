import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, createUser, login, makeDepartment, pool } from './helpers.js';

let owner; let deptA; let deptB;

before(async () => {
  await resetDb();
  await createUser({ username: 'owner' });
  owner = await login('owner');
  deptA = await makeDepartment(owner, 'DA');
  deptB = await makeDepartment(owner, 'DB');
  await createUser({ username: 'sysadmin', role: 'system_admin' });
  // A custom organization-level role that may manage its organization's users (no default role does).
  const repPerms = (await owner.get(`/api/roles/${await roleId('representative')}`)).body.permissions;
  const orgAdmin = await owner.post('/api/roles').send({ key: 'org_admin', name_km: 'អ្នកគ្រប់គ្រងអង្គភាព', name_en: 'Organization administrator',
    scope: 'department', permissions: [...repPerms, 'users.view', 'users.create', 'users.edit'] });
  if (orgAdmin.status !== 201) throw new Error(JSON.stringify(orgAdmin.body));
  await createUser({ username: 'deptadmin', role: 'org_admin', departmentId: deptA });
  await createUser({ username: 'staffa', role: 'representative', departmentId: deptA });
  await createUser({ username: 'staffb', role: 'representative', departmentId: deptB });
  await createUser({ username: 'viewer', role: 'inspector' });
});
after(() => pool.end());

const roleId = async (key) => (await pool.query('SELECT id FROM roles WHERE key = $1', [key])).rows[0].id;
const userId = async (u) => (await pool.query('SELECT id FROM users WHERE username = $1', [u])).rows[0].id;

test('department admins only see users of their own department', async () => {
  const s = await login('deptadmin');
  const res = await s.get('/api/users?pageSize=100');
  assert.equal(res.status, 200);
  assert.ok(res.body.data.every((u) => u.department_id === deptA));
  assert.ok(res.body.data.some((u) => u.username === 'staffa'));
  assert.equal((await s.get(`/api/users/${await userId('staffb')}`)).status, 403);
});

test('department admins cannot create users in other departments or with elevated roles', async () => {
  const s = await login('deptadmin');
  const base = { username: 'newstaff', email: 'newstaff@example.gov.kh', full_name_km: 'ក', full_name_en: 'X', position: 'Officer', role_id: await roleId('representative') };
  assert.equal((await s.post('/api/users').send({ ...base, department_id: deptB })).status, 403);
  assert.equal((await s.post('/api/users').send({ ...base, role_id: await roleId('system_admin') })).status, 403);
  assert.equal((await s.post('/api/users').send({ ...base, role_id: await roleId('super_admin') })).status, 403);
  const ok = await s.post('/api/users').send({ ...base, password: null, phone: null });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.user.department_id, deptA, 'defaults to own department');
  assert.ok(ok.body.temporaryPassword, 'temporary password shown once');
  const split = await s.post('/api/users').send({ username: 'sok.dara', last_name_km: 'សុខ', given_name_km: 'ដារា', last_name_en: 'Sok', given_name_en: 'Dara',
    position: 'Coach assistant', role_id: await roleId('representative'), password: 'Kampuchea#Sport99', password_confirmation: 'Kampuchea#Sport99' });
  assert.equal(split.status, 201, JSON.stringify(split.body));
  assert.equal(split.body.user.full_name_km, 'សុខ ដារា');
  assert.equal(split.body.user.full_name_en, 'Sok Dara');
  assert.equal(split.body.user.email, null, 'e-mail is optional');
  assert.equal(split.body.temporaryPassword, undefined, 'a chosen password is not echoed back');
  const partial = await s.post('/api/users').send({ username: 'half.name', last_name_km: 'សុខ', position: 'x', role_id: await roleId('representative') });
  assert.equal(partial.status, 400);
  assert.ok(partial.body.error.details.fields.given_name_en);
  const mismatch = await s.post('/api/users').send({ ...base, username: 'mismatch', email: null, password: 'Kampuchea#Sport99', password_confirmation: 'Different#Sport99' });
  assert.ok(mismatch.body.error.details.fields.password_confirmation);
  const auto = await s.post('/api/users').send({ last_name_km: 'សុខ', given_name_km: 'ដារា', last_name_en: 'Sok', given_name_en: 'Dara', role_id: await roleId('representative') });
  assert.equal(auto.status, 201, JSON.stringify(auto.body));
  assert.equal(auto.body.user.username, 'sok.dara2', 'sign-in name is generated from the English name, numbered when taken');
  assert.equal(auto.body.user.position, null, 'title/position is optional');
  assert.equal(auto.body.user.department_id, deptA);
  const edited = await s.patch(`/api/users/${split.body.user.id}`).send({ given_name_en: 'Dara Visal' });
  assert.equal(edited.body.full_name_en, 'Sok Dara Visal', 'display name follows name parts on edit');
  const dup = await s.post('/api/users').send({ ...base, email: 'other@example.gov.kh' });
  assert.equal(dup.status, 409);
  assert.ok(dup.body.error.details.fields.username, 'duplicate is reported on the username field');
});

test('Super Administrator accounts are protected from other administrators', async () => {
  const s = await login('sysadmin');
  const ownerId = await userId('owner');
  assert.equal((await s.patch(`/api/users/${ownerId}`).send({ full_name_en: 'Hacked' })).status, 403);
  assert.equal((await s.post(`/api/users/${ownerId}/status`).send({ status: 'inactive' })).status, 403);
  assert.equal((await s.post(`/api/users/${ownerId}/reset-password`)).status, 403);
  assert.equal((await s.del(`/api/users/${ownerId}`)).status, 403);
  assert.equal((await s.patch(`/api/users/${await userId('staffa')}`).send({ role_id: await roleId('super_admin') })).status, 403);
});

test('the protected Super Administrator role cannot be modified, even by a Super Administrator', async () => {
  const id = await roleId('super_admin');
  assert.equal((await owner.put(`/api/roles/${id}/permissions`).send({ permissions: [] })).status, 403);
  assert.equal((await owner.patch(`/api/roles/${id}`).send({ name_en: 'x' })).status, 403);
  assert.equal((await owner.del(`/api/roles/${id}`)).status, 403);
});

test('the last active Super Administrator cannot be removed or demoted', async () => {
  const s2id = await createUser({ username: 'owner2' });
  const s2 = await login('owner2');
  const ownerId = await userId('owner');
  // owner2 may deactivate owner while owner2 remains...
  assert.equal((await s2.post(`/api/users/${ownerId}/status`).send({ status: 'inactive' })).status, 200);
  // ...but nobody can then remove the last one, and users cannot change themselves.
  assert.equal((await s2.post(`/api/users/${s2id}/status`).send({ status: 'inactive' })).status, 403);
  await pool.query("UPDATE users SET status = 'active' WHERE username = 'owner'");
  owner = await login('owner');
  assert.equal((await owner.post(`/api/users/${s2id}/status`).send({ status: 'inactive' })).status, 200);
  const last = await owner.patch(`/api/users/${ownerId}`).send({ role_id: await roleId('system_admin') });
  assert.equal(last.status, 403, 'cannot change own role');
});

test('roles: non-super-admins cannot grant permissions they do not hold', async () => {
  const created = await owner.post('/api/roles').send({ key: 'coach_desk', name_km: 'តុគ្រូបង្វឹក', name_en: 'Coach desk', scope: 'department', permissions: ['coaches.view'] });
  assert.equal(created.status, 201);
  // Give system admins the right to manage roles, then try to escalate.
  const sysRole = await roleId('system_admin');
  const perms = (await owner.get(`/api/roles/${sysRole}`)).body.permissions;
  assert.equal((await owner.put(`/api/roles/${sysRole}/permissions`).send({ permissions: [...perms, 'roles.manage'] })).status, 200);
  const s = await login('sysadmin');
  const esc = await s.put(`/api/roles/${created.body.id}/permissions`).send({ permissions: ['coaches.view', 'settings.manage'] });
  assert.equal(esc.status, 403);
  const fine = await s.put(`/api/roles/${created.body.id}/permissions`).send({ permissions: ['coaches.view', 'coaches.export'] });
  assert.equal(fine.status, 200);
  assert.deepEqual(fine.body.permissions, ['coaches.export', 'coaches.view']);
  const log = await pool.query("SELECT details FROM audit_logs WHERE action = 'role.permissions_change' ORDER BY id DESC LIMIT 1");
  assert.deepEqual(log.rows[0].details.added, ['coaches.export']);
});

test('roles in use cannot be deleted; unused custom roles can', async () => {
  const r = await owner.post('/api/roles').send({ key: 'temp_role', name_km: 'បណ្ដោះអាសន្ន', name_en: 'Temp', scope: 'system', permissions: [] });
  await createUser({ username: 'tempuser', role: 'temp_role' });
  assert.equal((await owner.del(`/api/roles/${r.body.id}`)).status, 409);
  await pool.query("DELETE FROM users WHERE username = 'tempuser'");
  assert.equal((await owner.del(`/api/roles/${r.body.id}`)).status, 204);
  assert.equal((await owner.del(`/api/roles/${await roleId('inspector')}`)).status, 403, 'built-in roles stay');
});

test('report viewers can read reports but not users; denials are audited', async () => {
  const s = await login('viewer');
  assert.equal((await s.get('/api/reports')).status, 200);
  assert.equal((await s.get('/api/users')).status, 403);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'access.denied' AND username = 'viewer'");
  assert.ok(rows[0].n >= 1);
});

test('permission matrix lists all modules and actions', async () => {
  const res = await owner.get('/api/permissions');
  assert.equal(res.status, 200);
  assert.ok(res.body.modules.includes('users'));
  assert.ok(res.body.permissions.some((p) => p.code === 'users.approve'));
});

test('default roles are exactly Super Administrator, System Administrator, Representative, Inspector and Check-in staff', async () => {
  const { rows } = await pool.query('SELECT key FROM roles WHERE is_system ORDER BY id');
  assert.deepEqual(rows.map((r) => r.key), ['super_admin', 'system_admin', 'representative', 'inspector', 'checkin_staff']);
  const opts = (await (await login('sysadmin')).get('/api/roles/options')).body.map((r) => r.key);
  assert.ok(!opts.includes('super_admin'), 'other administrators are never offered the Super Administrator role');
});

test('a System Administrator can create users without an organization, but Representatives need one', async () => {
  const s = await login('sysadmin');
  const names = { last_name_km: 'ចាន់', given_name_km: 'ធីតា', last_name_en: 'Chan', given_name_en: 'Thida' };
  const insp = await s.post('/api/users').send({ ...names, role_id: await roleId('inspector') });
  assert.equal(insp.status, 201, JSON.stringify(insp.body));
  assert.equal(insp.body.user.username, 'chan.thida');
  const rep = await s.post('/api/users').send({ ...names, role_id: await roleId('representative') });
  assert.equal(rep.status, 400);
  assert.ok(rep.body.error.details.fields.department_id);
  const rep2 = await s.post('/api/users').send({ ...names, role_id: await roleId('representative'), department_id: deptB });
  assert.equal(rep2.status, 201);
  assert.equal(rep2.body.user.username, 'chan.thida2');
});
