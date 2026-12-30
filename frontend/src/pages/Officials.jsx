// Presidents and technical officers: their own list and registration form, separate from athletes and coaches,
// modelled on the original system's President / Technical Officer pages.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Table2, PlusCircle, Download, Columns3, Save, FilePlus2, Search, Trash2, Eye } from 'lucide-react';
import { api, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, GENDER, JOB_TITLE, ROLE_JOB_TITLES, FEDERATION_PAGES } from '../lib/i18n.jsx';
import { useFetch, useList, useOptions } from '../lib/hooks.js';
import { fmtSize } from '../lib/format.js';
import { DataTable, Panel, Avatar, FilterSelect, PageSize, Loading, ErrorState, Spinner, useFeedback } from '../components/ui.jsx';
import { BasicDataHeader, HRow, fieldProps } from '../components/BasicData.jsx';
import { ExperiencesEditor } from '../components/Experiences.jsx';
import { CropFileInput, PHOTO_SHAPES } from '../components/ImageCropper.jsx';

const COLS_KEY = (role) => `nstc.officials.${role}.columns`;
const readHidden = (role) => { try { return JSON.parse(localStorage.getItem(COLS_KEY(role))) || []; } catch { return []; } };

export function OfficialsList({ role }) {
  const page = FEDERATION_PAGES[role];
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const list = useList('/officials', { role, sort: 'id', dir: 'asc' });
  const [hidden, setHidden] = useState(() => readHidden(role));
  const [showCols, setShowCols] = useState(false);
  const [exporting, setExporting] = useState(false);
  const colsRef = useRef(null);
  useEffect(() => { try { localStorage.setItem(COLS_KEY(role), JSON.stringify(hidden)); } catch { /* storage unavailable */ } }, [hidden, role]);
  useEffect(() => {
    const close = (e) => { if (colsRef.current && !colsRef.current.contains(e.target)) setShowCols(false); };
    const onKey = (e) => { if (e.key === 'Escape') setShowCols(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, []);

  const remove = async (p) => {
    const ok = await fb.confirm({
      title: L('លុបចេញពីបញ្ជី?', 'Remove from the list?'),
      body: L(`${nm(p, 'full_name')} នឹងត្រូវទុកក្នុងបណ្ណសារ។ ព័ត៌មាន និងឯកសារភ្ជាប់នៅតែរក្សាទុក ហើយអាចស្ដារវិញបាន។`,
        `${nm(p, 'full_name')} will be archived. Their details and attachments are kept and can be restored from their page.`),
      confirmLabel: L('លុបចេញ', 'Remove'),
    });
    if (!ok) return;
    try { await api.post(`/officials/${p.id}/archive`, { reason: 'Removed from the list' }); fb.success(L('បានលុបចេញ', 'Removed'), nm(p, 'full_name')); list.reload(); }
    catch (err) { fb.error(err); }
  };
  const exportExcel = async () => {
    setExporting(true);
    try { await download('/officials/export', { ...list.params, page: undefined, pageSize: undefined, format: 'xlsx' }); } catch (err) { fb.error(err); } finally { setExporting(false); }
  };

  const allColumns = useMemo(() => [
    { key: 'id', header: 'ID', sort: 'id', render: (p) => p.id },
    { key: 'picture', header: L('រូបថត', 'Picture'), render: (p) => <Avatar size={44} name={p.full_name_en} src={p.has_photo ? api.photo(`/officials/${p.id}/photo`) : null} /> },
    { key: 'name', header: L('គោត្តនាម-នាម', 'Full Name'), sort: 'name', render: (p) => <Link to={`/officials/${p.id}`} className="org-name"><strong>{nm(p, 'full_name')}</strong></Link> },
    { key: 'gender', header: L('ភេទ', 'Gender'), render: (p) => L(...GENDER[p.gender]) },
    { key: 'job_title', header: L('តួនាទី', 'Job Title'), render: (p) => (p.job_title ? L(...JOB_TITLE[p.job_title]) : '—') },
    { key: 'phone', header: L('ទូរស័ព្ទទំនាក់ទំនង', 'Phone Number'), render: (p) => p.phone || '—' },
    { key: 'organization', header: L('អង្គភាព', 'Organization'), sort: 'department', render: (p) => nm(p, 'department_name') || '—' },
    { key: 'address', header: L('អាសយដ្ឋានបច្ចុប្បន្ន', 'Current Address'), render: (p) => p.address || '' },
    { key: 'actions', header: L('សកម្មភាព', 'Actions'), render: (p) => (
      <span className="text-actions">
        <Link to={`/officials/${p.id}`} aria-label={L(`បង្ហាញ ${nm(p, 'full_name')}`, `Show ${nm(p, 'full_name')}`)}>{L('បង្ហាញ', 'Show')}</Link>
        {can('officials.edit') && <Link to={`${page.path}/${p.id}/edit`} aria-label={L(`កែ ${nm(p, 'full_name')}`, `Edit ${nm(p, 'full_name')}`)}>{L('កែ', 'Edit')}</Link>}
        {can('officials.edit') && <button type="button" className="linkbtn" onClick={() => remove(p)} aria-label={L(`លុប ${nm(p, 'full_name')}`, `Delete ${nm(p, 'full_name')}`)}>{L('លុប', 'Delete')}</button>}
      </span>) },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [L, nm, can, page.path]);
  const columns = allColumns.filter((c) => !hidden.includes(c.key));
  const colInput = (key, label) => (
    <input className="nstc-input" placeholder={label} aria-label={L(`តម្រង ${label}`, `Filter by ${label}`)} value={list.query[key] ?? ''} onChange={(e) => list.set({ [key]: e.target.value || undefined })} />
  );

  return (
    <>
      <BasicDataHeader crumbs={[{ label: L(page.km, page.en) }]} />
      <Panel title={L(page.oneKm, page.oneEn)} icon={Table2} controls bodyClass=""
        actions={can('officials.create') && <button className="nstc-btn nstc-btn--primary" onClick={() => nav(`${page.path}/new`)}><PlusCircle />{L(`បង្កើត ${page.oneKm}`, `Create ${page.oneEn}`)}</button>}>
        <DataTable list={list} columns={columns} pageSizeInPager={false} emptyTitle={L('មិនទាន់មានទិន្នន័យ', 'No records match these filters')}
          toolbar={<>
            <div className="nstc-inputgroup search search--addon-left">
              <span className="nstc-inputgroup__addon"><Search /></span>
              <input className="nstc-input" type="search" aria-label={L('ស្វែងរក', 'Search')} value={list.query.q} onChange={(e) => list.set({ q: e.target.value })} />
            </div>
            <span style={{ flex: 1 }} />
            <PageSize list={list} />
            {can('officials.export') && <button className="nstc-btn nstc-btn--primary" onClick={exportExcel} disabled={exporting} aria-busy={exporting}>{exporting ? <Spinner /> : <Download />}{L('ទាញយក Excel', 'Download Excel')}</button>}
            <div className="menu-wrap" ref={colsRef}>
              <button className="nstc-btn" onClick={() => setShowCols((v) => !v)} aria-expanded={showCols}><Columns3 />{L('បង្ហាញជួរឈរ', 'Column visibility')}</button>
              {showCols && (
                <div className="menu menu--checks">
                  {allColumns.filter((c) => c.key !== 'actions').map((c) => (
                    <label key={c.key} className="nstc-check"><input type="checkbox" checked={!hidden.includes(c.key)}
                      onChange={() => setHidden((h) => (h.includes(c.key) ? h.filter((x) => x !== c.key) : [...h, c.key]))} />{c.header}</label>
                  ))}
                </div>
              )}
            </div>
          </>}
          filterRow={{
            id: <input className="nstc-input" type="number" min="1" placeholder="ID" aria-label={L('តម្រង ID', 'Filter by ID')} value={list.query.id ?? ''} onChange={(e) => list.set({ id: e.target.value || undefined })} />,
            name: colInput('name', L('គោត្តនាម-នាម', 'Full Name')),
            gender: <FilterSelect label={L('ភេទ', 'Gender')} value={list.query.gender} onChange={(v) => list.set({ gender: v })} options={['male', 'female'].map((g) => ({ value: g, label: L(...GENDER[g]) }))} />,
            job_title: <FilterSelect label={L('តួនាទី', 'Job Title')} value={list.query.job_title} onChange={(v) => list.set({ job_title: v })} options={ROLE_JOB_TITLES[role].map((t) => ({ value: t, label: L(...JOB_TITLE[t]) }))} />,
            phone: colInput('phone', L('ទូរស័ព្ទទំនាក់ទំនង', 'Phone Number')),
            organization: colInput('organization', L('អង្គភាព', 'Organization')),
            address: colInput('address', L('អាសយដ្ឋានបច្ចុប្បន្ន', 'Current Address')),
          }} />
      </Panel>
    </>
  );
}

const EMPTY = {
  department_id: '', full_name_km: '', full_name_en: '', gender: '', date_of_birth: '', place_of_birth: '', current_job: '', job_title: '',
  phone: '', address: '', statement: '', course_experiences: [], competition_experiences: [],
};

/** Create / edit form for a president or technical officer. */
export function OfficialForm({ role }) {
  const page = FEDERATION_PAGES[role];
  const { id } = useParams();
  const editing = Boolean(id);
  const { L, nm } = useI18n();
  const { user } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const departments = useOptions('/departments/options');
  const existing = useFetch(editing ? `/officials/${id}` : null);
  const attachments = useFetch(editing ? `/officials/${id}/attachments` : null);
  const [v, setV] = useState(/** @type {Record<string, any>} */ ({ ...EMPTY, job_title: ROLE_JOB_TITLES[role][0] }));
  const [photo, setPhoto] = useState(null);
  const [files, setFiles] = useState([]);
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing && user.role.scope === 'department' && !user.isSuperAdmin) setV((x) => ({ ...x, department_id: user.departmentId ?? '' }));
  }, [editing, user]);
  useEffect(() => {
    const r = existing.data;
    if (!r) return;
    setV(Object.fromEntries(Object.keys(EMPTY).map((k) => [k, r[k] ?? (Array.isArray(EMPTY[k]) ? [] : '')])));
  }, [existing.data]);

  if (editing && existing.loading && !existing.data) return <Loading />;
  if (editing && existing.error) return <ErrorState error={existing.error} onRetry={existing.reload} />;
  if (editing && existing.data && existing.data.role !== role) {
    return <ErrorState error={{ message: L('កំណត់ត្រានេះមិនមែនជាតួនាទីនេះទេ', 'This record belongs to another role.') }} />;
  }

  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };
  const p = (name) => fieldProps(name, errors);
  const removeAttachment = async (a) => {
    if (!(await fb.confirm({ title: L('លុបឯកសារភ្ជាប់?', 'Delete this attachment?'), body: a.file_name, confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/officials/${id}/attachments/${a.id}`); attachments.reload(); } catch (err) { fb.error(err); }
  };

  const submit = async (ev) => {
    ev.preventDefault();
    const e = {};
    const req = L('ត្រូវបំពេញ', 'Required');
    if (!v.department_id) e.department_id = L('ជ្រើសអង្គភាព', 'Choose an organization');
    if (!v.full_name_km.trim()) e.full_name_km = req;
    if (!v.gender) e.gender = L('ជ្រើសភេទ', 'Choose a gender');
    if (!v.job_title) e.job_title = req;
    if (!v.phone.trim()) e.phone = req;
    v.course_experiences.forEach((x, i) => { if (!x.title?.trim()) e.course_experiences = L(`បំពេញឈ្មោះវគ្គ ជួរទី ${i + 1}`, `Enter the course name in row ${i + 1}`); });
    v.competition_experiences.forEach((x, i) => { if (!x.title?.trim()) e.competition_experiences = L(`បំពេញឈ្មោះការប្រកួត ជួរទី ${i + 1}`, `Enter the competition name in row ${i + 1}`); });
    if (Object.keys(e).length) {
      setErrors(e);
      const first = Object.keys(EMPTY).find((k) => e[k]);
      setTimeout(() => document.getElementById(`f-${first}`)?.focus(), 0);
      return;
    }
    setBusy(true); setFormError(null);
    const nn = (x) => (typeof x === 'string' ? (x.trim() || null) : x);
    const clean = (rows) => rows.map((x) => Object.fromEntries(Object.entries(x).map(([k, val]) => [k, nn(val)])));
    const body = {
      role, department_id: Number(v.department_id), full_name_km: v.full_name_km.trim(), full_name_en: nn(v.full_name_en) || v.full_name_km.trim(),
      gender: v.gender, date_of_birth: nn(v.date_of_birth), place_of_birth: nn(v.place_of_birth), current_job: nn(v.current_job), job_title: v.job_title,
      phone: v.phone.trim(), address: nn(v.address), statement: role === 'president' ? nn(v.statement) : null,
      course_experiences: clean(v.course_experiences), competition_experiences: clean(v.competition_experiences),
    };
    if (editing) delete body.role;
    try {
      const saved = editing ? await api.patch(`/officials/${id}`, body) : await api.post('/officials', body);
      const problems = [];
      if (photo) {
        const form = new FormData(); form.append('photo', photo);
        try { await api.upload(`/officials/${saved.id}/photo`, form); } catch (err) { problems.push(err.message); }
      }
      if (files.length) {
        const form = new FormData(); files.forEach((f) => form.append('files', f));
        try { await api.upload(`/officials/${saved.id}/attachments`, form); } catch (err) { problems.push(err.message); }
      }
      if (problems.length) fb.error({ message: problems.join(' ') }, L('បានរក្សាទុក ប៉ុន្តែឯកសារខ្លះមិនអាចផ្ទុកឡើងបាន', 'Saved, but some files could not be uploaded'));
      fb.success(editing ? L('បានរក្សាទុក', 'Changes saved') : L('បានបង្កើត', 'Created'), nm(saved, 'full_name'));
      nav(`/officials/${saved.id}`);
    } catch (err) {
      setErrors(err.fields || {}); setFormError(err.message);
    } finally { setBusy(false); }
  };

  const title = editing ? L(`កែប្រែ ${page.oneKm}`, `Edit ${page.oneEn}`) : L(`បង្កើត ${page.oneKm}`, `Create ${page.oneEn}`);
  return (
    <>
      <BasicDataHeader crumbs={[{ label: L(page.km, page.en), to: page.path }, { label: editing ? L('កែប្រែ', 'Edit') : L('បង្កើត', 'Create') }]} />
      <Panel title={title} icon={FilePlus2} controls bodyClass="">
        <form onSubmit={submit} noValidate>
          <div className="hform hform--wide official-form">
            {formError && <div className="form-error" role="alert">{formError}</div>}
            <HRow label={L('រូបថត', 'Profile Picture')} name="photo" hint={editing && existing.data?.has_photo ? L('ជ្រើសរូបថតថ្មីដើម្បីជំនួស', 'Choose a new picture to replace the current one') : L('PNG, JPG ឬ WebP ≤ 3MB', 'PNG, JPG or WebP, up to 3 MB')}>
              <CropFileInput id="f-photo" shapes={PHOTO_SHAPES} title={L('កាត់រូបថត', 'Crop the photo')} onFile={setPhoto} />
              {photo && <span className="nstc-field__hint">{L('បានជ្រើស៖', 'Chosen:')} {photo.name}</span>}
            </HRow>
            <HRow label={L('អង្គភាព', 'Organization')} required name="department_id" error={errors.department_id}>
              <select className="nstc-select" {...p('department_id')} value={v.department_id} onChange={set('department_id')}>
                <option value="" />{departments.map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}
              </select>
            </HRow>
            <HRow label={L('គោត្តនាម-នាម ជាភាសាខ្មែរ', 'Full Name In Khmer')} required name="full_name_km" error={errors.full_name_km}>
              <input className="nstc-input" {...p('full_name_km')} value={v.full_name_km} onChange={set('full_name_km')} />
            </HRow>
            <HRow label={L('គោត្តនាម-នាម ជាភាសាអង់គ្លេស', 'Full Name In English')} name="full_name_en" error={errors.full_name_en}>
              <input className="nstc-input" {...p('full_name_en')} value={v.full_name_en} onChange={set('full_name_en')} />
            </HRow>
            <HRow label={L('ភេទ', 'Gender')} required name="gender" error={errors.gender}>
              <select className="nstc-select" {...p('gender')} value={v.gender} onChange={set('gender')}>
                <option value="" />{['male', 'female'].map((g) => <option key={g} value={g}>{L(...GENDER[g])}</option>)}
              </select>
            </HRow>
            <HRow label={L('ថ្ងៃខែឆ្នាំកំណើត', 'Date of Birth')} name="date_of_birth" error={errors.date_of_birth} hint={L('ទម្រង់កាលបរិច្ឆេទ៖ dd-mm-yyyy', 'Date format: dd-mm-yyyy')}>
              <input className="nstc-input" type="date" {...p('date_of_birth')} value={v.date_of_birth} onChange={set('date_of_birth')} max={new Date().toISOString().slice(0, 10)} />
            </HRow>
            <HRow label={L('ទីកន្លែងកំណើត', 'City, Place Of Birth')} name="place_of_birth" error={errors.place_of_birth}>
              <input className="nstc-input" {...p('place_of_birth')} value={v.place_of_birth} onChange={set('place_of_birth')} />
            </HRow>
            <HRow label={L('មុខរបរបច្ចុប្បន្ន', 'Current Job')} name="current_job" error={errors.current_job}>
              <input className="nstc-input" {...p('current_job')} value={v.current_job} onChange={set('current_job')} />
            </HRow>
            <HRow label={L('មុខតំណែង', 'Job Title')} required name="job_title" error={errors.job_title}>
              <select className="nstc-select" {...p('job_title')} value={v.job_title} onChange={set('job_title')}>
                {ROLE_JOB_TITLES[role].map((t) => <option key={t} value={t}>{L(...JOB_TITLE[t])}</option>)}
              </select>
            </HRow>
            <HRow label={L('លេខទូរស័ព្ទ', 'Phone Number')} required name="phone" error={errors.phone}>
              <input className="nstc-input" type="tel" {...p('phone')} value={v.phone} onChange={set('phone')} />
            </HRow>
            <HRow label={L('អាសយដ្ឋាន', 'Address')} name="address" error={errors.address}>
              <input className="nstc-input" {...p('address')} value={v.address} onChange={set('address')} />
            </HRow>
            <HRow label={L('ឯកសារ', 'Attachments')} name="files" hint={L('PDF ឬរូបភាព ≤10MB ម្នាក់ៗ (រហូតដល់ ១០ ឯកសារ)', 'PDF or images, up to 10 MB each (up to 10 files)')}>
              <input id="f-files" className="nstc-input" type="file" multiple accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFiles([...(e.target.files || [])].slice(0, 10))} />
              {editing && attachments.data?.length > 0 && (
                <ul className="attach-list">
                  {attachments.data.map((a) => (
                    <li key={a.id}>
                      <a href={api.url(`/officials/${id}/attachments/${a.id}/file`)} target="_blank" rel="noopener noreferrer"><Eye size={14} /> {a.file_name}</a>
                      <span className="nstc-field__hint">{fmtSize(a.file_size)}</span>
                      <button type="button" className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => removeAttachment(a)} aria-label={L(`លុប ${a.file_name}`, `Delete ${a.file_name}`)}><Trash2 /></button>
                    </li>
                  ))}
                </ul>
              )}
            </HRow>
            {role === 'president' && (
              <HRow label={L('សេចក្ដីថ្លែងការណ៍', 'Statement')} name="statement" error={errors.statement}>
                <textarea className="nstc-textarea official-form__statement" {...p('statement')} value={v.statement} onChange={set('statement')} />
              </HRow>
            )}
          </div>
          <section className="official-exp">
            <h3>{L('បទពិសោធន៍ចូលរួមវគ្គសិក្សា', 'Course Attendance Experiences')}</h3>
            {errors.course_experiences && <div className="nstc-field__error" role="alert">{errors.course_experiences}</div>}
            <ExperiencesEditor kind="course" value={v.course_experiences} onChange={(rows) => { setV({ ...v, course_experiences: rows }); setErrors({ ...errors, course_experiences: undefined }); }} />
          </section>
          <section className="official-exp">
            <h3>{L('បទពិសោធន៍ចូលរួមវគ្គប្រកួត', 'Competition Attendance Experiences')}</h3>
            {errors.competition_experiences && <div className="nstc-field__error" role="alert">{errors.competition_experiences}</div>}
            <ExperiencesEditor kind="competition" value={v.competition_experiences} onChange={(rows) => { setV({ ...v, competition_experiences: rows }); setErrors({ ...errors, competition_experiences: undefined }); }} />
          </section>
          <div className="hform__foot">
            <button type="button" className="nstc-btn" onClick={() => nav(-1)}>{L('ត្រឡប់', 'Back')}</button>
            <button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Submit')}</button>
          </div>
        </form>
      </Panel>
    </>
  );
}
