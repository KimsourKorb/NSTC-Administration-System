// One sheet of the official lists as a form: one row per person, the sheet's columns as boxes. Saved all at once, on
// each person (so the contract and the individual record show the same details). The ACLEDA sheet also holds each
// person's bank book scan, which the NSTC verifies or rejects.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Save, ArrowLeft, Download, AlertTriangle, Upload, CheckCircle2, XCircle, CalendarClock, Lock } from 'lucide-react';
import { api, download } from '../lib/api.js';
import { useI18n } from '../lib/i18n.jsx';
import { useFetch } from '../lib/hooks.js';
import { fmtDate } from '../lib/format.js';
import { PageHeader, Panel, Pill, Spinner, Loading, ErrorState, EmptyState, useFeedback } from '../components/ui.jsx';
import { FormDialog } from '../components/forms.jsx';
import { SHEET_EN, SUBMISSION, DeadlineNote, programmeLabel } from './OfficialLists.jsx';

const keyOf = (r) => `${r.kind}:${r.id}`;

export default function OfficialListSheet() {
  const { sheet } = useParams();
  const [params] = useSearchParams();
  const { L, nm } = useI18n();
  const fb = useFeedback();
  const query = Object.fromEntries(['programme_id', 'department_id'].filter((k) => params.get(k)).map((k) => [k, params.get(k)]));
  const data = useFetch('/official-lists/sheet', { ...query, sheet }, [sheet, params.toString()]);
  const [edits, setEdits] = useState(/** @type {Record<string, any>} */ ({}));   // { "athlete:12": { field: value } } — only what changed
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(null);
  const [uploading, setUploading] = useState(null);
  const d = data.data;
  const dirty = Object.keys(edits).length > 0;
  const back = `/official-lists?${new URLSearchParams(query).toString()}`;

  // Leaving with unsaved changes asks first (the Back button here; the browser itself when closing or reloading).
  const nav = useNavigate();
  const leave = async (e) => {
    if (!dirty) return;
    e.preventDefault();
    if (await fb.confirm({ title: L('ចាកចេញដោយមិនរក្សាទុក?', 'Leave without saving?'), body: L('ការកែប្រែដែលមិនទាន់រក្សាទុកនឹងបាត់។', 'Your unsaved changes will be lost.'), confirmLabel: L('ចាកចេញ', 'Leave') })) nav(back);
  };
  useEffect(() => {
    const warn = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const value = (r, f) => (edits[keyOf(r)] && f in edits[keyOf(r)] ? edits[keyOf(r)][f] : r.values[f] ?? '');
  const set = (r, f, v) => {
    const k = keyOf(r);
    setEdits((cur) => {
      const row = { ...(cur[k] || {}) };
      if (String(v) === String(r.values[f] ?? '')) delete row[f]; else row[f] = v;
      const next = { ...cur };
      if (Object.keys(row).length) next[k] = row; else delete next[k];
      return next;
    });
    setErrors((e) => ({ ...e, [`${k}.${f}`]: undefined }));
  };

  const save = async () => {
    const rows = Object.entries(edits).map(([k, values]) => {
      const [kind, id] = k.split(':');
      return { kind, id: Number(id), values: Object.fromEntries(Object.entries(values).map(([f, v]) => [f, d.fields.find((x) => x.key === f).type === 'number' && v !== '' ? Number(v) : v])) };
    });
    setBusy(true);
    try {
      const r = await api.put('/official-lists/sheet', { ...query, programme_id: Number(query.programme_id), ...(query.department_id ? { department_id: Number(query.department_id) } : {}), sheet, rows });
      fb.success(L(`បានរក្សាទុក (${r.saved} នាក់)`, `Saved (${r.saved} ${r.saved === 1 ? 'person' : 'people'})`));
      setEdits({}); setErrors({}); data.reload();
    } catch (err) {
      setErrors(err.details?.fields || err.fields || {});
      fb.error(err);
    } finally { setBusy(false); }
  };

  const uploadProof = async (r, file) => {
    if (!file) return;
    const form = new FormData();
    form.append('programme_id', query.programme_id); form.append('kind', r.kind); form.append('id', String(r.id)); form.append('file', file);
    setUploading(keyOf(r));
    try { await api.upload('/official-lists/bank-proofs', form); fb.success(L('បានផ្ទុកឡើង', 'Uploaded')); data.reload(); } catch (e) { fb.error(e); } finally { setUploading(null); }
  };
  const review = async (proof, decision, reason) => {
    await api.post(`/official-lists/bank-proofs/${proof.id}/review`, { decision, ...(reason ? { reason } : {}) });
    fb.success(decision === 'verified' ? L('បានផ្ទៀងផ្ទាត់', 'Verified') : L('បានបដិសេធ', 'Rejected')); data.reload();
  };

  const counts = useMemo(() => (d ? { alerts: d.rows.filter((r) => r.age_alert).length } : {}), [d]);
  if (data.error) return <ErrorState error={data.error} onRetry={data.reload} />;
  if (!d) return <Loading />;
  const title = L(d.sheet.name, SHEET_EN[d.sheet.key]);
  const editable = d.editable;

  const cell = (r, f) => {
    const id = `c-${r.kind}-${r.id}-${f.key}`;
    const err = errors[`${keyOf(r)}.${f.key}`];
    const common = { id, 'aria-label': `${L(f.km, f.en)} — ${nm(r, 'full_name')}`, disabled: !editable, 'aria-invalid': err ? true : undefined,
      className: `${f.type === 'select' ? 'nstc-select' : 'nstc-input'} sheet-input ${edits[keyOf(r)] && f.key in edits[keyOf(r)] ? 'is-changed' : ''}`,
      value: value(r, f.key), onChange: (e) => set(r, f.key, e.target.value) };
    return (
      <td key={f.key} style={{ minWidth: `${f.width * 11}px` }}>
        {f.type === 'select'
          ? <select {...common}><option value="">—</option>{f.options.map((o) => <option key={o.value} value={o.value}>{L(o.km, o.en)}</option>)}</select>
          : <input {...common} type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} maxLength={f.type ? undefined : f.max} min={f.min} max={f.type === 'number' ? f.max : undefined}
              inputMode={f.key === 'phone' || f.key === 'bank_account' ? 'tel' : undefined} autoComplete="off"
              placeholder={f.key === 'international' && r.derived?.international ? r.derived.international : undefined} />}
        {err && <span className="nstc-field__error">{err}</span>}
      </td>
    );
  };

  return (
    <>
      <PageHeader title={title} icon={Save}
        crumbs={<><Link to={back} onClick={leave}>{L('បញ្ជីរាយនាម', 'Official lists')}</Link> / {title}</>}
        actions={<>
          <Link className="nstc-btn nstc-btn--ghost" to={back} onClick={leave}><ArrowLeft />{L('ត្រឡប់', 'Back')}</Link>
          <button className="nstc-btn" onClick={() => download('/official-lists/export', query).catch(fb.error)}><Download />{L('ទាញយក Excel', 'Download Excel')}</button>
          {editable && <button className="nstc-btn nstc-btn--primary" onClick={save} disabled={!dirty || busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Save')}</button>}
        </>} />
      <div className="lists-notes sheet-notes">
        <div><CalendarClock size={16} /> {programmeLabel(L, d.programme)} · {d.organization ? nm(d.organization, 'name') : L('គ្រប់អង្គភាព', 'All organizations')} · <DeadlineNote season={d.season} /></div>
        {!editable && !d.season.locked && <div><Lock size={16} /> {L('អ្នកអាចមើលប៉ុណ្ណោះ។', 'You can view this sheet but not change it.')}</div>}
        {counts.alerts > 0 && <div className="lists-warn"><AlertTriangle size={16} /> {L(`${counts.alerts} នាក់នៅក្រៅចន្លោះអាយុនៃក្រុមកីឡាថ្នាល (សម្គាល់ ⚠)`, `${counts.alerts} outside the development team's age range (marked ⚠)`)}</div>}
        {d.fields.some((f) => f.key === 'occupation') && <div><span className="lists-hint">{L('«មុខរបរ» កំណត់ថាត្រូវនៅក្នុងសន្លឹកសិស្ស និស្សិត ឬមន្ត្រីរាជការ។', '"Occupation" decides who is on the students, university and civil servants sheets.')}</span></div>}
        {d.fields.some((f) => f.key === 'international') && <div><span className="lists-hint">{L('លទ្ធផលស៊ីហ្គេម៖ បើទុកទទេ នឹងប្រើលទ្ធផលពីព័ត៌មានសម្រាប់ទម្រង់ឯកសារ (អក្សរប្រផេះ)។', 'SEA Games results: left empty, the results from the form details are printed (shown in grey).')}</span></div>}
      </div>
      <Panel title={L(`${d.rows.length} នាក់`, `${d.rows.length} people`)} icon={Save} bodyClass="">
        {d.rows.length === 0 ? <EmptyState title={L('គ្មាននរណានៅក្នុងសន្លឹកនេះទេ', 'Nobody is on this sheet')}>
          {d.sheet.key === 'students' || d.sheet.key === 'university' || d.sheet.key === 'civil' ? L('កំណត់ «មុខរបរ» នៅសន្លឹកបញ្ជីរាយនាម។', 'Set the "Occupation" on the main list.') : null}</EmptyState> : (
          <div className="sheet-scroll">
            <table className="nstc-table sheet-table">
              <thead><tr>
                <th>{L('លរ', 'No.')}</th><th className="sheet-name">{L('គោត្តនាម-នាម', 'Name')}</th><th>{L('ភេទ', 'Gender')}</th><th>{L('តួនាទី', 'Role')}</th>
                <th>{L('ប្រភេទកីឡា', 'Sport')}</th><th>{L('ថ្ងៃខែឆ្នាំកំណើត', 'Date of birth')}</th>
                {d.fields.map((f) => <th key={f.key} title={f.hint ? L(...f.hint) : undefined}>{L(f.km, f.en)}</th>)}
                {d.sheet.key === 'bank' && <th>{L('សៀវភៅធនាគារ', 'Bank book')}</th>}
              </tr></thead>
              <tbody>
                {d.rows.map((r, i) => (
                  <tr key={keyOf(r)} className={r.age_alert ? 'has-alert' : ''}>
                    <td>{i + 1}</td>
                    <td className="sheet-name"><Link to={`/${r.kind === 'athlete' ? 'athletes' : 'coaches'}/${r.id}`}>{r.full_name_km}</Link><div className="lists-hint">{r.full_name_en}</div>
                      {r.age_alert && <div className="lists-warn" title={L('ក្រៅចន្លោះអាយុ', 'Outside the age range')}>⚠ {r.age_alert.age == null ? L('គ្មានថ្ងៃកំណើត', 'no birth date') : L(`${r.age_alert.age} ឆ្នាំ`, `${r.age_alert.age} years`)}</div>}
                      {r.status === 'pending' && <Pill kind="warning">{L('រង់ចាំអនុម័ត', 'Pending')}</Pill>}</td>
                    <td>{r.gender === 'female' ? L('ស', 'F') : L('ប', 'M')}</td><td>{r.role}</td><td>{r.sport || '—'}</td><td>{fmtDate(r.date_of_birth)}</td>
                    {d.fields.map((f) => cell(r, f))}
                    {d.sheet.key === 'bank' && (
                      <td className="sheet-proof">
                        {r.bank_proof ? <>
                          <Pill kind={SUBMISSION[r.bank_proof.status][2]}>{L(...SUBMISSION[r.bank_proof.status].slice(0, 2))}</Pill>
                          <a href={api.url(`/official-lists/bank-proofs/${r.bank_proof.id}/file`)} target="_blank" rel="noreferrer">{L('មើល', 'View')}</a>
                          {r.bank_proof.reason && <div className="lists-hint">{r.bank_proof.reason}</div>}
                          {d.is_admin && r.bank_proof.status !== 'verified' && <button className="nstc-btn nstc-btn--sm" onClick={() => review(r.bank_proof, 'verified').catch(fb.error)}><CheckCircle2 />{L('ផ្ទៀងផ្ទាត់', 'Verify')}</button>}
                          {d.is_admin && r.bank_proof.status !== 'rejected' && <button className="nstc-btn nstc-btn--sm nstc-btn--ghost" onClick={() => setRejecting(r.bank_proof)}><XCircle />{L('បដិសេធ', 'Reject')}</button>}
                        </> : <span className="lists-hint">{L('មិនទាន់ផ្ទុកឡើង', 'Not uploaded')}</span>}
                        {editable && (
                          <label className="nstc-btn nstc-btn--sm">
                            {uploading === keyOf(r) ? <Spinner /> : <Upload />}{r.bank_proof ? L('ប្ដូរ', 'Replace') : L('ផ្ទុកឡើង', 'Upload')}
                            <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" hidden onChange={(e) => { uploadProof(r, e.target.files[0]); e.target.value = ''; }} />
                          </label>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {editable && d.rows.length > 0 && (
          <div className="lists-actions" style={{ padding: 16 }}>
            {dirty && <span className="lists-hint">{L(`${Object.keys(edits).length} នាក់មានការកែប្រែមិនទាន់រក្សាទុក`, `${Object.keys(edits).length} people with unsaved changes`)}</span>}
            <button className="nstc-btn nstc-btn--primary" onClick={save} disabled={!dirty || busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Save')}</button>
          </div>
        )}
      </Panel>
      {rejecting && <FormDialog title={L('បដិសេធសៀវភៅធនាគារ', 'Reject the bank book')} wide={false} onClose={() => setRejecting(null)}
        fields={[{ name: 'reason', label: L('មូលហេតុ', 'Reason'), required: true }]} submitLabel={L('បដិសេធ', 'Reject')}
        onSubmit={async (v) => { await review(rejecting, 'rejected', v.reason); setRejecting(null); }} />}
    </>
  );
}
