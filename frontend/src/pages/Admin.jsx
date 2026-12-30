import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, useLocation, useParams } from 'react-router-dom';
import { adminSections, eventsInSidebar } from '../lib/settingsAccess.js';
import {
  CalendarDays, BarChart3, ScrollText, Settings as SettingsIcon, ShieldCheck, Printer, Play, FileSpreadsheet, FileText, ShieldAlert, UserCog,
  Save, Upload, RotateCcw, Plus, Pencil, Trash2, Database, Wrench, Bell, Globe, Building, KeyRound, Trophy, Users2, FileUp, ScanLine, FileImage,
} from 'lucide-react';
import { api, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, MODULE, TEAM_PROGRAMME } from '../lib/i18n.jsx';
import { useFetch, useList, useOptions, invalidateOptions } from '../lib/hooks.js';
import { fmtDateTime, fmtSize } from '../lib/format.js';
import { useReloadPublicSettings } from '../lib/settings.jsx';
import { DataTable, PageHeader, Panel, Pill, ExportButtons, FilterSelect, Loading, ErrorState, useFeedback, Tabs, Modal, Spinner, Avatar, SubPageContext } from '../components/ui.jsx';
import Roles, { RoleDetail } from './Roles.jsx';
import Import from './Import.jsx';
import { FormDialog } from '../components/forms.jsx';
import EventCalendar from '../components/EventCalendar.jsx';
import { ChangePassword, MfaSetup, RecoveryCodes } from './Login.jsx';

/* ================================================================ events */

export function Events() {
  const { L } = useI18n();
  return (
    <>
      <PageHeader title={L('ព្រឹត្តិការណ៍ និងប្រតិទិន', 'Events & calendar')} icon={CalendarDays} />
      <Panel><EventCalendar /></Panel>
    </>
  );
}

/* ================================================================ reports */

const REPORT_TEXT = {
  users: ['របាយការណ៍អ្នកប្រើប្រាស់', 'Users, roles, status and last sign-in.'],
  departments: ['របាយការណ៍អង្គភាព', 'Departments with staff, athlete and coach counts.'],
  athletes: ['របាយការណ៍កីឡាករ', 'Athletes registered in the period (date joined).'],
  coaches: ['របាយការណ៍គ្រូបង្វឹក', 'Coaches and interns registered in the period.'],
  gender: ['ស្ថិតិភេទ', 'Male and female athletes per department, with totals.'],
  growth: ['របាយការណ៍កំណើនប្រចាំឆ្នាំ', 'New athletes and coaches per year, with the cumulative total.'],
  licenses: ['របាយការណ៍អាជ្ញាប័ណ្ណ', 'Licences by expiry date, with validity.'],
  passports: ['របាយការណ៍លិខិតឆ្លងដែន', 'Passports by expiry date, with validity.'],
  events: ['របាយការណ៍ព្រឹត្តិការណ៍', 'Events in the period with participants.'],
};

export function Reports() {
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const catalog = useFetch('/reports');
  const departments = useOptions('/departments/options');
  const [type, setType] = useState('athletes');
  const [filters, setFilters] = useState({ from: '', to: '', department_id: '' });
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(null);
  const params = { ...filters };
  const run = async () => {
    setBusy('json');
    try { setResult(await api.get(`/reports/${type}`, params)); } catch (err) { fb.error(err); } finally { setBusy(null); }
  };
  const exp = async (format) => {
    setBusy(format);
    try { await download(`/reports/${type}`, { ...params, format }); } catch (err) { fb.error(err); } finally { setBusy(null); }
  };
  useEffect(() => { setResult(null); }, [type]);
  const available = (catalog.data || []).filter((r) => r.available);
  return (
    <>
      <PageHeader title={L('របាយការណ៍', 'Reports')} icon={BarChart3} />
      <div className="reports-grid no-print">
        <Panel title={L('ជ្រើសរបាយការណ៍', 'Choose a report')}>
          {catalog.loading ? <Loading /> : (
            <div className="report-list" role="radiogroup" aria-label={L('របាយការណ៍', 'Reports')}>
              {available.map((r) => (
                <label key={r.key} className={`report-opt ${type === r.key ? 'is-selected' : ''}`}>
                  <input type="radio" name="report" value={r.key} checked={type === r.key} onChange={() => setType(r.key)} />
                  <span><strong>{L(REPORT_TEXT[r.key][0], r.title)}</strong><span className="nstc-field__hint">{REPORT_TEXT[r.key][1]}</span></span>
                </label>
              ))}
            </div>
          )}
        </Panel>
        <Panel title={L('តម្រង', 'Filters')}>
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="nstc-field"><label htmlFor="rf">{L('ពីថ្ងៃ', 'From')}</label><input id="rf" className="nstc-input" type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></div>
            <div className="nstc-field"><label htmlFor="rt">{L('ដល់ថ្ងៃ', 'To')}</label><input id="rt" className="nstc-input" type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></div>
            {departments.length > 1 && (
              <div className="nstc-field"><label htmlFor="rd">{L('អង្គភាព', 'Department')}</label>
                <select id="rd" className="nstc-select" value={filters.department_id} onChange={(e) => setFilters({ ...filters, department_id: e.target.value })}>
                  <option value="">{L('អង្គភាពទាំងអស់', 'All departments')}</option>{departments.map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}
                </select></div>
            )}
            <div className="row-actions">
              <button className="nstc-btn nstc-btn--primary" onClick={run} disabled={!!busy} aria-busy={busy === 'json'}>{busy === 'json' ? <Spinner /> : <Play />}{L('បង្ហាញ', 'Run report')}</button>
              {can('reports.export') && <>
                <button className="nstc-btn" onClick={() => exp('xlsx')} disabled={!!busy}><FileSpreadsheet />Excel</button>
                <button className="nstc-btn" onClick={() => exp('pdf')} disabled={!!busy}><FileText />PDF</button>
              </>}
            </div>
          </div>
        </Panel>
      </div>
      {result && (
        <Panel className="mt print-area" title={result.title} bodyClass=""
          actions={<button className="nstc-btn nstc-btn--sm no-print" onClick={() => window.print()}><Printer />{L('បោះពុម្ព', 'Print')}</button>}>
          <div className="report-meta">{result.meta.map((m) => <span key={m}>{m}</span>)}</div>
          <DataTable rows={result.rows.map((r, i) => ({ ...r, __k: i }))} rowKey="__k" columns={result.columns.map((c) => ({ key: c.key, header: c.header }))} emptyTitle={L('គ្មានទិន្នន័យសម្រាប់តម្រងទាំងនេះ', 'No records for these filters')} />
        </Panel>
      )}
    </>
  );
}

/* ================================================================ audit */

export function Audit() {
  const { L } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const list = useList('/audit', { pageSize: 25 });
  const facets = useFetch('/audit/facets');
  const [detail, setDetail] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const verify = async () => {
    setVerifying(true);
    try {
      const r = await api.get('/audit/verify');
      if (r.valid) fb.success(L('កំណត់ហេតុមិនត្រូវបានកែប្រែ', 'Audit log intact'), L(`បានពិនិត្យ ${r.checked} កំណត់ត្រា`, `${r.checked} entries verified; the hash chain is unbroken.`));
      else fb.error({ message: L(`ខ្សែសង្វាក់ខូចនៅកំណត់ត្រា #${r.brokenAt}`, `The hash chain breaks at entry #${r.brokenAt}. Investigate possible tampering.`) }, L('រកឃើញការកែប្រែ', 'Tampering detected'));
      list.reload();
    } catch (err) { fb.error(err); } finally { setVerifying(false); }
  };
  const cols = [
    { key: 'occurred_at', header: L('ពេលវេលា', 'Time'), render: (a) => fmtDateTime(a.occurred_at) },
    { key: 'username', header: L('អ្នកប្រើ', 'User'), render: (a) => (a.user_id ? <Link to={`/users/${a.user_id}`}>{a.username}</Link> : a.username || '—') },
    { key: 'action', header: L('សកម្មភាព', 'Action'), render: (a) => <code>{a.action}</code> },
    { key: 'module', header: L('ម៉ូឌុល', 'Module'), render: (a) => (MODULE[a.module] ? L(...MODULE[a.module]) : a.module) },
    { key: 'record', header: L('កំណត់ត្រា', 'Record'), render: (a) => (a.record_type ? `${a.record_type} #${a.record_id}` : '—') },
    { key: 'outcome', header: L('លទ្ធផល', 'Outcome'), render: (a) => <Pill status={a.outcome} /> },
    { key: 'ip', header: 'IP', render: (a) => a.ip || '—' },
    { key: 'd', header: '', render: (a) => <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => setDetail(a)}>{L('ព័ត៌មានលម្អិត', 'Details')}</button> },
  ];
  return (
    <>
      <PageHeader title={L('កំណត់ហេតុសវនកម្ម', 'Audit log')} icon={ScrollText}
        actions={<>
          <ExportButtons url="/audit/export" params={list.params} can={can('audit.export')} />
          <button className="nstc-btn" onClick={verify} disabled={verifying} aria-busy={verifying}>{verifying ? <Spinner /> : <ShieldCheck />}{L('ផ្ទៀងផ្ទាត់ភាពត្រឹមត្រូវ', 'Verify integrity')}</button>
        </>} />
      <div className="notice"><ShieldAlert size={16} />{L('កំណត់ហេតុនេះអាចបន្ថែមបានតែប៉ុណ្ណោះ។ មិនអាចកែប្រែ ឬលុបបានទេ ទោះបីជាអ្នកគ្រប់គ្រងក៏ដោយ។', 'This log is append-only. Entries cannot be edited or deleted, by anyone. Each entry is hash-chained to the previous one.')}</div>
      <Panel bodyClass="">
        <DataTable list={list} columns={cols} emptyTitle={L('គ្មានកំណត់ត្រា', 'No entries match these filters')}
          toolbar={<>
            <div className="nstc-inputgroup search"><input className="nstc-input" type="search" placeholder={L('ស្វែងរកអ្នកប្រើ សកម្មភាព IP', 'Search user, action or IP')} aria-label={L('ស្វែងរក', 'Search')} value={list.query.q} onChange={(e) => list.set({ q: e.target.value })} /></div>
            <FilterSelect label={L('ម៉ូឌុលទាំងអស់', 'All modules')} value={list.query.module} onChange={(v) => list.set({ module: v })} options={(facets.data?.modules || []).map((m) => ({ value: m, label: MODULE[m] ? L(...MODULE[m]) : m }))} />
            <FilterSelect label={L('សកម្មភាពទាំងអស់', 'All actions')} value={list.query.action} onChange={(v) => list.set({ action: v })} options={(facets.data?.actions || []).map((a) => ({ value: a, label: a }))} />
            <FilterSelect label={L('លទ្ធផលទាំងអស់', 'All outcomes')} value={list.query.outcome} onChange={(v) => list.set({ outcome: v })} options={['success', 'failure', 'denied'].map((o) => ({ value: o, label: o }))} />
            <label className="date-filter">{L('ពី', 'From')}<input className="nstc-input" type="date" value={list.query.from || ''} onChange={(e) => list.set({ from: e.target.value || undefined })} /></label>
            <label className="date-filter">{L('ដល់', 'To')}<input className="nstc-input" type="date" value={list.query.to || ''} onChange={(e) => list.set({ to: e.target.value || undefined })} /></label>
          </>} />
      </Panel>
      {detail && (
        <Modal title={detail.action} wide onClose={() => setDetail(null)} footer={<button className="nstc-btn nstc-btn--primary" onClick={() => setDetail(null)}>{L('បិទ', 'Close')}</button>}>
          <dl className="deflist">
            <dt>{L('ពេលវេលា', 'Time')}</dt><dd>{fmtDateTime(detail.occurred_at)}</dd>
            <dt>{L('អ្នកប្រើ', 'User')}</dt><dd>{detail.username || '—'} {detail.user_id ? `(#${detail.user_id})` : ''}</dd>
            <dt>IP</dt><dd>{detail.ip || '—'}</dd>
            <dt>{L('កម្មវិធីរុករក', 'Browser')}</dt><dd style={{ wordBreak: 'break-all' }}>{detail.user_agent || '—'}</dd>
            <dt>{L('លទ្ធផល', 'Outcome')}</dt><dd><Pill status={detail.outcome} /></dd>
          </dl>
          <pre className="json">{JSON.stringify(detail.details, null, 2)}</pre>
        </Modal>
      )}
    </>
  );
}

/* ================================================================ settings */

const GROUPS = [
  { key: 'institution', icon: Building, km: 'ស្ថាប័ន', en: 'Institution', keys: ['institution.name_km', 'institution.name_en', 'site.title_km', 'site.title_en'] },
  { key: 'locale', icon: Globe, km: 'ភាសា និងតំបន់', en: 'Language & locale', keys: ['i18n.enabled_languages', 'i18n.default_language', 'locale.timezone', 'locale.date_format'] },
  { key: 'security', icon: KeyRound, km: 'សុវត្ថិភាព', en: 'Security', keys: ['password.min_length', 'password.require_upper', 'password.require_lower', 'password.require_digit', 'password.require_symbol', 'password.history_count', 'password.max_age_days', 'lockout.threshold', 'lockout.minutes', 'session.idle_minutes', 'session.max_hours'] },
  { key: 'notifications', icon: Bell, km: 'ការជូនដំណឹង', en: 'Notifications', keys: ['notifications.event_created', 'notifications.event_reminders', 'notifications.document_expiry_days', 'notifications.email_enabled', 'smtp.host', 'smtp.port', 'smtp.secure', 'smtp.username', 'smtp.password', 'smtp.from'] },
  { key: 'backup', icon: Database, km: 'ការបម្រុងទុក', en: 'Backups', keys: ['backup.enabled', 'backup.retention_days'] },
  { key: 'checkin', icon: ScanLine, km: 'ស្កេនចូល (កូដ QR)', en: 'Check-in (QR code)', keys: ['checkin.breakfast', 'checkin.lunch', 'checkin.dinner', 'checkin.absence_days', 'checkin.retention_days'] },
  { key: 'forms', icon: FileImage, km: 'ទម្រង់សម្រាប់បោះពុម្ព', en: 'Printable forms', keys: ['forms.photo_scale'] },
  { key: 'maintenance', icon: Wrench, km: 'ការថែទាំ', en: 'Maintenance', keys: ['maintenance.enabled', 'maintenance.message'] },
  { key: 'sports', icon: Trophy, km: 'ប្រភេទកីឡា', en: 'Sports' },
  { key: 'teams', icon: Users2, km: 'រដូវកាលក្រុម', en: 'Team seasons', perm: 'teams.manage' },
];

const LABELS = {
  'institution.name_km': ['ឈ្មោះស្ថាប័ន (ខ្មែរ)', 'Institution name (Khmer)'], 'institution.name_en': ['ឈ្មោះស្ថាប័ន (អង់គ្លេស)', 'Institution name (English)'],
  'site.title_km': ['ចំណងជើងគេហទំព័រ (ខ្មែរ)', 'Website title (Khmer)'], 'site.title_en': ['ចំណងជើងគេហទំព័រ (អង់គ្លេស)', 'Website title (English)'],
  'i18n.enabled_languages': ['ភាសាដែលបើក', 'Enabled languages'], 'i18n.default_language': ['ភាសាលំនាំដើម', 'Default language'],
  'locale.timezone': ['តំបន់ម៉ោង', 'Time zone'], 'locale.date_format': ['ទម្រង់កាលបរិច្ឆេទ', 'Date format'],
  'password.min_length': ['ប្រវែងអប្បបរមា', 'Minimum password length'], 'password.require_upper': ['ត្រូវការអក្សរធំ', 'Require an uppercase letter'],
  'password.require_lower': ['ត្រូវការអក្សរតូច', 'Require a lowercase letter'], 'password.require_digit': ['ត្រូវការលេខ', 'Require a digit'],
  'password.require_symbol': ['ត្រូវការនិមិត្តសញ្ញា', 'Require a symbol'], 'password.history_count': ['ហាមប្រើពាក្យសម្ងាត់ចាស់ (ចំនួន)', 'Block reuse of last N passwords'],
  'password.max_age_days': ['អាយុពាក្យសម្ងាត់ (ថ្ងៃ, 0 = គ្មាន)', 'Password expiry in days (0 = never)'],
  'lockout.threshold': ['ចាក់សោក្រោយការបរាជ័យ', 'Lock after failed attempts'], 'lockout.minutes': ['រយៈពេលចាក់សោ (នាទី)', 'First lockout duration (minutes)'],
  'session.idle_minutes': ['ផុតវគ្គពេលទំនេរ (នាទី)', 'Idle session timeout (minutes)'], 'session.max_hours': ['អាយុវគ្គអតិបរមា (ម៉ោង)', 'Maximum session length (hours)'],
  'notifications.event_created': ['ជូនដំណឹងពេលបង្កើតព្រឹត្តិការណ៍', 'Notify participants about new events'], 'notifications.event_reminders': ['ផ្ញើការរំលឹកព្រឹត្តិការណ៍', 'Send event reminders'],
  'notifications.document_expiry_days': ['ព្រមានឯកសារជិតផុត (ថ្ងៃ)', 'Document "expiring" window (days)'],
  'smtp.host': ['ម៉ាស៊ីន SMTP', 'SMTP host'], 'smtp.port': ['ច្រក SMTP', 'SMTP port'], 'smtp.username': ['ឈ្មោះអ្នកប្រើ SMTP', 'SMTP username'], 'smtp.password': ['ពាក្យសម្ងាត់ SMTP', 'SMTP password'],
  'backup.enabled': ['បើកការបម្រុងទុកស្វ័យប្រវត្តិ', 'Automatic backups enabled'], 'backup.retention_days': ['រក្សាទុក (ថ្ងៃ)', 'Keep backups for (days)'],
  'notifications.email_enabled': ['ផ្ញើច្បាប់ចម្លងតាមអ៊ីមែល', 'Also send notifications by e-mail (needs SMTP below)'],
  'smtp.secure': ['ប្រើ TLS (ច្រក 465)', 'Use TLS from the start (port 465)'], 'smtp.from': ['អាសយដ្ឋានផ្ញើ', 'From address'],
  'checkin.breakfast': ['ម៉ោងអាហារពេលព្រឹក (ឧ. 06:00-09:00)', 'Breakfast hours (e.g. 06:00-09:00)'], 'checkin.lunch': ['ម៉ោងអាហារថ្ងៃត្រង់ (ឧ. 11:00-14:00)', 'Lunch hours (e.g. 11:00-14:00)'],
  'checkin.dinner': ['ម៉ោងអាហារពេលល្ងាច (ឧ. 17:00-20:00)', 'Dinner hours (e.g. 17:00-20:00)'], 'checkin.retention_days': ['រក្សាទុកការស្កេន (ថ្ងៃ)', 'Keep scans for (days)'],
  'forms.photo_scale': ['ទំហំរូបថតលើកិច្ចសន្យា និងសលាកបត្រ (% នៃប្រអប់រូបថត, 100 = ស្មើប្រអប់)', 'Photo size on contracts and individual records (% of the photo frame, 100 = exactly the frame)'],
  'checkin.absence_days': ['ព្រមាននៅពេលកីឡាករខកខានហ្វឹកហាត់ច្រើនថ្ងៃជាប់គ្នា (ចំនួនថ្ងៃ, 0 = បិទ)', 'Warn when an athlete misses training this many days in a row (0 = off)'],
  'maintenance.enabled': ['របៀបថែទាំ', 'Maintenance mode'], 'maintenance.message': ['សារថែទាំ', 'Maintenance message'],
};

/** One group of system settings (institution, security, backups...), with its own Save button. */
function SettingsForm({ group }) {
  const { L } = useI18n();
  const { can, user } = useAuth();
  const fb = useFeedback();
  const reloadPublic = useReloadPublicSettings();
  const settings = useFetch('/settings');
  const [draft, setDraft] = useState(/** @type {Record<string, any>} */ ({}));
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [saving, setSaving] = useState(false);
  const editable = can('settings.manage');
  if (settings.loading && !settings.data) return <Loading />;
  if (settings.error) return <ErrorState error={settings.error} onRetry={settings.reload} />;
  const byKey = Object.fromEntries(settings.data.map((s) => [s.key, s]));
  const G = GROUPS.find((g) => g.key === group);
  const value = (k) => (k in draft ? draft[k] : byKey[k]?.value);
  const set = (k, v) => { setDraft((d) => ({ ...d, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined })); };
  const dirty = Object.keys(draft).length > 0;

  const save = async () => {
    if (draft['maintenance.enabled'] === true && !(await fb.confirm({ title: L('បើករបៀបថែទាំ?', 'Turn on maintenance mode?'), body: L('អ្នកប្រើទាំងអស់ លើកលែងតែអ្នកគ្រប់គ្រងជាន់ខ្ពស់ នឹងមិនអាចប្រើប្រព័ន្ធបានទេ។', 'Everyone except Super Administrators will be blocked from the system until you turn it off.'), confirmLabel: L('បើក', 'Turn on') }))) return;
    setSaving(true);
    try {
      await api.put('/settings', draft);
      fb.success(L('បានរក្សាទុកការកំណត់', 'Settings saved'));
      setDraft({}); setErrors({}); settings.reload(); reloadPublic();
    } catch (err) { setErrors(err.fields || {}); fb.error(err); } finally { setSaving(false); }
  };

  const control = (k) => {
    const s = byKey[k];
    if (!s) return null;
    const id = `set-${k}`;
    const label = L(...(LABELS[k] || [k, k]));
    const err = errors[k];
    const disabled = !editable || (s.sensitive && !user.isSuperAdmin);
    let input;
    if (s.type === 'bool') {
      return <div key={k} className="form-span-2"><label className="nstc-check"><input type="checkbox" checked={Boolean(value(k))} disabled={disabled} onChange={(e) => set(k, e.target.checked)} />{label}</label>{err && <div className="nstc-field__error">{err}</div>}</div>;
    }
    if (s.type === 'secret') {
      input = <input id={id} className="nstc-input" type="password" autoComplete="new-password" disabled={disabled} placeholder={s.isSet ? L('•••••• (បានកំណត់ — វាយដើម្បីជំនួស)', '•••••• (set — type to replace)') : L('មិនទាន់កំណត់', 'Not set')} value={draft[k] ?? ''} onChange={(e) => set(k, e.target.value || undefined)} />;
    } else if (s.type === 'int') {
      input = <input id={id} className="nstc-input" type="number" min={s.min} max={s.max} disabled={disabled} value={value(k) ?? ''} onChange={(e) => set(k, e.target.value === '' ? '' : Number(e.target.value))} />;
    } else if (s.type === 'language') {
      input = <select id={id} className="nstc-select" disabled={disabled} value={value(k)} onChange={(e) => set(k, e.target.value)}><option value="km">ភាសាខ្មែរ</option><option value="en">English</option></select>;
    } else if (s.type === 'languages') {
      const v = value(k) || [];
      input = <div className="row-actions">{[['km', 'ភាសាខ្មែរ'], ['en', 'English']].map(([code, name]) => (
        <label key={code} className="nstc-check"><input type="checkbox" disabled={disabled} checked={v.includes(code)} onChange={(e) => set(k, e.target.checked ? [...v, code] : v.filter((x) => x !== code))} />{name}</label>))}</div>;
    } else if (s.type === 'dateformat') {
      input = <select id={id} className="nstc-select" disabled={disabled} value={value(k)} onChange={(e) => set(k, e.target.value)}>{['DD/MM/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'MM/DD/YYYY'].map((f) => <option key={f}>{f}</option>)}</select>;
    } else if (s.type === 'timezone') {
      input = <select id={id} className="nstc-select" disabled={disabled} value={value(k)} onChange={(e) => set(k, e.target.value)}>{Intl.supportedValuesOf('timeZone').map((z) => <option key={z}>{z}</option>)}</select>;
    } else {
      input = <input id={id} className="nstc-input" disabled={disabled} value={value(k) ?? ''} onChange={(e) => set(k, e.target.value)} />;
    }
    return (
      <div key={k} className={`nstc-field ${s.type === 'string' && k.includes('message') ? 'form-span-2' : ''}`}>
        <label htmlFor={id}>{label}</label>{input}
        {s.sensitive && <span className="nstc-field__hint">{L('រក្សាទុកដោយអ៊ិនគ្រីប ហើយមិនបង្ហាញវិញទេ។', 'Stored encrypted and never shown again.')}{s.isSet && user.isSuperAdmin && <> <button type="button" className="linkbtn" onClick={() => set(k, null)}>{L('លុបចេញ', 'Clear')}</button></>}</span>}
        {err && <span className="nstc-field__error">{err}</span>}
      </div>
    );
  };

  return (
    <>
      {!editable && <div className="notice">{L('អ្នកអាចមើលការកំណត់ប៉ុណ្ណោះ។', 'You can view settings but not change them.')}</div>}
      <Panel title={L(G.km, G.en)} icon={G.icon}
        actions={editable && <>
          {dirty && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => { setDraft({}); setErrors({}); }}><RotateCcw />{L('បោះបង់ការផ្លាស់ប្ដូរ', 'Discard changes')}</button>}
          <button className="nstc-btn nstc-btn--primary nstc-btn--sm" onClick={save} disabled={!dirty || saving} aria-busy={saving}>{saving ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Save settings')}</button>
        </>}>
        {group === 'institution' && <LogoSetting editable={editable} onChange={reloadPublic} />}
        <div className="form-grid">{G.keys.map(control)}</div>
        {group === 'backup' && <p className="nstc-field__hint mt">{L('កាលវិភាគ និងពាក្យសម្ងាត់អ៊ិនគ្រីបត្រូវបានកំណត់នៅលើម៉ាស៊ីនមេ (BACKUP_CRON, BACKUP_PASSPHRASE) ហើយមិនរក្សាទុកក្នុងមូលដ្ឋានទិន្នន័យទេ។', 'The schedule and the encryption passphrase are set on the server (BACKUP_CRON, BACKUP_PASSPHRASE) and are deliberately not stored in the database being backed up.')}</p>}
        {group === 'backup' && <BackupStatus />}
      </Panel>
    </>
  );
}

/**
 * System settings: the settings groups, plus the administration pages that live here rather than in the sidebar
 * (roles and permissions, events and calendar, audit log, import). Each section has its own address,
 * /settings/<section>, and only the sections the user's permissions allow are listed.
 */
const ADMIN_SECTIONS = [
  { key: 'roles', icon: ShieldCheck, km: 'តួនាទី និងសិទ្ធិ', en: 'Roles & permissions', perm: 'roles.view' },
  { key: 'events', icon: CalendarDays, km: 'ព្រឹត្តិការណ៍ និងប្រតិទិន', en: 'Events & calendar', perm: 'events.view' },
  { key: 'audit', icon: ScrollText, km: 'កំណត់ហេតុសវនកម្ម', en: 'Audit log', perm: 'audit.view' },
  { key: 'imports', icon: FileUp, km: 'នាំចូលទិន្នន័យ', en: 'Import data', perm: 'imports.manage' },
];

export function Settings() {
  const { L } = useI18n();
  const { can, user } = useAuth();
  const { section, id } = useParams();
  const { search } = useLocation();
  const groups = can('settings.view') ? GROUPS.filter((g) => !g.perm || can(g.perm)) : [];
  const allowed = adminSections(can, user);
  const admin = ADMIN_SECTIONS.filter((a) => allowed.includes(a.key));
  const first = groups[0]?.key || admin[0]?.key;
  const key = id ? 'roles' : section || first;
  // Organization accounts have Events & calendar in their sidebar instead.
  if (key === 'events' && eventsInSidebar(user) && can('events.view')) return <Navigate to={`/events${search}`} replace />;
  if (!first) return <Navigate to="/" replace />;
  if (![...groups, ...admin].some((x) => x.key === key)) return <Navigate to={`/settings/${first}`} replace />;
  const link = (x) => (
    <NavLink key={x.key} to={`/settings/${x.key}`} className={({ isActive }) => (isActive || x.key === key ? 'is-active' : '')} aria-current={x.key === key ? 'page' : undefined}>
      <x.icon size={16} />{L(x.km, x.en)}
    </NavLink>
  );
  let body;
  if (key === 'sports') body = <Sports />;
  else if (key === 'teams') body = <TeamSeasons />;
  else if (key === 'roles') body = id ? <RoleDetail /> : <Roles />;
  else if (key === 'events') body = <Events />;
  else if (key === 'audit') body = <Audit />;
  else if (key === 'imports') body = <Import />;
  else body = <SettingsForm key={key} group={key} />;
  return (
    <>
      <PageHeader title={L('ការកំណត់ប្រព័ន្ធ', 'System settings')} icon={SettingsIcon} />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={L('ផ្នែកការកំណត់', 'Settings sections')}>
          {groups.length > 0 && <div className="settings-nav__label">{L('ការកំណត់', 'Settings')}</div>}
          {groups.map(link)}
          {admin.length > 0 && <div className="settings-nav__label">{L('ការគ្រប់គ្រង', 'Administration')}</div>}
          {admin.map(link)}
        </nav>
        <div className="settings-body">
          <SubPageContext.Provider value={!['sports', 'teams'].includes(key) && !groups.some((g) => g.key === key)}>{body}</SubPageContext.Provider>
        </div>
      </div>
    </>
  );
}

function LogoSetting({ editable, onChange }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const [url, setUrl] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/public/settings').then((s) => setUrl(s['institution.logo_url'])).catch(() => {}); }, []);
  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    const form = new FormData(); form.append('logo', file);
    try { const r = await api.upload('/settings/logo', form); setUrl(r.logoUrl); onChange(); fb.success(L('បានធ្វើបច្ចុប្បន្នភាពនិមិត្តសញ្ញា', 'Logo updated')); } catch (err) { fb.error(err); } finally { setBusy(false); }
  };
  const reset = async () => {
    try { const r = await api.del('/settings/logo'); setUrl(r?.logoUrl || '/brand/nstc-logo.png'); onChange(); fb.success(L('បានស្ដារនិមិត្តសញ្ញាដើម', 'Default logo restored')); } catch (err) { fb.error(err); }
  };
  return (
    <div className="logo-setting">
      <img src={url || '/brand/nstc-logo.png'} alt={L('និមិត្តសញ្ញាបច្ចុប្បន្ន', 'Current logo')} />
      <div>
        <div className="nstc-label">{L('និមិត្តសញ្ញាស្ថាប័ន', 'Institution logo')}</div>
        <div className="nstc-field__hint">{L('PNG, JPG ឬ WebP ≤ 2MB។ បង្ហាញលើផ្ទៃពណ៌ស។', 'PNG, JPG or WebP up to 2 MB. Shown on a white disc in the top bar.')}</div>
        {editable && <div className="row-actions" style={{ marginTop: 8 }}>
          <label className="nstc-btn nstc-btn--sm" aria-busy={busy}>{busy ? <Spinner /> : <Upload />}{L('ផ្ទុកឡើង', 'Upload new logo')}<input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={(e) => upload(e.target.files?.[0])} /></label>
          <button type="button" className="nstc-btn nstc-btn--sm nstc-btn--ghost" onClick={reset}><RotateCcw />{L('ប្រើនិមិត្តសញ្ញាដើម', 'Use default crest')}</button>
        </div>}
      </div>
    </div>
  );
}

function BackupStatus() {
  const { L } = useI18n();
  const b = useFetch('/settings/backups');
  return (
    <div className="mt">
      <h3 className="subhead">{L('ការបម្រុងទុកថ្មីៗ', 'Recent backups')}</h3>
      {b.loading ? <Loading /> : !b.data?.configured ? (
        <p className="nstc-field__hint">{L('ថតបម្រុងទុកមិនត្រូវបានភ្ជាប់ទៅម៉ាស៊ីនមេនេះទេ។ មើល docs/DEPLOYMENT.md។', 'No backup directory is mounted on this server. The backup container writes encrypted dumps; see docs/DEPLOYMENT.md.')}</p>
      ) : b.data.files.length ? (
        <table className="nstc-table"><thead><tr><th>{L('ឯកសារ', 'File')}</th><th>{L('ទំហំ', 'Size')}</th><th>{L('ពេលវេលា', 'Created')}</th></tr></thead>
          <tbody>{b.data.files.map((f) => <tr key={f.name}><td><code>{f.name}</code></td><td>{fmtSize(f.size)}</td><td>{fmtDateTime(f.createdAt)}</td></tr>)}</tbody></table>
      ) : <p className="nstc-field__hint">{L('មិនទាន់មានការបម្រុងទុក។', 'No backups have been written yet.')}</p>}
    </div>
  );
}

/** The four team programmes of each season; People are registered to them on their own page. */
function TeamSeasons() {
  const { L } = useI18n();
  const fb = useFeedback();
  const list = useFetch('/team-programmes');
  const [adding, setAdding] = useState(false);
  const seasons = [...new Set((list.data || []).map((t) => t.season))];
  const next = seasons.length ? Math.max(...seasons) + 1 : new Date().getFullYear();
  const add = async (v) => {
    const { athletes_added: n = 0 } = await api.post('/team-seasons', { season: Number(v.season) });
    fb.success(L(`បានបន្ថែមក្រុមទាំង ៤ សម្រាប់ឆ្នាំ ${v.season}`, `The four teams of ${v.season} were added`),
      n ? L(`កីឡាករ កីឡាការិនី ${n} នាក់ ត្រូវបានចុះឈ្មោះក្នុងក្រុមតាមកម្រិតរបស់ពួកគេ។`, `${n} athlete${n === 1 ? ' was' : 's were'} registered to the team of their level.`) : undefined);
    setAdding(false); list.reload();
  };
  return (
    <Panel title={L('រដូវកាលក្រុម', 'Team seasons')} icon={Users2} bodyClass=""
      actions={<button className="nstc-btn nstc-btn--sm nstc-btn--primary" onClick={() => setAdding(true)}><Plus />{L('បន្ថែមរដូវកាល', 'Add a season')}</button>}>
      <p className="nstc-field__hint" style={{ padding: '12px 16px 0' }}>{L('កីឡាករ កីឡាការិនីចូលក្រុមដោយស្វ័យប្រវត្តិតាមកម្រិតរបស់ពួកគេ៖ ឈុតធំ → ក្រុមកីឡាជម្រើសជាតិ, ថ្នាល → ក្រុមកីឡាថ្នាល (ក្នុងរដូវកាលឆ្នាំនេះ និងរដូវកាលបន្ទាប់ដែលបានបន្ថែមរួច)។ សមាជិកផ្សេងទៀតត្រូវបានចុះឈ្មោះនៅលើទំព័ររបស់ពួកគេ (ផ្នែក «ក្រុម»)។ ក្រុមទាំងនេះបង្ហាញក្នុងតម្រង «ជ្រើសក្រុម» នៃសមាជិកទាំងអស់។',
        'Athletes join the team of their level automatically: senior → national team, development → development team (for this year’s season and any later season already added). Others are registered on their own page (the "Teams" panel). The teams are the "Choose Team" filter of All people.')}</p>
      <DataTable rows={list.data || []} loading={list.loading} error={list.error} onRetry={list.reload} emptyTitle={L('មិនទាន់មានរដូវកាល', 'No seasons yet')}
        columns={[
          { key: 'team', header: L('ក្រុម', 'Team'), render: (t) => L(...TEAM_PROGRAMME[t.team]) },
          { key: 'season', header: L('ឆ្នាំ', 'Season') },
          { key: 'people', header: L('ចំនួនសមាជិក', 'People') },
        ]} />
      {adding && <FormDialog title={L('បន្ថែមរដូវកាល', 'Add a season')} wide={false} initial={{ season: next }} onSubmit={add} onClose={() => setAdding(false)}
        intro={<p className="nstc-field__hint">{L('បង្កើតក្រុមទាំង ៤ (ជម្រើសជាតិ ថ្នាល យុវជនពិការ ជម្រើសជាតិជនពិការ) សម្រាប់ឆ្នាំនេះ។', 'Creates the four teams (national, development, youth para, national para) for this year.')}</p>}
        fields={[{ name: 'season', label: L('ឆ្នាំ', 'Year'), type: 'number', required: true }]} />}
    </Panel>
  );
}

function Sports() {
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const sports = useFetch('/sports');
  const [form, setForm] = useState(null);
  const fields = [
    { name: 'code', label: L('កូដ', 'Code'), required: true }, { name: 'status', label: L('ស្ថានភាព', 'Status'), type: 'select', required: true, options: [{ value: 'active', label: L('សកម្ម', 'Active') }, { value: 'inactive', label: L('អសកម្ម', 'Inactive') }] },
    { name: 'name_km', label: L('ឈ្មោះ (ខ្មែរ)', 'Name (Khmer)'), required: true }, { name: 'name_en', label: L('ឈ្មោះ (អង់គ្លេស)', 'Name (English)'), required: true },
  ];
  const save = async (v) => {
    if (form.id) await api.patch(`/sports/${form.id}`, v); else await api.post('/sports', v);
    invalidateOptions('/sports'); fb.success(L('បានរក្សាទុក', 'Sport saved')); setForm(null); sports.reload();
  };
  const remove = async (s) => {
    if (!(await fb.confirm({ title: L(`លុប ${nm(s)}?`, `Delete ${nm(s)}?`), body: L('មានតែប្រភេទកីឡាដែលមិនទាន់ប្រើប៉ុណ្ណោះដែលអាចលុបបាន។', 'Only sports not used by any athlete or coach can be deleted. Otherwise mark it inactive.'), confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/sports/${s.id}`); invalidateOptions('/sports'); fb.success(L('បានលុប', 'Sport deleted')); sports.reload(); } catch (err) { fb.error(err); }
  };
  return (
    <Panel title={L('ប្រភេទកីឡា', 'Sports')} icon={Trophy} bodyClass=""
      actions={can('sports.create') && <button className="nstc-btn nstc-btn--sm nstc-btn--primary" onClick={() => setForm({ status: 'active' })}><Plus />{L('បន្ថែម', 'Add sport')}</button>}>
      <DataTable rows={sports.data || []} loading={sports.loading} error={sports.error} onRetry={sports.reload} emptyTitle={L('មិនទាន់មានប្រភេទកីឡា', 'No sports yet. Add the sports your athletes compete in.')}
        columns={[
          { key: 'code', header: L('កូដ', 'Code'), render: (s) => <code>{s.code}</code> },
          { key: 'name', header: L('ឈ្មោះ', 'Name'), render: (s) => nm(s) },
          { key: 'athlete_count', header: L('កីឡាករ', 'Athletes'), num: true },
          { key: 'status', header: L('ស្ថានភាព', 'Status'), render: (s) => <Pill status={s.status} /> },
          { key: 'a', header: '', render: (s) => <span className="row-actions">
            {can('sports.edit') && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => setForm(s)} aria-label={L('កែប្រែ', 'Edit')}><Pencil /></button>}
            {can('sports.delete') && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => remove(s)} aria-label={L('លុប', 'Delete')}><Trash2 /></button>}</span> },
        ]} />
      {form && <FormDialog title={form.id ? L('កែប្រែប្រភេទកីឡា', 'Edit sport') : L('ប្រភេទកីឡាថ្មី', 'New sport')} fields={fields} initial={form} onSubmit={save} onClose={() => setForm(null)} wide={false} />}
    </Panel>
  );
}

/* ================================================================ my account */

/** Asks for the password, then replaces the recovery codes and shows the new ones once. */
function NewRecoveryCodes({ onDone }) {
  const { L } = useI18n();
  const [password, setPassword] = useState('');
  const [codes, setCodes] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />;
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { setCodes((await api.post('/auth/mfa/recovery-codes', { password })).recoveryCodes); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
      <p style={{ margin: 0 }}>{L('លេខកូដចាស់ទាំងអស់នឹងឈប់ដំណើរការ។ បញ្ចូលពាក្យសម្ងាត់របស់អ្នកដើម្បីបន្ត។', 'All your old codes will stop working. Enter your password to continue.')}</p>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="nstc-field">
        <label htmlFor="rc-password">{L('ពាក្យសម្ងាត់', 'Password')}</label>
        <input id="rc-password" type="password" className="nstc-input" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
      </div>
      <button className="nstc-btn nstc-btn--primary" disabled={busy || !password} aria-busy={busy}>{busy && <Spinner />}{L('បង្កើតលេខកូដថ្មី', 'Make new codes')}</button>
    </form>
  );
}

export function Account() {
  const { L, lang } = useI18n();
  const { user, refresh } = useAuth();
  const fb = useFeedback();
  const [mfaOpen, setMfaOpen] = useState(false);
  const [codesOpen, setCodesOpen] = useState(false);
  const recovery = useFetch(user.mfaEnabled ? '/auth/mfa/recovery-codes' : null);
  return (
    <>
      <PageHeader title={L('គណនីរបស់ខ្ញុំ', 'My account')} icon={UserCog} />
      <div className="detail-grid">
        <Panel>
          <div className="profile">
            <Avatar size={72} name={user.fullNameEn} src={user.hasPhoto ? api.photo(`/users/${user.id}/photo`) : null} />
            <div>
              <div className="profile__name">{lang === 'km' ? user.fullNameKm : user.fullNameEn}</div>
              <div className="profile__sub">{user.username} · {user.email}</div>
              <div className="row-actions" style={{ marginTop: 8 }}><Pill kind="info">{lang === 'km' ? user.role.nameKm : user.role.nameEn}</Pill></div>
            </div>
          </div>
          <h3 className="subhead mt">{L('ការផ្ទៀងផ្ទាត់ពីរជំហាន', 'Two-step verification')}</h3>
          <p>{user.mfaEnabled ? <Pill status="active">{L('បើក', 'On')}</Pill> : <Pill>{L('បិទ', 'Off')}</Pill>}{' '}
            {user.role.requiresMfa ? L('តម្រូវដោយតួនាទីរបស់អ្នក។', 'Required by your role.') : L('ស្រេចចិត្តសម្រាប់តួនាទីរបស់អ្នក។', 'Optional for your role.')}</p>
          <button className="nstc-btn" onClick={() => setMfaOpen(true)}><ShieldCheck />{user.mfaEnabled ? L('ប្ដូរកម្មវិធីផ្ទៀងផ្ទាត់', 'Move to a new authenticator') : L('បើកការផ្ទៀងផ្ទាត់ពីរជំហាន', 'Turn on two-step verification')}</button>
          {user.mfaEnabled && recovery.data && (
            <>
              <h3 className="subhead mt">{L('លេខកូដសង្គ្រោះ', 'Recovery codes')}</h3>
              <p>{<Pill kind={recovery.data.remaining <= 3 ? "danger" : "success"}>{recovery.data.remaining}</Pill>}{' '}
                {L('លេខកូដនៅសល់។ ប្រើមួយដើម្បីចូល ប្រសិនបើអ្នកបាត់ទូរស័ព្ទ។', 'codes left. Use one to sign in if you lose your phone.')}</p>
              <button className="nstc-btn" onClick={() => setCodesOpen(true)}><KeyRound />{L('បង្កើតលេខកូដថ្មី', 'Make new recovery codes')}</button>
            </>
          )}
        </Panel>
        <Panel title={L('ប្ដូរពាក្យសម្ងាត់', 'Change password')} icon={KeyRound}>
          <ChangePassword onDone={() => fb.success(L('បានប្ដូរពាក្យសម្ងាត់', 'Password changed'))} />
        </Panel>
      </div>
      {mfaOpen && (
        <Modal title={L('ការផ្ទៀងផ្ទាត់ពីរជំហាន', 'Two-step verification')} onClose={() => setMfaOpen(false)}>
          <MfaSetup embedded onDone={async () => { await refresh(); setMfaOpen(false); fb.success(L('បានបើកការផ្ទៀងផ្ទាត់ពីរជំហាន', 'Two-step verification is on')); }} />
        </Modal>
      )}
      {codesOpen && (
        <Modal title={L('លេខកូដសង្គ្រោះថ្មី', 'New recovery codes')} onClose={() => { setCodesOpen(false); recovery.reload(); }}>
          <NewRecoveryCodes onDone={() => { setCodesOpen(false); recovery.reload(); fb.success(L('បានបង្កើតលេខកូដសង្គ្រោះថ្មី', 'New recovery codes made')); }} />
        </Modal>
      )}
    </>
  );
}
