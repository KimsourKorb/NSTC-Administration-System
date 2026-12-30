import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Save, Camera, UserRound, User, FilePlus2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, PERSON_ROLE, LEVEL, KIND_BASE, FEDERATION_PAGES } from '../lib/i18n.jsx';
import { useFetch, useOptions } from '../lib/hooks.js';
import { countryOptions } from '../lib/countries.js';
import { Panel, Loading, ErrorState, Spinner, useFeedback } from '../components/ui.jsx';
import { BasicDataHeader, HRow, fieldProps } from '../components/BasicData.jsx';
import { AttributesEditor } from './People.jsx';
import ImageCropper, { PHOTO_SHAPES } from '../components/ImageCropper.jsx';

/** Role tile → where the record is stored. */
const ROLE_TARGET = {
  athlete: { kind: 'athlete' }, coach: { kind: 'coach', extra: { is_intern: false } }, intern_coach: { kind: 'coach', extra: { is_intern: true } },
  inspector: { kind: 'official', extra: { role: 'inspector' } }, manager: { kind: 'official', extra: { role: 'manager' } },
};
const TILES = ['athlete', 'coach', 'intern_coach', 'inspector', 'manager'];
const MODULE = { athlete: 'athletes', coach: 'coaches', official: 'officials' };
const CODE_COL = { athlete: 'athlete_code', coach: 'coach_code', official: 'official_code' };

const EMPTY = {
  last_name_km: '', given_name_km: '', last_name_en: '', given_name_en: '', gender: '', level: 'senior', nationality: 'KH', date_of_birth: '',
  phone: '', email: '', department_id: '', sport_id: '', coach_id: '', code: '', national_id: '', qualification: '', joined_on: '', address: '', attributes: {},
};

const splitName = (full) => { const p = String(full || '').trim().split(/\s+/); return [p[0] || '', p.slice(1).join(' ')]; };
const roleOf = (kind, r) => (kind === 'athlete' ? 'athlete' : kind === 'coach' ? (r.is_intern ? 'intern_coach' : 'coach') : r.role);

/**
 * Create Person (athlete, coach, intern coach, inspector, manager) and edit for those people, laid out like the original system's form.
 * Presidents and technical officers have their own form (pages/Officials.jsx); links meant for them are redirected there.
 */
/** @param {{ editBase?: 'athletes'|'coaches'|'officials' }} props  editBase: the list of the person being edited; none for a new person */
export default function PersonForm({ editBase }) {
  const { id } = useParams();
  const editing = Boolean(editBase && id);
  const [sp] = useSearchParams();
  const { L, nm, lang } = useI18n();
  const { can, user } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const existing = useFetch(editing ? `/${editBase}/${id}` : null);
  const departments = useOptions('/departments/options');
  const sports = useOptions('/sports');
  const coaches = useOptions(can('coaches.view') ? '/coaches/options' : null);
  const countries = useMemo(() => countryOptions(lang), [lang]);
  const [role, setRole] = useState(() => (ROLE_TARGET[sp.get('role')] ? sp.get('role') : 'athlete'));
  const [v, setV] = useState(EMPTY);
  const [photo, setPhoto] = useState(null);
  const [picked, setPicked] = useState(null); // chosen, waiting to be cropped
  const [preview, setPreview] = useState(null);
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const kind = ROLE_TARGET[role]?.kind ?? 'athlete';
  const federationRole = FEDERATION_PAGES[editing ? existing.data?.role : sp.get('role')] ? (editing ? existing.data.role : sp.get('role')) : null;

  useEffect(() => {
    if (!editing && user.role.scope === 'department' && !user.isSuperAdmin) setV((x) => ({ ...x, department_id: user.departmentId ?? '' }));
  }, [editing, user]);
  useEffect(() => {
    const r = existing.data;
    if (!r) return;
    const k = { athletes: 'athlete', coaches: 'coach', officials: 'official' }[editBase];
    if (k === 'official' && FEDERATION_PAGES[r.role]) return;
    const [lk, gk] = splitName(r.full_name_km); const [le, ge] = splitName(r.full_name_en);
    setRole(roleOf(k, r));
    setV({
      ...EMPTY,
      last_name_km: r.last_name_km ?? lk, given_name_km: r.given_name_km ?? gk, last_name_en: r.last_name_en ?? le, given_name_en: r.given_name_en ?? ge,
      gender: r.gender, level: r.level || 'senior', nationality: r.nationality || 'KH', date_of_birth: r.date_of_birth || '', phone: r.phone || '', email: r.email || '',
      department_id: r.department_id ?? '', sport_id: r.sport_id ?? '', coach_id: r.coach_id ?? '', code: r[CODE_COL[k]] || '', national_id: r.national_id || '',
      qualification: r.qualification || '', joined_on: r.joined_on || '', address: r.address || '', attributes: r.attributes || {},
    });
  }, [existing.data, editBase]);
  useEffect(() => {
    if (!photo) { setPreview(null); return undefined; }
    const url = URL.createObjectURL(photo); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  if (federationRole) {
    const to = FEDERATION_PAGES[federationRole].path;
    return <Navigate to={editing ? `${to}/${id}/edit` : `${to}/new`} replace />;
  }
  if (editing && existing.loading && !existing.data) return <Loading />;
  if (editing && existing.error) return <ErrorState error={existing.error} onRetry={existing.reload} />;

  // Tiles: the five roles of the original form, limited by permission.
  // When editing, only roles stored in the same table can be chosen (coach ↔ intern coach, official roles).
  const tileRoles = editing
    ? Object.keys(ROLE_TARGET).filter((r) => ROLE_TARGET[r].kind === kind && (TILES.includes(r) || r === role))
    : TILES.filter((r) => can(`${MODULE[ROLE_TARGET[r].kind]}.create`));
  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };
  const p = (name) => fieldProps(name, errors);

  const submit = async (ev) => {
    ev.preventDefault();
    const e = {};
    const req = L('ត្រូវបំពេញ', 'Required');
    for (const k of ['last_name_km', 'given_name_km', 'last_name_en', 'given_name_en', 'date_of_birth', 'nationality']) if (!String(v[k]).trim()) e[k] = req;
    if (!v.gender) e.gender = L('ជ្រើសភេទ', 'Choose a gender');
    if (kind === 'athlete' && !v.level) e.level = L('ជ្រើសប្រភេទកីឡាករ', 'Choose the athlete type');
    if (kind === 'coach' && !v.level) e.level = L('ជ្រើសក្រុម', 'Choose the team');
    if (Object.keys(e).length) {
      setErrors(e);
      const first = Object.keys(EMPTY).find((k) => e[k]);
      setTimeout(() => /** @type {HTMLElement|null} */ (['gender', 'level'].includes(first) ? document.querySelector(`input[name="${first}"]`) : document.getElementById(`f-${first}`))?.focus(), 0);
      return;
    }
    setBusy(true); setFormError(null);
    const nn = (x) => (x === '' ? null : x);
    const body = {
      last_name_km: v.last_name_km.trim(), given_name_km: v.given_name_km.trim(), last_name_en: v.last_name_en.trim(), given_name_en: v.given_name_en.trim(),
      gender: v.gender, nationality: v.nationality, date_of_birth: v.date_of_birth, phone: nn(v.phone),
      department_id: v.department_id ? Number(v.department_id) : null, sport_id: v.sport_id ? Number(v.sport_id) : null,
      [CODE_COL[kind]]: nn(v.code.trim()), joined_on: nn(v.joined_on), attributes: Object.fromEntries(Object.entries(v.attributes || {}).filter(([k]) => k.trim())),
      ...(kind === 'athlete' ? { level: v.level, coach_id: v.coach_id ? Number(v.coach_id) : null, national_id: nn(v.national_id), address: nn(v.address) }
        : { email: nn(v.email.trim()), qualification: nn(v.qualification), ...(kind === 'coach' ? { level: v.level } : {}) }),
      ...(ROLE_TARGET[role].extra || {}),
    };
    const base = KIND_BASE[kind];
    try {
      const saved = editing ? await api.patch(`/${base}/${id}`, body) : await api.post(`/${base}`, body);
      if (photo) {
        const form = new FormData(); form.append('photo', photo);
        try { await api.upload(`/${base}/${saved.id}/photo`, form); } catch (err) { fb.error(err, L('បានរក្សាទុក ប៉ុន្តែមិនអាចផ្ទុករូបថតឡើងបានទេ', 'Saved, but the photo could not be uploaded')); }
      }
      fb.success(editing ? L('បានរក្សាទុក', 'Changes saved') : L('បានបង្កើតសមាជិក', 'Person created'),
        !editing && saved.status === 'pending' ? L('កំណត់ត្រានេះរង់ចាំការអនុម័ត។', 'This record is waiting for approval.') : nm(saved, 'full_name'));
      nav(`/${base}/${saved.id}`);
    } catch (err) {
      setErrors(err.fields || {}); setFormError(err.message);
    } finally { setBusy(false); }
  };

  const currentPhoto = editing && existing.data?.has_photo ? api.photo(`/${editBase}/${id}/photo`, 'view') : null;

  return (
    <>
      <BasicDataHeader crumbs={[{ label: L('បញ្ជីសមាជិក', 'People list'), to: '/people' }, { label: editing ? L('កែប្រែ', 'Edit') : L('បង្កើត', 'Create') }]} />
      <Panel title={editing ? L('កែប្រែសមាជិក', 'Edit Person') : L('បង្កើតសមាជិក', 'Create Person')} icon={FilePlus2} controls bodyClass="">
        <form onSubmit={submit} noValidate className="personform">
          <h2 className="personform__title">{editing ? L('កែប្រែសមាជិក', 'Edit Person') : L('បង្កើតសមាជិក', 'Create Person')}</h2>
          <button type="button" className="photo-box photo-box--sm" onClick={() => fileRef.current?.click()} aria-label={L('ជ្រើសរូបថត', 'Choose a photo')}>
            {preview || currentPhoto ? <img src={preview || currentPhoto} alt="" /> : <UserRound className="photo-box__silhouette" aria-hidden="true" />}
            <span className="photo-box__tag"><Camera aria-hidden="true" />{preview || currentPhoto ? L('ប្ដូរ', 'change') : L('ថ្មី', 'new')}</span>
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} onChange={(e) => { setPicked(e.target.files?.[0] || null); e.target.value = ''; }} />
          {picked && <ImageCropper file={picked} shapes={PHOTO_SHAPES} title={L('កាត់រូបថត', 'Crop the photo')} onCancel={() => setPicked(null)} onDone={(f) => { setPicked(null); setPhoto(f); }} />}

          <div className="role-tiles" role="radiogroup" aria-label={L('តួនាទី', 'Role')}>
            {tileRoles.map((r) => (
              <label key={r} className={`role-tile role-tile--${r} ${role === r ? 'is-selected' : ''}`}>
                <User aria-hidden="true" />
                <span>{L(...PERSON_ROLE[r])}</span>
                <input type="radio" name="person-role" value={r} checked={role === r} onChange={() => setRole(r)} />
              </label>
            ))}
          </div>

          <div className="personform__body">
            <div className="personform__section">{L('ព័ត៌មានមូលដ្ឋាន', 'Basic Information')}</div>
            <div className="hform">
              {formError && <div className="form-error" role="alert">{formError}</div>}
              <HRow label={L('នាមត្រកូលជាភាសាខ្មែរ', 'Last Name In Khmer')} required name="last_name_km" error={errors.last_name_km}><input className="nstc-input" {...p('last_name_km')} value={v.last_name_km} onChange={set('last_name_km')} /></HRow>
              <HRow label={L('នាមខ្លួនជាភាសាខ្មែរ', 'Given Name In Khmer')} required name="given_name_km" error={errors.given_name_km}><input className="nstc-input" {...p('given_name_km')} value={v.given_name_km} onChange={set('given_name_km')} /></HRow>
              <HRow label={L('នាមត្រកូលជាភាសាអង់គ្លេស', 'Last Name In English')} required name="last_name_en" error={errors.last_name_en}><input className="nstc-input" {...p('last_name_en')} value={v.last_name_en} onChange={set('last_name_en')} /></HRow>
              <HRow label={L('នាមខ្លួនជាភាសាអង់គ្លេស', 'Given Name In English')} required name="given_name_en" error={errors.given_name_en}><input className="nstc-input" {...p('given_name_en')} value={v.given_name_en} onChange={set('given_name_en')} /></HRow>
              <HRow label={L('ភេទ', 'Gender')} required name="gender" error={errors.gender}>
                <div className="radio-row" role="radiogroup" id="f-gender">
                  {[['female', 'ស្រី', 'Female'], ['male', 'ប្រុស', 'Male']].map(([k, km, en]) => <label key={k} className="nstc-check"><input type="radio" name="gender" value={k} checked={v.gender === k} onChange={set('gender')} />{L(km, en)}</label>)}
                </div>
              </HRow>
              {(kind === 'athlete' || kind === 'coach') && (
                <HRow label={kind === 'athlete' ? L('ប្រភេទកីឡាករ', 'Athlete Type') : L('ក្រុម', 'Team')} required name="level" error={errors.level}>
                  <div className="radio-row" role="radiogroup" id="f-level">
                    {['development', 'senior'].map((k) => <label key={k} className="nstc-check" title={LEVEL[k][1]}><input type="radio" name="level" value={k} checked={v.level === k} onChange={set('level')} />{LEVEL[k][0]}</label>)}
                  </div>
                </HRow>
              )}
              <HRow label={L('សញ្ជាតិ', 'Nationality')} required name="nationality" error={errors.nationality}>
                <select className="nstc-select" {...p('nationality')} value={v.nationality} onChange={set('nationality')}>
                  {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </select>
              </HRow>
              <HRow label={L('ថ្ងៃខែឆ្នាំកំណើត', 'Date of Birth')} required name="date_of_birth" error={errors.date_of_birth} hint={L('ទម្រង់កាលបរិច្ឆេទ៖ dd-mm-yyyy', 'Date format: dd-mm-yyyy')}>
                <input className="nstc-input" type="date" {...p('date_of_birth')} value={v.date_of_birth} onChange={set('date_of_birth')} max={new Date().toISOString().slice(0, 10)} />
              </HRow>
              <HRow label={L('លេខទូរស័ព្ទ', 'Phone Number')} name="phone" error={errors.phone}><input className="nstc-input" type="tel" {...p('phone')} value={v.phone} onChange={set('phone')} /></HRow>
              {kind !== 'athlete' && <HRow label={L('អ៊ីមែល', 'Email')} name="email" error={errors.email}><input className="nstc-input" type="email" {...p('email')} value={v.email} onChange={set('email')} /></HRow>}
            </div>

            <div className="personform__section">{L('ព័ត៌មានក្រុម', 'Team Information')}</div>
            <div className="hform">
              <HRow label={L('អង្គភាព', 'Organization')} name="department_id" error={errors.department_id}>
                <select className="nstc-select" {...p('department_id')} value={v.department_id} onChange={set('department_id')}>
                  <option value="">—</option>{departments.map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}
                </select>
              </HRow>
              <HRow label={L('ប្រភេទកីឡា', 'Sport')} name="sport_id" error={errors.sport_id}>
                <select className="nstc-select" {...p('sport_id')} value={v.sport_id} onChange={set('sport_id')}>
                  <option value="">—</option>{sports.filter((s) => s.status === 'active' || s.id === Number(v.sport_id)).map((s) => <option key={s.id} value={s.id}>{nm(s)}</option>)}
                </select>
              </HRow>
              {kind === 'athlete' && (
                <HRow label={L('គ្រូបង្វឹក', 'Coach')} name="coach_id" error={errors.coach_id}>
                  <select className="nstc-select" {...p('coach_id')} value={v.coach_id} onChange={set('coach_id')}>
                    <option value="">—</option>{coaches.map((c) => <option key={c.id} value={c.id}>{nm(c, 'full_name')}</option>)}
                  </select>
                </HRow>
              )}
            </div>

            <details className="personform__more" open={editing}>
              <summary>{L('ព័ត៌មានបន្ថែម (ស្រេចចិត្ត)', 'Additional information (optional)')}</summary>
              <div className="hform">
                <HRow label={L('លេខកូដ', 'Code')} name="code" error={errors[CODE_COL[kind]]}><input className="nstc-input" {...p('code')} value={v.code} onChange={set('code')} /></HRow>
                {kind === 'athlete' && <HRow label={L('លេខអត្តសញ្ញាណប័ណ្ណ', 'National ID')} name="national_id" error={errors.national_id}><input className="nstc-input" {...p('national_id')} value={v.national_id} onChange={set('national_id')} /></HRow>}
                {kind !== 'athlete' && <HRow label={L('គុណវុឌ្ឍិ', 'Qualification')} name="qualification" error={errors.qualification}><input className="nstc-input" {...p('qualification')} value={v.qualification} onChange={set('qualification')} /></HRow>}
                <HRow label={L('ថ្ងៃចូល', 'Joined on')} name="joined_on" error={errors.joined_on}><input className="nstc-input" type="date" {...p('joined_on')} value={v.joined_on} onChange={set('joined_on')} /></HRow>
                {kind === 'athlete' && <HRow label={L('អាសយដ្ឋាន', 'Address')} name="address" error={errors.address}><input className="nstc-input" {...p('address')} value={v.address} onChange={set('address')} /></HRow>}
                <HRow label={L('ព័ត៌មានបន្ថែម', 'Additional details')} name="attributes"><AttributesEditor value={v.attributes} onChange={(attributes) => setV({ ...v, attributes })} /></HRow>
              </div>
            </details>
          </div>
          <div className="hform__foot">
            <button type="button" className="nstc-btn" onClick={() => nav(-1)}>{L('ត្រឡប់', 'Back')}</button>
            <button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Submit')}</button>
          </div>
        </form>
      </Panel>
    </>
  );
}
