// The form of a submission (Submitted Form tab), laid out in two columns like the original system's form.
//  - New submission: an empty form. What is entered goes on the person's own record; boxes left empty keep what is there.
//  - Renew submission: filled in with the person's details as they are now, so only the event has to be chosen.
//  - Editing a submission: what was sent for that event.
// The same person is always updated; a submission never adds a second one.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Save, Camera, UserRound, FilePlus2, RefreshCw, Pencil, Info } from 'lucide-react';
import { api } from '../lib/api.js';
import { useI18n, MARITAL, OCCUPATION, TEAM_PROGRAMME, LEVEL } from '../lib/i18n.jsx';
import { useAuth } from '../lib/auth.jsx';
import { useFetch, useOptions } from '../lib/hooks.js';
import { Panel, Loading, ErrorState, Spinner, useFeedback } from '../components/ui.jsx';
import { BasicDataHeader, HRow } from '../components/BasicData.jsx';
import ImageCropper, { PHOTO_SHAPES } from '../components/ImageCropper.jsx';

const read = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
/** Immutable set of a nested value ("address.house"). */
const write = (obj, path, value) => {
  const [head, ...rest] = path.split('.');
  return { ...(obj || {}), [head]: rest.length ? write(obj?.[head], rest.join('.'), value) : value };
};
/** Boxes that hold a number: the lowest and highest value. Khmer digits are fine. */
const YEAR = [1950, 2100];
const RANGE = { height_cm: [50, 260], weight_kg: [15, 300], started_year: YEAR, national_team_year: YEAR, 'certificate.year': YEAR, 'sea_last.year': YEAR, 'national_championship.year': YEAR };
const toNumber = (x) => Number(String(x).trim().replace(/[០-៩]/g, (d) => String(d.charCodeAt(0) - 0x17e0)));
const TEAM_LEVEL = { national: 'senior', development: 'development' };

/** @param {{ base: 'athletes'|'coaches'|'officials', mode: 'new'|'renew'|'edit' }} props */
export default function SubmissionForm({ base, mode }) {
  const { id, sid } = useParams();
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const athlete = base === 'athletes';
  const person = useFetch(`/${base}/${id}`);
  const form = useFetch(`/${base}/${id}/submissions/form`);
  const list = useFetch(mode === 'edit' ? `/${base}/${id}/submissions` : null);
  const sports = useOptions('/sports');
  const [v, setV] = useState(/** @type {Record<string, any>|null} */ (null));
  const [event, setEvent] = useState('');
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [picked, setPicked] = useState(null); // chosen, waiting to be cropped
  const [preview, setPreview] = useState(null);
  const fileRef = useRef(null);
  const editing = mode === 'edit' ? (list.data || []).find((s) => String(s.id) === sid) : null;

  useEffect(() => {
    if (!form.data || (mode === 'edit' && !editing)) return;
    setV((cur) => cur ?? (mode === 'new' ? {} : mode === 'renew' ? form.data.details : editing.details || form.data.details));
    if (mode === 'renew') setEvent((cur) => cur || String(form.data.suggested_id ?? ''));
    if (mode === 'edit') setEvent((cur) => cur || String(editing.programme?.id ?? ''));
  }, [form.data, editing, mode]);
  useEffect(() => {
    if (!photo) { setPreview(null); return undefined; }
    const url = URL.createObjectURL(photo); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const failed = [person, form, list].find((f) => f.error);
  if (failed) return <ErrorState error={failed.error} onRetry={failed.reload} />;
  if (mode === 'edit' && list.data && !editing) return <ErrorState error={new Error(L('រកមិនឃើញការដាក់ស្នើនេះទេ', 'This submission was not found'))} />;
  if (!person.data || !form.data || !v) return <Loading />;
  const r = person.data;
  const back = `/${base}/${id}?tab=submitted`;
  const title = mode === 'new' ? L('ដាក់ស្នើថ្មី', 'New Submission') : mode === 'renew' ? L('បន្តការដាក់ស្នើ', 'Renew Submission') : L('កែប្រែការដាក់ស្នើ', 'Edit Submission');
  const eventLabel = (e) => `${L(...TEAM_PROGRAMME[e.team])} (${e.season})`;
  // One submission per event: the ones already sent are opened from the list instead.
  const choices = form.data.events.filter((e) => !e.submission_id || e.submission_id === editing?.id);
  const chosen = choices.find((e) => String(e.id) === event);
  const newLevel = athlete && chosen && chosen.season >= new Date().getFullYear() && TEAM_LEVEL[chosen.team] && TEAM_LEVEL[chosen.team] !== r.level ? TEAM_LEVEL[chosen.team] : null;

  const set = (path, value) => { setV((cur) => write(cur, path, value)); setErrors((e) => ({ ...e, [path]: undefined })); };
  const props = (path) => ({ id: `f-${path}`, 'aria-invalid': /** @type {any} */ (errors[path] ? 'true' : undefined), 'aria-describedby': errors[path] ? `e-${path}` : undefined });
  /**
   * One row with a text box. Numbers may be typed with Khmer digits; the server keeps them as 0–9.
   * @param {string} path @param {string} km @param {string} en
   * @param {{ hint?: string, max?: number, numeric?: boolean, disabled?: boolean, type?: string }} [o]
   */
  const box = (path, km, en, { hint, max = 120, numeric, disabled, type = 'text' } = {}) => (
    <HRow key={path} label={L(km, en)} name={path} hint={hint} error={errors[path]}>
      <input className="nstc-input" {...props(path)} type={type} inputMode={numeric ? 'decimal' : undefined} maxLength={max} disabled={disabled}
        value={disabled ? '' : read(v, path) ?? ''} onChange={(e) => set(path, e.target.value)} />
    </HRow>
  );
  const radios = (path, km, en, options, required = false) => (
    <HRow key={path} label={L(km, en)} required={required} name={path} error={errors[path]}>
      <div className="radio-row" role="radiogroup" id={`f-${path}`} aria-label={L(km, en)}>
        {options.map(([value, label]) => <label key={value} className="nstc-check"><input type="radio" name={`s-${path}`} checked={read(v, path) === value} onChange={() => set(path, value)} />{label}</label>)}
      </div>
    </HRow>
  );
  const example = (x) => L(`ឧទាហរណ៍៖ ${x}`, `Example: ${x}`);
  const occupation = v.occupation || '';
  const study = ['student', 'university'].includes(occupation);
  const works = Boolean(occupation) && occupation !== 'none' && !study;

  const submit = async (ev) => {
    ev.preventDefault();
    const e = {};
    if (!event) e.programme_id = L('ជ្រើសព្រឹត្តិការណ៍', 'Choose the event');
    if (!v.marital_status) e.marital_status = L('ជ្រើសស្ថានភាពគ្រួសារ', 'Choose the family status');
    for (const [path, [min, max]] of Object.entries(RANGE)) {
      const given = read(v, path);
      if (given == null || String(given).trim() === '') continue;
      const n = toNumber(given);
      if (!(n >= min && n <= max) || (min === 1950 && !Number.isInteger(n))) e[path] = L(`បញ្ចូលលេខពី ${min} ដល់ ${max}`, `Enter a number from ${min} to ${max}`);
    }
    const show = (errs, message) => {
      setErrors(errs); setFormError(message);
      const first = Object.keys(errs)[0];
      setTimeout(() => {
        const el = first && document.getElementById(`f-${first}`);
        /** @type {HTMLElement|null} */ (el?.matches('input, select') ? el : el?.querySelector('input'))?.focus();
      }, 0);
    };
    if (Object.keys(e).length) { show(e, L('សូមពិនិត្យព័ត៌មានដែលមានសារពណ៌ក្រហម', 'Check the details marked in red')); return; }
    setBusy(true); setFormError(null);
    const body = { programme_id: Number(event), details: v };
    try {
      const saved = mode === 'edit' ? await api.put(`/${base}/${id}/submissions/${sid}`, body) : await api.post(`/${base}/${id}/submissions`, { ...body, kind: mode });
      if (photo) {
        const f = new FormData(); f.append('photo', photo);
        try { await api.upload(`/${base}/${id}/photo`, f); } catch (err) { fb.error(err, L('បានរក្សាទុក ប៉ុន្តែមិនអាចផ្ទុករូបថតឡើងបានទេ', 'Saved, but the photo could not be uploaded')); }
      }
      fb.success(mode === 'edit' ? L('បានរក្សាទុក', 'Submission saved') : L('បានដាក់ស្នើ', 'Submission sent'),
        saved.status === 'requesting' ? L('រង់ចាំការពិនិត្យពីអ្នកគ្រប់គ្រង', 'Waiting for an administrator to review it') : undefined);
      nav(back);
    } catch (err) {
      show(Object.fromEntries(Object.entries(err.fields || {}).map(([k, m]) => [k.replace(/^details\./, ''), m])), err.message);
      setBusy(false);
    }
  };

  const currentPhoto = r.has_photo ? api.photo(`/${base}/${id}/photo`, 'view') : null;
  return (
    <>
      <BasicDataHeader crumbs={[{ label: L('បញ្ជីសមាជិក', 'People list'), to: '/people' }, { label: nm(r, 'full_name'), to: back }, { label: title }]} />
      <Panel title={title} icon={mode === 'new' ? FilePlus2 : mode === 'renew' ? RefreshCw : Pencil} controls bodyClass="">
        <form onSubmit={submit} noValidate className="subform">
          <div className="subform__who">
            <button type="button" className="photo-box photo-box--sm" onClick={() => fileRef.current?.click()} aria-label={L('ជ្រើសរូបថត', 'Choose a photo')}>
              {preview || currentPhoto ? <img src={preview || currentPhoto} alt="" /> : <UserRound className="photo-box__silhouette" aria-hidden="true" />}
              <span className="photo-box__tag"><Camera aria-hidden="true" />{preview || currentPhoto ? L('ប្ដូរ', 'change') : L('ថ្មី', 'new')}</span>
            </button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => { setPicked(e.target.files?.[0] || null); e.target.value = ''; }} />
            <div>
              <h2>{r.full_name_km}</h2><p>{r.full_name_en}</p>
              <p className="subform__note"><Info size={16} aria-hidden="true" /><span>{mode === 'new'
                ? L('ទម្រង់ទទេសម្រាប់បំពេញថ្មី។ ប្រអប់ដែលទុកទទេ នឹងរក្សាព័ត៌មានដែលមានស្រាប់របស់សមាជិកនេះ។', 'An empty form to fill in. Boxes left empty keep what is already on this person’s record.')
                : mode === 'renew'
                  ? L('ព័ត៌មានដែលមានស្រាប់ត្រូវបានបំពេញរួចហើយ។ ជ្រើសព្រឹត្តិការណ៍ថ្មី ពិនិត្យព័ត៌មាន រួចចុច «ដាក់ស្នើ»។ មិនបង្កើតសមាជិកថ្មីទេ។',
                    'The existing details are already filled in. Choose the new event, check the details and press Submit. No new person is created.')
                  : L('កែតម្រូវព្រឹត្តិការណ៍ ឬព័ត៌មាន រួចចុច «ដាក់ស្នើ»។', 'Correct the event or the details, then press Submit.')}</span></p>
            </div>
          </div>
          {picked && <ImageCropper file={picked} shapes={PHOTO_SHAPES} title={L('កាត់រូបថត', 'Crop the photo')} onCancel={() => setPicked(null)} onDone={(f) => { setPicked(null); setPhoto(f); }} />}
          {formError && <div className="form-error" role="alert">{formError}</div>}

          <div className="subform__cols">
            <div className="subform__col">
              <HRow label={L('ព្រឹត្តិការណ៍', 'Event')} required name="programme_id" error={errors.programme_id}
                hint={newLevel ? L(`កីឡាករនឹងប្ដូរទៅ ${LEVEL[newLevel][0]} តាមព្រឹត្តិការណ៍នេះ`, `The athlete type changes to ${LEVEL[newLevel][1]} with this event`) : undefined}>
                <select className="nstc-select" {...props('programme_id')} value={event} onChange={(e) => { setEvent(e.target.value); setErrors({ ...errors, programme_id: undefined }); }}>
                  <option value="">—</option>{choices.map((e) => <option key={e.id} value={e.id}>{eventLabel(e)}</option>)}
                </select>
                {mode === 'renew' && !form.data.suggested_id && (
                  <span className="nstc-field__hint">{L('មិនទាន់មានព្រឹត្តិការណ៍ឆ្នាំថ្មីសម្រាប់ក្រុមដដែលទេ។ ', 'The same team has no event for a new year yet. ')}
                    {can('teams.manage') ? <Link to="/settings/teams">{L('បន្ថែមរដូវកាលក្រុម', 'Add a team season')}</Link>
                      : L('អ្នកគ្រប់គ្រងអាចបន្ថែមបាន។', 'An administrator can add it.')}</span>)}
              </HRow>
              {box('height_cm', 'កម្ពស់ (ស.ម)', 'Height (cm)', { numeric: true, max: 6, hint: example('170') })}
              {box('weight_kg', 'ទម្ងន់ (គ.ក)', 'Weight (kg)', { numeric: true, max: 6, hint: example('50') })}
              {box('shoe_size', 'ទំហំស្បែកជើង', 'Shoe size', { max: 10 })}
              {box('shirt_size', 'ទំហំអាវ', 'Shirt size', { max: 10 })}
              {box('pants_size', 'ទំហំខោ', 'Short size', { max: 10 })}
              <HRow label={L('ប្រភេទកីឡា', 'Sport')} name="sport_id" error={errors.sport_id}>
                <select className="nstc-select" {...props('sport_id')} value={v.sport_id ?? ''} onChange={(e) => set('sport_id', e.target.value ? Number(e.target.value) : null)}>
                  <option value="">—</option>{sports.filter((s) => s.status === 'active' || s.id === v.sport_id).map((s) => <option key={s.id} value={s.id}>{nm(s)}</option>)}
                </select>
              </HRow>
              {box('discipline', 'វិញ្ញាសា', 'Competition / discipline')}
              {box('address.house', 'ផ្ទះលេខ', 'House number', { max: 30 })}
              {box('address.street', 'ផ្លូវលេខ', 'Street', { max: 60 })}
              {box('address.village', 'ភូមិ', 'Village / group', { max: 80 })}
              {box('address.commune', 'ឃុំ/សង្កាត់', 'Commune / Sangkat', { max: 80 })}
              {box('address.district', 'ស្រុក/ខណ្ឌ', 'District / Khan', { max: 80 })}
              {box('address.province', 'រាជធានី/ខេត្ត', 'City / Province', { max: 80 })}
              {radios('marital_status', 'ស្ថានភាពគ្រួសារ', 'Family status', Object.entries(MARITAL).map(([k, l]) => [k, L(...l)]), true)}
              {box('phone', 'លេខទូរស័ព្ទ', 'Phone number', { type: 'tel', max: 20 })}
              {athlete ? box('started_year', 'ចាប់ផ្ដើមហ្វឹកហាត់នៅឆ្នាំ', 'Started training in', { numeric: true, max: 4, hint: example('2018') })
                : box('started_year', 'ចូលបង្ហាត់នៅឆ្នាំ', 'Started coaching in', { numeric: true, max: 4, hint: example('2018') })}
            </div>
            <div className="subform__col">
              {box('club', 'ក្នុងសមាគម ឬក្លឹប', 'Sport team or club', { max: 160 })}
              {box('national_team_year', 'ជាប់ជម្រើសជាតិឆ្នាំ', 'Joined the national team in', { numeric: true, max: 4 })}
              <HRow label={L('មុខរបរ', 'Occupation')} name="occupation" error={errors.occupation}>
                <select className="nstc-select" {...props('occupation')} value={occupation}
                  onChange={(e) => { setV({ ...v, occupation: e.target.value, position: '', workplace: '', study_level: '', academic_year: '' }); setErrors({ ...errors, occupation: undefined }); }}>
                  <option value="">—</option>{Object.entries(OCCUPATION).map(([k, l]) => <option key={k} value={k}>{L(...l)}</option>)}
                </select>
              </HRow>
              {works && box('position', 'តួនាទី', 'Position')}
              {study ? box('workplace', occupation === 'student' ? 'សាលា' : 'សាកលវិទ្យាល័យ', occupation === 'student' ? 'School' : 'University', { max: 160 })
                : box('workplace', 'កន្លែងប្រកបមុខរបរ', 'Place of business', { max: 160, disabled: !works, hint: occupation ? undefined : L('ជ្រើសមុខរបរជាមុនសិន', 'Choose the occupation first') })}
              {study && box('study_level', occupation === 'student' ? 'ថ្នាក់ទី' : 'ឆ្នាំទី', occupation === 'student' ? 'Grade' : 'Year of study', { max: 20 })}
              {study && box('academic_year', 'ឆ្នាំសិក្សា', 'Academic year', { max: 20 })}
              {athlete ? <>
                {box('best_result.result', 'ឯតទគ្គកម្មល្អបំផុតចុងក្រោយ', 'Latest best result')}
                {box('best_result.competition', 'ក្នុងការប្រកួត', 'At competition', { max: 160 })}
                {box('best_result.venue', 'ទីកន្លែងប្រកួត', 'Venue')}
              </> : <>
                {box('certificate.name', 'ឈ្មោះសញ្ញាបត្រ', 'Certificate name', { max: 160 })}
                {box('certificate.year', 'ឆ្នាំទទួលសញ្ញាបត្រ', 'Certificate year', { numeric: true, max: 4 })}
                {box('certificate.issuer', 'ចេញដោយ', 'Certificate by', { max: 160 })}
              </>}
              {radios('sea_participated', 'ធ្លាប់ចូលរួមស៊ីហ្គេម', 'Joined the SEA Games', [['yes', L('ធ្លាប់', 'Yes')], ['no', L('មិនធ្លាប់', 'No')]])}
              {v.sea_participated !== 'no' && <>
                {box('sea_last.year', 'ឆ្នាំចូលរួមស៊ីហ្គេមចុងក្រោយ', 'Last SEA Games: year', { numeric: true, max: 4 })}
                {box('sea_last.result', 'មេដាយស៊ីហ្គេមចុងក្រោយ', 'Last SEA Games: medals', { max: 80 })}
              </>}
              {box('national_championship.year', 'ឆ្នាំប្រកួតថ្នាក់ជាតិចុងក្រោយ', 'Last national event: year', { numeric: true, max: 4 })}
              {box('national_championship.venue', 'ទីកន្លែងប្រកួតថ្នាក់ជាតិ', 'Last national event: at')}
              {box('national_championship.rank', 'ចំណាត់ថ្នាក់ប្រកួតថ្នាក់ជាតិ', 'Last national event: ranking', { max: 60 })}
            </div>
          </div>
          <div className="hform__foot">
            <button type="button" className="nstc-btn" onClick={() => nav(back)}>{L('ត្រឡប់', 'Back')}</button>
            <button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('ដាក់ស្នើ', 'Submit')}</button>
          </div>
        </form>
      </Panel>
    </>
  );
}
