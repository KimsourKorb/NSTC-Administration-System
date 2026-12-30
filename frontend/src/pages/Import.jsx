// Import people from the previous system's Excel list or any spreadsheet: choose the file, check how its columns
// were matched, run the check (nothing is saved), then import. Running the same file again does not duplicate people.
import { useMemo, useRef, useState } from 'react';
import { FileUp, Download, RefreshCw, Upload, Info, Columns3, SlidersHorizontal, ListChecks, CheckCircle2 } from 'lucide-react';
import { api, download } from '../lib/api.js';
import { useI18n, PERSON_ROLE } from '../lib/i18n.jsx';
import { useFetch } from '../lib/hooks.js';
import { PageHeader, Panel, Pill, Spinner, useFeedback, Loading, ErrorState } from '../components/ui.jsx';

const STATUS = {
  create: ['នឹងបង្កើត', 'New', 'success'], update: ['នឹងធ្វើបច្ចុប្បន្នភាព', 'Update', 'info'],
  skip: ['រំលង', 'Skipped', ''], error: ['កំហុស', 'Error', 'danger'],
};
const PAGE = 50;
const DEFAULT_OPTIONS = { default_role: '', default_level: 'senior', default_state: 'active', on_existing: 'skip', create_organizations: false, create_sports: false };
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export default function Import() {
  const { L } = useI18n();
  const fb = useFeedback();
  const meta = useFetch('/imports/people/fields');
  const [file, setFile] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const [check, setCheck] = useState(null);      // last dry-run (or import) result
  const [stale, setStale] = useState(false);     // mapping / options changed since the last check
  const [busy, setBusy] = useState(null);        // 'check' | 'import'
  const [error, setError] = useState(null);
  const [show, setShow] = useState('problems');
  const [pageNo, setPageNo] = useState(0);
  const input = useRef(null);

  const run = async (commit, f = file, m = mapping, o = options) => {
    const form = new FormData();
    form.append('file', f); form.append('commit', String(commit)); form.append('options', JSON.stringify(o));
    if (m) form.append('mapping', JSON.stringify(m));
    setBusy(commit ? 'import' : 'check'); setError(null);
    try {
      const res = await api.upload('/imports/people', form);
      setCheck(res); setMapping(res.mapping); setStale(false); setPageNo(0);
      if (commit) {
        fb.success(L(`បាននាំចូល៖ បង្កើតថ្មី ${res.created} ធ្វើបច្ចុប្បន្នភាព ${res.updated}`, `Imported: ${res.created} new, ${res.updated} updated`));
        setShow('all');
      } else setShow(res.summary?.error ? 'problems' : 'all');
    } catch (err) { setError(err.message); } finally { setBusy(null); }
  };
  const choose = (f) => { if (!f) return; setFile(f); setMapping(null); setCheck(null); setOptions(DEFAULT_OPTIONS); run(false, f, null, DEFAULT_OPTIONS); };
  const setMap = (key, value) => { setMapping((m) => ({ ...m, [key]: value === '' ? null : Number(value) })); setStale(true); };
  const setOpt = (key, value) => { setOptions((o) => ({ ...o, [key]: value })); setStale(true); };
  const doImport = async () => {
    const n = check.summary.create + check.summary.update;
    const ok = await fb.confirm({
      title: L(`នាំចូល ${n} នាក់?`, `Import ${n} ${n === 1 ? 'person' : 'people'}?`),
      body: L(`បង្កើតថ្មី ${check.summary.create} ធ្វើបច្ចុប្បន្នភាព ${check.summary.update}។ ជួរដែលមានកំហុស (${check.summary.error}) នឹងមិនត្រូវនាំចូលទេ។ ការនាំចូលត្រូវបានកត់ត្រាក្នុងកំណត់ហេតុសវនកម្ម។`,
        `${check.summary.create} new, ${check.summary.update} updated. Rows with errors (${check.summary.error}) are not imported. The import is recorded in the audit log.`),
      confirmLabel: L('នាំចូល', 'Import'), danger: false,
    });
    if (ok) run(true);
  };
  const report = () => {
    const lines = [['Row', 'Status', 'ID', 'Name in Khmer', 'Name in English', 'Role', 'Errors', 'Warnings'].map(csvCell).join(',')];
    for (const r of check.rows) lines.push([r.line, STATUS[r.status][1], r.legacy_id, r.name_km, r.name_en, r.role ? PERSON_ROLE[r.role]?.[1] : '', r.errors.join('; '), r.warnings.join('; ')].map(csvCell).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
    a.download = `import-report-${new Date().toISOString().slice(0, 10)}.csv`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  const rows = useMemo(() => {
    if (!check?.rows) return [];
    return check.rows.filter((r) => (show === 'all' ? true : show === 'problems' ? r.status === 'error' || r.warnings.length : r.status === show));
  }, [check, show]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  if (meta.loading && !meta.data) return <Loading />;
  if (meta.error) return <ErrorState error={meta.error} onRetry={meta.reload} />;
  const fields = meta.data.fields;
  const s = check?.summary;
  const importable = s ? s.create + s.update : 0;
  const nameMapped = mapping && ['name_km', 'name_en', 'last_name_km', 'last_name_en'].some((k) => mapping[k] !== undefined && mapping[k] !== null);

  return (
    <>
      <PageHeader title={L('នាំចូលទិន្នន័យ', 'Import data')} icon={FileUp} />
      <div className="callout">
        <Info aria-hidden="true" />
        <div>
          <strong>{L('នាំចូលសមាជិកពីប្រព័ន្ធចាស់ ឬពីឯកសារ Excel', 'Import people from the previous system or an Excel file')}</strong>
          <p>{L('ប្រើឯកសារដែលទាញយកពីប៊ូតុង «Download Excel» នៃបញ្ជីសមាជិកក្នុងប្រព័ន្ធចាស់ ឬគំរូខាងក្រោម។ ប្រព័ន្ធនឹងពិនិត្យជាមុនសិន ដោយមិនរក្សាទុកអ្វីទេ។ បើនាំចូលឯកសារដដែលម្ដងទៀត សមាជិកនឹងមិនត្រូវបានបង្កើតស្ទួនទេ។',
            'Use the file from the previous system\'s "Download Excel" on the people list, or the template below. The file is checked first and nothing is saved until you press Import. Importing the same file again does not create anyone twice.')}</p>
        </div>
      </div>

      <Panel title={L('១. ឯកសារ', '1. File')} icon={FileUp}>
        <div className="import-file">
          <input ref={input} type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="sr-only" tabIndex={-1}
            onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className="nstc-btn nstc-btn--primary" onClick={() => input.current?.click()} disabled={!!busy}><Upload />{file ? L('ជ្រើសឯកសារផ្សេង', 'Choose another file') : L('ជ្រើសឯកសារ (.xlsx ឬ .csv)', 'Choose a file (.xlsx or .csv)')}</button>
          {file && <span className="import-file__name">{file.name}{check ? ` · ${L(`${check.total} ជួរ`, `${check.total} rows`)}` : ''}</span>}
          <span style={{ flex: 1 }} />
          <button type="button" className="nstc-btn" onClick={() => download('/imports/people/template').catch((err) => fb.error(err))}><Download />{L('ទាញយកគំរូ Excel', 'Download the Excel template')}</button>
        </div>
        {busy === 'check' && !check && <p className="nstc-field__hint"><Spinner /> {L('កំពុងពិនិត្យ…', 'Checking…')}</p>}
        {error && <div className="form-error" role="alert">{error}</div>}
      </Panel>

      {check && mapping && (
        <div className="import-setup">
          <Panel title={L('២. ការផ្គូផ្គងជួរឈរ', '2. Columns')} icon={Columns3} className="mt">
            <p className="nstc-field__hint">{L('ជួរឈរនីមួយៗត្រូវបានផ្គូផ្គងដោយស្វ័យប្រវត្តិតាមឈ្មោះ។ កែតម្រូវបើចាំបាច់។', 'Each column was matched by its name. Correct any that are wrong.')}</p>
            {!nameMapped && <div className="form-error" role="alert">{L('រកមិនឃើញជួរឈរឈ្មោះ។ សូមជ្រើសជួរឈរ «គោត្តនាម-នាម»។', 'No name column was found. Choose the column that holds the names.')}</div>}
            <div className="import-map">
              {fields.map((f) => (
                <div key={f.key} className="nstc-field">
                  <label htmlFor={`map-${f.key}`}>{L(f.km, f.en)}{['name_km', 'gender', 'role'].includes(f.key) && <span className="nstc-field__req"> *</span>}</label>
                  <select id={`map-${f.key}`} className="nstc-select" value={mapping[f.key] ?? ''} onChange={(e) => setMap(f.key, e.target.value)}>
                    <option value="">{L('— មិនមានក្នុងឯកសារ —', '— not in the file —')}</option>
                    {check.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                  </select>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title={L('៣. ជម្រើស', '3. Options')} icon={SlidersHorizontal} className="mt">
            <div className="import-options">
              <div className="nstc-field"><label htmlFor="opt-role">{L('តួនាទីលំនាំដើម (ពេលគ្មានតួនាទី)', 'Default role (when a row has none)')}</label>
                <select id="opt-role" className="nstc-select" value={options.default_role} onChange={(e) => setOpt('default_role', e.target.value)}>
                  <option value="">—</option>{meta.data.roles.map((r) => <option key={r} value={r}>{L(...PERSON_ROLE[r])}</option>)}
                </select></div>
              <div className="nstc-field"><label htmlFor="opt-level">{L('ប្រភេទកីឡាករលំនាំដើម', 'Default athlete type')}</label>
                <select id="opt-level" className="nstc-select" value={options.default_level} onChange={(e) => setOpt('default_level', e.target.value)}>
                  <option value="senior">{L('ឈុតធំ', 'Senior team')}</option><option value="development">{L('ថ្នាល', 'Development squad')}</option>
                </select></div>
              <div className="nstc-field"><label htmlFor="opt-state">{L('ស្ថានភាពលំនាំដើម', 'Default state')}</label>
                <select id="opt-state" className="nstc-select" value={options.default_state} onChange={(e) => setOpt('default_state', e.target.value)}>
                  <option value="active">{L('បានផ្ទៀងផ្ទាត់ (សកម្ម)', 'Verified (active)')}</option><option value="pending">{L('កំពុងស្នើ', 'Requesting')}</option><option value="inactive">{L('អសកម្ម', 'Inactive')}</option>
                </select></div>
              <fieldset className="import-radio">
                <legend>{L('អ្នកដែលមានក្នុងប្រព័ន្ធរួចហើយ', 'People already in the system')}</legend>
                <label className="nstc-check"><input type="radio" name="on-existing" checked={options.on_existing === 'skip'} onChange={() => setOpt('on_existing', 'skip')} />{L('រំលង', 'Skip them')}</label>
                <label className="nstc-check"><input type="radio" name="on-existing" checked={options.on_existing === 'update'} onChange={() => setOpt('on_existing', 'update')} />{L('ធ្វើបច្ចុប្បន្នភាពជាមួយព័ត៌មានក្នុងឯកសារ', 'Update them with the file')}</label>
              </fieldset>
              <label className="nstc-check"><input type="checkbox" checked={options.create_organizations} onChange={(e) => setOpt('create_organizations', e.target.checked)} />{L('បង្កើតអង្គភាពដែលរកមិនឃើញ', 'Create organizations that are not found')}</label>
              <label className="nstc-check"><input type="checkbox" checked={options.create_sports} onChange={(e) => setOpt('create_sports', e.target.checked)} />{L('បង្កើតប្រភេទកីឡាដែលរកមិនឃើញ', 'Create sports that are not found')}</label>
            </div>
            <div className="import-recheck">
              <button type="button" className={`nstc-btn ${stale ? 'nstc-btn--primary' : ''}`} onClick={() => run(false)} disabled={!!busy || !nameMapped} aria-busy={busy === 'check'}>
                {busy === 'check' ? <Spinner /> : <RefreshCw />}{L('ពិនិត្យម្ដងទៀត', 'Check again')}</button>
              {stale && <span className="nstc-field__hint">{L('មានការផ្លាស់ប្ដូរ៖ ចុចពិនិត្យម្ដងទៀតមុននាំចូល', 'Settings changed: check again before importing')}</span>}
            </div>
          </Panel>
        </div>
      )}

      {s && (
        <Panel title={check.committed ? L('លទ្ធផលនៃការនាំចូល', 'Import result') : L('៤. លទ្ធផលនៃការពិនិត្យ', '4. Check result')} icon={check.committed ? CheckCircle2 : ListChecks} className="mt" bodyClass="">
          <div className="import-summary">
            {check.committed
              ? <><div className="import-tile import-tile--ok"><strong>{check.created}</strong><span>{L('បានបង្កើត', 'created')}</span></div>
                <div className="import-tile import-tile--info"><strong>{check.updated}</strong><span>{L('បានធ្វើបច្ចុប្បន្នភាព', 'updated')}</span></div></>
              : <><div className="import-tile import-tile--ok"><strong>{s.create}</strong><span>{L('នឹងបង្កើត', 'to create')}</span></div>
                <div className="import-tile import-tile--info"><strong>{s.update}</strong><span>{L('នឹងធ្វើបច្ចុប្បន្នភាព', 'to update')}</span></div></>}
            <div className="import-tile"><strong>{s.skip}</strong><span>{L('រំលង', 'skipped')}</span></div>
            <div className="import-tile import-tile--bad"><strong>{s.error}</strong><span>{L('កំហុស (មិននាំចូល)', 'errors (not imported)')}</span></div>
            <div className="import-tile import-tile--warn"><strong>{s.warnings}</strong><span>{L('ការព្រមាន', 'with warnings')}</span></div>
          </div>
          {(check.new_organizations.length > 0 || check.new_sports.length > 0) && (
            <div className="import-new">
              {check.new_organizations.length > 0 && <p><strong>{L(`អង្គភាពថ្មី (${check.new_organizations.length})៖ `, `New organizations (${check.new_organizations.length}): `)}</strong>{check.new_organizations.join(' · ')}</p>}
              {check.new_sports.length > 0 && <p><strong>{L(`ប្រភេទកីឡាថ្មី (${check.new_sports.length})៖ `, `New sports (${check.new_sports.length}): `)}</strong>{check.new_sports.join(' · ')}</p>}
              {!check.committed && <p className="nstc-field__hint">{L('ពិនិត្យអក្ខរាវិរុទ្ធមុននាំចូល៖ ឈ្មោះដែលសរសេរខុសបន្តិចនឹងបង្កើតជាអង្គភាពថ្មី។', 'Check the spelling before importing: a name written slightly differently becomes a new organization.')}</p>}
            </div>
          )}
          <div className="import-toolbar">
            <div className="seg" role="group" aria-label={L('បង្ហាញ', 'Show')}>
              {[['problems', 'បញ្ហា', 'Problems'], ['all', 'ទាំងអស់', 'All'], ['create', 'ថ្មី', 'New'], ['update', 'ធ្វើបច្ចុប្បន្នភាព', 'Update'], ['skip', 'រំលង', 'Skipped'], ['error', 'កំហុស', 'Errors']].map(([k, km, en]) => (
                <button key={k} type="button" className={show === k ? 'is-on' : ''} aria-pressed={show === k} onClick={() => { setShow(k); setPageNo(0); }}>{L(km, en)}</button>))}
            </div>
            <span style={{ flex: 1 }} />
            <button type="button" className="nstc-btn" onClick={report}><Download />{L('ទាញយករបាយការណ៍ (CSV)', 'Download the report (CSV)')}</button>
            {!check.committed && (
              <button type="button" className="nstc-btn nstc-btn--primary" onClick={doImport} disabled={!!busy || stale || !importable} aria-busy={busy === 'import'}
                title={stale ? L('ពិនិត្យម្ដងទៀតជាមុន', 'Check again first') : undefined}>
                {busy === 'import' ? <Spinner /> : <Upload />}{L(`នាំចូល ${importable} នាក់`, `Import ${importable} ${importable === 1 ? 'person' : 'people'}`)}</button>
            )}
          </div>
          <div className="nstc-tablewrap">
            <table className="nstc-table import-table">
              <thead><tr><th>{L('ជួរ', 'Row')}</th><th>{L('ស្ថានភាព', 'Status')}</th><th>{L('ឈ្មោះ', 'Name')}</th><th>{L('តួនាទី', 'Role')}</th><th>{L('សារ', 'Messages')}</th></tr></thead>
              <tbody>
                {!rows.length && <tr><td colSpan={5} className="sub-table__empty">{show === 'problems' ? L('គ្មានបញ្ហាទេ', 'No problems found') : L('គ្មានជួរ', 'No rows')}</td></tr>}
                {rows.slice(pageNo * PAGE, pageNo * PAGE + PAGE).map((r) => (
                  <tr key={r.line}>
                    <td>{r.line}</td>
                    <td><Pill kind={STATUS[r.status][2]}>{L(STATUS[r.status][0], STATUS[r.status][1])}</Pill></td>
                    <td><strong>{r.name_km || '—'}</strong>{r.name_en && r.name_en !== r.name_km && <div className="nstc-field__hint">{r.name_en}</div>}{r.legacy_id && <div className="nstc-field__hint">ID {r.legacy_id}</div>}</td>
                    <td>{r.role ? L(...PERSON_ROLE[r.role]) : '—'}</td>
                    <td className="import-msgs">
                      {r.errors.map((m, i) => <div key={`e${i}`} className="nstc-field__error">{m}</div>)}
                      {r.warnings.map((m, i) => <div key={`w${i}`} className="import-warn">{m}</div>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="import-pager">
              <button type="button" className="nstc-btn nstc-btn--sm" disabled={pageNo === 0} onClick={() => setPageNo(pageNo - 1)}>{L('មុន', 'Previous')}</button>
              <span>{L(`ទំព័រ ${pageNo + 1} / ${pages}`, `Page ${pageNo + 1} of ${pages}`)}</span>
              <button type="button" className="nstc-btn nstc-btn--sm" disabled={pageNo >= pages - 1} onClick={() => setPageNo(pageNo + 1)}>{L('បន្ទាប់', 'Next')}</button>
            </div>
          )}
        </Panel>
      )}
    </>
  );
}
