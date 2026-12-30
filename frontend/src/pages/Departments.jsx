import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Table2, PlusCircle, Eye, Pencil, Trash2, Search, Building2, Save, Power, ArrowLeft, Users, Dumbbell, GraduationCap, Clock, CalendarDays,
  UserRound, FileBadge, FilePlus2,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, DOC_TYPE, GROUP_TYPE } from '../lib/i18n.jsx';
import { useFetch, useList, useOptions, invalidateOptions } from '../lib/hooks.js';
import { fmtDateTime, fmtNum } from '../lib/format.js';
import { DataTable, Panel, Pill, ExportButtons, FilterSelect, PageSize, Loading, ErrorState, useFeedback, Tabs, Spinner } from '../components/ui.jsx';
import { ChartView, SERIES } from '../components/charts.jsx';
import { BasicDataHeader, HRow } from '../components/BasicData.jsx';

export function OrgLogo({ org, size = 56 }) {
  const [broken, setBroken] = useState(false);
  const initials = (org.code || org.name_en || org.name_km || '?').slice(0, 3).toUpperCase();
  return (
    <span className="org-logo" style={{ width: size, height: size, fontSize: size / 3.6 }}>
      {org.has_logo && !broken
        ? <img src={api.photo(`/departments/${org.id}/logo`, size > 64 ? 'view' : 'thumb')} alt="" onError={() => setBroken(true)} />
        : org.is_system ? <img src="/brand/nstc-logo.png" alt="" className="org-logo__crest" /> : <span aria-hidden="true">{initials}</span>}
    </span>
  );
}

export default function Departments() {
  const { L, nm } = useI18n();
  const { can, user } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const list = useList('/departments', { sort: 'id', dir: 'asc' });
  const isSystem = user.isSuperAdmin || user.role.scope === 'system';

  const remove = async (d) => {
    const ok = await fb.confirm({
      title: L('លុបអង្គភាពនេះ?', 'Delete this organization?'),
      body: L(`${nm(d)} នឹងត្រូវលុប។ មានតែអង្គភាពដែលគ្មានបុគ្គលិក កីឡាករ ឬគ្រូបង្វឹកប៉ុណ្ណោះដែលអាចលុបបាន។ ប្រើ "បិទ" ដើម្បីរក្សាកំណត់ត្រា។`,
        `${nm(d)} will be removed. Only organizations with no staff, athletes or coaches can be deleted; deactivate it instead to keep its records.`),
      confirmLabel: L('លុប', 'Delete'),
    });
    if (!ok) return;
    try { await api.del(`/departments/${d.id}`); invalidateOptions('/departments/options'); fb.success(L('បានលុបអង្គភាព', 'Organization deleted')); list.reload(); }
    catch (err) { fb.error(err); }
  };

  const filterInput = (key, label, type = 'text') => (
    <input className="nstc-input" type={type} placeholder={label} aria-label={L(`តម្រង ${label}`, `Filter by ${label}`)} value={list.query[key] ?? ''}
      onChange={(e) => list.set({ [key]: e.target.value || undefined })} min={type === 'number' ? 1 : undefined} />
  );

  const cols = [
    { key: 'id', header: 'ID', sort: 'id', width: 70 },
    { key: 'logo', header: L('និមិត្តសញ្ញា', 'Logo'), width: 110, render: (d) => <OrgLogo org={d} /> },
    { key: 'name', header: L('ឈ្មោះ', 'Name'), sort: 'name_km', render: (d) => (
      <>
        <Link to={`/departments/${d.id}`} className="org-name">{nm(d)}</Link>
        {d.is_system && <> <Pill kind="info">{L('អង្គភាពដើម', 'Built-in')}</Pill></>}
      </>) },
    { key: 'code', header: L('ឈ្មោះខ្លី', 'Short Name'), sort: 'code', render: (d) => d.code || '—' },
    { key: 'group_type', header: L('ប្រភេទក្រុម', 'Group Type'), sort: 'group_type', render: (d) => (d.group_type ? L(...GROUP_TYPE[d.group_type]) : '—') },
    { key: 'org_label', header: L('ស្លាកអង្គភាព', 'Org Label'), sort: 'org_label', render: (d) => d.org_label || '—' },
    { key: 'actions', header: L('សកម្មភាព', 'Action'), width: 140, render: (d) => (
      <span className="act-btns">
        <Link className="act-btn act-btn--view" to={`/departments/${d.id}`} aria-label={L(`មើល ${nm(d)}`, `View ${nm(d)}`)} title={L('មើល', 'View')}><Eye /></Link>
        {can('departments.edit') && <Link className="act-btn act-btn--edit" to={`/departments/${d.id}/edit`} aria-label={L(`កែប្រែ ${nm(d)}`, `Edit ${nm(d)}`)} title={L('កែប្រែ', 'Edit')}><Pencil /></Link>}
        {can('departments.delete') && isSystem && !d.is_system && <button type="button" className="act-btn act-btn--delete" onClick={() => remove(d)} aria-label={L(`លុប ${nm(d)}`, `Delete ${nm(d)}`)} title={L('លុប', 'Delete')}><Trash2 /></button>}
      </span>) },
  ];

  return (
    <>
      <BasicDataHeader crumbs={[{ label: L('តារាងអង្គភាព', 'Organization list') }]} />
      <Panel title={L('បញ្ជីអង្គភាព', 'Organization List')} icon={Table2} bodyClass="" controls
        actions={<span className="row-actions">
          <ExportButtons url="/departments/export" params={list.params} can={can('departments.export')} />
          {can('departments.create') && isSystem && <button className="nstc-btn nstc-btn--primary" onClick={() => nav('/departments/new')}><PlusCircle />{L('បន្ថែមអង្គភាព', 'Add Organization')}</button>}
        </span>}>
        <DataTable list={list} columns={cols} pageSizeInPager={false} emptyTitle={L('រកមិនឃើញអង្គភាព', 'No organizations match these filters')}
          toolbar={<>
            <div className="nstc-inputgroup search search--addon-left">
              <span className="nstc-inputgroup__addon"><Search /></span>
              <input className="nstc-input" type="search" aria-label={L('ស្វែងរក', 'Search')} value={list.query.q} onChange={(e) => list.set({ q: e.target.value })} />
            </div>
            <span style={{ flex: 1 }} />
            <PageSize list={list} />
          </>}
          filterRow={{
            id: filterInput('id', 'ID', 'number'),
            name: filterInput('name', L('ឈ្មោះ', 'Name')),
            code: filterInput('short_name', L('ឈ្មោះខ្លី', 'Short Name')),
            group_type: <FilterSelect label={L('ប្រភេទក្រុម', 'Group Type')} value={list.query.group_type} onChange={(v) => list.set({ group_type: v })}
              options={Object.entries(GROUP_TYPE).map(([k, v]) => ({ value: k, label: L(...v) }))} />,
            org_label: filterInput('org_label', L('ស្លាកអង្គភាព', 'Org Label')),
          }} />
      </Panel>
    </>
  );
}

/* ---------------- create / edit (page form, horizontal layout as in the original) ---------------- */

export function DepartmentForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const { L, nm } = useI18n();
  const fb = useFeedback();
  const nav = useNavigate();
  const sports = useOptions('/sports');
  const users = useOptions('/users/options');
  const existing = useFetch(editing ? `/departments/${id}` : null);
  const [v, setV] = useState(/** @type {Record<string, any>} */ ({ name_km: '', name_en: '', sport_id: '', group_type: '', org_label: '', code: '', manager_id: '', admin_id: '', phone: '', email: '', address: '', description: '' }));
  const [logo, setLogo] = useState(null);
  const [preview, setPreview] = useState(null);
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!existing.data) return;
    const d = existing.data;
    setV(Object.fromEntries(Object.keys(v).map((k) => [k, d[k] ?? ''])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing.data]);
  useEffect(() => {
    if (!logo) { setPreview(null); return undefined; }
    const url = URL.createObjectURL(logo); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logo]);

  if (editing && existing.loading && !existing.data) return <Loading />;
  if (editing && existing.error) return <ErrorState error={existing.error} onRetry={existing.reload} />;

  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };
  // Built-in organizations (NSTC, Admin Team) are administrative units: no sport or group type needed.
  const builtIn = Boolean(existing.data?.is_system);
  const eligible = users.filter((u) => !u.department_id || !editing || u.department_id === Number(id));
  const userOpts = eligible.map((u) => ({ value: u.id, label: `${nm(u, 'full_name')} (${u.username})` }));

  const submit = async (e) => {
    e.preventDefault();
    const req = {};
    if (!v.name_km.trim()) req.name_km = L('ត្រូវបំពេញ', 'Required');
    if (!builtIn && !v.sport_id) req.sport_id = L('ជ្រើសប្រភេទកីឡា', 'Choose a sport');
    if (!builtIn && !v.group_type) req.group_type = L('ជ្រើសប្រភេទក្រុម', 'Choose a group type');
    if (Object.keys(req).length) {
      setErrors(req);
      const first = ['name_km', 'sport_id', 'group_type'].find((k) => req[k]);
      setTimeout(() => /** @type {HTMLElement|null} */ (first === 'group_type' ? document.querySelector('input[name="group_type"]') : document.getElementById(`f-${first}`))?.focus(), 0);
      return;
    }
    setBusy(true); setFormError(null);
    const body = Object.fromEntries(Object.entries(v).map(([k, val]) => [k, val === '' ? null : (['sport_id', 'manager_id', 'admin_id'].includes(k) ? Number(val) : val)]));
    try {
      const saved = editing ? await api.patch(`/departments/${id}`, body) : await api.post('/departments', body);
      if (logo) {
        const form = new FormData(); form.append('logo', logo);
        try { await api.upload(`/departments/${saved.id}/logo`, form); }
        catch (err) { fb.error(err, L('បានរក្សាទុក ប៉ុន្តែមិនអាចផ្ទុកនិមិត្តសញ្ញាឡើងបានទេ', 'Saved, but the logo could not be uploaded')); }
      }
      invalidateOptions('/departments/options');
      fb.success(editing ? L('បានរក្សាទុកអង្គភាព', 'Organization saved') : L('បានបង្កើតអង្គភាព', 'Organization created'), nm(saved));
      nav(editing ? `/departments/${id}` : '/departments');
    } catch (err) {
      setErrors(err.fields || {}); setFormError(err.message);
    } finally { setBusy(false); }
  };

  const inv = (name) => ({ id: `f-${name}`, 'aria-invalid': errors[name] ? true : undefined, 'aria-describedby': errors[name] ? `e-${name}` : undefined });

  return (
    <>
      <BasicDataHeader crumbs={[{ label: L('តារាងអង្គភាព', 'Organization list'), to: '/departments' }, { label: editing ? L('កែប្រែ', 'Edit') : L('បង្កើត', 'Create') }]} />
      <div className="hform-wrap">
        <Panel title={editing ? L('កែប្រែអង្គភាព', 'Edit Organization') : L('បង្កើតអង្គភាព', 'Create Organization')} icon={FilePlus2} controls bodyClass="">
          <form onSubmit={submit} noValidate>
            <div className="hform">
              {formError && <div className="form-error" role="alert">{formError}</div>}
              <HRow label={L('និមិត្តសញ្ញា', 'Logo')} name="logo" error={errors.logo} hint={L('PNG, JPG ឬ WebP ≤ 2MB', 'PNG, JPG or WebP, up to 2 MB')}>
                <div className="logo-pick">
                  {(preview || existing.data?.has_logo) && (preview ? <img src={preview} alt="" className="org-logo org-logo--img" /> : <OrgLogo org={existing.data} size={48} />)}
                  <input id="f-logo" className="nstc-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setLogo(e.target.files?.[0] || null)} />
                </div>
              </HRow>
              <HRow label={L('ឈ្មោះ', 'Name')} required name="name_km" error={errors.name_km}>
                <input className="nstc-input" {...inv('name_km')} value={v.name_km} onChange={set('name_km')} placeholder={L('ឈ្មោះជាភាសាខ្មែរ', 'Name in Khmer')} />
              </HRow>
              <HRow label={L('ឈ្មោះ (អង់គ្លេស)', 'Name (English)')} name="name_en" error={errors.name_en}>
                <input className="nstc-input" {...inv('name_en')} value={v.name_en} onChange={set('name_en')} />
              </HRow>
              {builtIn && <div className="notice">{L('នេះជាអង្គភាពដើមរបស់ប្រព័ន្ធ។ មិនតម្រូវឱ្យមានប្រភេទកីឡា ឬប្រភេទក្រុមទេ ហើយមិនអាចលុបបានទេ។', 'This is a built-in organization. Sport and group type are optional, and it cannot be deleted or deactivated.')}</div>}
              <HRow label={L('ប្រភេទកីឡា', 'Sport')} required={!builtIn} name="sport_id" error={errors.sport_id}>
                <select className="nstc-select" {...inv('sport_id')} value={v.sport_id} onChange={set('sport_id')}>
                  <option value="">{sports.length ? '' : L('មិនទាន់មានប្រភេទកីឡា — បន្ថែមក្នុងការកំណត់', 'No sports yet — add them in System settings')}</option>
                  {sports.filter((s) => s.status === 'active' || s.id === Number(v.sport_id)).map((s) => <option key={s.id} value={s.id}>{nm(s)}</option>)}
                </select>
              </HRow>
              <HRow label={L('ប្រភេទក្រុម', 'Group Type')} required={!builtIn} name="group_type" error={errors.group_type}>
                <div className="radio-row" role="radiogroup" aria-labelledby="f-group_type" id="f-group_type" aria-invalid={errors.group_type ? 'true' : undefined}>
                  {Object.entries(GROUP_TYPE).map(([k, [km]]) => (
                    <label key={k} className="nstc-check"><input type="radio" name="group_type" value={k} checked={v.group_type === k} onChange={set('group_type')} />{km}</label>
                  ))}
                </div>
              </HRow>
              <HRow label={L('ស្លាកអង្គភាព', 'Org label')} name="org_label" error={errors.org_label} hint={L('ឧ. សហព័ន្ធ', 'e.g. សហព័ន្ធ (Federation)')}>
                <input className="nstc-input" {...inv('org_label')} value={v.org_label} onChange={set('org_label')} />
              </HRow>
              <HRow label={L('ឈ្មោះខ្លី', 'Short name')} name="code" error={errors.code} hint={L('ឧ. CJF — អក្សរ លេខ ឬ -', 'e.g. CJF — letters, digits or dash')}>
                <input className="nstc-input" {...inv('code')} value={v.code} onChange={set('code')} />
              </HRow>

              <div className="hform__section">{L('ការគ្រប់គ្រង និងទំនាក់ទំនង', 'Management and contact')}</div>
              <HRow label={L('ប្រធានអង្គភាព', 'Manager')} name="manager_id" error={errors.manager_id}>
                <select className="nstc-select" {...inv('manager_id')} value={v.manager_id} onChange={set('manager_id')}><option value="">—</option>{userOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              </HRow>
              <HRow label={L('អ្នកគ្រប់គ្រងអង្គភាព', 'Administrator')} name="admin_id" error={errors.admin_id}>
                <select className="nstc-select" {...inv('admin_id')} value={v.admin_id} onChange={set('admin_id')}><option value="">—</option>{userOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              </HRow>
              <HRow label={L('ទូរស័ព្ទ', 'Phone')} name="phone" error={errors.phone}><input className="nstc-input" type="tel" {...inv('phone')} value={v.phone} onChange={set('phone')} /></HRow>
              <HRow label={L('អ៊ីមែល', 'E-mail')} name="email" error={errors.email}><input className="nstc-input" type="email" {...inv('email')} value={v.email} onChange={set('email')} /></HRow>
              <HRow label={L('អាសយដ្ឋាន', 'Address')} name="address" error={errors.address}><input className="nstc-input" {...inv('address')} value={v.address} onChange={set('address')} /></HRow>
              <HRow label={L('ការពិពណ៌នា', 'Description')} name="description" error={errors.description}><textarea className="nstc-textarea" {...inv('description')} value={v.description} onChange={set('description')} /></HRow>
            </div>
            <div className="hform__foot">
              <button type="button" className="nstc-btn" onClick={() => nav(-1)}>{L('ត្រឡប់', 'Back')}</button>
              <button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Submit')}</button>
            </div>
          </form>
        </Panel>
      </div>
    </>
  );
}

/* ---------------- view ---------------- */

export function DepartmentDetail() {
  const { id } = useParams();
  const { L, nm } = useI18n();
  const { can, user } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const d = useFetch(`/departments/${id}`);
  const stats = useFetch(`/departments/${id}/stats`);
  const [tab, setTab] = useState('overview');
  const staff = useList(can('users.view') ? '/users' : null, { department_id: id, pageSize: 10 });
  const athletes = useList(can('athletes.view') ? '/athletes' : null, { department_id: id, pageSize: 10 });
  const coaches = useList(can('coaches.view') ? '/coaches' : null, { department_id: id, pageSize: 10 });

  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <ErrorState error={d.error} onRetry={d.reload} />;
  const r = d.data;
  const st = stats.data;
  const isSystem = user.role.scope === 'system' || user.isSuperAdmin;

  const toggleStatus = async () => {
    const next = r.status === 'active' ? 'inactive' : 'active';
    const ok = await fb.confirm({
      title: next === 'inactive' ? L('បិទអង្គភាពនេះ?', 'Deactivate this organization?') : L('ធ្វើឱ្យអង្គភាពសកម្មវិញ?', 'Reactivate this organization?'),
      body: next === 'inactive' ? L('អង្គភាពនឹងមិនបង្ហាញក្នុងផ្ទាំងគ្រប់គ្រងទៀតទេ។ កំណត់ត្រារបស់វានៅតែរក្សាទុក។', 'It disappears from dashboard statistics. Its records are kept and it can be reactivated.') : L('អង្គភាពនឹងបង្ហាញម្ដងទៀត។', 'The organization will appear in statistics again.'),
      confirmLabel: next === 'inactive' ? L('បិទ', 'Deactivate') : L('ធ្វើឱ្យសកម្ម', 'Reactivate'), danger: next === 'inactive' });
    if (!ok) return;
    try { await api.post(`/departments/${id}/status`, { status: next }); fb.success(L('បានធ្វើបច្ចុប្បន្នភាព', 'Status updated')); d.reload(); } catch (err) { fb.error(err); }
  };
  const remove = async () => {
    if (!(await fb.confirm({ title: L('លុបអង្គភាពនេះ?', 'Delete this organization?'), body: L('មានតែអង្គភាពដែលគ្មានបុគ្គលិក កីឡាករ ឬគ្រូបង្វឹកប៉ុណ្ណោះដែលអាចលុបបាន។', 'Only organizations with no staff, athletes or coaches can be deleted. This cannot be undone.'), confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/departments/${id}`); invalidateOptions('/departments/options'); fb.success(L('បានលុប', 'Organization deleted')); nav('/departments'); } catch (err) { fb.error(err); }
  };

  const tabs = [
    { key: 'overview', label: L('ទិដ្ឋភាពទូទៅ', 'Overview') },
    ...(can('users.view') ? [{ key: 'staff', label: L('បុគ្គលិក', 'Staff') }] : []),
    ...(can('athletes.view') ? [{ key: 'athletes', label: L('កីឡាករ', 'Athletes') }] : []),
    ...(can('coaches.view') ? [{ key: 'coaches', label: L('គ្រូបង្វឹក', 'Coaches') }] : []),
  ];
  const personCols = (base) => [
    { key: 'name', header: L('ឈ្មោះ', 'Name'), render: (p) => <Link to={`/${base}/${p.id}`}>{nm(p, 'full_name')}</Link> },
    { key: 'gender', header: L('ភេទ', 'Gender'), render: (p) => (p.gender === 'male' ? L('ប្រុស', 'Male') : L('ស្រី', 'Female')) },
    { key: 'sport', header: L('កីឡា', 'Sport'), render: (p) => nm(p, 'sport_name') || '—' },
    { key: 'status', header: L('ស្ថានភាព', 'Status'), render: (p) => <Pill status={p.status} /> },
  ];

  return (
    <>
      <BasicDataHeader crumbs={[{ label: L('តារាងអង្គភាព', 'Organization list'), to: '/departments' }, { label: nm(r) }]} />
      <div className="org-title">
        <OrgLogo org={r} size={64} />
        <div><h2>{nm(r)}</h2><div className="profile__sub">{r.code || '—'} · {r.org_label || ''} <Pill status={r.status} />{r.is_system && <> <Pill kind="info">{L('អង្គភាពដើម', 'Built-in')}</Pill></>}</div></div>
        <span style={{ flex: 1 }} />
        <span className="row-actions">
          <Link className="nstc-btn" to="/departments"><ArrowLeft />{L('ត្រឡប់', 'Back')}</Link>
          {can('departments.delete') && isSystem && !r.is_system && <button className="nstc-btn nstc-btn--danger" onClick={remove}><Trash2 />{L('លុប', 'Delete')}</button>}
          {can('departments.edit') && isSystem && !r.is_system && <button className="nstc-btn" onClick={toggleStatus}><Power />{r.status === 'active' ? L('បិទ', 'Deactivate') : L('ធ្វើឱ្យសកម្ម', 'Reactivate')}</button>}
          {can('departments.edit') && <Link className="nstc-btn nstc-btn--primary" to={`/departments/${id}/edit`}><Pencil />{L('កែប្រែ', 'Edit')}</Link>}
        </span>
      </div>
      <div className="nstc-stats">
        {[[L('កីឡាករ', 'Athletes'), st?.athletes.total, Users], [L('ប្រុស', 'Male'), st?.athletes.male, UserRound, 'male'], [L('ស្រី', 'Female'), st?.athletes.female, UserRound, 'female'],
          [L('គ្រូបង្វឹក', 'Coaches'), st?.coaches.coaches, Dumbbell], [L('កម្មសិក្សា', 'Intern coaches'), st?.coaches.interns, GraduationCap],
          [L('រង់ចាំ', 'Pending athletes'), st?.athletes.pending, Clock, 'warn'], [L('ព្រឹត្តិការណ៍ខាងមុខ', 'Upcoming events'), st?.upcomingEvents, CalendarDays]].map(([label, val, Icon, variant]) => (
          <div key={label} className={`nstc-stat ${variant ? `nstc-stat--${variant}` : ''}`}><div><div className="nstc-stat__label">{label}</div><div className="nstc-stat__value">{stats.loading ? '…' : fmtNum(val ?? 0)}</div></div><span className="nstc-stat__icon"><Icon /></span></div>
        ))}
      </div>
      <Panel className="mt" bodyClass="" title={L('ព័ត៌មានអង្គភាព', 'Organization details')} icon={Building2} controls>
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
        {tab === 'overview' && (
          <div className="nstc-panel__body detail-grid">
            <dl className="deflist">
              <dt>ID</dt><dd>{r.id}</dd>
              <dt>{L('ឈ្មោះ', 'Name')}</dt><dd>{r.name_km}</dd>
              <dt>{L('ឈ្មោះ (អង់គ្លេស)', 'Name (English)')}</dt><dd>{r.name_en || '—'}</dd>
              <dt>{L('ឈ្មោះខ្លី', 'Short name')}</dt><dd>{r.code ? <code>{r.code}</code> : '—'}</dd>
              <dt>{L('ប្រភេទកីឡា', 'Sport')}</dt><dd>{nm(r, 'sport_name') || '—'}</dd>
              <dt>{L('ប្រភេទក្រុម', 'Group type')}</dt><dd>{r.group_type ? L(...GROUP_TYPE[r.group_type]) : '—'}</dd>
              <dt>{L('ស្លាកអង្គភាព', 'Org label')}</dt><dd>{r.org_label || '—'}</dd>
              <dt>{L('ប្រធាន', 'Manager')}</dt><dd>{r.manager_id ? <Link to={`/users/${r.manager_id}`}>{nm(r, 'manager_name')}</Link> : '—'}</dd>
              <dt>{L('អ្នកគ្រប់គ្រង', 'Administrator')}</dt><dd>{r.admin_id ? <Link to={`/users/${r.admin_id}`}>{nm(r, 'admin_name')}</Link> : '—'}</dd>
              <dt>{L('ទូរស័ព្ទ', 'Phone')}</dt><dd>{r.phone || '—'}</dd>
              <dt>{L('អ៊ីមែល', 'E-mail')}</dt><dd>{r.email || '—'}</dd>
              <dt>{L('អាសយដ្ឋាន', 'Address')}</dt><dd>{r.address || '—'}</dd>
              <dt>{L('ស្ថានភាព', 'Status')}</dt><dd><Pill status={r.status} /></dd>
              <dt>{L('បង្កើត', 'Created')}</dt><dd>{fmtDateTime(r.created_at)}</dd>
              {r.description && <><dt>{L('ការពិពណ៌នា', 'Description')}</dt><dd>{r.description}</dd></>}
            </dl>
            <div>
              {st?.bySport?.length > 0 && (
                <ChartView horizontal height={Math.max(160, st.bySport.length * 32)} caption={L('កីឡាករតាមប្រភេទកីឡា', 'Athletes by sport')}
                  labels={st.bySport.map((x) => nm(x, 'sport'))} series={[{ label: L('កីឡាករ', 'Athletes'), data: st.bySport.map((x) => x.total), color: SERIES.action() }]} />
              )}
              {st?.documents?.length > 0 && (
                <table className="nstc-table mt"><thead><tr><th><FileBadge size={14} /> {L('ឯកសារ', 'Documents')}</th><th className="num">{L('មានសុពលភាព', 'Valid')}</th><th className="num">{L('ជិតផុត', 'Expiring')}</th><th className="num">{L('ផុតកំណត់', 'Expired')}</th></tr></thead>
                  <tbody>{st.documents.map((x) => <tr key={x.doc_type}><td>{L(...DOC_TYPE[x.doc_type])}</td><td className="num">{x.valid}</td><td className="num">{x.expiring}</td><td className="num">{x.expired}</td></tr>)}</tbody></table>
              )}
            </div>
          </div>
        )}
        {tab === 'staff' && <DataTable list={staff} columns={[
          { key: 'name', header: L('ឈ្មោះ', 'Name'), render: (u) => <Link to={`/users/${u.id}`}>{nm(u, 'full_name')}</Link> },
          { key: 'position', header: L('មុខតំណែង', 'Position'), render: (u) => u.position || '—' },
          { key: 'role', header: L('តួនាទី', 'Role'), render: (u) => nm(u, 'role_name') },
          { key: 'status', header: L('ស្ថានភាព', 'Status'), render: (u) => <Pill status={u.status} /> },
        ]} emptyTitle={L('គ្មានបុគ្គលិក', 'No staff in this organization')} />}
        {tab === 'athletes' && <DataTable list={athletes} columns={personCols('athletes')} emptyTitle={L('គ្មានកីឡាករ', 'No athletes in this organization')} />}
        {tab === 'coaches' && <DataTable list={coaches} columns={personCols('coaches')} emptyTitle={L('គ្មានគ្រូបង្វឹក', 'No coaches in this organization')} />}
      </Panel>
    </>
  );
}

