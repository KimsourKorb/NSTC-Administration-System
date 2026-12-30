// Tabs of a person's page (original system): Biography, Passport, Media Pictures, License.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Save, Plus, Upload, XCircle, CheckCircle2, Trash2, Pencil, Eye, FileText, ImagePlus, Ban, Crop, UserSquare2, X, RefreshCw } from 'lucide-react';
import { api } from '../lib/api.js';
import { useI18n, VERIFICATION, TEAM_PROGRAMME } from '../lib/i18n.jsx';
import { useFetch, useOptions } from '../lib/hooks.js';
import { fmtDate, fmtSize } from '../lib/format.js';
import { countryOptions, countryName } from '../lib/countries.js';
import { Panel, Pill, Loading, ErrorState, EmptyState, Spinner, Modal, useFeedback } from '../components/ui.jsx';
import { HRow, fieldProps } from '../components/BasicData.jsx';
import ImageCropper, { CropFileInput, DOCUMENT_SHAPES, MEDIA_SHAPES } from '../components/ImageCropper.jsx';

const KIND = { athletes: 'athlete', coaches: 'coach', officials: 'official' };

/* ---------------------------------------------------------------- Biography ---------------------------------------------------------------- */

const BIO = ['former_names', 'occupation_note', 'spouse_children', 'birth_city', 'residence', 'higher_education', 'foreign_languages', 'blood_group',
  'citizenship', 'current_job', 'father_name', 'father_job', 'mother_name', 'mother_job', 'national_league', 'facebook', 'telegram'];

export function BiographyTab({ base, person, canEdit, onSaved }) {
  const { L, lang } = useI18n();
  const fb = useFeedback();
  const countries = useMemo(() => countryOptions(lang), [lang]);
  /** @returns {Record<string, any>} */
  const start = () => ({ ...Object.fromEntries(BIO.map((k) => [k, person.profile?.[k] ?? ''])), nationality: person.nationality || 'KH' });
  const [v, setV] = useState(start);
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setV(start()); }, [person.id, person.updated_at]);
  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };
  const p = (k) => ({ ...fieldProps(k, errors), disabled: !canEdit });
  const dirty = JSON.stringify(v) !== JSON.stringify(start());

  const save = async (ev) => {
    ev.preventDefault();
    if (!v.nationality) { setErrors({ nationality: L('ជ្រើសសញ្ជាតិ', 'Choose a nationality') }); return; }
    setBusy(true); setFormError(null);
    const { nationality, ...bio } = v;
    try {
      // The profile is saved whole: keep the details entered for the printable forms.
      await api.patch(`/${base}/${person.id}`, { nationality, profile: { ...(person.profile || {}), ...bio } });
      fb.success(L('បានរក្សាទុកជីវប្រវត្តិ', 'Biography saved')); onSaved();
    } catch (err) {
      const fields = Object.fromEntries(Object.entries(err.fields || {}).map(([k, m]) => [k.replace(/^profile\./, ''), m]));
      setErrors(fields); setFormError(err.message);
      const first = Object.keys(fields)[0]; if (first) setTimeout(() => document.getElementById(`f-${first}`)?.focus(), 0);
    } finally { setBusy(false); }
  };

  const text = (k, km, en, max = 200) => (
    <HRow key={k} label={L(km, en)} name={k} error={errors[k]}><input className="nstc-input" maxLength={max} {...p(k)} value={v[k]} onChange={set(k)} /></HRow>
  );
  return (
    <Panel title={L('ព័ត៌មានផ្ទាល់ខ្លួនបន្ថែម', 'Further Personal Information')} bodyClass="">
      <form onSubmit={save} noValidate>
        <div className="hform hform--wide">
          {formError && <div className="form-error" role="alert">{formError}</div>}
          {text('former_names', 'ឈ្មោះពីមុន (ឧ. ឈ្មោះមុនរៀបការ)', 'Former Names (e.g.: maiden name)')}
          {text('occupation_note', 'មុខរបរ', 'Occupation')}
          {text('spouse_children', 'ប្ដី/ប្រពន្ធ និងកូន', 'Spouse & Children', 500)}
          {text('birth_city', 'ទីក្រុង ទីកន្លែងកំណើត', 'City, Place Of Birth')}
          {text('residence', 'ទីក្រុង ប្រទេសរស់នៅ', 'City, Country Of Residence')}
          {text('higher_education', 'ការសិក្សាថ្នាក់ឧត្តម៖ ជំនាញ + គ្រឹះស្ថាន + ទីក្រុង ប្រទេស', 'Higher Education: Course + Institution + City, Country', 500)}
          <HRow label={L('ភាសាបរទេស', 'Foreign Languages')} name="foreign_languages" error={errors.foreign_languages}>
            <textarea className="nstc-textarea" rows={2} maxLength={500} {...p('foreign_languages')} value={v.foreign_languages} onChange={set('foreign_languages')} />
          </HRow>
          <HRow label={L('ក្រុមឈាម', 'Blood Type')} name="blood_group" error={errors.blood_group}>
            <select className="nstc-select" {...p('blood_group')} value={v.blood_group} onChange={set('blood_group')}>
              <option value="">—</option>{['A', 'B', 'AB', 'O'].map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </HRow>
          {text('citizenship', 'ពលរដ្ឋភាព', 'Citizenship', 100)}
          <HRow label={L('សញ្ជាតិ', 'Nationality')} required name="nationality" error={errors.nationality}>
            <select className="nstc-select" {...p('nationality')} value={v.nationality} onChange={set('nationality')}>
              {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>
          </HRow>
          {text('current_job', 'មុខរបរបច្ចុប្បន្ន', 'Current Job')}
          {text('father_name', 'ឈ្មោះឪពុក', 'Father Name', 120)}
          {text('father_job', 'មុខរបរឪពុក', 'Father Occupation', 120)}
          {text('mother_name', 'ឈ្មោះម្ដាយ', 'Mother Name', 120)}
          {text('mother_job', 'មុខរបរម្ដាយ', 'Mother Occupation', 120)}
          {text('national_league', 'លីគជាតិ', 'National League')}
          <div className="bio-social">
            <HRow label="Facebook" name="facebook" error={errors.facebook} hint={L('ឧ. www.facebook.com/wrestling', 'For example: www.facebook.com/wrestling')}>
              <input className="nstc-input" maxLength={200} {...p('facebook')} value={v.facebook} onChange={set('facebook')} />
            </HRow>
            <HRow label={L('ឈ្មោះ Telegram', 'Telegram Name')} name="telegram" error={errors.telegram} hint={L('ឧ. wrestling ឬលេខទូរស័ព្ទ', 'For example: wrestling, or a phone number')}>
              <input className="nstc-input" maxLength={64} {...p('telegram')} value={v.telegram} onChange={set('telegram')} />
            </HRow>
          </div>
        </div>
        {canEdit && (
          <div className="hform__foot">
            <button type="button" className="nstc-btn" disabled={!dirty || busy} onClick={() => { setV(start()); setErrors({}); setFormError(null); }}>{L('បោះបង់ការកែប្រែ', 'Undo changes')}</button>
            <button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy || !dirty} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Submit')}</button>
          </div>
        )}
      </form>
    </Panel>
  );
}

/* ---------------------------------------------------------- Passport and License ----------------------------------------------------------- */

const isImage = (d) => String(d.file_mime || '').startsWith('image/');
const today = () => new Date().toISOString().slice(0, 10);

function RejectDialog({ onClose, onReject }) {
  const { L } = useI18n();
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    if (!reason.trim()) { setError(L('សូមបញ្ជាក់មូលហេតុ', 'Give a reason')); return; }
    setBusy(true); try { await onReject(reason.trim()); } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title={L('បដិសេធឯកសារ', 'Reject this document')} onClose={onClose}
      footer={<><button type="button" className="nstc-btn" onClick={onClose}>{L('បោះបង់', 'Cancel')}</button>
        <button type="submit" form="reject-form" className="nstc-btn nstc-btn--danger" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <XCircle />}{L('បដិសេធ', 'Reject')}</button></>}>
      <form id="reject-form" onSubmit={submit} className="nstc-field">
        <label htmlFor="reject-reason">{L('មូលហេតុ (បង្ហាញទៅអង្គភាព)', 'Reason (shown to the organization)')}</label>
        <textarea id="reject-reason" className="nstc-textarea" rows={3} maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} autoFocus />
        {error && <span className="nstc-field__error" role="alert">{error}</span>}
      </form>
    </Modal>
  );
}

/** Passports or licences of one person: the list on the left, the form to add or edit on the right. */
export function DocumentTab({ base, person, docType, canCreate, canEdit, canApprove, canDelete }) {
  const { L, nm, lang } = useI18n();
  const fb = useFeedback();
  const passport = docType === 'passport';
  const list = useFetch('/documents', { holder_type: KIND[base], holder_id: person.id, doc_type: docType, pageSize: 50, sort: 'created_at', dir: 'desc' });
  const sports = useOptions(passport ? null : '/sports');
  const countries = useMemo(() => countryOptions(lang), [lang]);
  const empty = () => ({ doc_number: '', expiry_date: '', nationality: person.nationality || 'KH', school_year: '', sport_id: person.sport_id ? String(person.sport_id) : '' });
  const [editing, setEditing] = useState(null); // the document being edited, or null to add
  const [v, setV] = useState(empty);
  const [file, setFile] = useState(null);
  const [fileKey, setFileKey] = useState(0);
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({})); const [formError, setFormError] = useState(null); const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(null);
  const label = passport ? ['លិខិតឆ្លងដែន', 'Passport'] : ['អាជ្ញាប័ណ្ណ', 'License'];
  const allowed = editing ? canEdit : canCreate;

  const reset = () => { setEditing(null); setV(empty()); setFile(null); setFileKey((k) => k + 1); setErrors({}); setFormError(null); };
  const edit = (d) => {
    setEditing(d); setFile(null); setFileKey((k) => k + 1); setErrors({}); setFormError(null);
    setV({ doc_number: d.doc_number || '', expiry_date: d.expiry_date || '', nationality: d.nationality || person.nationality || 'KH', school_year: d.school_year || '', sport_id: d.sport_id ? String(d.sport_id) : '' });
    document.getElementById(`${docType}-form`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };
  const p = (k) => fieldProps(`${docType}_${k}`, Object.fromEntries(Object.entries(errors).map(([key, m]) => [`${docType}_${key}`, m])));

  const submit = async (e) => {
    e.preventDefault();
    const errs = {}; const req = L('ត្រូវបំពេញ', 'Required');
    if (passport && !v.doc_number.trim()) errs.doc_number = req;
    if (passport && !v.expiry_date) errs.expiry_date = req;
    if (!passport && !editing && !file) errs.file = L('ជ្រើសឯកសារវិញ្ញាបនបត្រ', 'Choose the certificate file');
    if (Object.keys(errs).length) { setErrors(errs); return; }
    const form = new FormData();
    if (!editing) { form.append('holder_type', KIND[base]); form.append('holder_id', String(person.id)); form.append('doc_type', docType); }
    const fields = passport ? { doc_number: v.doc_number.trim(), expiry_date: v.expiry_date, nationality: v.nationality } : { school_year: v.school_year, sport_id: v.sport_id };
    for (const [k, val] of Object.entries(fields)) form.append(k, val ?? '');
    if (file) form.append('file', file);
    setBusy(true); setFormError(null);
    try {
      const saved = editing ? await api.upload(`/documents/${editing.id}`, form, 'PATCH') : await api.upload('/documents', form);
      fb.success(editing ? L('បានរក្សាទុក', 'Changes saved') : L(`បានបន្ថែម${label[0]}`, `${label[1]} added`),
        !editing && saved.verification === 'requesting' ? L('រង់ចាំការផ្ទៀងផ្ទាត់ពីអ្នកគ្រប់គ្រង', 'Waiting for an administrator to verify it') : undefined);
      reset(); list.reload();
    } catch (err) { setErrors(err.fields || {}); setFormError(err.message); } finally { setBusy(false); }
  };
  const verify = async (d) => {
    try { await api.post(`/documents/${d.id}/verify`, { verification: 'verified' }); fb.success(L('បានទទួលយក', 'Accepted')); list.reload(); } catch (err) { fb.error(err); }
  };
  const remove = async (d) => {
    if (!(await fb.confirm({ title: L(`លុប${label[0]}នេះ?`, `Delete this ${label[1].toLowerCase()}?`), body: d.doc_number || fmtDate(d.school_year) || '', confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/documents/${d.id}`); fb.success(L('បានលុប', 'Deleted')); if (editing?.id === d.id) reset(); list.reload(); } catch (err) { fb.error(err); }
  };

  const fileCell = (d) => (d.has_file ? (
    <a href={api.url(`/documents/${d.id}/file`)} target="_blank" rel="noopener noreferrer" className="doc-thumb" title={d.file_name}>
      {isImage(d) ? <img src={api.url(`/documents/${d.id}/preview`, { v: d.updated_at })} alt={L(`រូបភាព${label[0]}`, `${label[1]} scan`)} loading="lazy" />
        : <span className="doc-thumb__file"><FileText />{d.file_name}</span>}
    </a>
  ) : <span className="nstc-field__hint">{L('គ្មានឯកសារ', 'No file')}</span>);
  const state = (d) => (<>
    <Pill kind={VERIFICATION[d.verification]?.[2]}>{L(...VERIFICATION[d.verification])}</Pill>
    {d.verification === 'rejected' && d.rejection_reason && <div className="nstc-field__hint">{d.rejection_reason}</div>}
    {passport && d.expiry_date && d.expiry_date < today() && <div><Pill kind="danger">{L('ផុតកំណត់', 'Expired')}</Pill></div>}
  </>);
  const actions = (d) => (
    <span className="row-actions">
      {canEdit && <button type="button" className="nstc-btn nstc-btn--sm doc-btn--edit" onClick={() => edit(d)}><Pencil />{L('កែ', 'edit')}</button>}
      {canApprove && d.verification !== 'verified' && <button type="button" className="nstc-btn nstc-btn--sm doc-btn--accept" onClick={() => verify(d)}><CheckCircle2 />{L('ទទួលយក', 'accept')}</button>}
      {canApprove && d.verification !== 'rejected' && <button type="button" className="nstc-btn nstc-btn--sm doc-btn--reject" onClick={() => setRejecting(d)}><Ban />{L('បដិសេធ', 'reject')}</button>}
      {canDelete && <button type="button" className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => remove(d)} aria-label={L('លុប', 'Delete')}><Trash2 /></button>}
    </span>
  );

  return (
    <div className="doc-tab">
      <Panel title={L(`បញ្ជី${label[0]}`, `${label[1]} List`)} bodyClass="">
        {list.loading && !list.data ? <Loading /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data.data.length ? <EmptyState title={L('មិនទាន់មានទិន្នន័យ', 'No data available')} /> : (
          <div className="nstc-tablewrap">
            <table className="nstc-table doc-table">
              <thead>{passport
                ? <tr><th>{L('រូបភាព', 'Image')}</th><th>{L('លេខ', 'Number')}</th><th>{L('ស្ថានភាព', 'State')}</th><th>{L('សុពលភាព', 'Valid until')}</th><th>{L('សកម្មភាព', 'Actions')}</th></tr>
                : <tr><th>{L('ឆ្នាំសិក្សា', 'School Year')}</th><th>{L('វិញ្ញាបនបត្រ', 'Certificate')}</th><th>{L('ស្ថានភាព', 'State')}</th><th>{L('ប្រភេទកីឡា', 'Sport Training')}</th><th>{L('សកម្មភាព', 'Action')}</th></tr>}
              </thead>
              <tbody>{list.data.data.map((d) => (
                <tr key={d.id} className={editing?.id === d.id ? 'is-focus' : ''}>
                  {passport ? <>
                    <td>{fileCell(d)}</td>
                    <td><strong>{d.doc_number}</strong>{d.nationality && <div className="nstc-field__hint">{countryName(d.nationality, lang)}</div>}</td>
                    <td>{state(d)}</td><td>{fmtDate(d.expiry_date)}</td><td>{actions(d)}</td>
                  </> : <>
                    <td>{d.school_year ? fmtDate(d.school_year) : '—'}</td><td>{fileCell(d)}</td><td>{state(d)}</td>
                    <td>{nm(d, 'sport_name') || '—'}</td><td>{actions(d)}</td>
                  </>}
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title={editing ? L(`កែ${label[0]}`, `Edit ${label[1].toLowerCase()}`) : L(`ព័ត៌មាន${label[0]}ផ្ទាល់ខ្លួន`, `Personal ${label[1]} Information`)} bodyClass="">
        {!allowed ? <p className="nstc-field__hint" style={{ padding: 16 }}>{L('អ្នកមិនមានសិទ្ធិបន្ថែម ឬកែប្រែទេ។', 'You do not have permission to add or change these.')}</p> : (
          <form id={`${docType}-form`} onSubmit={submit} noValidate>
            <div className="hform">
              {formError && <div className="form-error" role="alert">{formError}</div>}
              <HRow label={passport ? L('លិខិតឆ្លងដែន', 'Passport') : L('វិញ្ញាបនបត្រ', 'Certificate')} required={!passport && !editing} name={`${docType}_file`} error={errors.file}
                hint={editing?.has_file ? L('ជ្រើសឯកសារថ្មីដើម្បីជំនួស', 'Choose a new file to replace the current one') : L('រូបភាព (អាចកាត់បាន) ឬ PDF រហូតដល់ 10MB', 'A picture (you can crop it) or a PDF, up to 10 MB')}>
                <CropFileInput key={fileKey} id={`f-${docType}_file`} accept="image/png,image/jpeg,image/webp,application/pdf" shapes={DOCUMENT_SHAPES}
                  title={L(`កាត់រូបភាព${label[0]}`, `Crop the ${label[1].toLowerCase()} scan`)} onFile={(f) => { setFile(f); setErrors({ ...errors, file: undefined }); }} />
                {file && <span className="nstc-field__hint">{L('បានជ្រើស៖', 'Chosen:')} {file.name} · {fmtSize(file.size)}</span>}
              </HRow>
              {passport ? <>
                <HRow label={L('លេខលិខិតឆ្លងដែន', 'Passport Number')} required name={`${docType}_doc_number`} error={errors.doc_number}>
                  <input className="nstc-input" maxLength={50} {...p('doc_number')} value={v.doc_number} onChange={set('doc_number')} autoComplete="off" />
                </HRow>
                <HRow label={L('សុពលភាព', 'Valid Date')} required name={`${docType}_expiry_date`} error={errors.expiry_date} hint={L('ទម្រង់កាលបរិច្ឆេទ៖ dd-mm-yyyy', 'Date format: dd-mm-yyyy')}>
                  <input className="nstc-input" type="date" {...p('expiry_date')} value={v.expiry_date} onChange={set('expiry_date')} />
                </HRow>
                <HRow label={L('សញ្ជាតិ', 'Nationality')} name={`${docType}_nationality`} error={errors.nationality}>
                  <select className="nstc-select" {...p('nationality')} value={v.nationality} onChange={set('nationality')}>{countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select>
                </HRow>
              </> : <>
                <HRow label={L('ឆ្នាំសិក្សា', 'School Year')} name={`${docType}_school_year`} error={errors.school_year} hint={L('ទម្រង់កាលបរិច្ឆេទ៖ dd-mm-yyyy', 'Date format: dd-mm-yyyy')}>
                  <input className="nstc-input" type="date" {...p('school_year')} value={v.school_year} onChange={set('school_year')} />
                </HRow>
                <HRow label={L('ប្រភេទកីឡា', 'Sport Training')} name={`${docType}_sport_id`} error={errors.sport_id}>
                  <select className="nstc-select" {...p('sport_id')} value={v.sport_id} onChange={set('sport_id')}>
                    <option value="">—</option>{sports.filter((s) => s.status === 'active' || String(s.id) === v.sport_id).map((s) => <option key={s.id} value={s.id}>{nm(s)}</option>)}
                  </select>
                </HRow>
              </>}
            </div>
            <div className="hform__foot">
              <button type="button" className="nstc-btn" onClick={reset} disabled={busy}>{editing ? L('បោះបង់', 'Cancel') : L('សម្អាត', 'Clear')}</button>
              <button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Submit')}</button>
            </div>
          </form>
        )}
      </Panel>
      {rejecting && <RejectDialog onClose={() => setRejecting(null)} onReject={async (reason) => {
        await api.post(`/documents/${rejecting.id}/verify`, { verification: 'rejected', reason });
        fb.success(L('បានបដិសេធ', 'Rejected')); setRejecting(null); list.reload();
      }} />}
    </div>
  );
}

/* ------------------------------------------------------------- Media Pictures ------------------------------------------------------------- */

const PER_REQUEST = 5; // at most 5 × 15 MB per request, under the 125 MB the web server accepts
const MAX_MB = 15;

export function MediaTab({ base, person, canEdit, onPhotoChanged }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const media = useFetch(`/${base}/${person.id}/media`);
  const [queue, setQueue] = useState([]); // { key, file, url, caption, error }
  const [cropping, setCropping] = useState(null);
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const queueRef = useRef(queue); queueRef.current = queue;
  useEffect(() => () => queueRef.current.forEach((q) => URL.revokeObjectURL(q.url)), []);

  const add = (files) => {
    const next = [...files].map((file, i) => ({
      key: `${Date.now()}-${i}-${file.name}`, file, url: URL.createObjectURL(file), caption: '',
      error: !/^image\/(png|jpeg|webp)$/.test(file.type) ? L('មិនមែនរូបភាព PNG, JPEG ឬ WebP', 'Not a PNG, JPEG or WebP picture') : file.size > MAX_MB * 1024 * 1024 ? L(`ធំជាង ${MAX_MB}MB`, `Larger than ${MAX_MB} MB`) : null,
    }));
    setQueue((q) => [...q, ...next]);
  };
  const drop = (key) => setQueue((q) => { const it = q.find((x) => x.key === key); if (it) URL.revokeObjectURL(it.url); return q.filter((x) => x.key !== key); });
  const cancel = () => { queue.forEach((q) => URL.revokeObjectURL(q.url)); setQueue([]); };
  const replace = (key, file) => setQueue((q) => q.map((x) => { if (x.key !== key) return x; URL.revokeObjectURL(x.url); return { ...x, file, url: URL.createObjectURL(file), error: null }; }));
  const start = async () => {
    const ready = queue.filter((q) => !q.error);
    if (!ready.length) return;
    setBusy(true);
    let done = 0;
    try {
      for (let i = 0; i < ready.length; i += PER_REQUEST) {
        const form = new FormData();
        for (const q of ready.slice(i, i + PER_REQUEST)) { form.append('files', q.file); form.append('captions', q.caption); }
        await api.upload(`/${base}/${person.id}/media`, form);
        done += Math.min(PER_REQUEST, ready.length - i);
      }
      fb.success(L(`បានផ្ទុកឡើងរូបភាព ${done}`, `${done} picture${done === 1 ? '' : 's'} uploaded`));
      ready.forEach((q) => URL.revokeObjectURL(q.url));
      setQueue((q) => q.filter((x) => x.error));
    } catch (err) {
      fb.error(err, done ? L(`បានផ្ទុកឡើង ${done} ប៉ុន្តែខ្លះបរាជ័យ`, `${done} uploaded, the rest failed`) : undefined);
      if (done) setQueue((q) => q.filter((x) => !ready.slice(0, done).some((r) => r.key === x.key)));
    } finally { setBusy(false); media.reload(); }
  };
  const remove = async (m) => {
    if (!(await fb.confirm({ title: L('លុបរូបភាពនេះ?', 'Delete this picture?'), body: m.caption || m.file_name, confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/${base}/${person.id}/media/${m.id}`); media.reload(); } catch (err) { fb.error(err); }
  };
  const usePhoto = async (m) => {
    if (!(await fb.confirm({ title: L('ប្រើជារូបថតប្រវត្តិរូប?', 'Use as the profile photo?'), body: L('រូបថតបច្ចុប្បន្ននឹងត្រូវជំនួស។', 'The current profile photo will be replaced.'), confirmLabel: L('ប្រើ', 'Use') }))) return;
    try { await api.post(`/${base}/${person.id}/media/${m.id}/use-as-photo`, {}); fb.success(L('បានប្ដូររូបថត', 'Profile photo changed')); onPhotoChanged(); } catch (err) { fb.error(err); }
  };
  const ready = queue.filter((q) => !q.error).length;

  return (
    <div className="media-tab">
      {canEdit && <>
        <div className="media-toolbar">
          <input ref={input} type="file" multiple accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} onChange={(e) => { add(e.target.files || []); e.target.value = ''; }} />
          <button type="button" className="nstc-btn media-btn--add" onClick={() => input.current?.click()} disabled={busy}><Plus />{L('បន្ថែមរូបភាព...', 'Add files...')}</button>
          <button type="button" className="nstc-btn nstc-btn--primary" onClick={start} disabled={!ready || busy} aria-busy={busy}>{busy ? <Spinner /> : <Upload />}{L('ចាប់ផ្ដើមផ្ទុកឡើង', 'Start upload')}{ready ? ` (${ready})` : ''}</button>
          <button type="button" className="nstc-btn media-btn--cancel" onClick={cancel} disabled={!queue.length || busy}><XCircle />{L('បោះបង់ការផ្ទុកឡើង', 'Cancel upload')}</button>
          <span className="nstc-field__hint">{L(`PNG, JPEG ឬ WebP រហូតដល់ ${MAX_MB}MB ក្នុងមួយរូប`, `PNG, JPEG or WebP, up to ${MAX_MB} MB each`)}</span>
        </div>
        {queue.length > 0 && (
          <ul className="media-queue">
            {queue.map((q) => (
              <li key={q.key} className={q.error ? 'has-error' : ''}>
                <img src={q.url} alt="" />
                <div className="media-queue__info">
                  <strong>{q.file.name}</strong><span className="nstc-field__hint">{fmtSize(q.file.size)}</span>
                  {q.error ? <span className="nstc-field__error">{q.error}</span>
                    : <input className="nstc-input" maxLength={300} placeholder={L('ចំណងជើង (ស្រេចចិត្ត)', 'Caption (optional)')} aria-label={L(`ចំណងជើង ${q.file.name}`, `Caption for ${q.file.name}`)} value={q.caption}
                      onChange={(e) => setQueue((all) => all.map((x) => (x.key === q.key ? { ...x, caption: e.target.value } : x)))} disabled={busy} />}
                </div>
                <div className="row-actions">
                  {!q.error && <button type="button" className="nstc-btn nstc-btn--sm" onClick={() => setCropping(q)} disabled={busy}><Crop />{L('កាត់', 'Crop')}</button>}
                  <button type="button" className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => drop(q.key)} disabled={busy} aria-label={L(`ដកចេញ ${q.file.name}`, `Remove ${q.file.name}`)}><X /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </>}
      {media.loading && !media.data ? <Loading /> : media.error ? <ErrorState error={media.error} onRetry={media.reload} />
        : !media.data.length ? (!canEdit || !queue.length) && <EmptyState icon={ImagePlus} title={L('មិនទាន់មានរូបភាព', 'No pictures yet')} /> : (
          <ul className="media-grid">
            {media.data.map((m) => (
              <li key={m.id}>
                <a href={api.url(`/${base}/${person.id}/media/${m.id}/full`)} target="_blank" rel="noopener noreferrer" className="media-grid__pic" title={L('មើលទំហំពេញ', 'View full size')}>
                  <img src={api.url(`/${base}/${person.id}/media/${m.id}/thumb`)} alt={m.caption || m.file_name} loading="lazy" />
                </a>
                <div className="media-grid__meta">
                  {m.caption && <strong>{m.caption}</strong>}
                  <span className="nstc-field__hint">{fmtDate(m.created_at)}{m.width ? ` · ${m.width}×${m.height}` : ''}</span>
                </div>
                <div className="row-actions">
                  <a className="nstc-btn nstc-btn--ghost nstc-btn--sm" href={api.url(`/${base}/${person.id}/media/${m.id}/full`)} target="_blank" rel="noopener noreferrer" aria-label={L('មើល', 'View')}><Eye /></a>
                  {canEdit && <button type="button" className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => usePhoto(m)} title={L('ប្រើជារូបថតប្រវត្តិរូប', 'Use as profile photo')} aria-label={L('ប្រើជារូបថតប្រវត្តិរូប', 'Use as profile photo')}><UserSquare2 /></button>}
                  {canEdit && <button type="button" className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => remove(m)} aria-label={L('លុប', 'Delete')}><Trash2 /></button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      {cropping && <ImageCropper file={cropping.file} shapes={MEDIA_SHAPES} onCancel={() => setCropping(null)} onDone={(f) => { replace(cropping.key, f); setCropping(null); }} />}
    </div>
  );
}

/* ------------------------------------------------------------- Submitted Form ------------------------------------------------------------- */

export const SUBMISSION_SLOTS = [
  ['record_athlete', 'សលាកបត្រឯកត្តជន កីឡាករ កីឡាការិនីជម្រើសជាតិ', 'Individual record – athletes'],
  ['contract_athlete_1', 'កិច្ចសន្យារបស់កីឡាករ កីឡាការិនី ១', 'Athlete contract 1'],
  ['contract_athlete_2', 'កិច្ចសន្យារបស់កីឡាករ កីឡាការិនី ២', 'Athlete contract 2'],
  ['record_coach', 'សលាកបត្រឯកត្តជន គ្រូបង្វឹក គ្រូជំនួយជម្រើសជាតិ', 'Individual record – coaches'],
  ['personal_form', 'ទម្រង់ឯកត្តជន', 'Personal form'],
];
const SUB_STATUS = { requesting: ['កំពុងស្នើ', 'Requesting', 'warning'], accepted: ['បានទទួលយក', 'Accepted', 'success'], rejected: ['បានបដិសេធ', 'Rejected', 'danger'] };

/** The signed and scanned forms of one submission. */
function SignedFormsDialog({ base, person, submission, onClose, onSaved }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const has = Object.fromEntries((submission.files || []).map((f) => [f.slot, f]));
  const [files, setFiles] = useState(/** @type {Record<string, any>} */ ({}));
  const [removing, setRemoving] = useState([]);
  const [formError, setFormError] = useState(null); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!removing.length && !Object.values(files).some(Boolean)) { setFormError(L('ភ្ជាប់ទម្រង់ដែលបានចុះហត្ថលេខាយ៉ាងហោចណាស់មួយ', 'Attach at least one signed form')); return; }
    const form = new FormData();
    for (const [s] of SUBMISSION_SLOTS) if (files[s]) form.append(s, files[s]);
    if (removing.length) form.append('remove', removing.join(','));
    setBusy(true); setFormError(null);
    try {
      const saved = await api.upload(`/${base}/${person.id}/submissions/${submission.id}`, form, 'PATCH');
      fb.success(L('បានរក្សាទុក', 'Signed forms saved'),
        saved.status === 'requesting' ? L('រង់ចាំការពិនិត្យពីអ្នកគ្រប់គ្រង', 'Waiting for an administrator to review it') : undefined);
      onSaved();
    } catch (err) { setFormError(err.message); setBusy(false); }
  };
  return (
    <Modal wide title={L(`ទម្រង់ដែលបានចុះហត្ថលេខា ឆ្នាំ ${submission.year}`, `Signed forms ${submission.year}`)} onClose={onClose}
      footer={<><button type="button" className="nstc-btn" onClick={onClose}>{L('ត្រឡប់', 'Back')}</button>
        <button type="submit" form="sub-form" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Submit')}</button></>}>
      <form id="sub-form" onSubmit={submit} noValidate className="form-stack">
        <p className="nstc-field__hint">{L('ភ្ជាប់ទម្រង់ដែលបានបោះពុម្ព ចុះហត្ថលេខា និងស្កេនរួច (PDF ឬរូបភាព រហូតដល់ 20MB)។ មិនចាំបាច់ភ្ជាប់គ្រប់ទម្រង់ទេ។',
          'Attach the printed, signed and scanned forms (PDF or a picture, up to 20 MB each). Not every form is needed.')}</p>
        {formError && <div className="form-error" role="alert">{formError}</div>}
        {SUBMISSION_SLOTS.map(([slot, km, en]) => (
          <div key={slot} className="nstc-field sub-slot">
            <label htmlFor={`sub-${slot}`}>{L(km, en)}</label>
            {has[slot] && !files[slot] && (
              <div className={`sub-slot__current ${removing.includes(slot) ? 'is-removed' : ''}`}>
                <a href={api.url(`/${base}/${person.id}/submissions/${submission.id}/files/${slot}`)} target="_blank" rel="noopener noreferrer"><FileText size={14} />{has[slot].file_name}</a>
                <span className="nstc-field__hint">{fmtSize(has[slot].file_size)}</span>
                <button type="button" className="linkbtn" onClick={() => setRemoving((r) => (r.includes(slot) ? r.filter((x) => x !== slot) : [...r, slot]))}>
                  {removing.includes(slot) ? L('កុំដកចេញ', 'Keep') : L('ដកចេញ', 'Remove')}</button>
              </div>
            )}
            <CropFileInput id={`sub-${slot}`} accept="application/pdf,image/png,image/jpeg,image/webp" shapes={DOCUMENT_SHAPES} title={L(km, en)}
              onFile={(f) => setFiles((x) => ({ ...x, [slot]: f }))} />
            {files[slot] && <span className="nstc-field__hint">{has[slot] ? L('នឹងជំនួសដោយ៖', 'Will be replaced by:') : L('បានជ្រើស៖', 'Chosen:')} {files[slot].name} · {fmtSize(files[slot].size)}</span>}
          </div>
        ))}
      </form>
    </Modal>
  );
}

export function SubmissionsTab({ base, person, canEdit, canApprove }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const list = useFetch(`/${base}/${person.id}/submissions`);
  const [signing, setSigning] = useState(null); // the submission whose signed forms are open
  const [rejecting, setRejecting] = useState(null);
  const [find, setFind] = useState('');
  const review = async (s, status, reason) => {
    await api.post(`/${base}/${person.id}/submissions/${s.id}/review`, { status, reason });
    fb.success(status === 'accepted' ? L('បានទទួលយក', 'Accepted') : L('បានបដិសេធ', 'Rejected')); list.reload();
  };
  const remove = async (s) => {
    if (!(await fb.confirm({ title: L(`លុបការដាក់ស្នើឆ្នាំ ${s.year}?`, `Delete the ${s.year} submission?`), body: L('ឯកសារដែលបានភ្ជាប់ទាំងអស់នឹងត្រូវលុប។ ព័ត៌មានរបស់សមាជិកនៅដដែល។', 'All its attached forms are deleted. The person’s details stay as they are.'), confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/${base}/${person.id}/submissions/${s.id}`); fb.success(L('បានលុប', 'Deleted')); list.reload(); } catch (err) { fb.error(err); }
  };
  const here = `/${base}/${person.id}/submissions`;
  // There is something to renew: an earlier submission, or details already entered on the person's record.
  const known = Boolean(list.data?.length || Object.keys(person.profile || {}).length);
  const rows = (list.data || []).filter((s) => !find.trim() || String(s.year).includes(find.trim()));
  return (
    <Panel title={L('ទម្រង់ដែលបានដាក់ស្នើ', 'Submitted Form')} bodyClass="">
      <div className="sub-toolbar">
        {canEdit && <Link className="nstc-btn nstc-btn--primary" to={`${here}/new`}><Plus />{L('ដាក់ស្នើថ្មី', 'New Submission')}</Link>}
        {canEdit && known && <Link className="nstc-btn" to={`${here}/renew`}><RefreshCw />{L('បន្តការដាក់ស្នើ', 'Renew Submission')}</Link>}
        <span style={{ flex: 1 }} />
        <input className="nstc-input sub-find" type="search" inputMode="numeric" maxLength={4} value={find} onChange={(e) => setFind(e.target.value)} placeholder={L('ស្វែងរកឆ្នាំ', 'Find a year')} aria-label={L('ស្វែងរកឆ្នាំ', 'Find a year')} />
      </div>
      {list.loading && !list.data ? <Loading /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : (
        <div className="nstc-tablewrap">
          <table className="nstc-table sub-table">
            <thead><tr><th>{L('ឆ្នាំ និងព្រឹត្តិការណ៍', 'Year and event')}</th>{SUBMISSION_SLOTS.map(([s, km]) => <th key={s}>{km}</th>)}<th>{L('សកម្មភាព', 'Actions')}</th></tr></thead>
            <tbody>
              {!rows.length && <tr><td colSpan={SUBMISSION_SLOTS.length + 2} className="sub-table__empty">{L('មិនទាន់មានទិន្នន័យ', 'No data available in table')}</td></tr>}
              {rows.map((s) => {
                const by = Object.fromEntries(s.files.map((f) => [f.slot, f]));
                return (
                  <tr key={s.id}>
                    <td><strong>{s.year}</strong>
                      {s.programme && <div className="sub-event">{L(...TEAM_PROGRAMME[s.programme.team])} ({s.programme.season})</div>}
                      <div className="sub-event">{s.kind === 'renew' ? L('បន្ត', 'Renewed') : L('ថ្មី', 'New')}</div><div><Pill kind={SUB_STATUS[s.status][2]}>{L(...SUB_STATUS[s.status])}</Pill></div>
                      {s.status === 'rejected' && s.rejection_reason && <div className="nstc-field__hint">{s.rejection_reason}</div>}</td>
                    {SUBMISSION_SLOTS.map(([slot, km]) => (
                      <td key={slot}>{by[slot]
                        ? <a href={api.url(`/${base}/${person.id}/submissions/${s.id}/files/${slot}`)} target="_blank" rel="noopener noreferrer" className="sub-file" title={by[slot].file_name}
                          aria-label={L(`បើក ${km}`, `Open ${km}`)}><FileText size={16} />{L('បើក', 'Open')}</a>
                        : <span className="nstc-field__hint">—</span>}</td>
                    ))}
                    <td><span className="row-actions">
                      {(canEdit && (s.status !== 'accepted' || canApprove)) && <Link className="nstc-btn nstc-btn--sm doc-btn--edit" to={`${here}/${s.id}/edit`}><Pencil />{L('កែ', 'edit')}</Link>}
                      {(canEdit && (s.status !== 'accepted' || canApprove)) && <button type="button" className="nstc-btn nstc-btn--sm" onClick={() => setSigning(s)}><Upload />{L('ទម្រង់ចុះហត្ថលេខា', 'signed forms')}</button>}
                      {canApprove && s.status !== 'accepted' && <button type="button" className="nstc-btn nstc-btn--sm doc-btn--accept" onClick={() => review(s, 'accepted').catch((err) => fb.error(err))}><CheckCircle2 />{L('ទទួលយក', 'accept')}</button>}
                      {canApprove && s.status !== 'rejected' && <button type="button" className="nstc-btn nstc-btn--sm doc-btn--reject" onClick={() => setRejecting(s)}><Ban />{L('បដិសេធ', 'reject')}</button>}
                      {(canEdit && (s.status !== 'accepted' || canApprove)) && <button type="button" className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => remove(s)} aria-label={L('លុប', 'Delete')}><Trash2 /></button>}
                    </span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {signing && <SignedFormsDialog base={base} person={person} submission={signing} onClose={() => setSigning(null)} onSaved={() => { setSigning(null); list.reload(); }} />}
      {rejecting && <RejectDialog onClose={() => setRejecting(null)} onReject={async (reason) => { await review(rejecting, 'rejected', reason); setRejecting(null); }} />}
    </Panel>
  );
}

/* -------------------------------------------------------------- Test results -------------------------------------------------------------- */

/** Training phase of a test, in the order of the season. */
export const SEQUENCE = { preparation: ['ដំណាក់កាលរៀបចំ', 'Preparation Phase'], pre_competition: ['ដំណាក់កាលត្រៀមប្រកួត', 'Pre-competition Phase'],
  competition: ['ដំណាក់កាលប្រកួត', 'Competition Phase'] };
const blankPhase = () => ({ date: '', result: '' });
const blankTest = () => ({ sport_type: '', discipline: '', sequence_type: 'preparation', year: '', phases: [blankPhase(), blankPhase()] });
const fromTest = (t) => ({ sport_type: t.sport_type, discipline: t.discipline, sequence_type: t.sequence_type, year: String(t.year),
  phases: t.phases.length ? t.phases.map((p) => ({ date: p.date || '', result: p.result || '' })) : [blankPhase()] });

export function TestsTab({ base, person, canEdit }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const tests = useFetch(`/${base}/${person.id}/tests`);
  const [current, setCurrent] = useState(null); // test id, or 'new'
  const [v, setV] = useState(blankTest);
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({})); const [formError, setFormError] = useState(null); const [busy, setBusy] = useState(false);
  const list = tests.data || [];
  const open = (key) => {
    setCurrent(key); setErrors({}); setFormError(null);
    setV(key === 'new' ? { ...blankTest(), sport_type: person.sport_name_km || '' } : fromTest(list.find((t) => t.id === key)));
  };
  useEffect(() => {
    if (!tests.data) return;
    if (current === null || (current !== 'new' && !tests.data.some((t) => t.id === current))) open(tests.data[0]?.id ?? (canEdit ? 'new' : null));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tests.data]);
  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };
  const setPhase = (i, k, val) => setV({ ...v, phases: v.phases.map((p, j) => (j === i ? { ...p, [k]: val } : p)) });
  const p = (k) => ({ ...fieldProps(k, errors), disabled: !canEdit });

  const submit = async (e) => {
    e.preventDefault();
    const errs = {}; const req = L('ត្រូវបំពេញ', 'Required');
    for (const k of ['sport_type', 'discipline', 'sequence_type']) if (!String(v[k]).trim()) errs[k] = req;
    if (!/^\d{4}$/.test(v.year)) errs.year = L('បញ្ចូលឆ្នាំ (yyyy)', 'Enter a year (yyyy)');
    if (Object.keys(errs).length) { setErrors(errs); setTimeout(() => document.getElementById(`f-${Object.keys(errs)[0]}`)?.focus(), 0); return; }
    setBusy(true); setFormError(null);
    const bodyOut = { ...v, sport_type: v.sport_type.trim(), discipline: v.discipline.trim(), year: Number(v.year), phases: v.phases.map((x) => ({ date: x.date || null, result: x.result.trim() || null })) };
    try {
      const saved = current === 'new' ? await api.post(`/${base}/${person.id}/tests`, bodyOut) : await api.put(`/${base}/${person.id}/tests/${current}`, bodyOut);
      fb.success(L('បានរក្សាទុកលទ្ធផលតេស្ត', 'Test saved'));
      setCurrent(saved.id); setV(fromTest(saved)); tests.reload();
    } catch (err) {
      const fields = Object.fromEntries(Object.entries(err.fields || {}).map(([k, m]) => [k.startsWith('phases.') ? 'phases' : k, m]));
      setErrors(fields); setFormError(err.message);
    } finally { setBusy(false); }
  };
  const remove = async () => {
    const t = list.find((x) => x.id === current);
    if (!t || !(await fb.confirm({ title: L('លុបតេស្តនេះ?', 'Delete this test?'), body: `${t.sport_type} · ${t.discipline} · ${L(...SEQUENCE[t.sequence_type])} · ${t.year}`, confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/${base}/${person.id}/tests/${t.id}`); fb.success(L('បានលុប', 'Deleted')); setCurrent(null); tests.reload(); } catch (err) { fb.error(err); }
  };

  if (tests.loading && !tests.data) return <Loading />;
  if (tests.error) return <ErrorState error={tests.error} onRetry={tests.reload} />;
  return (
    <Panel bodyClass="">
      <div className="nstc-tabs test-tabs" role="tablist" aria-label={L('តេស្ត', 'Tests')}>
        {list.map((t) => <button key={t.id} type="button" role="tab" aria-selected={current === t.id} onClick={() => open(t.id)}>{t.discipline} · {L(...SEQUENCE[t.sequence_type])} · {t.year}</button>)}
        {canEdit && <button type="button" role="tab" aria-selected={current === 'new'} onClick={() => open('new')}><Plus size={14} />{L('បន្ថែមតេស្ត', 'Add Test')}</button>}
      </div>
      {current === null ? <EmptyState title={L('មិនទាន់មានលទ្ធផលតេស្ត', 'No test results yet')} /> : (
        <form onSubmit={submit} noValidate>
          <div className="test-form">
            {formError && <div className="form-error" role="alert">{formError}</div>}
            <div className="test-form__head">
              <div className="nstc-field"><label htmlFor="f-sport_type"><span className="nstc-field__req">* </span>{L('ប្រភេទកីឡា', 'Sport Type')}</label>
                <input className="nstc-input" maxLength={120} {...p('sport_type')} value={v.sport_type} onChange={set('sport_type')} />{errors.sport_type && <span className="nstc-field__error" id="e-sport_type">{errors.sport_type}</span>}</div>
              <div className="nstc-field"><label htmlFor="f-discipline"><span className="nstc-field__req">* </span>{L('វិញ្ញាសា', 'Discipline')}</label>
                <input className="nstc-input" maxLength={120} {...p('discipline')} value={v.discipline} onChange={set('discipline')} />{errors.discipline && <span className="nstc-field__error" id="e-discipline">{errors.discipline}</span>}</div>
              <div className="nstc-field"><label htmlFor="f-sequence_type"><span className="nstc-field__req">* </span>{L('ប្រភេទវគ្គ', 'Sequence Type')}</label>
                <select className="nstc-select" {...p('sequence_type')} value={v.sequence_type} onChange={set('sequence_type')}>{Object.entries(SEQUENCE).map(([k, s]) => <option key={k} value={k}>{L(...s)}</option>)}</select></div>
              <div className="nstc-field"><label htmlFor="f-year"><span className="nstc-field__req">* </span>{L('ឆ្នាំ', 'Year')}</label>
                <input className="nstc-input" inputMode="numeric" maxLength={4} {...p('year')} value={v.year} onChange={(e) => { setV({ ...v, year: e.target.value.replace(/\D/g, '') }); setErrors({ ...errors, year: undefined }); }} />
                {errors.year ? <span className="nstc-field__error" id="e-year">{errors.year}</span> : <span className="nstc-field__hint">{L('ទម្រង់កាលបរិច្ឆេទ៖ yyyy', 'Date format: yyyy')}</span>}</div>
            </div>
            {errors.phases && <div className="nstc-field__error" role="alert">{errors.phases}</div>}
            <div className="test-phases">
              {v.phases.map((ph, i) => (
                <div key={i} className="test-phase">
                  <div className="nstc-field"><label htmlFor={`ph-date-${i}`}>{L('កាលបរិច្ឆេទដំណាក់កាល', 'Phase Date')}</label>
                    <input id={`ph-date-${i}`} className="nstc-input" type="date" value={ph.date} disabled={!canEdit} onChange={(e) => setPhase(i, 'date', e.target.value)} />
                    <span className="nstc-field__hint">{L('ទម្រង់កាលបរិច្ឆេទ៖ dd-mm-yyyy', 'Date format: dd-mm-yyyy')}</span></div>
                  <div className="nstc-field"><label htmlFor={`ph-result-${i}`}>{L('លទ្ធផល', 'Result')}</label>
                    <input id={`ph-result-${i}`} className="nstc-input" maxLength={100} value={ph.result} disabled={!canEdit} onChange={(e) => setPhase(i, 'result', e.target.value)} /></div>
                  {canEdit && <div className="nstc-field"><span className="nstc-label">{L('លុប', 'Delete')}</span>
                    <button type="button" className="nstc-btn nstc-btn--sm doc-btn--reject" onClick={() => setV({ ...v, phases: v.phases.length > 1 ? v.phases.filter((_, j) => j !== i) : [blankPhase()] })}
                      aria-label={L(`លុបដំណាក់កាលទី ${i + 1}`, `Remove phase ${i + 1}`)}>{L('ដកចេញ', 'Remove')}</button></div>}
                </div>
              ))}
            </div>
            {canEdit && <div className="test-form__add"><button type="button" className="nstc-btn nstc-btn--primary" onClick={() => setV({ ...v, phases: [...v.phases, blankPhase()] })} disabled={v.phases.length >= 60}><Plus />{L('បន្ថែមលទ្ធផល', 'Add Achievement')}</button></div>}
          </div>
          {canEdit && (
            <div className="hform__foot">
              {current !== 'new' && <button type="button" className="nstc-btn nstc-btn--ghost" onClick={remove} disabled={busy}><Trash2 />{L('លុបតេស្ត', 'Delete test')}</button>}
              <span style={{ flex: 1 }} />
              <button type="button" className="nstc-btn" onClick={() => open(current === 'new' ? (list[0]?.id ?? 'new') : current)} disabled={busy}>{L('ត្រឡប់', 'Back')}</button>
              <button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Submit')}</button>
            </div>
          )}
        </form>
      )}
    </Panel>
  );
}
