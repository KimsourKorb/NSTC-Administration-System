import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  UserRound, Plus, Upload, Pencil, KeyRound, ShieldOff, Trash2, UserCheck, UserX, Ban, Unlock, Camera, Copy, Download, ArrowLeft, History,
} from 'lucide-react';
import { api, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, GENDER, STATUS, MODULE } from '../lib/i18n.jsx';
import { useList, useFetch, useOptions } from '../lib/hooks.js';
import { fmtDateTime } from '../lib/format.js';
import { DataTable, PageHeader, Panel, Pill, ExportButtons, FilterSelect, Avatar, Modal, useFeedback, Loading, ErrorState, Spinner } from '../components/ui.jsx';

/** Shows a one-time temporary password with a copy button. */
/**
 * Sign-in details to hand to a user: always the sign-in name, plus a one-time temporary password when one was generated.
 * `created` switches the wording to the new-account case.
 */
export function TempPasswordDialog({ password, username, email, created = false, onClose }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); fb.success(L('បានចម្លង', 'Copied')); } catch { /* clipboard blocked */ } };
  return (
    <Modal title={created ? L('បានបង្កើតគណនី', 'Account created') : L('ពាក្យសម្ងាត់បណ្ដោះអាសន្ន', 'Temporary password')} onClose={onClose}
      footer={<button className="nstc-btn nstc-btn--primary" onClick={onClose}>{L('ខ្ញុំបានកត់ត្រាទុកហើយ', 'I have recorded it')}</button>}>
      <p>{password
        ? L('ផ្ដល់ព័ត៌មានចូលនេះទៅអ្នកប្រើតាមមធ្យោបាយសុវត្ថិភាព។ ពាក្យសម្ងាត់នឹងមិនបង្ហាញម្ដងទៀតទេ ហើយត្រូវប្ដូរនៅពេលចូលលើកដំបូង។',
          'Give these sign-in details to the user through a secure channel. The password will not be shown again and must be changed at first sign-in.')
        : L('អ្នកប្រើចូលដោយប្រើឈ្មោះនេះ និងពាក្យសម្ងាត់ដែលអ្នកបានកំណត់។', 'The user signs in with this name and the password you set.')}</p>
      <div className="nstc-label">{L('ឈ្មោះចូល', 'Sign-in name')}{email ? L(` (ឬ ${email})`, ` (or ${email})`) : ''}</div>
      <div className="secret-box"><code>{username}</code><button className="nstc-btn nstc-btn--sm" onClick={() => copy(username)}><Copy />{L('ចម្លង', 'Copy')}</button></div>
      {password && (
        <>
          <div className="nstc-label" style={{ marginTop: 12 }}>{L('ពាក្យសម្ងាត់បណ្ដោះអាសន្ន', 'Temporary password')}</div>
          <div className="secret-box"><code>{password}</code><button className="nstc-btn nstc-btn--sm" onClick={() => copy(password)}><Copy />{L('ចម្លង', 'Copy')}</button></div>
        </>
      )}
    </Modal>
  );
}

export default function Users() {
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const list = useList('/users', { status: sp.get('status') || undefined, role_id: sp.get('role_id') || undefined, department_id: sp.get('department_id') || undefined, sort: 'name' });
  const roles = useOptions('/roles/options');
  const departments = useOptions('/departments/options');
  const [importing, setImporting] = useState(false);

  const cols = [
    { key: 'name', header: L('ឈ្មោះ', 'Name'), sort: 'name', render: (u) => (
      <Link to={`/users/${u.id}`} className="cell-person">
        <Avatar size={32} name={u.full_name_en} src={u.has_photo ? api.photo(`/users/${u.id}/photo`) : null} />
        <span><span className="cell-person__name">{nm(u, 'full_name')}</span><span className="cell-person__sub">{u.username}</span></span>
      </Link>) },
    { key: 'email', header: L('អ៊ីមែល', 'E-mail'), sort: 'email' },
    { key: 'department', header: L('អង្គភាព', 'Department'), sort: 'department', render: (u) => nm(u, 'department_name') || '—' },
    { key: 'role', header: L('តួនាទី', 'Role'), sort: 'role', render: (u) => nm(u, 'role_name') },
    { key: 'status', header: L('ស្ថានភាព', 'Status'), sort: 'status', render: (u) => <Pill status={u.status} /> },
    { key: 'last_login_at', header: L('ចូលចុងក្រោយ', 'Last login'), sort: 'last_login_at', render: (u) => fmtDateTime(u.last_login_at) },
  ];

  return (
    <>
      <PageHeader title={L('អ្នកប្រើប្រាស់', 'Users')} icon={UserRound} crumbs={L('គ្រប់គ្រងអ្នកប្រើប្រាស់', 'User management')}
        actions={<>
          <ExportButtons url="/users/export" params={list.params} can={can('users.export')} />
          {can('users.create') && <button className="nstc-btn" onClick={() => setImporting(true)}><Upload />{L('នាំចូល Excel', 'Import Excel')}</button>}
          {can('users.create') && <button className="nstc-btn nstc-btn--primary" onClick={() => nav('/users/new')}><Plus />{L('អ្នកប្រើថ្មី', 'New User')}</button>}
        </>} />
      <Panel bodyClass="">
        <DataTable list={list} columns={cols} emptyTitle={L('រកមិនឃើញអ្នកប្រើ', 'No users match these filters')}
          toolbar={<>
            <div className="nstc-inputgroup search"><input className="nstc-input" type="search" placeholder={L('ស្វែងរកឈ្មោះ អ៊ីមែល អង្គភាព…', 'Search name, username, e-mail, department…')} aria-label={L('ស្វែងរក', 'Search')} value={list.query.q} onChange={(e) => list.set({ q: e.target.value })} /></div>
            <FilterSelect label={L('តួនាទីទាំងអស់', 'All roles')} value={list.query.role_id} onChange={(v) => list.set({ role_id: v })} options={roles.map((r) => ({ value: r.id, label: nm(r) }))} />
            <FilterSelect label={L('ស្ថានភាពទាំងអស់', 'All statuses')} value={list.query.status} onChange={(v) => list.set({ status: v })}
              options={['active', 'pending', 'inactive', 'suspended'].map((s) => ({ value: s, label: L(STATUS[s][0], STATUS[s][1]) }))} />
            {departments.length > 1 && <FilterSelect label={L('អង្គភាពទាំងអស់', 'All departments')} value={list.query.department_id} onChange={(v) => list.set({ department_id: v })} options={departments.map((d) => ({ value: d.id, label: nm(d) }))} />}
          </>} />
      </Panel>
      {importing && <ImportDialog onClose={() => setImporting(false)} onDone={() => { setImporting(false); list.reload(); nav('/users?status=pending'); }} />}
    </>
  );
}

function ImportDialog({ onClose, onDone }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState(null);
  const submit = async () => {
    if (!file) return;
    setBusy(true); setErrors(null);
    const form = new FormData(); form.append('file', file);
    try {
      const r = await api.upload('/users/import', form);
      fb.success(L('បាននាំចូល', 'Import complete'), r.message);
      onDone();
    } catch (err) {
      if (err.body?.errors) setErrors(err.body.errors); else fb.error(err);
    } finally { setBusy(false); }
  };
  return (
    <Modal title={L('នាំចូលអ្នកប្រើពី Excel', 'Import users from Excel')} wide onClose={onClose}
      footer={<>
        <button className="nstc-btn nstc-btn--ghost" onClick={onClose}>{L('បោះបង់', 'Cancel')}</button>
        <button className="nstc-btn nstc-btn--primary" onClick={submit} disabled={!file || busy} aria-busy={busy}>{busy && <Spinner />}<Upload />{L('នាំចូល', 'Import')}</button>
      </>}>
      <ol className="steps">
        <li>{L('ទាញយកគំរូ ហើយបំពេញអ្នកប្រើម្នាក់ក្នុងមួយជួរ។', 'Download the template and fill in one user per row.')} <button className="linkbtn" onClick={() => download('/users/import/template').catch(fb.error)}><Download size={14} /> {L('ទាញយកគំរូ', 'Download template')}</button></li>
        <li>{L('ជ្រើសឯកសារ .xlsx។ ប្រសិនបើជួរណាមួយមានបញ្ហា គ្មានអ្វីត្រូវបាននាំចូលទេ។', 'Choose the .xlsx file. If any row has a problem, nothing is imported.')}</li>
        <li>{L('គណនីដែលបាននាំចូលស្ថិតក្នុងស្ថានភាព "រង់ចាំ"។ អនុម័ត និងកំណត់ពាក្យសម្ងាត់ឡើងវិញដើម្បីឱ្យពួកគេចូលបាន។', 'Imported accounts are "pending". Approve them and reset their password to let them sign in.')}</li>
      </ol>
      <input className="nstc-input" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => setFile(e.target.files?.[0] || null)} aria-label={L('ឯកសារ Excel', 'Excel file')} />
      {errors && (
        <div className="import-errors" role="alert">
          <strong>{L(`${errors.length} ជួរមានបញ្ហា។ គ្មានអ្វីត្រូវបាននាំចូលទេ។`, `${errors.length} row(s) have problems. Nothing was imported.`)}</strong>
          <table className="nstc-table"><thead><tr><th>{L('ជួរ', 'Row')}</th><th>{L('ឈ្មោះអ្នកប្រើ', 'Username')}</th><th>{L('បញ្ហា', 'Problems')}</th></tr></thead>
            <tbody>{errors.map((e) => <tr key={e.row}><td>{e.row}</td><td>{e.username || '—'}</td><td>{e.errors.join('; ')}</td></tr>)}</tbody></table>
        </div>
      )}
    </Modal>
  );
}

export function UserDetail() {
  const { id } = useParams();
  const { L, nm } = useI18n();
  const { can, user: me } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const u = useFetch(`/users/${id}`);
  const activity = useList(`/users/${id}/activity`, { pageSize: 10 });
  const [temp, setTemp] = useState(null);
  const [photoKey, setPhotoKey] = useState(0);
  if (u.loading && !u.data) return <Loading />;
  if (u.error) return <ErrorState error={u.error} onRetry={u.reload} />;
  const r = u.data;
  const self = r.id === me.id;
  const protectedTarget = r.role_key === 'super_admin' && !me.isSuperAdmin;
  const canEdit = can('users.edit') && !protectedTarget;

  const act = async (fn, okMsg) => { try { await fn(); fb.success(okMsg); u.reload(); activity.reload(); } catch (err) { fb.error(err); } };
  const setStatus = async (status, verbKm, verbEn, body) => {
    if (await fb.confirm({ title: L(`${verbKm}គណនីនេះ?`, `${verbEn} this account?`), body, confirmLabel: L(verbKm, verbEn), danger: status !== 'active' })) {
      await act(() => api.post(`/users/${id}/status`, { status }), L('បានធ្វើបច្ចុប្បន្នភាពស្ថានភាព', 'Status updated'));
    }
  };
  const resetPassword = async () => {
    if (!(await fb.confirm({ title: L('កំណត់ពាក្យសម្ងាត់ឡើងវិញ?', 'Reset this password?'), body: L('ពាក្យសម្ងាត់បច្ចុប្បន្ននឹងលែងដំណើរការ ហើយវគ្គទាំងអស់នឹងត្រូវបិទ។ អ្នកនឹងទទួលបានពាក្យសម្ងាត់បណ្ដោះអាសន្ន។', 'The current password stops working and all sessions end. You will get a temporary password to give to the user.'), confirmLabel: L('កំណត់ឡើងវិញ', 'Reset password') }))) return;
    try { const res = await api.post(`/users/${id}/reset-password`); setTemp({ password: res.temporaryPassword, username: r.username }); activity.reload(); } catch (err) { fb.error(err); }
  };
  const resetMfa = async () => {
    if (await fb.confirm({ title: L('កំណត់ការផ្ទៀងផ្ទាត់ពីរជំហានឡើងវិញ?', 'Reset two-step verification?'), body: L('អ្នកប្រើត្រូវរៀបចំកម្មវិធីផ្ទៀងផ្ទាត់ម្ដងទៀតនៅពេលចូលបន្ទាប់។ ធ្វើបែបនេះតែបន្ទាប់ពីផ្ទៀងផ្ទាត់អត្តសញ្ញាណរបស់ពួកគេ។', 'The user must set up their authenticator app again at next sign-in. Only do this after verifying their identity.'), confirmLabel: L('កំណត់ឡើងវិញ', 'Reset MFA') })) {
      await act(() => api.post(`/users/${id}/reset-mfa`), L('បានកំណត់ MFA ឡើងវិញ', 'MFA reset'));
    }
  };
  const remove = async () => {
    if (await fb.confirm({ title: L('លុបគណនីនេះជាអចិន្ត្រៃយ៍?', 'Delete this account permanently?'), body: L('គណនីនឹងត្រូវលុប។ កំណត់ហេតុសវនកម្មនៅតែរក្សាទុក។ ប្រសិនបើអ្នកគ្រាន់តែចង់បញ្ឈប់ការចូល សូមប្រើ "អសកម្ម" ជំនួសវិញ។', 'The account is removed. Audit records are kept. If you only want to stop access, deactivate the account instead.'), confirmLabel: L('លុប', 'Delete') })) {
      try { await api.del(`/users/${id}`); fb.success(L('បានលុបគណនី', 'Account deleted')); nav('/users'); } catch (err) { fb.error(err); }
    }
  };
  const uploadPhoto = async (file) => {
    if (!file) return;
    const form = new FormData(); form.append('photo', file);
    await act(() => api.upload(`/users/${id}/photo`, form), L('បានធ្វើបច្ចុប្បន្នភាពរូបថត', 'Photo updated'));
    setPhotoKey((k) => k + 1);
  };
  const locked = r.locked_until && new Date(r.locked_until) > new Date();

  return (
    <>
      <PageHeader title={nm(r, 'full_name')} icon={UserRound}
        crumbs={<><Link to="/users"><ArrowLeft size={14} /> {L('អ្នកប្រើប្រាស់', 'Users')}</Link></>}
        actions={canEdit && <Link className="nstc-btn nstc-btn--primary" to={`/users/${id}/edit`}><Pencil />{L('កែប្រែ', 'Edit')}</Link>} />
      <div className="detail-grid">
        <Panel>
          <div className="profile">
            <Avatar size={88} name={r.full_name_en} src={r.has_photo ? `${api.photo(`/users/${id}/photo`, 'view')}&k=${photoKey}` : null} />
            <div>
              <div className="profile__name">{r.full_name_km}</div>
              <div className="profile__sub">{r.full_name_en} · {r.username}</div>
              <div className="row-actions" style={{ marginTop: 8 }}>
                <Pill status={r.status} />
                {locked && <Pill kind="danger">{L('ចាក់សោ', 'Locked')}</Pill>}
                <Pill kind={r.mfa_enabled ? 'success' : ''}>{r.mfa_enabled ? L('MFA បើក', 'MFA on') : L('MFA បិទ', 'MFA off')}</Pill>
                {r.must_change_password && <Pill kind="warning">{L('ត្រូវប្ដូរពាក្យសម្ងាត់', 'Must change password')}</Pill>}
              </div>
            </div>
          </div>
          {canEdit && (
            <label className="nstc-btn nstc-btn--sm" style={{ marginTop: 12 }}>
              <Camera />{L('ប្ដូររូបថត', 'Change photo')}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => uploadPhoto(e.target.files?.[0])} />
            </label>
          )}
          <dl className="deflist" style={{ marginTop: 16 }}>
            <dt>{L('អ៊ីមែល', 'E-mail')}</dt><dd>{r.email}</dd>
            <dt>{L('ទូរស័ព្ទ', 'Phone')}</dt><dd>{r.phone || '—'}</dd>
            <dt>{L('ភេទ', 'Gender')}</dt><dd>{r.gender ? L(...GENDER[r.gender]) : '—'}</dd>
            <dt>{L('អង្គភាព', 'Department')}</dt><dd>{r.department_id ? <Link to={`/departments/${r.department_id}`}>{nm(r, 'department_name')}</Link> : '—'}</dd>
            <dt>{L('មុខតំណែង', 'Position')}</dt><dd>{r.position || '—'}</dd>
            <dt>{L('តួនាទី', 'Role')}</dt><dd>{nm(r, 'role_name')}</dd>
            <dt>{L('កាលបរិច្ឆេទបង្កើត', 'Created')}</dt><dd>{fmtDateTime(r.created_at)}</dd>
            <dt>{L('ចូលចុងក្រោយ', 'Last login')}</dt><dd>{fmtDateTime(r.last_login_at)}{r.last_login_ip ? ` · ${r.last_login_ip}` : ''}</dd>
          </dl>
        </Panel>
        <Panel title={L('សកម្មភាពគណនី', 'Account actions')}>
          {protectedTarget && <p className="nstc-field__hint">{L('គណនីអ្នកគ្រប់គ្រងជាន់ខ្ពស់ត្រូវបានការពារ។', 'Super Administrator accounts are protected.')}</p>}
          {self && <p className="nstc-field__hint">{L('សម្រាប់គណនីរបស់អ្នក សូមប្រើទំព័រ "គណនីរបស់ខ្ញុំ"។', 'For your own account, use the "My account" page.')} <Link to="/account">{L('បើក', 'Open')}</Link></p>}
          {canEdit && !self && (
            <div className="action-list">
              {r.status === 'pending' && can('users.approve') && <button className="nstc-btn" onClick={() => setStatus('active', 'អនុម័ត', 'Approve', L('អ្នកប្រើនឹងអាចចូលបាន។', 'The user will be able to sign in.'))}><UserCheck />{L('អនុម័ត', 'Approve')}</button>}
              {['inactive', 'suspended'].includes(r.status) && <button className="nstc-btn" onClick={() => setStatus('active', 'ធ្វើឱ្យសកម្ម', 'Activate', L('អ្នកប្រើនឹងអាចចូលបានម្ដងទៀត។', 'The user will be able to sign in again.'))}><UserCheck />{L('ធ្វើឱ្យសកម្ម', 'Activate')}</button>}
              {r.status === 'active' && <button className="nstc-btn" onClick={() => setStatus('inactive', 'បិទ', 'Deactivate', L('អ្នកប្រើនឹងមិនអាចចូលបានទៀតទេ ហើយវគ្គបច្ចុប្បន្ននឹងបញ្ចប់។ អ្នកអាចធ្វើឱ្យសកម្មវិញនៅពេលក្រោយ។', 'The user will no longer be able to sign in, and current sessions end. You can reactivate the account later.'))}><UserX />{L('បិទគណនី', 'Deactivate')}</button>}
              {r.status === 'active' && <button className="nstc-btn" onClick={() => setStatus('suspended', 'ផ្អាក', 'Suspend', L('ប្រើសម្រាប់ការស៊ើបអង្កេត ឬការរំលោភ។ អ្នកប្រើនឹងមិនអាចចូលបានទេ។', 'Use for investigations or misuse. The user cannot sign in until reactivated.'))}><Ban />{L('ផ្អាក', 'Suspend')}</button>}
              {locked && <button className="nstc-btn" onClick={() => act(() => api.post(`/users/${id}/unlock`), L('បានដោះសោ', 'Account unlocked'))}><Unlock />{L('ដោះសោ', 'Unlock')}</button>}
              {can('users.manage') && <button className="nstc-btn" onClick={resetPassword}><KeyRound />{L('កំណត់ពាក្យសម្ងាត់ឡើងវិញ', 'Reset password')}</button>}
              {can('users.manage') && r.mfa_enabled && <button className="nstc-btn" onClick={resetMfa}><ShieldOff />{L('កំណត់ MFA ឡើងវិញ', 'Reset MFA')}</button>}
              {can('users.delete') && <button className="nstc-btn nstc-btn--danger" onClick={remove}><Trash2 />{L('លុបគណនី', 'Delete account')}</button>}
            </div>
          )}
        </Panel>
      </div>
      <Panel title={L('សកម្មភាពគណនី', 'Account activity')} icon={History} className="mt" bodyClass="">
        <DataTable list={activity} columns={[
          { key: 'occurred_at', header: L('ពេលវេលា', 'Time'), render: (a) => fmtDateTime(a.occurred_at) },
          { key: 'username', header: L('ដោយ', 'By'), render: (a) => a.username || '—' },
          { key: 'action', header: L('សកម្មភាព', 'Action'), render: (a) => <code>{a.action}</code> },
          { key: 'module', header: L('ម៉ូឌុល', 'Module'), render: (a) => (MODULE[a.module] ? L(...MODULE[a.module]) : a.module) },
          { key: 'outcome', header: L('លទ្ធផល', 'Outcome'), render: (a) => <Pill status={a.outcome} /> },
          { key: 'ip', header: 'IP' },
        ]} emptyTitle={L('មិនទាន់មានសកម្មភាព', 'No activity yet')} />
      </Panel>
      {temp && <TempPasswordDialog {...temp} onClose={() => setTemp(null)} />}
    </>
  );
}
