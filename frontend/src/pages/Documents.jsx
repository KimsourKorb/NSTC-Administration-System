import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FileBadge, Plus, Pencil, Trash2, Eye, Download, CheckCircle2, AlertTriangle, XCircle, BadgeCheck, Ban } from 'lucide-react';
import { api, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, DOC_TYPE, VERIFICATION, KIND_BASE } from '../lib/i18n.jsx';
import { useFetch, useList, useOptions } from '../lib/hooks.js';
import { fmtDate, fmtSize } from '../lib/format.js';
import { DataTable, PageHeader, Panel, Pill, ExportButtons, FilterSelect, useFeedback, Modal, Spinner } from '../components/ui.jsx';
import { FormDialog } from '../components/forms.jsx';

export default function Documents() {
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const [sp, setSp] = useSearchParams();
  const list = useList('/documents', { q: sp.get('q') || '', validity: sp.get('validity') || undefined, doc_type: sp.get('doc_type') || undefined,
    verification: sp.get('verification') || undefined, sort: 'expiry_date' });
  const docTypeParam = sp.get('doc_type') || undefined;
  // The sidebar's Passports / Licences links change ?doc_type= while this page stays mounted.
  useEffect(() => { if (docTypeParam !== list.query.doc_type) list.set({ doc_type: docTypeParam }); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docTypeParam]);
  const [rejecting, setRejecting] = useState(null);
  const verify = async (d) => {
    if (!(await fb.confirm({ title: L('ផ្ទៀងផ្ទាត់ឯកសារនេះ?', 'Verify this document?'), body: L(`${d.doc_number} នឹងត្រូវបានសម្គាល់ថាបានផ្ទៀងផ្ទាត់។`, `${d.doc_number} will be marked as verified. Check the attached file first.`), confirmLabel: L('ផ្ទៀងផ្ទាត់', 'Verify'), danger: false }))) return;
    try { await api.post(`/documents/${d.id}/verify`, { verification: 'verified' }); fb.success(L('បានផ្ទៀងផ្ទាត់', 'Document verified')); list.reload(); } catch (err) { fb.error(err); }
  };
  const summary = useFetch('/documents/summary');
  const departments = useOptions('/departments/options');
  const [form, setForm] = useState(null);

  useEffect(() => {
    if (sp.get('new') === '1' && can('documents.create')) {
      setForm({ holder_type: sp.get('holder_type') || 'athlete', holder_id: sp.get('holder_id') || '' });
      setSp({}, { replace: true });
    }
  }, [sp, setSp, can]);

  const totals = (summary.data?.rows || []).reduce((a, r) => ({ valid: a.valid + r.valid, expiring: a.expiring + r.expiring, expired: a.expired + r.expired }), { valid: 0, expiring: 0, expired: 0 });
  const remove = async (d) => {
    if (!(await fb.confirm({ title: L('លុបឯកសារនេះ?', 'Delete this document?'), body: L(`${d.doc_number} និងឯកសារភ្ជាប់នឹងត្រូវលុប។`, `${d.doc_number} and its attached file are removed. This cannot be undone.`), confirmLabel: L('លុប', 'Delete') }))) return;
    try { await api.del(`/documents/${d.id}`); fb.success(L('បានលុប', 'Document deleted')); list.reload(); summary.reload(); } catch (err) { fb.error(err); }
  };
  const cols = [
    { key: 'doc_type', header: L('ប្រភេទ', 'Type'), sort: 'doc_type', render: (d) => L(...DOC_TYPE[d.doc_type]) },
    { key: 'doc_number', header: L('លេខ', 'Number'), sort: 'doc_number', render: (d) => <code>{d.doc_number}</code> },
    { key: 'holder', header: L('ម្ចាស់', 'Holder'), sort: 'holder', render: (d) => <Link to={`/${KIND_BASE[d.holder_type]}/${d.holder_id}`}>{nm(d, 'holder_name')}</Link> },
    { key: 'department', header: L('អង្គភាព', 'Department'), render: (d) => nm(d, 'department_name') || '—' },
    { key: 'expiry_date', header: L('ផុតកំណត់', 'Expires'), sort: 'expiry_date', render: (d) => <>{fmtDate(d.expiry_date)}{d.validity === 'expiring' && <span className="nstc-field__hint"> · {L(`${d.days_to_expiry} ថ្ងៃ`, `${d.days_to_expiry} days`)}</span>}</> },
    { key: 'validity', header: L('ស្ថានភាព', 'Status'), render: (d) => <Pill status={d.validity} /> },
    { key: 'verification', header: L('ការផ្ទៀងផ្ទាត់', 'Verification'), render: (d) => (
      <span title={d.rejection_reason || undefined}><Pill kind={VERIFICATION[d.verification][2]}>{L(VERIFICATION[d.verification][0], VERIFICATION[d.verification][1])}</Pill></span>) },
    { key: 'file', header: L('ឯកសារ', 'File'), render: (d) => (d.has_file ? (
      <span className="row-actions">
        <a className="nstc-btn nstc-btn--ghost nstc-btn--sm" href={api.url(`/documents/${d.id}/file`)} target="_blank" rel="noopener noreferrer" title={d.file_name}><Eye />{L('មើល', 'View')}</a>
        <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => download(`/documents/${d.id}/file`, { download: 1 }).catch(fb.error)} aria-label={L('ទាញយក', 'Download')} title={fmtSize(d.file_size)}><Download /></button>
      </span>) : '—') },
    { key: 'actions', header: '', render: (d) => (
      <span className="row-actions">
        {can('documents.approve') && d.verification !== 'verified' && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => verify(d)} aria-label={L('ផ្ទៀងផ្ទាត់', 'Verify')} title={L('ផ្ទៀងផ្ទាត់', 'Verify')}><BadgeCheck /></button>}
        {can('documents.approve') && d.verification !== 'rejected' && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => setRejecting(d)} aria-label={L('បដិសេធ', 'Reject')} title={L('បដិសេធ', 'Reject')}><Ban /></button>}
        {can('documents.edit') && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => setForm(d)} aria-label={L('កែប្រែ', 'Edit')}><Pencil /></button>}
        {can('documents.delete') && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => remove(d)} aria-label={L('លុប', 'Delete')}><Trash2 /></button>}
      </span>) },
  ];
  const card = (key, label, icon, variant) => (
    <button type="button" className={`nstc-stat stat-link ${variant ? `nstc-stat--${variant}` : ''} ${list.query.validity === key ? 'is-selected' : ''}`} onClick={() => list.set({ validity: list.query.validity === key ? undefined : key })} aria-pressed={list.query.validity === key}>
      <div><div className="nstc-stat__label">{label}</div><div className="nstc-stat__value">{summary.loading ? '…' : totals[key]}</div></div><span className="nstc-stat__icon">{icon}</span>
    </button>
  );
  return (
    <>
      <PageHeader title={L('អាជ្ញាប័ណ្ណ និងលិខិតឆ្លងដែន', 'Licences & passports')} icon={FileBadge}
        actions={<>
          <ExportButtons url="/documents/export" params={list.params} can={can('documents.export')} />
          {can('documents.create') && <button className="nstc-btn nstc-btn--primary" onClick={() => setForm({ holder_type: 'athlete' })}><Plus />{L('ចុះឈ្មោះឯកសារ', 'Register document')}</button>}
        </>} />
      <div className="nstc-stats">
        {card('valid', L('មានសុពលភាព', 'Valid'), <CheckCircle2 />)}
        {card('expiring', L(`ផុតកំណត់ក្នុង ${summary.data?.expiryWindowDays ?? 30} ថ្ងៃ`, `Expiring within ${summary.data?.expiryWindowDays ?? 30} days`), <AlertTriangle />, 'warn')}
        {card('expired', L('ផុតកំណត់', 'Expired'), <XCircle />, 'male')}
      </div>
      <Panel className="mt" bodyClass="">
        <DataTable list={list} columns={cols} emptyTitle={L('រកមិនឃើញឯកសារ', 'No documents match these filters')}
          toolbar={<>
            <div className="nstc-inputgroup search"><input className="nstc-input" type="search" placeholder={L('ស្វែងរកលេខ ឬឈ្មោះ', 'Search number or holder')} aria-label={L('ស្វែងរក', 'Search')} value={list.query.q} onChange={(e) => list.set({ q: e.target.value })} /></div>
            <FilterSelect label={L('គ្រប់ប្រភេទ', 'All types')} value={list.query.doc_type} onChange={(v) => list.set({ doc_type: v })} options={Object.entries(DOC_TYPE).map(([k, v]) => ({ value: k, label: L(...v) }))} />
            <FilterSelect label={L('សមាជិកទាំងអស់', 'All holders')} value={list.query.holder_type} onChange={(v) => list.set({ holder_type: v })} options={[{ value: 'athlete', label: L('កីឡាករ', 'Athletes') }, { value: 'coach', label: L('គ្រូបង្វឹក', 'Coaches') }, { value: 'official', label: L('ប្រធាន និងអាជ្ញាកណ្ដាល', 'Presidents & referees') }]} />
            <FilterSelect label={L('ការផ្ទៀងផ្ទាត់ទាំងអស់', 'Any verification')} value={list.query.verification} onChange={(v) => list.set({ verification: v })} options={Object.entries(VERIFICATION).map(([k, v]) => ({ value: k, label: L(v[0], v[1]) }))} />
            <FilterSelect label={L('គ្រប់ស្ថានភាព', 'Any status')} value={list.query.validity} onChange={(v) => list.set({ validity: v })}
              options={[['valid', 'មានសុពលភាព', 'Valid'], ['expiring', 'ជិតផុតកំណត់', 'Expiring'], ['expired', 'ផុតកំណត់', 'Expired'], ['no_expiry', 'គ្មានថ្ងៃផុតកំណត់', 'No expiry date'], ['revoked', 'ដកហូត', 'Revoked']].map(([v, k, e]) => ({ value: v, label: L(k, e) }))} />
            {departments.length > 1 && <FilterSelect label={L('អង្គភាពទាំងអស់', 'All departments')} value={list.query.department_id} onChange={(v) => list.set({ department_id: v })} options={departments.map((d) => ({ value: d.id, label: nm(d) }))} />}
            <label className="date-filter">{L('ផុតពី', 'Expires from')}<input className="nstc-input" type="date" value={list.query.expires_from || ''} onChange={(e) => list.set({ expires_from: e.target.value || undefined })} /></label>
            <label className="date-filter">{L('ដល់', 'to')}<input className="nstc-input" type="date" value={list.query.expires_to || ''} onChange={(e) => list.set({ expires_to: e.target.value || undefined })} /></label>
          </>} />
      </Panel>
      {rejecting && <RejectDialog doc={rejecting} onClose={() => setRejecting(null)} onDone={() => { setRejecting(null); list.reload(); }} />}
      {form && <DocumentForm initial={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); list.reload(); summary.reload(); }} />}
    </>
  );
}

function DocumentForm({ initial, onClose, onSaved }) {
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const editing = Boolean(initial.id);
  const athletes = useOptions('/athletes/options');
  const coaches = useOptions('/coaches/options');
  const officials = useOptions(can('officials.view') ? '/officials/options' : null);
  const fields = [
    ...(editing ? [] : [
      { name: 'holder_type', label: L('ប្រភេទម្ចាស់', 'Holder type'), type: 'select', required: true, options: [{ value: 'athlete', label: L('កីឡាករ', 'Athlete') }, { value: 'coach', label: L('គ្រូបង្វឹក', 'Coach') }, { value: 'official', label: L('ប្រធាន ឬអាជ្ញាកណ្ដាល', 'President or referee') }] },
      { name: 'holder_id', label: L('ម្ចាស់', 'Holder'), type: 'custom', required: true, render: ({ value, onChange, values }) => (
        <select className="nstc-select" value={value} onChange={(e) => onChange(e.target.value)} required>
          <option value="">—</option>
          {({ coach: coaches, official: officials }[values.holder_type] || athletes).map((p) => <option key={p.id} value={p.id}>{nm(p, 'full_name')}</option>)}
        </select>) },
      { name: 'doc_type', label: L('ប្រភេទឯកសារ', 'Document type'), type: 'select', required: true, options: Object.entries(DOC_TYPE).map(([k, v]) => ({ value: k, label: L(...v) })) },
    ]),
    { name: 'doc_number', label: L('លេខឯកសារ (ចាំបាច់សម្រាប់លិខិតឆ្លងដែន)', 'Document number (required for passports)') },
    { name: 'issuing_authority', label: L('ចេញដោយ', 'Issuing authority') },
    { name: 'issue_date', label: L('ថ្ងៃចេញ', 'Issue date'), type: 'date' },
    { name: 'expiry_date', label: L('ថ្ងៃផុតកំណត់ (ចាំបាច់សម្រាប់លិខិតឆ្លងដែន)', 'Expiry date (required for passports)'), type: 'date' },
    ...(editing ? [{ name: 'status', label: L('ស្ថានភាព', 'Status'), type: 'select', required: true, options: [{ value: 'active', label: L('សកម្ម', 'Active') }, { value: 'revoked', label: L('ដកហូត', 'Revoked') }] }] : []),
    { name: 'file', label: editing && initial.has_file ? L('ជំនួសឯកសារ (PDF ឬរូបភាព ≤10MB)', 'Replace file (PDF or image, up to 10 MB)') : L('ឯកសារ (PDF ឬរូបភាព ≤10MB)', 'File (PDF or image, up to 10 MB)'), type: 'file', accept: 'application/pdf,image/png,image/jpeg,image/webp', span: 2 },
    { name: 'notes', label: L('កំណត់សម្គាល់', 'Notes'), type: 'textarea', span: 2 },
  ];
  const submit = async (v) => {
    const form = new FormData();
    for (const [k, val] of Object.entries(v)) {
      if (k === 'file') { if (val) form.append('file', val); continue; }
      if (val != null) form.append(k, val);
    }
    if (editing) await api.upload(`/documents/${initial.id}`, form, 'PATCH'); else await api.upload('/documents', form);
    fb.success(editing ? L('បានរក្សាទុក', 'Document saved') : L('បានចុះឈ្មោះឯកសារ', 'Document registered'));
    onSaved();
  };
  return <FormDialog title={editing ? L('កែប្រែឯកសារ', 'Edit document') : L('ចុះឈ្មោះឯកសារ', 'Register document')} fields={fields} initial={{ doc_type: 'passport', status: 'active', ...initial, file: null }} onSubmit={submit} onClose={onClose} />;
}

function RejectDialog({ doc, onClose, onDone }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { await api.post(`/documents/${doc.id}/verify`, { verification: 'rejected', reason }); fb.success(L('បានបដិសេធ', 'Document rejected')); onDone(); }
    catch (err) { fb.error(err); } finally { setBusy(false); }
  };
  return (
    <Modal title={L('បដិសេធឯកសារ?', 'Reject this document?')} onClose={onClose}
      footer={<>
        <button className="nstc-btn nstc-btn--ghost" onClick={onClose}>{L('បោះបង់', 'Cancel')}</button>
        <button className="nstc-btn nstc-btn--danger" onClick={submit} disabled={!reason.trim() || busy} aria-busy={busy}>{busy && <Spinner />}{L('បដិសេធ', 'Reject')}</button>
      </>}>
      <p>{L('សូមប្រាប់មូលហេតុ ដើម្បីឱ្យអ្នកតំណាងអាចកែតម្រូវបាន។', 'Give the reason so the representative can correct it.')} <strong>{doc.doc_number}</strong></p>
      <label className="nstc-label" htmlFor="rej-reason">{L('មូលហេតុ', 'Reason')}</label>
      <textarea id="rej-reason" className="nstc-textarea" value={reason} onChange={(e) => setReason(e.target.value)} />
    </Modal>
  );
}
