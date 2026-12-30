// Official lists (បញ្ជីរាយនាម) of a team of a season, e.g. ក្រុមកីឡាថ្នាល (2026): the people registered to it, filled in
// sheet by sheet on their forms, the signed list uploaded and verified, and the Centre's Excel workbook to download.
// Administrators also set the season's deadline and the development team's age range, give organizations more time,
// verify bank book scans and signed lists, and set the wording that changes every year.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, Download, CalendarClock, Save, Info, AlertTriangle, Upload, CheckCircle2, Undo2, FileText, Pencil, Lock, Type } from 'lucide-react';
import { api, download } from '../lib/api.js';
import { useI18n, TEAM_PROGRAMME } from '../lib/i18n.jsx';
import { useFetch, useOptions } from '../lib/hooks.js';
import { fmtDate, fmtDateTime } from '../lib/format.js';
import { PageHeader, Panel, Pill, Spinner, Loading, ErrorState, useFeedback } from '../components/ui.jsx';
import { FormDialog } from '../components/forms.jsx';

export const SHEET_EN = {
  main: 'Main list', records: 'Record holders', students: 'School students', university: 'University students',
  civil: 'Civil servants and armed forces', bank: 'ACLEDA accounts', foreign: 'Foreign coaches',
};
const SHEET_RULE = {
  main: ['គ្រប់គ្នា', 'Everyone'],
  records: ['កីឡាករដែលមាន «កំណត់ត្រា»', 'Athletes with a record'],
  students: ['មុខរបរ៖ សិស្ស', 'Occupation: school student'],
  university: ['មុខរបរ៖ និស្សិត', 'Occupation: university student'],
  civil: ['មុខរបរ៖ មន្ត្រីរាជការ ឬមន្ត្រីជាប់កិច្ចសន្យា', 'Occupation: civil servant or contract officer'],
  bank: ['គ្រប់គ្នា (លេខគណនី និងរូបស្កេនសៀវភៅធនាគារ)', 'Everyone (account number and bank book scan)'],
  foreign: ['គ្រូបង្វឹកដែលសញ្ជាតិមិនមែនខ្មែរ', 'Coaches whose nationality is not Cambodian'],
};
export const SUBMISSION = { requesting: ['កំពុងរង់ចាំពិនិត្យ', 'Waiting for verification', 'warning'], verified: ['បានផ្ទៀងផ្ទាត់', 'Verified', 'success'],
  returned: ['ត្រូវកែតម្រូវ', 'Returned for correction', 'danger'], rejected: ['បានបដិសេធ', 'Rejected', 'danger'] };
export const programmeLabel = (L, t) => (t ? `${L(...TEAM_PROGRAMME[t.team])} (${t.season})` : '');

/** The deadline as a sentence: days left, last day, passed, or not set. */
export function DeadlineNote({ season }) {
  const { L } = useI18n();
  if (!season?.deadline) return <span>{L('មិនទាន់កំណត់ថ្ងៃផុតកំណត់', 'No deadline set yet')}</span>;
  const d = fmtDate(season.deadline);
  if (season.locked) return <span className="lists-warn"><Lock size={14} /> {L(`ផុតកំណត់ហើយ (${d})៖ មិនអាចកែប្រែ ឬផ្ទុកឡើងបានទៀតទេ។ សុំការពន្យារពី NSTC។`, `The deadline (${d}) has passed: filling in and uploading are closed. Ask the NSTC for more time.`)}</span>;
  const left = season.days_left === 0 ? L('ថ្ងៃចុងក្រោយ', 'last day') : L(`នៅសល់ ${season.days_left} ថ្ងៃ`, `${season.days_left} day${season.days_left === 1 ? '' : 's'} left`);
  return <span className={season.days_left <= 7 ? 'lists-warn' : ''}>{L(`ថ្ងៃផុតកំណត់៖ ${d}`, `Deadline: ${d}`)} · {left}{season.extended ? L(' (បានពន្យារ)', ' (extended)') : ''}</span>;
}

export default function OfficialLists() {
  const { L, nm } = useI18n();
  const fb = useFeedback();
  const [params, setParams] = useSearchParams();
  const facets = useFetch('/people/facets');
  const programmes = facets.data?.programmes || [];
  const programmeId = params.get('programme_id') || String(programmes[0]?.id || '');
  const departmentId = params.get('department_id') || '';
  const choose = (k, v) => { const next = new URLSearchParams(params); if (v) next.set(k, v); else next.delete(k); if (k === 'programme_id' && !next.get('programme_id')) next.delete('department_id'); setParams(next, { replace: true }); };
  const query = { programme_id: programmeId, ...(departmentId ? { department_id: departmentId } : {}) };
  const preview = useFetch(programmeId ? '/official-lists/preview' : null, query, [programmeId, departmentId]);
  const p = preview.data;
  const ownOnly = p && !p.is_admin && p.organization && !departmentId;
  const departments = useOptions(p?.is_admin ? '/departments/options' : null);
  const [downloading, setDownloading] = useState(false);
  const programme = programmes.find((t) => String(t.id) === programmeId);
  const sheetLink = (key) => `/official-lists/sheet/${key}?${new URLSearchParams(query).toString()}`;

  const save = async () => {
    setDownloading(true);
    try { await download('/official-lists/export', query); fb.success(L('បានទាញយក', 'Downloaded')); } catch (e) { fb.error(e); } finally { setDownloading(false); }
  };

  if (facets.error) return <ErrorState error={facets.error} onRetry={facets.reload} />;
  if (facets.loading && !facets.data) return <Loading />;
  return (
    <>
      <PageHeader title={L('បញ្ជីរាយនាម', 'Official lists')} icon={FileSpreadsheet} />
      <Panel title={L('ក្រុម និងអង្គភាព', 'Team and organization')} icon={FileSpreadsheet}>
        <div className="lists-form">
          <div className="nstc-field">
            <label htmlFor="l-team">{L('ក្រុម', 'Team')}</label>
            <select id="l-team" className="nstc-select" value={programmeId} onChange={(e) => choose('programme_id', e.target.value)}>
              {programmes.map((t) => <option key={t.id} value={t.id}>{programmeLabel(L, t)}</option>)}
            </select>
          </div>
          <div className="nstc-field">
            <label htmlFor="l-dept">{L('អង្គភាព', 'Organization')}</label>
            {p && !p.is_admin
              ? <input id="l-dept" className="nstc-input" value={p.organization ? nm(p.organization, 'name') : ''} readOnly />
              : <select id="l-dept" className="nstc-select" value={departmentId} onChange={(e) => choose('department_id', e.target.value)}>
                  <option value="">{L('គ្រប់អង្គភាព (ក្បាលលិខិតមជ្ឈមណ្ឌល)', "All organizations (the Centre's letterhead)")}</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{nm(d, 'name')}</option>)}
                </select>}
          </div>
        </div>
        {p && <div className="lists-notes" aria-live="polite">
          <div><CalendarClock size={16} /> <DeadlineNote season={p.season} /></div>
          <div><Info size={16} /> {L(`${p.total} នាក់បានចុះឈ្មោះក្នុង${programmeLabel(L, programme)}`, `${p.total} people registered to the ${programmeLabel(L, programme)}`)}
            {p.pending > 0 && L(` (រួមទាំង ${p.pending} នាក់កំពុងរង់ចាំការអនុម័ត)`, ` (including ${p.pending} waiting for approval)`)}.
            {' '}{L('ចុះឈ្មោះសមាជិកក្នុងក្រុមនៅលើទំព័ររបស់ពួកគេ (ផ្នែក «ក្រុម»)។', 'People are registered to the team on their own page (the "Teams" panel).')}</div>
        </div>}
      </Panel>

      {preview.error && <ErrorState error={preview.error} onRetry={preview.reload} />}
      {!preview.error && !p && programmeId && <Loading />}
      {!programmeId && <ErrorState error={{ message: L('មិនទាន់មានក្រុមទេ។ អ្នកគ្រប់គ្រងបន្ថែមរដូវកាលនៅ ការកំណត់ប្រព័ន្ធ → រដូវកាលក្រុម។', 'No teams yet. Administrators add a season under System settings → Team seasons.') }} />}
      {p && <>
        {p.age_alerts.length > 0 && (
          <Panel title={L(`ការត្រួតពិនិត្យអាយុ (ក្រុមកីឡាថ្នាល)៖ ${p.age_alerts.length} នាក់`, `Age check (development team): ${p.age_alerts.length}`)} icon={AlertTriangle}>
            <p className="lists-hint">{L(`អាយុគិតនៅថ្ងៃទី ១ មករា ${p.season.season}។ ចន្លោះអាយុ៖ ${p.season.dev_min_age ?? '…'}–${p.season.dev_max_age ?? '…'} ឆ្នាំ។`,
              `Age on 1 January ${p.season.season}. Allowed range: ${p.season.dev_min_age ?? '…'}–${p.season.dev_max_age ?? '…'} years.`)}</p>
            <ul className={`lists-alerts ${p.age_alerts.length > 8 ? 'lists-alerts--long' : ''}`}>
              {p.age_alerts.map((a) => (
                <li key={`${a.kind}:${a.id}`}><Link to={`/athletes/${a.id}`}>{nm(a, 'full_name')}</Link> · {a.age == null
                  ? L('មិនទាន់មានថ្ងៃខែឆ្នាំកំណើត', 'no date of birth')
                  : L(`${a.age} ឆ្នាំ (${a.reason === 'too_old' ? 'លើស' : 'ក្រោម'}ចន្លោះ)`, `${a.age} years (${a.reason === 'too_old' ? 'above' : 'below'} the range)`)}</li>
              ))}
            </ul>
          </Panel>
        )}

        <Panel title={L('សន្លឹកទាំង ៧', 'The 7 sheets')} icon={Pencil} bodyClass="">
          <div className="nstc-tablewrap"><table className="nstc-table lists-table">
            <thead><tr><th>{L('សន្លឹក', 'Sheet')}</th><th>{L('អ្នកណាខ្លះ', 'Who is on it')}</th><th className="num">{L('ចំនួន', 'People')}</th><th className="num">{L('ស្រី', 'Women')}</th><th>{L('កំណត់សម្គាល់', 'Notes')}</th><th /></tr></thead>
            <tbody>
              {p.sheets.map((s) => (
                <tr key={s.key}>
                  <td><strong>{L(s.name, SHEET_EN[s.key])}</strong></td>
                  <td>{L(...SHEET_RULE[s.key])}</td>
                  <td className="num">{s.count}</td><td className="num">{s.women}</td>
                  <td>{s.key === 'bank' && p.bank_proofs && <>
                    {s.missing_account > 0 && <div>{L(`${s.missing_account} នាក់មិនទាន់មានលេខគណនី`, `${s.missing_account} without an account number`)}</div>}
                    <div>{L(`សៀវភៅធនាគារ៖ ${p.bank_proofs.verified} បានផ្ទៀងផ្ទាត់ · ${p.bank_proofs.requesting} រង់ចាំ · ${p.bank_proofs.rejected} បដិសេធ · ${p.bank_proofs.missing} មិនទាន់ផ្ទុកឡើង`,
                      `Bank books: ${p.bank_proofs.verified} verified · ${p.bank_proofs.requesting} waiting · ${p.bank_proofs.rejected} rejected · ${p.bank_proofs.missing} not uploaded`)}</div>
                  </>}</td>
                  <td><Link className="nstc-btn nstc-btn--sm" to={sheetLink(s.key)}><Pencil />{p.can_edit ? L('ចូលបំពេញ', 'Fill in') : L('មើល', 'View')}</Link></td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {!p.bank_included && <p className="lists-hint" style={{ padding: '0 16px' }}>{L('សន្លឹកគណនីអេស៊ីលីដាមិនបង្ហាញទេ៖ មានតែអ្នកដែលអាចកែប្រែសមាជិកប៉ុណ្ណោះ។', 'The ACLEDA sheet is hidden: it is only for people who may edit members.')}</p>}
          <div className="lists-actions" style={{ padding: '0 16px 16px' }}>
            <button type="button" className="nstc-btn nstc-btn--primary" onClick={save} disabled={downloading} aria-busy={downloading}>
              {downloading ? <Spinner /> : <Download />}{L('ទាញយក Excel', 'Download Excel')}
            </button>
          </div>
        </Panel>

        <SignedLists preview={p} programmeId={programmeId} departmentId={departmentId || (ownOnly ? String(p.organization.id) : '')} onChange={preview.reload} />
        {p.is_admin && <SeasonSettings season={p.season.season} departments={departments} onChange={preview.reload} />}
        <Wording />
      </>}
    </>
  );
}

/** The signed and stamped list of each organization: upload, view, verify or return for correction. */
function SignedLists({ preview: p, programmeId, departmentId, onChange }) {
  const { L, nm } = useI18n();
  const fb = useFeedback();
  const list = useFetch('/official-lists/submissions', { programme_id: programmeId }, [programmeId, p.submission?.id, p.submission?.status]);
  const [busy, setBusy] = useState(false);
  const [returning, setReturning] = useState(null);
  const rows = (list.data || []).filter((r) => !departmentId || String(r.department_id) === departmentId);
  const send = async (file) => {
    if (!file) return;
    const form = new FormData();
    form.append('programme_id', programmeId); if (departmentId) form.append('department_id', departmentId); form.append('file', file);
    setBusy(true);
    try { await api.upload('/official-lists/submissions', form); fb.success(L('បានផ្ទុកឡើង។ NSTC នឹងពិនិត្យ។', 'Uploaded. The NSTC will check it.')); list.reload(); onChange(); } catch (e) { fb.error(e); } finally { setBusy(false); }
  };
  const review = async (r, decision, reason) => {
    await api.post(`/official-lists/submissions/${r.id}/review`, { decision, ...(reason ? { reason } : {}) });
    fb.success(decision === 'verified' ? L('បានផ្ទៀងផ្ទាត់', 'Verified') : L('បានបញ្ជូនត្រឡប់ទៅកែតម្រូវ', 'Returned for correction')); list.reload(); onChange();
  };
  return (
    <Panel title={L('បញ្ជីដែលបានចុះហត្ថលេខា និងបោះត្រា', 'Signed and stamped list')} icon={FileText} bodyClass="">
      <p className="lists-hint" style={{ padding: '12px 16px 0' }}>{L('ទាញយក Excel បោះពុម្ព ចុះហត្ថលេខា បោះត្រា រួចស្កេន ហើយផ្ទុកឡើងនៅទីនេះ (PDF ឬរូបភាព)។ NSTC ពិនិត្យ ហើយផ្ទៀងផ្ទាត់ ឬបញ្ជូនត្រឡប់មកវិញ។',
        'Download the Excel, print it, sign and stamp it, scan it and upload it here (PDF or picture). The NSTC checks it and verifies it or returns it for correction.')}</p>
      {list.loading && !list.data ? <Loading /> : list.error ? <ErrorState error={list.error} /> : (
        <div className="nstc-tablewrap"><table className="nstc-table">
          <thead><tr><th>{L('អង្គភាព', 'Organization')}</th><th className="num">{L('ចំនួន', 'People')}</th><th>{L('ស្ថានភាព', 'Status')}</th><th>{L('ផ្ទុកឡើង', 'Uploaded')}</th><th /></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={5}>{L('មិនទាន់មានអង្គភាពណាមានសមាជិកក្នុងក្រុមនេះទេ', 'No organization has people on this team yet')}</td></tr>}
            {rows.map((r) => (
              <tr key={r.department_id}>
                <td>{nm(r, 'name')}</td><td className="num">{r.people}</td>
                <td>{r.id ? <><Pill kind={SUBMISSION[r.status][2]}>{L(...SUBMISSION[r.status].slice(0, 2))}</Pill>{r.reason && <div className="lists-hint">{r.reason}</div>}</> : L('មិនទាន់ផ្ទុកឡើង', 'Not uploaded')}</td>
                <td>{r.id ? <><a href={api.url(`/official-lists/submissions/${r.id}/file`)} target="_blank" rel="noreferrer">{r.file_name}</a><div className="lists-hint">{fmtDateTime(r.uploaded_at)} · {r.uploaded_by}</div></> : '—'}</td>
                <td className="lists-row-actions">
                  {p.is_admin && r.id && r.status !== 'verified' && <button className="nstc-btn nstc-btn--sm" onClick={() => review(r, 'verified').catch(fb.error)}><CheckCircle2 />{L('ផ្ទៀងផ្ទាត់', 'Verify')}</button>}
                  {p.is_admin && r.id && r.status !== 'returned' && <button className="nstc-btn nstc-btn--sm nstc-btn--ghost" onClick={() => setReturning(r)}><Undo2 />{L('បញ្ជូនត្រឡប់', 'Return')}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {departmentId && p.can_edit && (
        <div className="lists-actions" style={{ padding: '0 16px 16px' }}>
          <label className={`nstc-btn nstc-btn--primary ${busy ? 'is-busy' : ''}`}>
            {busy ? <Spinner /> : <Upload />}{p.submission ? L('ផ្ទុកឡើងម្ដងទៀត', 'Upload again') : L('ផ្ទុកឡើងបញ្ជីដែលបានចុះហត្ថលេខា', 'Upload the signed list')}
            <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" hidden disabled={busy} onChange={(e) => { send(e.target.files[0]); e.target.value = ''; }} />
          </label>
        </div>
      )}
      {returning && <FormDialog title={L('បញ្ជូនត្រឡប់ទៅកែតម្រូវ', 'Return for correction')} wide={false} onClose={() => setReturning(null)}
        fields={[{ name: 'reason', label: L('មូលហេតុ', 'Reason'), required: true }]} submitLabel={L('បញ្ជូនត្រឡប់', 'Return')}
        onSubmit={async (v) => { await review(returning, 'returned', v.reason); setReturning(null); }} />}
    </Panel>
  );
}

/** The season's deadline, the development team's age range, and more time for one organization (administrators). */
function SeasonSettings({ season, departments, onChange }) {
  const { L, nm } = useI18n();
  const fb = useFeedback();
  const info = useFetch(`/official-lists/seasons/${season}`, undefined, [season]);
  const [v, setV] = useState(null);
  const [ext, setExt] = useState({ department_id: '', deadline: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (info.data) setV({ deadline: info.data.base_deadline || '', dev_min_age: info.data.dev_min_age ?? '', dev_max_age: info.data.dev_max_age ?? '' }); }, [info.data]);
  if (info.error) return <ErrorState error={info.error} onRetry={info.reload} />;
  if (!v) return null;
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await api.put(`/official-lists/seasons/${season}`, v); fb.success(L('បានរក្សាទុក', 'Saved')); info.reload(); onChange(); } catch (err) { fb.error(err); } finally { setBusy(false); }
  };
  const extend = async (departmentId, deadline) => {
    try { await api.put(`/official-lists/seasons/${season}/extensions/${departmentId}`, { deadline: deadline || null }); fb.success(L('បានរក្សាទុក', 'Saved')); setExt({ department_id: '', deadline: '' }); info.reload(); onChange(); } catch (err) { fb.error(err); }
  };
  return (
    <Panel title={L(`ថ្ងៃផុតកំណត់ និងអាយុ (រដូវកាល ${season})`, `Deadline and ages (season ${season})`)} icon={CalendarClock}>
      <form className="lists-wording" onSubmit={submit} noValidate>
        <div className="nstc-field"><label htmlFor="s-deadline">{L('ថ្ងៃផុតកំណត់បំពេញ និងផ្ទុកឡើង', 'Deadline to fill in and upload')}</label>
          <input id="s-deadline" type="date" className="nstc-input" value={v.deadline} onChange={(e) => setV({ ...v, deadline: e.target.value })} /></div>
        <div className="nstc-field"><label htmlFor="s-min">{L('ក្រុមកីឡាថ្នាល៖ អាយុតិចបំផុត', 'Development team: youngest age')}</label>
          <input id="s-min" type="number" min={3} max={80} className="nstc-input" value={v.dev_min_age} onChange={(e) => setV({ ...v, dev_min_age: e.target.value })} /></div>
        <div className="nstc-field"><label htmlFor="s-max">{L('ក្រុមកីឡាថ្នាល៖ អាយុច្រើនបំផុត', 'Development team: oldest age')}</label>
          <input id="s-max" type="number" min={3} max={80} className="nstc-input" value={v.dev_max_age} onChange={(e) => setV({ ...v, dev_max_age: e.target.value })} /></div>
        <p className="lists-hint">{L('អាយុគិតនៅថ្ងៃទី ១ មករា នៃរដូវកាល។ ការរំលឹកត្រូវបានផ្ញើទៅអង្គភាព ៧ ថ្ងៃ និង ១ ថ្ងៃមុនថ្ងៃផុតកំណត់។',
          'Age is counted on 1 January of the season. Organizations are reminded 7 days and 1 day before the deadline.')}</p>
        <div className="lists-actions"><button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Save')}</button></div>
      </form>
      <h3 className="lists-subhead">{L('ពន្យារពេលសម្រាប់អង្គភាពមួយ', 'More time for one organization')}</h3>
      {info.data.extensions.length > 0 && (
        <ul className="lists-alerts">
          {info.data.extensions.map((e) => <li key={e.department_id}>{nm(e, 'name')} · {fmtDate(e.deadline)} <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => extend(e.department_id, null)}>{L('ដកចេញ', 'Remove')}</button></li>)}
        </ul>
      )}
      <div className="lists-wording">
        <div className="nstc-field"><label htmlFor="x-dept">{L('អង្គភាព', 'Organization')}</label>
          <select id="x-dept" className="nstc-select" value={ext.department_id} onChange={(e) => setExt({ ...ext, department_id: e.target.value })}>
            <option value="">—</option>{departments.map((d) => <option key={d.id} value={d.id}>{nm(d, 'name')}</option>)}
          </select></div>
        <div className="nstc-field"><label htmlFor="x-date">{L('ថ្ងៃផុតកំណត់ថ្មី', 'New deadline')}</label>
          <input id="x-date" type="date" className="nstc-input" value={ext.deadline} onChange={(e) => setExt({ ...ext, deadline: e.target.value })} /></div>
        <div className="lists-actions"><button type="button" className="nstc-btn" disabled={!ext.department_id || !ext.deadline} onClick={() => extend(ext.department_id, ext.deadline)}><CalendarClock />{L('ពន្យារពេល', 'Extend')}</button></div>
      </div>
    </Panel>
  );
}

/** The column headings that change every year. */
function Wording() {
  const { L } = useI18n();
  const fb = useFeedback();
  const settings = useFetch('/official-lists/settings');
  const [v, setV] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (settings.data) setV(settings.data); }, [settings.data]);
  if (settings.error) return <ErrorState error={settings.error} onRetry={settings.reload} />;
  if (!v) return null;
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try { setV(await api.put('/official-lists/settings', { title_national: v.title_national, title_international: v.title_international })); fb.success(L('បានរក្សាទុក', 'Saved')); }
    catch (err) { fb.error(err); } finally { setBusy(false); }
  };
  return (
    <Panel title={L('ចំណងជើងជួរឈរដែលប្ដូររៀងរាល់ឆ្នាំ', 'Column headings that change every year')} icon={Type}>
      <form className="lists-wording lists-wording--two" onSubmit={submit} noValidate>
        {[['title_national', 'លទ្ធផលជើងឯកថ្នាក់ជាតិ', 'National championship results'], ['title_international', 'លទ្ធផលស៊ីហ្គេម និងអន្តរជាតិ', 'SEA Games and international results']].map(([k, km, en]) => (
          <div className="nstc-field" key={k}><label htmlFor={`w-${k}`}>{L(km, en)}</label>
            <input id={`w-${k}`} className="nstc-input" maxLength={200} value={v[k] ?? ''} readOnly={!v.editable} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></div>
        ))}
        {v.editable
          ? <div className="lists-actions"><button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Save')}</button></div>
          : <p className="lists-hint">{L('មានតែអ្នកគ្រប់គ្រងប៉ុណ្ណោះដែលអាចប្ដូរបាន។', 'Only administrators can change these.')}</p>}
      </form>
    </Panel>
  );
}
