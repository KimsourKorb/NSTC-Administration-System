import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ShieldCheck, Plus, Lock, Pencil, Trash2, Save, ArrowLeft, Grid3x3, UserPlus, Check } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, ACTION, MODULE } from '../lib/i18n.jsx';
import { useFetch, useList, useOptions, invalidateOptions } from '../lib/hooks.js';
import { DataTable, PageHeader, Panel, Pill, Loading, ErrorState, useFeedback, Tabs, Spinner } from '../components/ui.jsx';
import { FormDialog } from '../components/forms.jsx';

function roleFields(L, editingSystem) {
  return [
    { name: 'name_km', label: L('ឈ្មោះ (ខ្មែរ)', 'Name (Khmer)'), required: true },
    { name: 'name_en', label: L('ឈ្មោះ (អង់គ្លេស)', 'Name (English)'), required: true },
    ...(editingSystem ? [] : [{ name: 'key', label: L('កូដ', 'Key'), required: true, hint: L('អក្សរតូច លេខ និង _', 'Lowercase letters, digits and underscores, e.g. regional_officer') }]),
    { name: 'scope', label: L('វិសាលភាព', 'Scope'), type: 'select', required: true, options: [
      { value: 'department', label: L('អង្គភាពរបស់ខ្លួនប៉ុណ្ណោះ', 'Own department only') }, { value: 'system', label: L('ទូទាំងប្រព័ន្ធ', 'System-wide') }] },
    { name: 'requires_mfa', label: L('តម្រូវឱ្យមានការផ្ទៀងផ្ទាត់ពីរជំហាន', 'Require two-step verification'), type: 'checkbox' },
    { name: 'description', label: L('ការពិពណ៌នា', 'Description'), type: 'textarea', span: 2 },
  ];
}

export default function Roles() {
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const roles = useFetch('/roles');
  const [tab, setTab] = useState('roles');
  const [creating, setCreating] = useState(false);
  const create = async (v) => {
    const r = await api.post('/roles', { ...v, permissions: [] });
    invalidateOptions('/roles/options');
    fb.success(L('បានបង្កើតតួនាទី', 'Role created'), L('ឥឡូវជ្រើសសិទ្ធិសម្រាប់វា។', 'Now choose its permissions.'));
    nav(`/roles/${r.id}`);
  };
  const cols = [
    { key: 'name', header: L('តួនាទី', 'Role'), render: (r) => <Link to={`/settings/roles/${r.id}`}>{nm(r)}</Link> },
    { key: 'key', header: L('កូដ', 'Key'), render: (r) => <code>{r.key}</code> },
    { key: 'scope', header: L('វិសាលភាព', 'Scope'), render: (r) => (r.scope === 'system' ? L('ទូទាំងប្រព័ន្ធ', 'System-wide') : L('អង្គភាព', 'Department')) },
    { key: 'permissions', header: L('សិទ្ធិ', 'Permissions'), num: true, render: (r) => r.permissions.length },
    { key: 'user_count', header: L('អ្នកប្រើ', 'Users'), num: true, render: (r) => <Link to={`/users?role_id=${r.id}`}>{r.user_count}</Link> },
    { key: 'flags', header: '', render: (r) => <span className="row-actions">
      {r.is_protected && <Pill kind="danger"><Lock size={12} />{L('ការពារ', 'Protected')}</Pill>}
      {r.is_system && !r.is_protected && <Pill>{L('ដើម', 'Built-in')}</Pill>}
      {r.requires_mfa && <Pill kind="info">MFA</Pill>}</span> },
  ];
  return (
    <>
      <PageHeader title={L('តួនាទី និងសិទ្ធិ', 'Roles & permissions')} icon={ShieldCheck}
        actions={can('roles.create') && can('roles.manage') && <button className="nstc-btn nstc-btn--primary" onClick={() => setCreating(true)}><Plus />{L('បង្កើតតួនាទី', 'Create role')}</button>} />
      <Panel bodyClass="">
        <Tabs value={tab} onChange={setTab} tabs={[{ key: 'roles', label: L('តួនាទី', 'Roles'), icon: ShieldCheck }, { key: 'matrix', label: L('តារាងសិទ្ធិ', 'Permission matrix'), icon: Grid3x3 }]} />
        {roles.error ? <ErrorState error={roles.error} onRetry={roles.reload} /> : tab === 'roles'
          ? <DataTable rows={roles.data || []} loading={roles.loading} columns={cols} />
          : <Matrix roles={roles.data} />}
      </Panel>
      {creating && <FormDialog title={L('តួនាទីថ្មី', 'New role')} fields={roleFields(L, false)} initial={{ scope: 'department' }} onSubmit={create} onClose={() => setCreating(false)} />}
    </>
  );
}

function Matrix({ roles }) {
  const { L, nm } = useI18n();
  const catalog = useFetch('/permissions');
  if (!roles || catalog.loading) return <Loading />;
  if (catalog.error) return <ErrorState error={catalog.error} />;
  const perms = catalog.data.permissions;
  return (
    <div className="nstc-tablewrap matrix">
      <table className="nstc-table">
        <thead><tr><th scope="col">{L('សិទ្ធិ', 'Permission')}</th>{roles.map((r) => <th key={r.id} scope="col" className="matrix__role"><Link to={`/settings/roles/${r.id}`}>{nm(r)}</Link></th>)}</tr></thead>
        <tbody>
          {perms.map((p) => (
            <tr key={p.code}>
              <th scope="row" style={{ fontWeight: 400, background: 'none' }}>{L(...(MODULE[p.module] || [p.module, p.module]))} · {L(...ACTION[p.action])}</th>
              {roles.map((r) => <td key={r.id} className="matrix__cell">{r.permissions.includes(p.code) ? <Check size={16} aria-label={L('មាន', 'Granted')} className="ok" /> : <span className="sr-only">{L('គ្មាន', 'Not granted')}</span>}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RoleDetail() {
  const { id } = useParams();
  const { L, nm } = useI18n();
  const { can, user } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const role = useFetch(`/roles/${id}`);
  const catalog = useFetch('/permissions');
  const members = useList('/users', { role_id: id, pageSize: 10 });
  const [selected, setSelected] = useState(new Set());
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  useEffect(() => { if (role.data) { setSelected(new Set(role.data.permissions)); setDirty(false); } }, [role.data]);
  const byModule = useMemo(() => {
    const m = {};
    for (const p of catalog.data?.permissions || []) (m[p.module] ||= []).push(p);
    return m;
  }, [catalog.data]);

  if ((role.loading && !role.data) || catalog.loading) return <Loading />;
  if (role.error) return <ErrorState error={role.error} onRetry={role.reload} />;
  const r = role.data;
  const locked = r.is_protected || (!user.isSuperAdmin && user.role.id === r.id);
  const editable = can('roles.manage') && !locked;
  const holds = (code) => user.isSuperAdmin || user.permissions.includes(code);
  const toggle = (code) => { const s = new Set(selected); if (s.has(code)) s.delete(code); else s.add(code); setSelected(s); setDirty(true); };
  const toggleRow = (mod, on) => { const s = new Set(selected); for (const p of byModule[mod]) if (holds(p.code)) { if (on) s.add(p.code); else s.delete(p.code); } setSelected(s); setDirty(true); };

  const save = async () => {
    setSaving(true);
    try { await api.put(`/roles/${id}/permissions`, { permissions: [...selected] }); fb.success(L('បានរក្សាទុកសិទ្ធិ', 'Permissions saved'), L('អ្នកប្រើនឹងទទួលបានសិទ្ធិថ្មីនៅពេលស្នើបន្ទាប់។', 'Users get the new permissions on their next request.')); role.reload(); }
    catch (err) { fb.error(err); } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!(await fb.confirm({ title: L('លុបតួនាទីនេះ?', 'Delete this role?'), body: L('តួនាទីដែលគ្មានអ្នកប្រើប៉ុណ្ណោះអាចលុបបាន។', 'Only roles with no users can be deleted. This cannot be undone.'), confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/roles/${id}`); invalidateOptions('/roles/options'); fb.success(L('បានលុបតួនាទី', 'Role deleted')); nav('/settings/roles'); } catch (err) { fb.error(err); }
  };
  const saveInfo = async (v) => { await api.patch(`/roles/${id}`, v); invalidateOptions('/roles/options'); fb.success(L('បានរក្សាទុក', 'Changes saved')); setEditing(false); role.reload(); };

  return (
    <>
      <PageHeader title={nm(r)} icon={ShieldCheck} crumbs={<Link to="/settings/roles"><ArrowLeft size={14} /> {L('តួនាទី និងសិទ្ធិ', 'Roles & permissions')}</Link>}
        actions={<>
          {can('roles.delete') && !r.is_system && !locked && <button className="nstc-btn nstc-btn--danger" onClick={remove}><Trash2 />{L('លុប', 'Delete')}</button>}
          {can('roles.edit') && !locked && <button className="nstc-btn" onClick={() => setEditing(true)}><Pencil />{L('កែព័ត៌មាន', 'Edit details')}</button>}
          {editable && <button className="nstc-btn nstc-btn--primary" onClick={save} disabled={!dirty || saving} aria-busy={saving}>{saving ? <Spinner /> : <Save />}{L('រក្សាទុកសិទ្ធិ', 'Save permissions')}</button>}
        </>} />
      {r.is_protected && <div className="notice"><Lock size={16} />{L('តួនាទីអ្នកគ្រប់គ្រងជាន់ខ្ពស់ត្រូវបានការពារ ហើយតែងតែមានសិទ្ធិពេញលេញ។', 'The Super Administrator role is protected and always holds every permission.')}</div>}
      {r.description && <p className="lead">{r.description}</p>}
      <Panel title={L('សិទ្ធិ', 'Permissions')} icon={Grid3x3} bodyClass="">
        <div className="nstc-tablewrap">
          <table className="nstc-table perm-grid">
            <thead><tr><th scope="col">{L('ម៉ូឌុល', 'Module')}</th>{catalog.data.actions.map((a) => <th key={a} scope="col" className="perm-grid__c">{L(...ACTION[a])}</th>)}{editable && <th />}</tr></thead>
            <tbody>
              {Object.entries(byModule).map(([mod, perms]) => (
                <tr key={mod}>
                  <th scope="row" style={{ background: 'none' }}>{L(...(MODULE[mod] || [mod, mod]))}</th>
                  {catalog.data.actions.map((a) => {
                    const p = perms.find((x) => x.action === a);
                    if (!p) return <td key={a} className="perm-grid__c" aria-hidden="true">·</td>;
                    const disabled = !editable || !holds(p.code);
                    return (
                      <td key={a} className="perm-grid__c">
                        <input type="checkbox" checked={selected.has(p.code)} disabled={disabled} onChange={() => toggle(p.code)}
                          aria-label={`${L(...(MODULE[mod] || [mod, mod]))} ${L(...ACTION[a])}`} title={!holds(p.code) ? L('អ្នកមិនមានសិទ្ធិនេះទេ', 'You do not hold this permission') : p.code} />
                      </td>
                    );
                  })}
                  {editable && <td><button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => toggleRow(mod, !perms.every((p) => selected.has(p.code)))}>{perms.every((p) => selected.has(p.code)) ? L('ដកទាំងអស់', 'None') : L('ទាំងអស់', 'All')}</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title={L(`អ្នកប្រើក្នុងតួនាទីនេះ (${members.total})`, `Users with this role (${members.total})`)} className="mt" bodyClass=""
        actions={can('users.edit') && !r.is_protected && <button className="nstc-btn nstc-btn--sm" onClick={() => setAssigning(true)}><UserPlus />{L('កំណត់អ្នកប្រើ', 'Assign users')}</button>}>
        <DataTable list={members} columns={[
          { key: 'name', header: L('ឈ្មោះ', 'Name'), render: (u) => <Link to={`/users/${u.id}`}>{nm(u, 'full_name')}</Link> },
          { key: 'username', header: L('ឈ្មោះអ្នកប្រើ', 'Username') },
          { key: 'department', header: L('អង្គភាព', 'Department'), render: (u) => nm(u, 'department_name') || '—' },
          { key: 'status', header: L('ស្ថានភាព', 'Status'), render: (u) => <Pill status={u.status} /> },
        ]} emptyTitle={L('គ្មានអ្នកប្រើក្នុងតួនាទីនេះទេ', 'No users have this role')} />
      </Panel>
      {editing && <FormDialog title={L('កែប្រែតួនាទី', 'Edit role')} fields={roleFields(L, r.is_system)} initial={r} onSubmit={saveInfo} onClose={() => setEditing(false)} />}
      {assigning && <AssignUsers role={r} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); members.reload(); role.reload(); }} />}
    </>
  );
}

function AssignUsers({ role, onClose, onDone }) {
  const { L, nm } = useI18n();
  const fb = useFeedback();
  const users = useOptions('/users/options');
  const submit = async ({ user_ids }) => {
    const results = await Promise.allSettled(user_ids.map((uid) => api.patch(`/users/${uid}`, { role_id: role.id })));
    const failed = results.filter((x) => x.status === 'rejected');
    if (failed.length) fb.error(failed[0].reason, L(`${failed.length} អ្នកប្រើមិនអាចផ្លាស់ប្ដូរបាន`, `${failed.length} user(s) could not be changed`));
    if (failed.length < user_ids.length) fb.success(L('បានកំណត់តួនាទី', 'Role assigned'), L(`${user_ids.length - failed.length} អ្នកប្រើ`, `${user_ids.length - failed.length} user(s)`));
    onDone();
  };
  return (
    <FormDialog title={L(`កំណត់អ្នកប្រើទៅ ${nm(role)}`, `Assign users to ${nm(role)}`)} onSubmit={submit} onClose={onClose} submitLabel={L('កំណត់', 'Assign')}
      intro={<p>{L('តួនាទីបច្ចុប្បន្នរបស់អ្នកប្រើដែលបានជ្រើសនឹងត្រូវជំនួស ហើយវគ្គរបស់ពួកគេនឹងត្រូវបិទ។', 'The selected users’ current role is replaced and their sessions are signed out.')}</p>}
      fields={[{ name: 'user_ids', label: L('អ្នកប្រើ', 'Users'), type: 'multi', required: true, span: 2, options: users.map((u) => ({ value: u.id, label: `${nm(u, 'full_name')} (${u.username})` })) }]} />
  );
}
