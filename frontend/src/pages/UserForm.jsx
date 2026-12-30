import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Save, Camera, UserRound } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, GENDER } from '../lib/i18n.jsx';
import { useFetch, useOptions } from '../lib/hooks.js';
import { Panel, Loading, ErrorState, Spinner, useFeedback } from '../components/ui.jsx';
import { BasicDataHeader, HRow, fieldProps } from '../components/BasicData.jsx';
import { TempPasswordDialog } from './Users.jsx';

const EMPTY = {
  last_name_km: '', given_name_km: '', last_name_en: '', given_name_en: '', phone: '', gender: '', role_id: '', department_id: '',
  email: '', password: '', password_confirmation: '',
};

/** Existing users created before names were split: "<last> <given>" → parts. */
function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/);
  return [parts[0] || '', parts.slice(1).join(' ')];
}

/** Create / edit a user as a page form, laid out like the original system's "New User" screen. */
export default function UserForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const { L, nm } = useI18n();
  const { user: me } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const roles = useOptions('/roles/options');
  const departments = useOptions('/departments/options');
  const existing = useFetch(editing ? `/users/${id}` : null);
  const [v, setV] = useState(EMPTY);
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState(null);
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [temp, setTemp] = useState(null);
  const fileRef = useRef(null);

  useEffect(() => {
    if (!editing && me.role.scope === 'department' && !me.isSuperAdmin) setV((x) => ({ ...x, department_id: me.departmentId ?? '' }));
  }, [editing, me]);
  useEffect(() => {
    const u = existing.data;
    if (!u) return;
    const [lk, gk] = splitName(u.full_name_km);
    const [le, ge] = splitName(u.full_name_en);
    setV({
      ...EMPTY,
      last_name_km: u.last_name_km ?? lk, given_name_km: u.given_name_km ?? gk, last_name_en: u.last_name_en ?? le, given_name_en: u.given_name_en ?? ge,
      phone: u.phone ?? '', gender: u.gender ?? '', role_id: u.role_id ?? '', department_id: u.department_id ?? '', email: u.email ?? '',
    });
  }, [existing.data]);
  useEffect(() => {
    if (!photo) { setPreview(null); return undefined; }
    const url = URL.createObjectURL(photo); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  if (editing && existing.loading && !existing.data) return <Loading />;
  if (editing && existing.error) return <ErrorState error={existing.error} onRetry={existing.reload} />;

  const self = editing && Number(id) === me.id;
  const roleOptions = roles.filter((r) => r.key !== 'super_admin' || (editing && Number(v.role_id) === r.id));
  const selectedRole = roles.find((r) => r.id === Number(v.role_id));
  // Organization accounts (Representative and other organization-level roles) must belong to an organization.
  const orgRequired = selectedRole?.scope === 'department';
  const pickRole = (e) => {
    const role = roles.find((r) => r.id === Number(e.target.value));
    const nstc = departments.find((d) => d.system_key === 'nstc_admin');
    // NSTC administrators belong to the National Sports Training Centre organization: preselect it.
    const department_id = role?.key === 'system_admin' && !v.department_id && nstc ? nstc.id : v.department_id;
    setV({ ...v, role_id: e.target.value, department_id });
    setErrors({ ...errors, role_id: undefined, department_id: undefined });
  };
  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };
  const p = (name) => fieldProps(name, errors);

  const validate = () => {
    const e = {};
    const req = L('ត្រូវបំពេញ', 'Required');
    for (const k of ['last_name_km', 'given_name_km', 'last_name_en', 'given_name_en']) if (!v[k].trim()) e[k] = req;
    if (!v.role_id) e.role_id = L('ជ្រើសតួនាទី', 'Choose a role');
    if (orgRequired && !v.department_id) e.department_id = L('ជ្រើសអង្គភាពសម្រាប់តួនាទីនេះ', 'Choose an organization for this role');
    if (!editing && v.password !== v.password_confirmation) e.password_confirmation = L('ពាក្យសម្ងាត់មិនដូចគ្នា', 'Passwords do not match');
    return e;
  };

  const submit = async (ev) => {
    ev.preventDefault();
    const e = validate();
    if (Object.keys(e).length) {
      setErrors(e);
      const first = Object.keys(EMPTY).find((k) => e[k]);
      setTimeout(() => document.getElementById(`f-${first}`)?.focus(), 0);
      return;
    }
    setBusy(true); setFormError(null);
    const body = {
      last_name_km: v.last_name_km.trim(), given_name_km: v.given_name_km.trim(), last_name_en: v.last_name_en.trim(), given_name_en: v.given_name_en.trim(),
      phone: v.phone || null, gender: v.gender || null, department_id: v.department_id ? Number(v.department_id) : null, email: v.email.trim() || null,
      ...(self ? {} : { role_id: Number(v.role_id) }),
      ...(editing ? {} : { password: v.password || null, password_confirmation: v.password_confirmation || null }),
    };
    try {
      let saved; let tempPw;
      if (editing) saved = await api.patch(`/users/${id}`, body);
      else { const r = await api.post('/users', body); saved = r.user; tempPw = r.temporaryPassword; }
      if (photo) {
        const form = new FormData(); form.append('photo', photo);
        try { await api.upload(`/users/${saved.id}/photo`, form); }
        catch (err) { fb.error(err, L('បានរក្សាទុក ប៉ុន្តែមិនអាចផ្ទុករូបថតឡើងបានទេ', 'Saved, but the photo could not be uploaded')); }
      }
      fb.success(editing ? L('បានរក្សាទុកអ្នកប្រើ', 'User saved') : L('បានបង្កើតអ្នកប្រើ', 'User created'), nm(saved, 'full_name'));
      // New accounts: show the generated sign-in name (and temporary password, if any) before leaving the page.
      if (!editing) setTemp({ password: tempPw, username: saved.username, email: saved.email, id: saved.id });
      else nav(`/users/${saved.id}`);
    } catch (err) {
      setErrors(err.fields || {}); setFormError(err.message);
    } finally { setBusy(false); }
  };

  const currentPhoto = editing && existing.data?.has_photo ? api.photo(`/users/${id}/photo`, 'view') : null;

  return (
    <>
      <BasicDataHeader crumbs={[{ label: L('តារាងអ្នកប្រើប្រាស់ប្រព័ន្ធ', 'System users'), to: '/users' }, { label: editing ? L('កែប្រែ', 'Edit') : L('បង្កើត', 'Create') }]} />
      <Panel title={editing ? L('កែប្រែអ្នកប្រើ', 'Edit User') : L('អ្នកប្រើថ្មី', 'New User')} icon={Save} dark controls bodyClass="">
        <form onSubmit={submit} noValidate className="userform">
          <button type="button" className="photo-box" onClick={() => fileRef.current?.click()}
            aria-label={L('ជ្រើសរូបថត', 'Choose a photo')}>
            {preview || currentPhoto ? <img src={preview || currentPhoto} alt="" /> : <UserRound className="photo-box__silhouette" aria-hidden="true" />}
            <span className="photo-box__tag"><Camera aria-hidden="true" />{preview || currentPhoto ? L('ប្ដូរ', 'change') : L('ថ្មី', 'new')}</span>
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} onChange={(e) => setPhoto(e.target.files?.[0] || null)} />

          <div className="hform hform--wide">
            {formError && <div className="form-error" role="alert">{formError}</div>}
            <HRow label={L('នាមត្រកូលជាភាសាខ្មែរ', 'Last Name In Khmer')} required name="last_name_km" error={errors.last_name_km}>
              <input className="nstc-input" {...p('last_name_km')} value={v.last_name_km} onChange={set('last_name_km')} />
            </HRow>
            <HRow label={L('នាមខ្លួនជាភាសាខ្មែរ', 'Given Name In Khmer')} required name="given_name_km" error={errors.given_name_km}>
              <input className="nstc-input" {...p('given_name_km')} value={v.given_name_km} onChange={set('given_name_km')} />
            </HRow>
            <HRow label={L('នាមត្រកូលជាភាសាអង់គ្លេស', 'Last Name In English')} required name="last_name_en" error={errors.last_name_en}>
              <input className="nstc-input" {...p('last_name_en')} value={v.last_name_en} onChange={set('last_name_en')} />
            </HRow>
            <HRow label={L('នាមខ្លួនជាភាសាអង់គ្លេស', 'Given Name In English')} required name="given_name_en" error={errors.given_name_en}>
              <input className="nstc-input" {...p('given_name_en')} value={v.given_name_en} onChange={set('given_name_en')} />
            </HRow>
            <HRow label={L('លេខទូរស័ព្ទ', 'Phone Number')} name="phone" error={errors.phone}>
              <input className="nstc-input" type="tel" {...p('phone')} value={v.phone} onChange={set('phone')} />
            </HRow>
            <HRow label={L('ភេទ', 'Gender')} name="gender" error={errors.gender}>
              <select className="nstc-select" {...p('gender')} value={v.gender} onChange={set('gender')}>
                <option value="">—</option>{Object.entries(GENDER).map(([k, g]) => <option key={k} value={k}>{L(...g)}</option>)}
              </select>
            </HRow>
            <HRow label={L('តួនាទី', 'Role')} required name="role_id" error={errors.role_id} hint={self ? L('អ្នកមិនអាចប្ដូរតួនាទីផ្ទាល់ខ្លួនបានទេ', 'You cannot change your own role') : undefined}>
              <select className="nstc-select" {...p('role_id')} value={v.role_id} onChange={pickRole} disabled={self}>
                <option value="">—</option>{roleOptions.map((r) => <option key={r.id} value={r.id}>{nm(r)}</option>)}
              </select>
            </HRow>
            <HRow label={L('អង្គភាព', 'Organization')} required={orgRequired} name="department_id" error={errors.department_id}
              hint={selectedRole && !orgRequired ? L('ស្រេចចិត្តសម្រាប់តួនាទីនេះ', 'Optional for this role') : undefined}>
              <select className="nstc-select" {...p('department_id')} value={v.department_id} onChange={set('department_id')}>
                <option value="">—</option>{departments.map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}
              </select>
            </HRow>
            <HRow label={L('អ៊ីមែល', 'Email')} name="email" error={errors.email}
              hint={editing ? L(`ឈ្មោះចូល៖ ${existing.data?.username}`, `Sign-in name: ${existing.data?.username}`) : L('ស្រេចចិត្ត។ ឈ្មោះចូលនឹងបង្កើតពីឈ្មោះអង់គ្លេស ហើយបង្ហាញបន្ទាប់ពីរក្សាទុក។', 'Optional. A sign-in name is created from the English name and shown after saving.')}>
              <input className="nstc-input" type="email" {...p('email')} value={v.email} onChange={set('email')} autoComplete="off" />
            </HRow>
            {!editing && (
              <>
                <HRow label={L('ពាក្យសម្ងាត់', 'Password')} name="password" error={errors.password}
                  hint={L('ទុកទំនេរដើម្បីបង្កើតពាក្យសម្ងាត់បណ្ដោះអាសន្ន។ អ្នកប្រើត្រូវប្ដូរនៅពេលចូលលើកដំបូង។', 'Leave empty to generate a temporary password. The user must change it at first sign-in.')}>
                  <input className="nstc-input" type="password" {...p('password')} value={v.password} onChange={set('password')} autoComplete="new-password" />
                </HRow>
                <HRow label={L('បញ្ជាក់ពាក្យសម្ងាត់', 'Password Confirmation')} name="password_confirmation" error={errors.password_confirmation}>
                  <input className="nstc-input" type="password" {...p('password_confirmation')} value={v.password_confirmation} onChange={set('password_confirmation')} autoComplete="new-password" />
                </HRow>
              </>
            )}
            {editing && <p className="nstc-field__hint hform__note">{L('ដើម្បីប្ដូរពាក្យសម្ងាត់ សូមប្រើ "កំណត់ពាក្យសម្ងាត់ឡើងវិញ" នៅលើទំព័រអ្នកប្រើ។', 'To change the password, use "Reset password" on the user’s page.')}</p>}
          </div>
          <div className="userform__foot">
            <button type="button" className="nstc-btn" onClick={() => nav(-1)}>{L('ត្រឡប់', 'Back')}</button>
            <button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Submit')}</button>
          </div>
        </form>
      </Panel>
      {temp && <TempPasswordDialog created password={temp.password} username={temp.username} email={temp.email} onClose={() => { setTemp(null); nav(`/users/${temp.id}`); }} />}
    </>
  );
}
