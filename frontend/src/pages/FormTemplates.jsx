// Form library: administrators upload the official contract and individual record forms (PDF) of each team.
// The system recognises each form in the file by its blanks and tick boxes and files it in the right slot.
import { useEffect, useRef, useState } from 'react';
import { FileText, Upload, Eye, ScanSearch, Trash2, Save, Info } from 'lucide-react';
import { api, openPdf } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, TEAM_PROGRAMME as TEAM, FORM_DOC, FORM_GROUP } from '../lib/i18n.jsx';
import { useFetch } from '../lib/hooks.js';
import { fmtDate, fmtSize } from '../lib/format.js';
import { PageHeader, Panel, Pill, Loading, ErrorState, Spinner, useFeedback } from '../components/ui.jsx';

/** Training period of a contract: printed on every contract of that team. */
function PeriodEditor({ template, canManage, onSaved }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const [v, setV] = useState({ start: template.period_start || '', end: template.period_end || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { setV({ start: template.period_start || '', end: template.period_end || '' }); setError(null); }, [template.id, template.period_start, template.period_end]);
  const dirty = v.start !== (template.period_start || '') || v.end !== (template.period_end || '');
  if (!canManage) return template.period_start ? <span>{fmtDate(template.period_start)} – {fmtDate(template.period_end)}</span> : <span className="nstc-field__hint">{L('មិនទាន់កំណត់', 'Not set')}</span>;
  const save = async () => {
    if (Boolean(v.start) !== Boolean(v.end)) { setError(L('បំពេញកាលបរិច្ឆេទទាំងពីរ ឬទុកទទេទាំងពីរ', 'Enter both dates, or leave both empty')); return; }
    if (v.start && v.end < v.start) { setError(L('ថ្ងៃបញ្ចប់ត្រូវនៅក្រោយថ្ងៃចាប់ផ្ដើម', 'The end date must be on or after the start date')); return; }
    setBusy(true); setError(null);
    try { await api.patch(`/form-templates/${template.id}`, { period_start: v.start || null, period_end: v.end || null }); fb.success(L('បានរក្សាទុករយៈពេល', 'Training period saved')); onSaved(); }
    catch (err) { setError(err.fields?.period_end || err.fields?.period_start || err.message); } finally { setBusy(false); }
  };
  const label = `${L(...TEAM[template.team])} · ${L(...FORM_GROUP[template.person_group])}`;
  return (
    <div className="period">
      <div className="period__dates">
        <input className="nstc-input" type="date" value={v.start} aria-label={L(`ថ្ងៃចាប់ផ្ដើម៖ ${label}`, `Start date: ${label}`)} onChange={(e) => setV({ ...v, start: e.target.value })} />
        <span aria-hidden="true">–</span>
        <input className="nstc-input" type="date" value={v.end} min={v.start || undefined} aria-label={L(`ថ្ងៃបញ្ចប់៖ ${label}`, `End date: ${label}`)} onChange={(e) => setV({ ...v, end: e.target.value })} />
        {dirty && <button type="button" className="nstc-btn nstc-btn--primary nstc-btn--sm" onClick={save} disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Save')}</button>}
      </div>
      {error && <span className="nstc-field__error" role="alert">{error}</span>}
    </div>
  );
}

export default function FormTemplates() {
  const { L } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const list = useFetch('/form-templates');
  const [uploading, setUploading] = useState(null); // team being uploaded
  const [opening, setOpening] = useState(null);
  const inputs = useRef({});
  const canManage = can('forms.manage');

  if (list.loading && !list.data) return <Loading />;
  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  const name = (s) => `${L(...FORM_DOC[s.doc_kind])} – ${L(...FORM_GROUP[s.person_group])}`;

  const upload = async (team, file) => {
    if (!file) return;
    const form = new FormData(); form.append('team', team); form.append('file', file);
    setUploading(team);
    try {
      const res = await api.upload('/form-templates', form);
      fb.success(L(`បានទទួលទម្រង់ ${res.saved.length}`, `${res.saved.length} form${res.saved.length === 1 ? '' : 's'} recognised and saved`),
        res.saved.map((s) => `${name(s)} (${L('ទំព័រ', 'page')} ${s.pages[0] === s.pages[1] ? s.pages[0] : `${s.pages[0]}–${s.pages[1]}`})`).join(' · '));
      if (res.unrecognised.length) {
        fb.error({ message: L(`ទំព័រ ${res.unrecognised.map((u) => u.page).join(', ')} មិនត្រូវនឹងទម្រង់ស្ដង់ដារណាមួយទេ ហើយមិនបានរក្សាទុក។`,
          `Page ${res.unrecognised.map((u) => u.page).join(', ')} did not match any standard form and was not saved.`) }, L('ទំព័រខ្លះមិនបានទទួល', 'Some pages were skipped'));
      }
      list.reload();
    } catch (err) {
      const games = err.details?.games;
      fb.error(games ? { message: games === 'para' ? L('ឯកសារនេះជារបស់ក្រុមជនពិការ (មានកីឡាអាស៊ានប៉ារ៉ាហ្គេម)។ សូមផ្ទុកឡើងក្រោម «ក្រុមយុវជនពិការ» ឬ «ក្រុមជម្រើសជាតិជនពិការ»។', err.message)
        : L('ឯកសារនេះមិនមែនជារបស់ក្រុមជនពិការទេ (មានកីឡាស៊ីហ្គេម)។ សូមផ្ទុកឡើងក្រោម «ក្រុមកីឡាជម្រើសជាតិ» ឬ «ក្រុមកីឡាថ្នាល»។', err.message) } : err, L('មិនអាចទទួលឯកសារនេះបានទេ', 'This file could not be accepted')); } finally { setUploading(null); }
  };
  const open = async (key, url) => { setOpening(key); try { await openPdf(url); } catch (err) { fb.error(err); } finally { setOpening(null); } };
  const remove = async (s) => {
    const ok = await fb.confirm({
      title: L('ដកទម្រង់នេះចេញ?', 'Remove this form?'),
      body: L(`${name(s)} (${TEAM[s.team][0]}) នឹងមិនអាចបោះពុម្ពបានទៀតទេ រហូតដល់មានទម្រង់ថ្មីផ្ទុកឡើង។`, `${name(s)} (${TEAM[s.team][1]}) can no longer be printed until a new form is uploaded.`),
      confirmLabel: L('ដកចេញ', 'Remove'),
    });
    if (!ok) return;
    try { await api.del(`/form-templates/${s.template.id}`); fb.success(L('បានដកចេញ', 'Form removed')); list.reload(); } catch (err) { fb.error(err); }
  };

  return (
    <>
      <PageHeader title={L('ទម្រង់ឯកសារ', 'Forms')} icon={FileText} />
      <div className="callout">
        <Info aria-hidden="true" />
        <div>
          <strong>{L('របៀបដំណើរការ', 'How it works')}</strong>
          <p>{L('ផ្ទុកឡើងឯកសារ PDF របស់ក្រុមនីមួយៗ (ទម្រង់ទាំង ៤ ក្នុងឯកសារតែមួយ ឬម្ដងមួយក៏បាន)។ ប្រព័ន្ធនឹងស្គាល់ទម្រង់នីមួយៗដោយស្វ័យប្រវត្តិ។ បន្ទាប់ពីអង្គភាពបញ្ចូលព័ត៌មានកីឡាករ ឬគ្រូបង្វឹក ពួកគេអាចបោះពុម្ពកិច្ចសន្យា និងសលាកបត្រឯកត្តជនដែលបំពេញរួចជា PDF ពីទំព័ររបស់សមាជិកនោះ។',
            'Upload each team’s PDF (all four forms in one file, or one at a time). The system recognises each form automatically. Once an organization has entered an athlete’s or coach’s details, it can print the filled-in contract and individual record as a PDF from that member’s page.')}</p>
        </div>
      </div>

      {Object.keys(TEAM).map((team, ti) => {
        const slots = list.data.slots.filter((s) => s.team === team);
        return (
          <Panel key={team} title={L(...TEAM[team])} icon={FileText} bodyClass="" className={ti ? 'mt' : ''}
            actions={canManage && (
              <>
                <input ref={(el) => { inputs.current[team] = el; }} type="file" accept="application/pdf" className="sr-only" tabIndex={-1}
                  onChange={(e) => { upload(team, e.target.files?.[0]); e.target.value = ''; }} />
                <button type="button" className="nstc-btn nstc-btn--primary" disabled={uploading === team} aria-busy={uploading === team} onClick={() => inputs.current[team]?.click()}>
                  {uploading === team ? <Spinner /> : <Upload />}{L('ផ្ទុកឡើងទម្រង់ (PDF)', 'Upload forms (PDF)')}
                </button>
              </>
            )}>
            <div className="nstc-tablewrap">
              <table className="nstc-table forms-table">
                <thead><tr><th>{L('ទម្រង់', 'Form')}</th><th>{L('ឯកសារ', 'File')}</th><th>{L('រយៈពេលប្រមូលផ្ដុំ (បោះពុម្ពលើកិច្ចសន្យា)', 'Training period (printed on the contract)')}</th><th>{L('សកម្មភាព', 'Actions')}</th></tr></thead>
                <tbody>
                  {slots.map((s) => {
                    const t = s.template; const key = `${s.doc_kind}-${s.person_group}`;
                    return (
                      <tr key={key}>
                        <td><strong>{name(s)}</strong><div><Pill kind={t ? 'success' : 'warning'}>{t ? L('បានផ្ទុកឡើង', 'Uploaded') : L('មិនទាន់មាន', 'Not uploaded yet')}</Pill></div></td>
                        <td>{t ? <>
                          <div className="forms-table__file">{t.file_name}</div>
                          <div className="nstc-field__hint">{t.page_count} {L('ទំព័រ', t.page_count === 1 ? 'page' : 'pages')} · {fmtSize(t.file_size)} · {fmtDate(t.created_at)}{t.uploaded_by_name ? ` · ${t.uploaded_by_name}` : ''}</div>
                        </> : <span className="nstc-field__hint">—</span>}</td>
                        <td>{t && s.doc_kind === 'contract' ? <PeriodEditor template={t} canManage={canManage} onSaved={list.reload} /> : <span className="nstc-field__hint">—</span>}</td>
                        <td>{t && (
                          <span className="row-actions">
                            <button type="button" className="nstc-btn nstc-btn--sm" disabled={opening === `f${t.id}`} onClick={() => open(`f${t.id}`, `/form-templates/${t.id}/file`)}><Eye />{L('មើលទម្រង់', 'View form')}</button>
                            <button type="button" className="nstc-btn nstc-btn--sm" disabled={opening === `p${t.id}`} onClick={() => open(`p${t.id}`, `/form-templates/${t.id}/preview`)}
                              title={L('បង្ហាញឈ្មោះចន្លោះនីមួយៗលើទម្រង់ ដើម្បីពិនិត្យថាព័ត៌មានចុះត្រូវកន្លែង', 'Shows the name of every blank on the form, to check that details land in the right place')}><ScanSearch />{L('ពិនិត្យទីតាំង', 'Check layout')}</button>
                            {canManage && <button type="button" className="nstc-btn nstc-btn--sm nstc-btn--ghost" onClick={() => remove(s)} aria-label={L(`ដកចេញ ${name(s)}`, `Remove ${name(s)}`)}><Trash2 /></button>}
                          </span>
                        )}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        );
      })}
    </>
  );
}
