import { Fragment, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Users, Dumbbell, Plus, Pencil, Archive, ArchiveRestore, CheckCircle2, Trash2, Camera, ArrowLeft, History, FileBadge, Power, X, Award, Medal, CalendarDays, XCircle, Paperclip, Upload, Eye, GraduationCap, Trophy, FileText, Printer, ClipboardList, UserRound, AlertTriangle, QrCode, RefreshCw } from 'lucide-react';
import { api, openPdf } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, GENDER, STATUS, DOC_TYPE, LEVEL, PERSON_ROLE, VERIFICATION, MEDAL, MEDAL_STATUS, JOB_TITLE, FEDERATION_PAGES, TEAM, FORM_DOC, TEAM_PROGRAMME } from '../lib/i18n.jsx';
import { useFetch, useList, useOptions } from '../lib/hooks.js';
import { fmtDate, fmtDateTime, fmtSize } from '../lib/format.js';
import { DataTable, PageHeader, Panel, Pill, ExportButtons, FilterSelect, Avatar, Loading, ErrorState, useFeedback, EmptyState, Modal, Spinner } from '../components/ui.jsx';
import { FormDialog, clean } from '../components/forms.jsx';
import { countryName } from '../lib/countries.js';
import { ExperiencesTable } from '../components/Experiences.jsx';
import { CropFileInput, PHOTO_SHAPES } from '../components/ImageCropper.jsx';
import { BiographyTab, DocumentTab, MediaTab, SubmissionsTab, TestsTab } from './PersonTabs.jsx';

export const KINDS = {
  athletes: { kind: 'athlete', icon: Users, km: 'កីឡាករ', en: 'Athletes', oneKm: 'កីឡាករ', oneEn: 'athlete', code: 'athlete_code' },
  coaches: { kind: 'coach', icon: Dumbbell, km: 'គ្រូបង្វឹក', en: 'Coaches', oneKm: 'គ្រូបង្វឹក', oneEn: 'coach', code: 'coach_code' },
  officials: { kind: 'official', icon: Award, km: 'មន្ត្រី', en: 'Officials', oneKm: 'បុគ្គល', oneEn: 'official', code: 'official_code' },
};
/** Officials listed on their own pages (inspectors and managers are found under All people). */
const OFFICIAL_PAGES = FEDERATION_PAGES;

export function AttributesEditor({ value, onChange }) {
  const { L } = useI18n();
  const rows = Object.entries(value || {});
  const update = (i, k, v) => { const next = [...rows]; next[i] = [k, v]; onChange(Object.fromEntries(next)); };
  return (
    <div className="attrs">
      {rows.map(([k, v], i) => (
        <div key={i} className="attrs__row">
          <input className="nstc-input" placeholder={L('ឈ្មោះវាល', 'Field')} value={k} onChange={(e) => update(i, e.target.value, v)} aria-label={L('ឈ្មោះវាល', 'Field name')} />
          <input className="nstc-input" placeholder={L('តម្លៃ', 'Value')} value={v ?? ''} onChange={(e) => update(i, k, e.target.value)} aria-label={L('តម្លៃ', 'Value')} />
          <button type="button" className="nstc-btn nstc-btn--ghost nstc-btn--icon" onClick={() => onChange(Object.fromEntries(rows.filter((_, j) => j !== i)))} aria-label={L('លុប', 'Remove')}><X /></button>
        </div>
      ))}
      <button type="button" className="nstc-btn nstc-btn--sm" onClick={() => onChange({ ...Object.fromEntries(rows), [`field_${rows.length + 1}`]: '' })}><Plus />{L('បន្ថែមវាល', 'Add field')}</button>
      <span className="nstc-field__hint">{L('ព័ត៌មានបន្ថែមតាមប្រភេទកីឡា ឧ. ថ្នាក់ទម្ងន់ កម្ពស់', 'Sport-specific details, e.g. weight class, height, ranking')}</span>
    </div>
  );
}

/** @param {{ base: 'athletes'|'coaches', role?: string }} props */
export default function People({ base, role }) {
  const K = role ? { ...KINDS[base], ...OFFICIAL_PAGES[role] } : KINDS[base];
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const list = useList(`/${base}`, { gender: sp.get('gender') || undefined, status: sp.get('status') || undefined, is_intern: sp.get('is_intern') || undefined,
    coach_id: sp.get('coach_id') || undefined, level: sp.get('level') || undefined, role, sort: 'name' });
  const departments = useOptions('/departments/options');
  const sports = useOptions('/sports');
  const mod = base;
  const newRole = role || (base === 'athletes' ? 'athlete' : 'coach');
  const cols = [
    { key: 'name', header: L('ឈ្មោះ', 'Name'), sort: 'name', render: (p) => (
      <Link to={`/${base}/${p.id}`} className="cell-person">
        <Avatar size={32} name={p.full_name_en} src={p.has_photo ? api.photo(`/${base}/${p.id}/photo`) : null} />
        <span><span className="cell-person__name">{nm(p, 'full_name')}</span><span className="cell-person__sub">{p[K.code] || (p.full_name_en !== nm(p, 'full_name') ? p.full_name_en : '')}</span></span>
      </Link>) },
    { key: 'gender', header: L('ភេទ', 'Gender'), render: (p) => L(...GENDER[p.gender]) },
    { key: 'age', header: L('អាយុ', 'Age'), sort: 'age', num: true, render: (p) => p.age ?? '—' },
    { key: 'department', header: L('អង្គភាព', 'Organization'), sort: 'department', render: (p) => nm(p, 'department_name') || '—' },
    ...(base === 'athletes' ? [{ key: 'level', header: L('កម្រិត', 'Level'), render: (p) => (p.level ? L(...LEVEL[p.level]) : '—') }] : []),
    { key: 'sport', header: L('កីឡា', 'Sport'), sort: 'sport', render: (p) => nm(p, 'sport_name') || '—' },
    ...(base === 'coaches' ? [{ key: 'type', header: L('ប្រភេទ', 'Type'), render: (p) => (p.is_intern ? <Pill kind="info">{L('កម្មសិក្សា', 'Intern')}</Pill> : L('គ្រូបង្វឹក', 'Coach')) },
      { key: 'athlete_count', header: L('កីឡាករ', 'Athletes'), num: true }] : []),
    { key: 'joined_on', header: L('ថ្ងៃចូល', 'Joined'), sort: 'joined_on', render: (p) => fmtDate(p.joined_on) },
    { key: 'status', header: L('ស្ថានភាព', 'Status'), sort: 'status', render: (p) => <Pill status={p.status} /> },
  ];
  return (
    <>
      <PageHeader title={L(K.km, K.en)} icon={K.icon}
        actions={<>
          <ExportButtons url={`/${base}/export`} params={list.params} can={can(`${mod}.export`)} />
          {can(`${mod}.create`) && <button className="nstc-btn nstc-btn--primary" onClick={() => nav(`/people/new?role=${newRole}`)}><Plus />{L(`ចុះឈ្មោះ${K.oneKm}`, `Register ${K.oneEn}`)}</button>}
        </>} />
      <Panel bodyClass="">
        <DataTable list={list} columns={cols} emptyTitle={L(`រកមិនឃើញ${K.oneKm}`, `No ${K.oneEn}s match these filters`)}
          toolbar={<>
            <div className="nstc-inputgroup search"><input className="nstc-input" type="search" placeholder={L('ស្វែងរកឈ្មោះ កូដ ទូរស័ព្ទ', 'Search name, code or phone')} aria-label={L('ស្វែងរក', 'Search')} value={list.query.q} onChange={(e) => list.set({ q: e.target.value })} /></div>
            <FilterSelect label={L('ភេទទាំងអស់', 'All genders')} value={list.query.gender} onChange={(v) => list.set({ gender: v })} options={['male', 'female'].map((g) => ({ value: g, label: L(...GENDER[g]) }))} />
            {departments.length > 1 && <FilterSelect label={L('អង្គភាពទាំងអស់', 'All departments')} value={list.query.department_id} onChange={(v) => list.set({ department_id: v })} options={departments.map((d) => ({ value: d.id, label: nm(d) }))} />}
            <FilterSelect label={L('កីឡាទាំងអស់', 'All sports')} value={list.query.sport_id} onChange={(v) => list.set({ sport_id: v })} options={sports.map((s) => ({ value: s.id, label: nm(s) }))} />
            {base === 'athletes' && <FilterSelect label={L('គ្រប់កម្រិត', 'All levels')} value={list.query.level} onChange={(v) => list.set({ level: v })} options={Object.entries(LEVEL).map(([k, v]) => ({ value: k, label: L(...v) }))} />}
            {base === 'coaches' && <FilterSelect label={L('គ្រប់ប្រភេទ', 'Coaches and interns')} value={list.query.is_intern} onChange={(v) => list.set({ is_intern: v })} options={[{ value: 'false', label: L('គ្រូបង្វឹក', 'Coaches') }, { value: 'true', label: L('កម្មសិក្សា', 'Interns') }]} />}
            <FilterSelect label={L('សកម្ម និងរង់ចាំ', 'Current records')} value={list.query.status} onChange={(v) => list.set({ status: v })}
              options={['active', 'pending', 'inactive', 'archived', 'all'].map((s) => ({ value: s, label: s === 'all' ? L('ទាំងអស់', 'All, including archived') : L(STATUS[s][0], STATUS[s][1]) }))} />
            <span className="age-filter">
              <input className="nstc-input" type="number" min="0" max="120" placeholder={L('អាយុពី', 'Age from')} aria-label={L('អាយុពី', 'Minimum age')} value={list.query.age_min ?? ''} onChange={(e) => list.set({ age_min: e.target.value || undefined })} />
              <input className="nstc-input" type="number" min="0" max="120" placeholder={L('ដល់', 'to')} aria-label={L('អាយុដល់', 'Maximum age')} value={list.query.age_max ?? ''} onChange={(e) => list.set({ age_max: e.target.value || undefined })} />
            </span>
          </>} />
      </Panel>
    </>
  );
}

export function PersonDetail({ base }) {
  const K = KINDS[base];
  const mod = base;
  const { id } = useParams();
  const { L, nm, lang } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const p = useFetch(`/${base}/${id}`);
  const history = useFetch(`/${base}/${id}/history`);
  const [photoKey, setPhotoKey] = useState(0);
  // Older links used ?edit=1: send them to the edit page.
  useEffect(() => { if (sp.get('edit') === '1') { sp.delete('edit'); setSp(sp, { replace: true }); nav(`/${base}/${id}/edit`); } }, [sp, setSp, nav, base, id]);
  if (p.loading && !p.data) return <Loading />;
  if (p.error) return <ErrorState error={p.error} onRetry={p.reload} />;
  const r = p.data;
  const reload = () => { p.reload(); history.reload(); };

  const transition = async (action, { titleKm, titleEn, bodyKm, bodyEn, danger = false, labelKm, labelEn }) => {
    if (!(await fb.confirm({ title: L(titleKm, titleEn), body: L(bodyKm, bodyEn), confirmLabel: L(labelKm, labelEn), danger }))) return;
    try { await api.post(`/${base}/${id}/${action}`, {}); fb.success(L('បានធ្វើបច្ចុប្បន្នភាព', 'Record updated')); reload(); } catch (err) { fb.error(err); }
  };
  const remove = async () => {
    if (!(await fb.confirm({ title: L('លុបជាអចិន្ត្រៃយ៍?', 'Delete permanently?'), body: L('កំណត់ត្រា និងឯកសារភ្ជាប់ទាំងអស់នឹងត្រូវលុប។ មិនអាចត្រឡប់វិញបានទេ។', 'The record and all its attached documents are removed. This cannot be undone. The audit log keeps a note of the deletion.'), confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/${base}/${id}`); fb.success(L('បានលុប', 'Deleted')); nav(base === 'officials' ? (OFFICIAL_PAGES[r.role]?.path || '/people') : `/${base}`); } catch (err) { fb.error(err); }
  };
  const uploadPhoto = async (file) => {
    if (!file) return;
    const form = new FormData(); form.append('photo', file);
    try { await api.upload(`/${base}/${id}/photo`, form); fb.success(L('បានធ្វើបច្ចុប្បន្នភាពរូបថត', 'Photo updated')); setPhotoKey((k) => k + 1); reload(); } catch (err) { fb.error(err); }
  };
  const archived = r.status === 'archived';
  const attrs = Object.entries(r.attributes || {});
  const fed = base === 'officials' ? OFFICIAL_PAGES[r.role] : null;
  const editPath = fed ? `${fed.path}/${id}/edit` : `/${base}/${id}/edit`;
  const listPath = base === 'officials' ? (OFFICIAL_PAGES[r.role]?.path || '/people') : `/${base}`;
  const listLabel = base === 'officials' ? L(OFFICIAL_PAGES[r.role]?.km || K.km, OFFICIAL_PAGES[r.role]?.en || K.en) : L(K.km, K.en);
  const canEdit = !archived && can(`${mod}.edit`);

  // Passport badge, as in the original: red until a valid passport has been verified.
  const passports = (r.documents || []).filter((d) => d.doc_type === 'passport' && d.status === 'active');
  const todayIso = new Date().toISOString().slice(0, 10);
  const passportState = passports.some((d) => d.verification === 'verified' && (!d.expiry_date || d.expiry_date >= todayIso)) ? 'success'
    : passports.some((d) => d.verification === 'requesting') ? 'warning' : 'danger';
  const tabs = [
    { key: 'general', label: L('ទូទៅ', 'General') },
    { key: 'biography', label: L('ជីវប្រវត្តិ', 'Biography') },
    ...(can('documents.view') ? [{ key: 'passport', label: L('លិខិតឆ្លងដែន', 'Passport') }] : []),
    { key: 'media', label: L('រូបភាព', 'Media Pictures') },
    ...(can('documents.view') ? [{ key: 'license', label: L('អាជ្ញាប័ណ្ណ', 'License') }] : []),
    ...(!fed ? [{ key: 'medal', label: L('មេដាយ', 'Medal') }] : []),
    { key: 'submitted', label: L('ទម្រង់ដែលបានដាក់ស្នើ', 'Submitted Form') },
    ...(!fed ? [{ key: 'tests', label: L('លទ្ធផលតេស្ត', 'Test results') }] : []),
  ];
  const tab = tabs.some((t) => t.key === sp.get('tab')) ? sp.get('tab') : 'general';
  const goTab = (key) => { const next = new URLSearchParams(sp); if (key === 'general') next.delete('tab'); else next.set('tab', key); setSp(next, { replace: true }); };
  const genderLine = [r.gender && `(${L(...GENDER[r.gender]).toLowerCase()})`, r.date_of_birth && fmtDate(r.date_of_birth), `(${r[K.code] || r.id})`].filter(Boolean).join(' ');

  return (
    <>
      <PageHeader title={nm(r, 'full_name')} icon={K.icon} crumbs={<Link to={listPath}><ArrowLeft size={14} /> {listLabel}</Link>}
        actions={<>
          {r.status === 'pending' && can(`${mod}.approve`) && <button className="nstc-btn" onClick={() => transition('approve', { titleKm: 'អនុម័តកំណត់ត្រានេះ?', titleEn: 'Approve this record?', bodyKm: 'កំណត់ត្រានឹងក្លាយជាសកម្ម ហើយរាប់ក្នុងស្ថិតិ។', bodyEn: 'The record becomes active and is counted in statistics.', labelKm: 'អនុម័ត', labelEn: 'Approve' })}><CheckCircle2 />{L('អនុម័ត', 'Approve')}</button>}
          {r.status === 'active' && can(`${mod}.edit`) && <button className="nstc-btn" onClick={() => transition('deactivate', { titleKm: 'ធ្វើឱ្យអសកម្ម?', titleEn: 'Mark as inactive?', bodyKm: 'ប្រើសម្រាប់អ្នកដែលឈប់ហ្វឹកហាត់បណ្ដោះអាសន្ន។', bodyEn: 'Use for someone temporarily not training. They stay in the records.', labelKm: 'អសកម្ម', labelEn: 'Mark inactive' })}><Power />{L('អសកម្ម', 'Mark inactive')}</button>}
          {r.status === 'inactive' && can(`${mod}.approve`) && <button className="nstc-btn" onClick={() => transition('activate', { titleKm: 'ធ្វើឱ្យសកម្មវិញ?', titleEn: 'Mark as active?', bodyKm: 'កំណត់ត្រានឹងរាប់បញ្ចូលក្នុងស្ថិតិម្ដងទៀត។', bodyEn: 'The record is counted in statistics again.', labelKm: 'សកម្ម', labelEn: 'Activate' })}><Power />{L('ធ្វើឱ្យសកម្ម', 'Activate')}</button>}
          {!archived && can(`${mod}.edit`) && <button className="nstc-btn" onClick={() => transition('archive', { titleKm: 'ទុកក្នុងបណ្ណសារ?', titleEn: 'Archive this record?', bodyKm: 'កំណត់ត្រានឹងលាក់ពីបញ្ជី និងស្ថិតិ ប៉ុន្តែនៅតែរក្សាទុក។ អាចស្ដារវិញបាន។', bodyEn: 'The record is hidden from lists and statistics but kept. You can restore it later.', labelKm: 'ទុកក្នុងបណ្ណសារ', labelEn: 'Archive', danger: true })}><Archive />{L('ទុកក្នុងបណ្ណសារ', 'Archive')}</button>}
          {archived && can(`${mod}.edit`) && <button className="nstc-btn" onClick={() => transition('restore', { titleKm: 'ស្ដារកំណត់ត្រានេះ?', titleEn: 'Restore this record?', bodyKm: 'កំណត់ត្រានឹងក្លាយជាសកម្មវិញ។', bodyEn: 'The record becomes active again.', labelKm: 'ស្ដារ', labelEn: 'Restore' })}><ArchiveRestore />{L('ស្ដារ', 'Restore')}</button>}
          {archived && can(`${mod}.delete`) && <button className="nstc-btn nstc-btn--danger" onClick={remove}><Trash2 />{L('លុបជាអចិន្ត្រៃយ៍', 'Delete permanently')}</button>}
          {!archived && can(`${mod}.edit`) && <Link className="nstc-btn nstc-btn--primary" to={editPath}><Pencil />{L('កែប្រែ', 'Edit')}</Link>}
        </>} />

      <Panel className="person-head" bodyClass="">
        <div className="person-head__top">
          <div className="person-head__photo">
            {r.has_photo
              ? <img src={`${api.photo(`/${base}/${id}/photo`, 'view')}&k=${photoKey}`} alt={L(`រូបថត ${nm(r, 'full_name')}`, `Photo of ${nm(r, 'full_name')}`)} />
              : <UserRound className="person-head__silhouette" aria-hidden="true" />}
            {canEdit && (
              <CropFileInput className="person-head__change" shapes={PHOTO_SHAPES} title={L('កាត់រូបថត', 'Crop the photo')} onFile={(f) => f && uploadPhoto(f)}
                ariaLabel={L('ប្ដូររូបថត', 'Change photo')}><Camera aria-hidden="true" />{L('ប្ដូររូបថត', 'Change photo')}</CropFileInput>
            )}
          </div>
          <div className="person-head__who">
            <h2 className="person-head__name">{r.full_name_km}</h2>
            <div className="person-head__sub">{r.full_name_en && r.full_name_en !== r.full_name_km && <span>{r.full_name_en} · </span>}{genderLine}</div>
            <div className="row-actions person-head__badges">
              {r.documents !== undefined && (
                <button type="button" className={`person-badge person-badge--${passportState}`} onClick={() => goTab('passport')}
                  title={passportState === 'success' ? L('មានលិខិតឆ្លងដែនដែលបានផ្ទៀងផ្ទាត់', 'A verified passport is on file') : passportState === 'warning' ? L('លិខិតឆ្លងដែនកំពុងរង់ចាំការផ្ទៀងផ្ទាត់', 'A passport is waiting for verification') : L('គ្មានលិខិតឆ្លងដែនដែលមានសុពលភាព', 'No valid passport on file')}>
                  {passportState === 'success' ? <CheckCircle2 aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />}{L('លិខិតឆ្លងដែន', 'Passport')}
                </button>
              )}
              <Pill status={r.status} />
              {r.level && <Pill kind="info">{L(...LEVEL[r.level])}</Pill>}
            </div>
          </div>
          <div className="person-head__role">
            <span className="person-role">{r.role ? L(...PERSON_ROLE[r.role]) : base === 'coaches' ? L(...PERSON_ROLE[r.is_intern ? 'intern_coach' : 'coach']) : L(...PERSON_ROLE.athlete)}</span>
          </div>
        </div>
        <div className="nstc-tabs person-tabs" role="tablist" aria-label={L('ផ្នែកនៃព័ត៌មាន', 'Sections')}>
          {tabs.map((t) => <button key={t.key} type="button" role="tab" id={`tab-${t.key}`} aria-selected={tab === t.key} aria-controls={`panel-${t.key}`} onClick={() => goTab(t.key)}>{t.label}</button>)}
        </div>
      </Panel>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="person-tabpanel">
        {tab === 'general' && (
          <div className="detail-grid">
            <Panel title={L('ព័ត៌មានទូទៅ', 'General')} icon={K.icon}>
              <dl className="deflist">
                <dt>{L('ភេទ', 'Gender')}</dt><dd>{L(...GENDER[r.gender])}</dd>
                <dt>{L('សញ្ជាតិ', 'Nationality')}</dt><dd>{countryName(r.nationality || 'KH', lang)}</dd>
                <dt>{L('ថ្ងៃកំណើត', 'Date of birth')}</dt><dd>{fmtDate(r.date_of_birth)}{r.age != null ? ` (${r.age})` : ''}</dd>
                <dt>{L('អង្គភាព', 'Organization')}</dt><dd>{r.department_id ? <Link to={`/departments/${r.department_id}`}>{nm(r, 'department_name')}</Link> : '—'}</dd>
                <dt>{L('កីឡា', 'Sport')}</dt><dd>{nm(r, 'sport_name') || '—'}</dd>
                {base === 'athletes' && <><dt>{L('គ្រូបង្វឹក', 'Coach')}</dt><dd>{r.coach_id ? <Link to={`/coaches/${r.coach_id}`}>{nm(r, 'coach_name')}</Link> : '—'}</dd>
                  <dt>{L('អត្តសញ្ញាណប័ណ្ណ', 'National ID')}</dt><dd>{r.national_id || '—'}</dd><dt>{L('អាសយដ្ឋាន', 'Address')}</dt><dd>{r.address || '—'}</dd></>}
                {base === 'athletes' && <><dt>{L('កម្រិត', 'Level')}</dt><dd>{r.level ? `${LEVEL[r.level][0]} (${LEVEL[r.level][1]})` : '—'}</dd></>}
                {base === 'officials' && !fed && <><dt>{L('តួនាទី', 'Role')}</dt><dd>{L(...PERSON_ROLE[r.role])}</dd><dt>{L('អ៊ីមែល', 'E-mail')}</dt><dd>{r.email || '—'}</dd>
                  <dt>{L('គុណវុឌ្ឍិ', 'Qualification')}</dt><dd>{r.qualification || '—'}</dd></>}
                {fed && <><dt>{L('មុខតំណែង', 'Job title')}</dt><dd>{r.job_title ? L(...JOB_TITLE[r.job_title]) : '—'}</dd>
                  <dt>{L('ទីកន្លែងកំណើត', 'Place of birth')}</dt><dd>{r.place_of_birth || '—'}</dd>
                  <dt>{L('មុខរបរបច្ចុប្បន្ន', 'Current job')}</dt><dd>{r.current_job || '—'}</dd>
                  <dt>{L('អាសយដ្ឋាន', 'Address')}</dt><dd>{r.address || '—'}</dd></>}
                {base === 'coaches' && <><dt>{L('អ៊ីមែល', 'E-mail')}</dt><dd>{r.email || '—'}</dd><dt>{L('គុណវុឌ្ឍិ', 'Qualification')}</dt><dd>{r.qualification || '—'}</dd>
                  <dt>{L('កីឡាករ', 'Athletes')}</dt><dd><Link to={`/athletes?coach_id=${r.id}`}>{r.athlete_count}</Link></dd></>}
                <dt>{L('ទូរស័ព្ទ', 'Phone')}</dt><dd>{r.phone || '—'}</dd>
                <dt>{L('ថ្ងៃចូល', 'Joined')}</dt><dd>{fmtDate(r.joined_on)}</dd>
                {attrs.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{String(v ?? '')}</dd></Fragment>)}
              </dl>
            </Panel>
            <div>
              {base !== 'officials' && <PrintForms base={base} person={r} canEdit={canEdit} />}
              {fed && <FederationPanels r={r} id={id} canEdit={!archived && can('officials.edit')} onChange={reload} />}
              <TeamsPanel base={base} id={id} canEdit={canEdit} onChange={history.reload} />
              {can('cards.view') && (base !== 'officials' || ['inspector', 'manager'].includes(r.role)) && <CardCodePanel base={base} id={id} canManage={!archived && can('cards.manage')} onChange={history.reload} />}
              {can('events.view') && <EventsPanel base={base} id={id} canEdit={canEdit} onChange={history.reload} />}
              <Panel title={L('ប្រវត្តិ', 'History')} icon={History} className="mt" bodyClass="">
                {history.loading ? <Loading /> : history.error ? <ErrorState error={history.error} /> : (
                  <ul className="timeline">
                    {history.data.map((h) => (
                      <li key={h.id}><span className="timeline__when">{fmtDateTime(h.occurred_at)}</span><code>{h.action}</code> · {h.username || '—'}
                        {h.details?.reason && <span className="nstc-field__hint"> — {h.details.reason}</span>}
                        {h.details?.changes && Object.keys(h.details.changes).length > 0 && <span className="nstc-field__hint"> — {Object.keys(h.details.changes).join(', ')}</span>}
                      </li>
                    ))}
                    {!history.data.length && <li>{L('គ្មានប្រវត្តិ', 'No history yet')}</li>}
                  </ul>
                )}
              </Panel>
            </div>
          </div>
        )}
        {tab === 'biography' && <BiographyTab base={base} person={r} canEdit={canEdit} onSaved={reload} />}
        {(tab === 'passport' || tab === 'license') && (
          <DocumentTab key={tab} base={base} person={r} docType={tab} canCreate={!archived && can('documents.create')} canEdit={!archived && can('documents.edit')}
            canApprove={can('documents.approve')} canDelete={can('documents.delete')} />
        )}
        {tab === 'media' && <MediaTab base={base} person={r} canEdit={canEdit} onPhotoChanged={() => { setPhotoKey((k) => k + 1); reload(); }} />}
        {tab === 'submitted' && <SubmissionsTab base={base} person={r} canEdit={canEdit} canApprove={can(`${mod}.approve`)} />}
        {tab === 'tests' && <TestsTab base={base} person={r} canEdit={canEdit} />}
        {tab === 'medal' && <MedalsPanel base={base} id={id} canEdit={canEdit} canApprove={can(`${mod}.approve`)} onChange={history.reload} first />}
      </div>
    </>
  );
}

/** Medal records for a person: anyone with edit rights may add; approvers accept or reject. */
/** Contract and individual record, filled in from this person's details and opened as a PDF to print. */
function PrintForms({ base, person, canEdit }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const forms = useFetch(`/${base}/${person.id}/forms`);
  // The person's level decides the team: senior (ឈុតធំ) prints the national team's forms, development (ថ្នាល) the development
  // team's. The other team cannot be chosen. Someone with no level yet may print either.
  const fixedTeam = person.level === 'senior' ? 'national' : person.level === 'development' ? 'development' : null;
  const [picked, setTeam] = useState('national');
  const team = fixedTeam || picked;
  const [busy, setBusy] = useState(null);
  const print = async (f) => {
    setBusy(f.id);
    try {
      const { shortened } = await openPdf(`/${base}/${person.id}/forms/${f.id}`);
      if (shortened.length) {
        fb.error({ message: L(`ព័ត៌មានទាំងនេះវែងពេកសម្រាប់ចន្លោះលើទម្រង់ ហើយត្រូវបានកាត់ខ្លី៖ ${shortened.join(', ')}។ សូមសរសេរឱ្យខ្លីជាងនេះក្នុង «បំពេញព័ត៌មាន»។`,
          `These details were too long for their space on the form and were cut short: ${shortened.join(', ')}. Shorten them under “Fill in details”.`) },
        L('ព័ត៌មានខ្លះត្រូវបានកាត់ខ្លី', 'Some details were shortened'));
      }
    } catch (err) { fb.error(err, L('មិនអាចបង្កើតឯកសារបានទេ', 'The document could not be produced')); } finally { setBusy(null); }
  };
  const filled = Object.keys(person.profile || {}).length;
  const missing = forms.data?.missing || [];
  return (
    <Panel title={L('ទម្រង់សម្រាប់បោះពុម្ព', 'Printable forms')} icon={Printer}
      actions={canEdit && <Link className="nstc-btn nstc-btn--sm" to={`/${base}/${person.id}/record`}><ClipboardList />{L('បំពេញព័ត៌មាន', 'Fill in details')}</Link>}>
      {forms.loading && !forms.data ? <Loading /> : forms.error ? <ErrorState error={forms.error} onRetry={forms.reload} /> : (
        <div className="printforms">
          <div className="seg" role="group" aria-label={L('ក្រុម', 'Team')}>
            {Object.entries(TEAM).map(([k, v]) => <button key={k} type="button" className={team === k ? 'is-on' : ''} aria-pressed={team === k}
              disabled={Boolean(fixedTeam) && k !== fixedTeam} title={fixedTeam && k !== fixedTeam ? L('មិនអាចជ្រើសបានទេ៖ ក្រុមកំណត់តាមកម្រិតរបស់សមាជិក', 'Not available: the team follows the member’s level') : undefined}
              onClick={() => setTeam(k)}>{L(...v)}</button>)}
          </div>
          {fixedTeam && <p className="nstc-field__hint">{fixedTeam === 'national'
            ? L('សមាជិកនេះជាកម្រិតឈុតធំ ដូច្នេះបោះពុម្ពបានតែទម្រង់ក្រុមជម្រើសជាតិប៉ុណ្ណោះ។ ដើម្បីប្ដូរ សូមកែ «កម្រិត» របស់សមាជិក។', 'This member is senior level, so only the national team’s forms can be printed. To change it, edit the member’s level.')
            : L('សមាជិកនេះជាកម្រិតថ្នាល ដូច្នេះបោះពុម្ពបានតែទម្រង់ក្រុមកីឡាថ្នាលប៉ុណ្ណោះ។ ដើម្បីប្ដូរ សូមកែ «កម្រិត» របស់សមាជិក។', 'This member is development level, so only the development team’s forms can be printed. To change it, edit the member’s level.')}</p>}
          {missing.length > 0 && (
            <div className="form-error printforms__missing" role="status">
              <strong>{L('មិនទាន់អាចបោះពុម្ពបានទេ៖ សូមបំពេញព័ត៌មានចាំបាច់ (*) ដែលប្រើក្នុងបញ្ជីរាយនាមផ្លូវការជាមុនសិន', 'Not ready to print: first fill in the required details (*) used in the official lists')}</strong>
              <ul>{missing.map((m) => <li key={m.key}>{L(m.km, m.en)}</li>)}</ul>
              {canEdit && <Link className="linkbtn" to={missing.every((m) => m.key === 'phone') ? `/${base}/${person.id}/edit` : `/${base}/${person.id}/record`}>
                <ClipboardList size={13} />{missing.every((m) => m.key === 'phone') ? L('កែប្រែទម្រង់ចុះឈ្មោះ', 'Edit the registration form') : L('បំពេញព័ត៌មាន', 'Fill in details')}</Link>}
            </div>
          )}
          <div className="printforms__list">
            {Object.entries(FORM_DOC).map(([kind, label]) => {
              const f = forms.data.forms.find((x) => x.team === team && x.doc_kind === kind);
              return (
                <div key={kind} className="printforms__item">
                  <div>
                    <strong>{L(...label)}</strong>
                    <div className="nstc-field__hint">{f ? `${f.page_count} ${L('ទំព័រ', f.page_count === 1 ? 'page' : 'pages')}` : L('អ្នកគ្រប់គ្រងមិនទាន់ផ្ទុកឡើងទម្រង់នេះទេ', 'The administrator has not uploaded this form yet')}</div>
                  </div>
                  <button type="button" className="nstc-btn nstc-btn--primary" disabled={!f || missing.length > 0 || busy === f?.id} aria-busy={busy === f?.id} onClick={() => print(f)}>
                    {busy === f?.id ? <Spinner /> : <Printer />}{L('បើកជា PDF', 'Open PDF')}
                  </button>
                </div>
              );
            })}
          </div>
          {!missing.length && <p className="nstc-field__hint">{filled
            ? L('ព័ត៌មានរបស់សមាជិកត្រូវបានបំពេញលើទម្រង់ដោយស្វ័យប្រវត្តិ។ ចំណុចដែលមិនទាន់បំពេញ នឹងទុកចន្លោះសម្រាប់សរសេរដោយដៃ។', 'The member’s details are printed on the form. Anything not entered yet stays blank, to be written by hand.')
            : L('មានតែព័ត៌មានចុះឈ្មោះប៉ុណ្ណោះដែលនឹងបោះពុម្ព។ ចុច «បំពេញព័ត៌មាន» ដើម្បីបន្ថែមឪពុកម្ដាយ អាសយដ្ឋាន ទំហំ និងប្រវត្តិប្រកួត។', 'Only the registration details will be printed so far. Use “Fill in details” to add parents, address, sizes and competition history.')}</p>}
        </div>
      )}
    </Panel>
  );
}

/** President / technical officer extras: statement, experiences and attachments. */
function FederationPanels({ r, id, canEdit, onChange }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const files = useFetch(`/officials/${id}/attachments`);
  const [busy, setBusy] = useState(false);
  const upload = async (list) => {
    if (!list?.length) return;
    const form = new FormData(); [...list].slice(0, 10).forEach((f) => form.append('files', f));
    setBusy(true);
    try { await api.upload(`/officials/${id}/attachments`, form); fb.success(L('បានផ្ទុកឯកសារឡើង', 'Files uploaded')); files.reload(); onChange(); } catch (err) { fb.error(err); } finally { setBusy(false); }
  };
  const remove = async (a) => {
    if (!(await fb.confirm({ title: L('លុបឯកសារភ្ជាប់?', 'Delete this attachment?'), body: a.file_name, confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/officials/${id}/attachments/${a.id}`); files.reload(); onChange(); } catch (err) { fb.error(err); }
  };
  return (
    <>
      {r.role === 'president' && (
        <Panel title={L('សេចក្ដីថ្លែងការណ៍', 'Statement')} icon={FileText} className="mt">
          {r.statement ? <p className="prewrap">{r.statement}</p> : <p className="nstc-field__hint">{L('មិនទាន់មាន', 'None recorded')}</p>}
        </Panel>
      )}
      <Panel title={L('បទពិសោធន៍ចូលរួមវគ្គសិក្សា', 'Course attendance experiences')} icon={GraduationCap} className="mt" bodyClass="">
        <ExperiencesTable rows={r.course_experiences} kind="course" />
      </Panel>
      <Panel title={L('បទពិសោធន៍ចូលរួមវគ្គប្រកួត', 'Competition attendance experiences')} icon={Trophy} className="mt" bodyClass="">
        <ExperiencesTable rows={r.competition_experiences} kind="competition" />
      </Panel>
      <Panel title={L('ឯកសារភ្ជាប់', 'Attachments')} icon={Paperclip} className="mt" bodyClass=""
        actions={canEdit && <label className="nstc-btn nstc-btn--sm" aria-busy={busy}>{busy ? <Spinner /> : <Upload />}{L('ផ្ទុកឡើង', 'Upload')}
          <input type="file" multiple accept="application/pdf,image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { upload(e.target.files); e.target.value = ''; }} /></label>}>
        {files.loading && !files.data ? <Loading /> : files.error ? <ErrorState error={files.error} onRetry={files.reload} /> : files.data.length ? (
          <table className="nstc-table"><thead><tr><th>{L('ឯកសារ', 'File')}</th><th>{L('ទំហំ', 'Size')}</th><th>{L('បានផ្ទុកឡើង', 'Uploaded')}</th><th /></tr></thead>
            <tbody>{files.data.map((a) => (
              <tr key={a.id}>
                <td><a href={api.url(`/officials/${id}/attachments/${a.id}/file`)} target="_blank" rel="noopener noreferrer"><Eye size={14} /> {a.file_name}</a></td>
                <td>{fmtSize(a.file_size)}</td><td>{fmtDate(a.created_at)}</td>
                <td>{canEdit && <button type="button" className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => remove(a)} aria-label={L(`លុប ${a.file_name}`, `Delete ${a.file_name}`)}><Trash2 /></button>}</td>
              </tr>))}</tbody></table>
        ) : <EmptyState title={L('មិនទាន់មានឯកសារភ្ជាប់', 'No attachments yet')} />}
      </Panel>
    </>
  );
}

function MedalsPanel({ base, id, canEdit, canApprove, onChange, first = false }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const medals = useFetch(`/${base}/${id}/medals`);
  const events = useOptions(canEdit ? '/events/list?pageSize=100' : null);
  const [adding, setAdding] = useState(false);
  const reload = () => { medals.reload(); onChange?.(); };
  const review = async (m, status) => {
    try { await api.post(`/${base}/${id}/medals/${m.id}/review`, { status }); fb.success(status === 'accepted' ? L('បានទទួលយក', 'Medal accepted') : L('បានបដិសេធ', 'Medal rejected')); reload(); }
    catch (err) { fb.error(err); }
  };
  const remove = async (m) => {
    if (!(await fb.confirm({ title: L('លុបមេដាយនេះ?', 'Remove this medal?'), body: `${L(...MEDAL[m.medal])} · ${m.competition} ${m.year}`, confirmLabel: L('លុប', 'Remove') }))) return;
    try { await api.del(`/${base}/${id}/medals/${m.id}`); fb.success(L('បានលុប', 'Medal removed')); reload(); } catch (err) { fb.error(err); }
  };
  const fields = [
    { name: 'medal', label: L('មេដាយ', 'Medal'), type: 'select', required: true, options: Object.entries(MEDAL).map(([k, v]) => ({ value: k, label: L(...v) })) },
    { name: 'year', label: L('ឆ្នាំ', 'Year'), type: 'number', required: true },
    { name: 'competition', label: L('ការប្រកួត', 'Competition'), required: true, span: 2, placeholder: L('ឧ. ស៊ីហ្គេម ២០២៥', 'e.g. SEA Games 2025') },
    { name: 'event_id', label: L('ព្រឹត្តិការណ៍ (ស្រេចចិត្ត)', 'Event (optional)'), type: 'select', span: 2, options: (events?.data || []).map((e) => ({ value: e.id, label: e.title })) },
    { name: 'notes', label: L('កំណត់សម្គាល់', 'Notes'), type: 'textarea', span: 2 },
  ];
  const add = async (v) => {
    const m = await api.post(`/${base}/${id}/medals`, { ...clean(v, ['event_id']), year: Number(v.year) });
    fb.success(L('បានបន្ថែមមេដាយ', 'Medal added'), m.status === 'requesting' ? L('រង់ចាំការទទួលយក', 'Waiting for acceptance') : undefined);
    setAdding(false); reload();
  };
  return (
    <Panel title={L('មេដាយ', 'Medals')} icon={Medal} className={first ? '' : 'mt'} bodyClass=""
      actions={canEdit && <button className="nstc-btn nstc-btn--sm" onClick={() => setAdding(true)}><Plus />{L('បន្ថែម', 'Add')}</button>}>
      {medals.loading ? <Loading /> : medals.error ? <ErrorState error={medals.error} /> : medals.data.length ? (
        <table className="nstc-table"><thead><tr><th>{L('មេដាយ', 'Medal')}</th><th>{L('ការប្រកួត', 'Competition')}</th><th>{L('ឆ្នាំ', 'Year')}</th><th>{L('ស្ថានភាព', 'Status')}</th><th /></tr></thead>
          <tbody>{medals.data.map((m) => (
            <tr key={m.id}>
              <td><span className={`medal medal--${m.medal}`} aria-hidden="true" />{L(...MEDAL[m.medal])}</td>
              <td>{m.competition}{m.event_title && <span className="nstc-field__hint"> · {m.event_title}</span>}</td>
              <td>{m.year}</td>
              <td><Pill kind={MEDAL_STATUS[m.status][2]}>{L(...MEDAL_STATUS[m.status])}</Pill></td>
              <td><span className="row-actions">
                {canApprove && m.status !== 'accepted' && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => review(m, 'accepted')} title={L('ទទួលយក', 'Accept')} aria-label={L('ទទួលយក', 'Accept')}><CheckCircle2 /></button>}
                {canApprove && m.status !== 'rejected' && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => review(m, 'rejected')} title={L('បដិសេធ', 'Reject')} aria-label={L('បដិសេធ', 'Reject')}><XCircle /></button>}
                {canEdit && (m.status !== 'accepted' || canApprove) && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => remove(m)} title={L('លុប', 'Remove')} aria-label={L('លុប', 'Remove')}><Trash2 /></button>}
              </span></td>
            </tr>))}</tbody></table>
      ) : <EmptyState title={L('មិនទាន់មានមេដាយ', 'No medals recorded')} />}
      {adding && <FormDialog title={L('បន្ថែមមេដាយ', 'Add medal')} fields={fields} initial={{ medal: 'gold', year: new Date().getFullYear() }} onSubmit={add} onClose={() => setAdding(false)} />}
    </Panel>
  );
}

/** Team programmes of each season the person is registered to (used by the People list's team filter). */
function TeamsPanel({ base, id, canEdit, onChange }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const list = useFetch(`/${base}/${id}/teams`);
  const facets = useFetch(canEdit ? '/people/facets' : null);
  const [adding, setAdding] = useState(false);
  const [programmeId, setProgrammeId] = useState('');
  const [busy, setBusy] = useState(false);
  const label = (t) => `${L(...TEAM_PROGRAMME[t.team])} (${t.season})`;
  const reload = () => { list.reload(); onChange?.(); };
  const add = async () => {
    if (!programmeId) return;
    setBusy(true);
    try {
      await api.post(`/${base}/${id}/teams`, { programme_id: Number(programmeId) });
      fb.success(L('បានចុះឈ្មោះក្នុងក្រុម', 'Added to the team')); setAdding(false); setProgrammeId(''); reload();
    } catch (err) { fb.error(err); } finally { setBusy(false); }
  };
  const remove = async (t) => {
    if (!(await fb.confirm({ title: L('ដកចេញពីក្រុមនេះ?', 'Remove from this team?'), body: label(t), confirmLabel: L('ដកចេញ', 'Remove') }))) return;
    try { await api.del(`/${base}/${id}/teams/${t.id}`); fb.success(L('បានដកចេញ', 'Removed from the team')); reload(); } catch (err) { fb.error(err); }
  };
  const joined = new Set((list.data || []).map((t) => t.id));
  const choices = (facets.data?.programmes || []).filter((t) => !joined.has(t.id));
  return (
    <Panel title={L('ក្រុម', 'Teams')} icon={Users} className="mt" bodyClass=""
      actions={canEdit && <button className="nstc-btn nstc-btn--sm" onClick={() => setAdding(true)}><Plus />{L('បន្ថែម', 'Add')}</button>}>
      {list.loading ? <Loading /> : list.error ? <ErrorState error={list.error} /> : list.data.length ? (
        <table className="nstc-table"><thead><tr><th>{L('ក្រុម', 'Team')}</th><th>{L('បានចុះឈ្មោះ', 'Registered')}</th><th /></tr></thead>
          <tbody>{list.data.map((t) => (
            <tr key={t.id}><td>{label(t)}</td><td>{fmtDate(t.added_at)}</td>
              <td>{canEdit && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => remove(t)} aria-label={L('ដកចេញ', 'Remove')}><Trash2 /></button>}</td></tr>))}</tbody></table>
      ) : <EmptyState title={L('មិនទាន់ចុះឈ្មោះក្នុងក្រុម', 'Not registered to a team')} />}
      {base === 'athletes' && <p className="nstc-field__hint" style={{ padding: '8px 16px 12px' }}>{L(
        'កីឡាករ កីឡាការិនីចូលក្រុមដោយស្វ័យប្រវត្តិតាមកម្រិត៖ ឈុតធំ → ក្រុមកីឡាជម្រើសជាតិ, ថ្នាល → ក្រុមកីឡាថ្នាល។ ការប្ដូរកម្រិត នឹងប្ដូរក្រុមដោយស្វ័យប្រវត្តិ។',
        'Athletes join the team of their level automatically: senior → national team, development → development team. Changing the level moves them.')}</p>}
      {adding && (
        <Modal title={L('បន្ថែមទៅក្រុម', 'Add to a team')} onClose={() => setAdding(false)}
          footer={<>
            <button className="nstc-btn nstc-btn--ghost" onClick={() => setAdding(false)}>{L('បោះបង់', 'Cancel')}</button>
            <button className="nstc-btn nstc-btn--primary" onClick={add} disabled={!programmeId || busy} aria-busy={busy}>{busy && <Spinner />}{L('បន្ថែម', 'Add')}</button>
          </>}>
          <label className="nstc-label" htmlFor="team-pick">{L('ក្រុម', 'Team')}</label>
          <select id="team-pick" className="nstc-select" value={programmeId} onChange={(e) => setProgrammeId(e.target.value)}>
            <option value="">—</option>
            {choices.map((t) => <option key={t.id} value={t.id}>{label(t)}</option>)}
          </select>
        </Modal>
      )}
    </Panel>
  );
}

/** Events the person takes part in (used by the People list's event filter). */
/** The QR code on the front of the ID card (check-in for training, the cafeteria and the dormitory). */
function CardCodePanel({ base, id, canManage, onChange }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const kind = KINDS[base].kind;
  const code = useFetch(`/checkin/codes/${kind}/${id}`);
  const [busy, setBusy] = useState(false);
  const replace = async () => {
    if (!(await fb.confirm({
      title: L('ជំនួសកូដ QR?', 'Replace the QR code?'),
      body: L('ប័ណ្ណចាស់នឹងលែងប្រើបានភ្លាមៗ។ បោះពុម្ពផ្នែកខាងមុខប័ណ្ណម្ដងទៀត ដើម្បីទទួលបានកូដថ្មី។ ប្រើពេលប័ណ្ណបាត់ ឬត្រូវបានគេលួច។',
        'The old card stops working at once. Print the front of the card again to get the new code. Use this when a card is lost or stolen.'),
      confirmLabel: L('ជំនួស', 'Replace'),
    }))) return;
    setBusy(true);
    try { await api.post(`/checkin/codes/${kind}/${id}/replace`, {}); fb.success(L('បានជំនួសកូដ', 'Code replaced'), L('សូមបោះពុម្ពផ្នែកខាងមុខប័ណ្ណម្ដងទៀត។', 'Print the front of the card again.')); code.reload(); onChange?.(); }
    catch (err) { fb.error(err); } finally { setBusy(false); }
  };
  return (
    <Panel title={L('កូដ QR លើប័ណ្ណ', 'ID card QR code')} icon={QrCode} className="mt"
      actions={canManage && code.data?.issued_at && <button className="nstc-btn nstc-btn--sm" onClick={replace} disabled={busy} aria-busy={busy}><RefreshCw />{L('ជំនួស', 'Replace')}</button>}>
      {code.loading ? <Loading /> : code.error ? <ErrorState error={code.error} onRetry={code.reload} /> : (
        <>
          <p>{code.data.issued_at
            ? L(`បានចេញនៅ ${fmtDate(code.data.issued_at)}`, `Issued on ${fmtDate(code.data.issued_at)}`)
            : L('នឹងចេញពេលបោះពុម្ពផ្នែកខាងមុខប័ណ្ណ។', 'Issued when the front of the card is printed.')}
            {code.data.replaced > 0 && <span className="nstc-field__hint"> · {L(`បានជំនួស ${code.data.replaced} ដង`, `replaced ${code.data.replaced} time${code.data.replaced > 1 ? 's' : ''}`)}</span>}</p>
          <p className="nstc-field__hint">{L('ស្កេនសម្រាប់វត្តមានហ្វឹកហាត់ អាហារដ្ឋាន និងអន្តេវាសិកដ្ឋាន។', 'Scanned for training attendance, the cafeteria and the dormitory.')}</p>
        </>
      )}
    </Panel>
  );
}

function EventsPanel({ base, id, canEdit, onChange }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const list = useFetch(`/${base}/${id}/events`);
  const all = useFetch(canEdit ? '/events/list' : null, { pageSize: 100 });
  const [adding, setAdding] = useState(false);
  const [eventId, setEventId] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = () => { list.reload(); onChange?.(); };
  const add = async () => {
    if (!eventId) return;
    setBusy(true);
    try { await api.post(`/${base}/${id}/events`, { event_id: Number(eventId) }); fb.success(L('បានចុះឈ្មោះក្នុងព្រឹត្តិការណ៍', 'Added to event')); setAdding(false); setEventId(''); reload(); }
    catch (err) { fb.error(err); } finally { setBusy(false); }
  };
  const remove = async (e) => {
    if (!(await fb.confirm({ title: L('ដកចេញពីព្រឹត្តិការណ៍?', 'Remove from this event?'), body: e.title, confirmLabel: L('ដកចេញ', 'Remove') }))) return;
    try { await api.del(`/${base}/${id}/events/${e.id}`); fb.success(L('បានដកចេញ', 'Removed from event')); reload(); } catch (err) { fb.error(err); }
  };
  const joined = new Set((list.data || []).map((e) => e.id));
  return (
    <Panel title={L('ព្រឹត្តិការណ៍', 'Events')} icon={CalendarDays} className="mt" bodyClass=""
      actions={canEdit && <button className="nstc-btn nstc-btn--sm" onClick={() => setAdding(true)}><Plus />{L('បន្ថែម', 'Add')}</button>}>
      {list.loading ? <Loading /> : list.error ? <ErrorState error={list.error} /> : list.data.length ? (
        <table className="nstc-table"><thead><tr><th>{L('ព្រឹត្តិការណ៍', 'Event')}</th><th>{L('កាលបរិច្ឆេទ', 'Date')}</th><th /></tr></thead>
          <tbody>{list.data.map((e) => (
            <tr key={e.id}><td><Link to={`/events?event=${e.id}`}>{e.title}</Link></td><td>{fmtDate(e.start_at)}</td>
              <td>{canEdit && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => remove(e)} aria-label={L('ដកចេញ', 'Remove')}><Trash2 /></button>}</td></tr>))}</tbody></table>
      ) : <EmptyState title={L('មិនទាន់ចូលរួមព្រឹត្តិការណ៍', 'Not registered for any event')} />}
      {adding && (
        <Modal title={L('បន្ថែមទៅព្រឹត្តិការណ៍', 'Add to event')} onClose={() => setAdding(false)}
          footer={<>
            <button className="nstc-btn nstc-btn--ghost" onClick={() => setAdding(false)}>{L('បោះបង់', 'Cancel')}</button>
            <button className="nstc-btn nstc-btn--primary" onClick={add} disabled={!eventId || busy} aria-busy={busy}>{busy && <Spinner />}{L('បន្ថែម', 'Add')}</button>
          </>}>
          <label className="nstc-label" htmlFor="ev-pick">{L('ព្រឹត្តិការណ៍', 'Event')}</label>
          <select id="ev-pick" className="nstc-select" value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">—</option>
            {(all.data?.data || []).filter((e) => !joined.has(e.id)).map((e) => <option key={e.id} value={e.id}>{e.title} · {fmtDate(e.start_at)}</option>)}
          </select>
        </Modal>
      )}
    </Panel>
  );
}
