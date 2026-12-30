// ID card generator (administrators).
//   Print cards:  choose a design and an organization, tick its members, set numbers and dates, open the A4 sheets.
//   Card designs: upload the artwork of each side and drag every detail to its place.
import { useEffect, useMemo, useRef, useState } from 'react';
import { IdCard, Printer, Palette, Upload, Trash2, Save, ArrowLeft, Plus, ScanSearch, RotateCcw, FlipHorizontal2, Scissors, ListOrdered, ImageOff, Move, Info } from 'lucide-react';
import { api, openPdf } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, TEAM, CARD_FIELD, CARD_FONT, PERSON_ROLE } from '../lib/i18n.jsx';
import { useFetch, useOptions } from '../lib/hooks.js';
import { fmtDate } from '../lib/format.js';
import { PageHeader, Panel, Pill, Tabs, Loading, ErrorState, EmptyState, Spinner, Modal, ExportButtons, useFeedback } from '../components/ui.jsx';
import CardCanvas, { SAMPLE_CARD, khDigits } from '../components/CardCanvas.jsx';

const KH_MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
const khDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${khDigits(m[3])} ${KH_MONTHS[Number(m[2]) - 1]} ${khDigits(m[1])}` : ''; };
const keyOf = (m) => `${m.kind}:${m.id}`;
// Why someone still needs a card of this design (matches the server's list of cards still to print).
const NEEDS = { no_card: ['មិនទាន់មានប័ណ្ណ', 'No card yet'], no_code: ['ប័ណ្ណគ្មានកូដ QR', 'Card has no QR code'], code_replaced: ['កូដត្រូវបានជំនួស', 'Code was replaced'] };
const SIDE = { front: ['ខាងមុខ', 'Front'], back: ['ខាងក្រោយ', 'Back'] };

export default function Cards() {
  const { L } = useI18n();
  const { can } = useAuth();
  const designs = useFetch('/card-designs');
  const [tab, setTab] = useState('print');
  const tabs = [{ key: 'print', label: L('បោះពុម្ពប័ណ្ណ', 'Print cards'), icon: Printer }, ...(can('cards.manage') ? [{ key: 'designs', label: L('គំរូប័ណ្ណ', 'Card designs'), icon: Palette }] : [])];
  return (
    <>
      <PageHeader title={L('ប័ណ្ណសម្គាល់ខ្លួន', 'ID cards')} icon={IdCard} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {designs.loading && !designs.data ? <Loading /> : designs.error ? <ErrorState error={designs.error} onRetry={designs.reload} />
        : tab === 'print' ? <PrintTab designs={designs.data} reloadDesigns={designs.reload} goDesigns={can('cards.manage') ? () => setTab('designs') : null} />
          : <DesignsTab designs={designs.data} reload={designs.reload} />}
    </>
  );
}

/* ------------------------------------------------------------------ print ------------------------------------------------------------------ */

function PrintTab({ designs, reloadDesigns, goDesigns }) {
  const { L, nm } = useI18n();
  const fb = useFeedback();
  const departments = useOptions('/departments/options');
  const [designId, setDesignId] = useState(designs[0]?.id ?? '');
  const [departmentId, setDepartmentId] = useState('');
  const design = designs.find((d) => d.id === Number(designId));
  const members = useFetch(design && departmentId ? `/card-designs/${design.id}/members` : null, { department_id: departmentId });
  const [rows, setRows] = useState(/** @type {Record<string, any>} */ ({}));      // key → { checked, card_no, sport, role }
  const [texts, setTexts] = useState({ issue_line1: '', issue_line2: '', validity_text: '' });
  const [show, setShow] = useState('all');
  const [find, setFind] = useState('');
  const [flip, setFlip] = useState(false);
  const [marks, setMarks] = useState(true);
  const [startNo, setStartNo] = useState('');
  const [focusKey, setFocusKey] = useState(null);
  const [busy, setBusy] = useState(null);

  // The wording of the last print run is the starting point for the next.
  useEffect(() => { if (design) setTexts({ issue_line1: design.issue_line1 || '', issue_line2: design.issue_line2 || '', validity_text: design.validity_text || '' }); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [design?.id]);
  useEffect(() => {
    if (!members.data) return;
    setRows((prev) => Object.fromEntries(members.data.members.map((m) => [keyOf(m), { checked: prev[keyOf(m)]?.checked || false, card_no: m.card_no, sport: m.sport, role: m.role }])));
    setStartNo(String((members.data.last_number || 0) + 1));
  }, [members.data]);
  useEffect(() => { setRows({}); setFocusKey(null); }, [designId, departmentId]);

  if (!designs.length) {
    return <EmptyState title={L('មិនទាន់មានគំរូប័ណ្ណ', 'No card design yet')} icon={Palette}
      action={goDesigns && <button className="nstc-btn nstc-btn--primary" onClick={goDesigns}><Plus />{L('បង្កើតគំរូប័ណ្ណ', 'Create a card design')}</button>}>
      {L('ផ្ទុកឡើងរូបផ្ទៃប័ណ្ណ (ខាងមុខ និងខាងក្រោយ) ជាមុនសិន ទើបអាចបោះពុម្ពប័ណ្ណបាន។', 'Upload the card artwork (front and back) first; then cards can be printed.')}
    </EmptyState>;
  }

  const needle = find.trim().toLowerCase();
  const needing = (members.data?.members || []).filter((m) => m.needs_card);
  const list = (members.data?.members || []).filter((m) => (show === 'all' || (show === 'needs' ? m.needs_card : m.kind === show))
    && (!needle || m.full_name_km.toLowerCase().includes(needle) || (m.full_name_en || '').toLowerCase().includes(needle)));
  const chosen = (members.data?.members || []).filter((m) => rows[keyOf(m)]?.checked);
  const setRow = (m, patch) => setRows((r) => ({ ...r, [keyOf(m)]: { ...r[keyOf(m)], ...patch } }));
  const allChecked = list.length > 0 && list.every((m) => rows[keyOf(m)]?.checked);
  const tickNeeding = () => setRows((r) => ({ ...r, ...Object.fromEntries((members.data?.members || []).map((m) => [keyOf(m), { ...r[keyOf(m)], checked: Boolean(m.needs_card) }])) }));
  const toggleAll = () => setRows((r) => ({ ...r, ...Object.fromEntries(list.map((m) => [keyOf(m), { ...r[keyOf(m)], checked: !allChecked }])) }));
  const fillNumbers = () => {
    let n = Number(startNo);
    if (!Number.isInteger(n) || n < 1) { fb.error({ message: L('បញ្ចូលលេខចាប់ផ្ដើមជាលេខគត់', 'Enter a whole number to start from') }); return; }
    const used = new Set(Object.values(rows).map((r) => r.card_no).filter(Boolean));
    const next = { ...rows }; let count = 0;
    for (const m of chosen) {
      if (next[keyOf(m)].card_no) continue;
      while (used.has(String(n))) n += 1;
      next[keyOf(m)] = { ...next[keyOf(m)], card_no: String(n) }; used.add(String(n)); n += 1; count += 1;
    }
    setRows(next);
    if (count) setStartNo(String(n)); else fb.success(L('សមាជិកដែលបានជ្រើសមានលេខរួចហើយ', 'The chosen members already have numbers'));
  };
  const print = async (side) => {
    setBusy(side);
    try {
      await openPdf(`/card-designs/${design.id}/print`, null, { body: { side, flip, marks, ...texts,
        items: chosen.map((m) => ({ kind: m.kind, id: m.id, card_no: rows[keyOf(m)].card_no || '', sport: rows[keyOf(m)].sport || '', role: rows[keyOf(m)].role || '' })) } });
      if (side === 'front') members.reload();
      reloadDesigns();
    } catch (err) { fb.error(err, L('មិនអាចបង្កើតប័ណ្ណបានទេ', 'The cards could not be produced')); } finally { setBusy(null); }
  };

  const focus = (members.data?.members || []).find((m) => keyOf(m) === focusKey) || chosen[0] || list[0];
  const preview = focus ? { card_no: rows[keyOf(focus)]?.card_no, sport: rows[keyOf(focus)]?.sport, role: rows[keyOf(focus)]?.role, name_km: focus.full_name_km,
    name_latin: focus.full_name_en && focus.full_name_en !== focus.full_name_km ? focus.full_name_en.toUpperCase() : '', dob: khDate(focus.date_of_birth) } : SAMPLE_CARD;
  const sheets = Math.ceil(chosen.length / design.per_sheet);
  const noPhoto = chosen.filter((m) => !m.has_photo).length;

  return (
    <div className="cards-print">
      <div className="cards-print__main">
        <Panel title={L('១. គំរូប័ណ្ណ និងអង្គភាព', '1. Design and organization')} icon={IdCard}>
          <div className="form-grid">
            <div className="nstc-field"><label htmlFor="c-design">{L('គំរូប័ណ្ណ', 'Card design')}</label>
              <select id="c-design" className="nstc-select" value={designId} onChange={(e) => setDesignId(e.target.value)}>
                {designs.map((d) => <option key={d.id} value={d.id}>{d.name}{d.team ? ` · ${L(...TEAM[d.team])}` : ''}</option>)}
              </select></div>
            <div className="nstc-field"><label htmlFor="c-dept">{L('អង្គភាព', 'Organization')}</label>
              <select id="c-dept" className="nstc-select" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">{L('ជ្រើសអង្គភាព', 'Choose an organization')}</option>{departments.map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}
              </select></div>
          </div>
        </Panel>

        <Panel title={L('២. កាលបរិច្ឆេទលើប័ណ្ណ', '2. Dates on the card')} icon={Info} className="mt">
          <div className="form-grid">
            <div className="nstc-field"><label htmlFor="c-l1">{L('ខាងមុខ៖ កាលបរិច្ឆេទចន្ទគតិ', 'Front: lunar date line')}</label>
              <input id="c-l1" className="nstc-input" maxLength={200} value={texts.issue_line1} placeholder="ថ្ងៃពុធ ១៤កើត ខែចេត្រ ឆ្នាំម្សាញ់ សប្តស័ក ព.ស.២៥៦៩" onChange={(e) => setTexts({ ...texts, issue_line1: e.target.value })} /></div>
            <div className="nstc-field"><label htmlFor="c-l2">{L('ខាងមុខ៖ ទីកន្លែង និងកាលបរិច្ឆេទ', 'Front: place and date line')}</label>
              <input id="c-l2" className="nstc-input" maxLength={200} value={texts.issue_line2} placeholder="រាជធានីភ្នំពេញ ថ្ងៃទី១ ខែមេសា ឆ្នាំ២០២៦" onChange={(e) => setTexts({ ...texts, issue_line2: e.target.value })} /></div>
            <div className="nstc-field"><label htmlFor="c-val">{L('ខាងក្រោយ៖ សុពលភាព', 'Back: validity line')}</label>
              <input id="c-val" className="nstc-input" maxLength={200} value={texts.validity_text} placeholder="សុពលភាព៖ ថ្ងៃទី៣១ ខែធ្នូ ឆ្នាំ២០២៦" onChange={(e) => setTexts({ ...texts, validity_text: e.target.value })} /></div>
          </div>
        </Panel>

        <Panel title={L('៣. សមាជិក', '3. Members')} icon={ListOrdered} className="mt" bodyClass=""
          actions={<span className="cards-missing" title={departmentId
            ? L('បញ្ជីអ្នកដែលនៅត្រូវការប័ណ្ណនៃគំរូនេះ ក្នុងអង្គភាពនេះ', 'List of the people of this organization who still need a card of this design')
            : L('បញ្ជីអ្នកដែលនៅត្រូវការប័ណ្ណនៃគំរូនេះ គ្រប់អង្គភាព', 'List of the people of every organization who still need a card of this design')}>
            <span className="cards-missing__label">{L('បញ្ជីប័ណ្ណត្រូវបោះពុម្ព', 'Cards still to print')}</span>
            <ExportButtons url={`/card-designs/${design.id}/missing`} params={{ department_id: departmentId || undefined }} /></span>}>
          {!departmentId ? <EmptyState title={L('ជ្រើសអង្គភាពដើម្បីបង្ហាញសមាជិក', 'Choose an organization to list its members')} />
            : members.error ? <ErrorState error={members.error} onRetry={members.reload} /> : !members.data ? <Loading />
              : !members.data.members.length ? <EmptyState title={L('អង្គភាពនេះមិនទាន់មានកីឡាករ ឬគ្រូបង្វឹកទេ', 'This organization has no athletes, coaches, inspectors or managers yet')} /> : (
                <>
                  <div className="cards-toolbar">
                    <div className="seg" role="group" aria-label={L('បង្ហាញ', 'Show')}>
                      {[['all', 'ទាំងអស់', 'All'], ['athlete', 'កីឡាករ', 'Athletes'], ['coach', 'គ្រូបង្វឹក', 'Coaches'], ['official', 'អ្នកត្រួតពិនិត្យ និងអ្នកគ្រប់គ្រង', 'Inspectors & managers'],
                        ['needs', `ត្រូវការប័ណ្ណ (${needing.length})`, `Needs a card (${needing.length})`]].map(([k, km, en]) => (
                        <button key={k} type="button" className={show === k ? 'is-on' : ''} aria-pressed={show === k} onClick={() => setShow(k)}>{L(km, en)}</button>))}
                    </div>
                    {needing.length > 0 && <button type="button" className="nstc-btn" onClick={tickNeeding}
                      title={L('ជ្រើសតែអ្នកដែលនៅត្រូវការប័ណ្ណ', 'Ticks only the members who still need a card')}><IdCard />{L('ជ្រើសអ្នកត្រូវការប័ណ្ណ', 'Tick those needing a card')}</button>}
                    <input className="nstc-input cards-toolbar__find" type="search" maxLength={80} value={find} onChange={(e) => setFind(e.target.value)}
                      placeholder={L('ស្វែងរកឈ្មោះ', 'Find a name')} aria-label={L('ស្វែងរកឈ្មោះ', 'Find a name')} />
                    <span style={{ flex: 1 }} />
                    <label className="cards-toolbar__no">{L('ដាក់លេខចាប់ពី', 'Number from')}
                      <input className="nstc-input" inputMode="numeric" maxLength={9} value={startNo} onChange={(e) => setStartNo(e.target.value.replace(/\D/g, ''))} /></label>
                    <button type="button" className="nstc-btn" onClick={fillNumbers} disabled={!chosen.length}
                      title={L('ដាក់លេខបន្តបន្ទាប់ឱ្យសមាជិកដែលបានជ្រើស ហើយមិនទាន់មានលេខ', 'Gives the next numbers to the ticked members that have none')}><ListOrdered />{L('ដាក់លេខ', 'Fill numbers')}</button>
                  </div>
                  <div className="nstc-tablewrap">
                    <table className="nstc-table cards-table">
                      <thead><tr>
                        <th><input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label={L('ជ្រើសទាំងអស់', 'Select all')} /></th>
                        <th>{L('សមាជិក', 'Member')}</th><th>{L('លេខប័ណ្ណ', 'Card no.')}</th><th>{L('ប្រភេទកីឡា', 'Sport')}</th><th>{L('តួនាទី', 'Role')}</th><th>{L('បានបោះពុម្ព', 'Printed')}</th>
                      </tr></thead>
                      <tbody>
                        {!list.length && <tr><td colSpan={6} className="nstc-field__hint">{L('រកមិនឃើញសមាជិក', 'No member matches')}</td></tr>}
                        {list.map((m) => {
                          const r = rows[keyOf(m)] || {}; const label = m.full_name_km;
                          return (
                            <tr key={keyOf(m)} className={focus && keyOf(focus) === keyOf(m) ? 'is-focus' : ''} onFocus={() => setFocusKey(keyOf(m))} onMouseEnter={() => setFocusKey(keyOf(m))}>
                              <td><input type="checkbox" checked={Boolean(r.checked)} onChange={() => setRow(m, { checked: !r.checked })} aria-label={L(`ជ្រើស ${label}`, `Select ${label}`)} /></td>
                              <td>
                                <strong>{m.full_name_km}</strong>{m.needs_card && <span className="cards-needs">{L(...NEEDS[m.needs_card])}</span>}
                                <div className="nstc-field__hint">{m.full_name_en} · {fmtDate(m.date_of_birth)} · {m.kind === 'official' ? m.role : L(...PERSON_ROLE[m.kind])}
                                  {!m.has_photo && <span className="cards-nophoto"><ImageOff size={12} />{L('គ្មានរូបថត', 'no photo')}</span>}</div>
                              </td>
                              <td><input className="nstc-input cards-table__no" inputMode="numeric" maxLength={12} value={r.card_no ?? ''} aria-label={L(`លេខប័ណ្ណ ${label}`, `Card number of ${label}`)} onChange={(e) => setRow(m, { card_no: e.target.value })} /></td>
                              <td><input className="nstc-input" maxLength={80} value={r.sport ?? ''} aria-label={L(`ប្រភេទកីឡា ${label}`, `Sport of ${label}`)} onChange={(e) => setRow(m, { sport: e.target.value })} /></td>
                              <td><input className="nstc-input" maxLength={60} value={r.role ?? ''} aria-label={L(`តួនាទី ${label}`, `Role of ${label}`)} onChange={(e) => setRow(m, { role: e.target.value })} /></td>
                              <td>{m.print_count ? <span title={fmtDate(m.printed_at)}>{m.print_count}×</span> : <span className="nstc-field__hint">—</span>}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
        </Panel>
      </div>

      <aside className="cards-print__side">
        <Panel title={L('មើលជាមុន', 'Preview')} icon={ScanSearch}>
          <div className="cards-preview">
            <CardCanvas design={design} side="front" values={preview} texts={texts}
              photoUrl={focus?.has_photo ? api.photo(`/${{ athlete: 'athletes', coach: 'coaches', official: 'officials' }[focus.kind]}/${focus.id}/photo`, 'view') : null} />
            <CardCanvas design={design} side="back" values={preview} texts={texts} />
          </div>
          <p className="nstc-field__hint">{design.card_width_mm} × {design.card_height_mm} mm · {L(`${design.per_sheet} ប័ណ្ណក្នុងមួយសន្លឹក A4`, `${design.per_sheet} cards per A4 sheet`)}</p>
        </Panel>
        <Panel title={L('៤. បោះពុម្ព', '4. Print')} icon={Printer} className="mt">
          <div className="cards-options">
            <label className="nstc-check"><input type="checkbox" checked={flip} onChange={() => setFlip(!flip)} /><FlipHorizontal2 size={16} aria-hidden="true" />{L('ត្រឡប់ផ្ដេក (ឆ្លុះកញ្ចក់)', 'Flip horizontally (mirror)')}</label>
            <span className="nstc-field__hint">{L('សម្រាប់បោះពុម្ពលើសន្លឹក PVC ដែលត្រូវបោះពុម្ពបញ្ច្រាស។', 'For PVC sheets that are printed in reverse.')}</span>
            <label className="nstc-check"><input type="checkbox" checked={marks} onChange={() => setMarks(!marks)} /><Scissors size={16} aria-hidden="true" />{L('សញ្ញាសម្រាប់កាត់', 'Cutting marks')}</label>
          </div>
          <p className="cards-count" aria-live="polite">{chosen.length
            ? L(`បានជ្រើស ${chosen.length} ប័ណ្ណ → ${sheets} សន្លឹក A4`, `${chosen.length} card${chosen.length === 1 ? '' : 's'} chosen → ${sheets} A4 sheet${sheets === 1 ? '' : 's'}`)
            : L('សូមជ្រើសសមាជិកជាមុនសិន', 'Tick the members to print')}</p>
          {noPhoto > 0 && <p className="nstc-field__hint cards-warn"><ImageOff size={13} />{L(`${noPhoto} នាក់គ្មានរូបថត៖ ប្រអប់រូបថតនឹងនៅទទេ។`, `${noPhoto} without a photo: their photo frame stays empty.`)}</p>}
          <div className="cards-actions">
            <button type="button" className="nstc-btn nstc-btn--primary" disabled={!chosen.length || !design.has_front || busy === 'front'} aria-busy={busy === 'front'} onClick={() => print('front')}>
              {busy === 'front' ? <Spinner /> : <Printer />}{L('បើកខាងមុខ (PDF)', 'Open front (PDF)')}</button>
            <button type="button" className="nstc-btn nstc-btn--primary" disabled={!chosen.length || !design.has_back || busy === 'back'} aria-busy={busy === 'back'} onClick={() => print('back')}>
              {busy === 'back' ? <Spinner /> : <Printer />}{L('បើកខាងក្រោយ (PDF)', 'Open back (PDF)')}</button>
          </div>
          <p className="nstc-field__hint">{L('ខាងមុខនីមួយៗមានកូដ QR ផ្ទាល់ខ្លួននៅជ្រុងខាងក្រោមខាងឆ្វេង សម្រាប់ស្កេនចូល (ហ្វឹកហាត់ អាហារដ្ឋាន អន្តេវាសិកដ្ឋាន)។ ខាងក្រោយដូចគ្នាសម្រាប់គ្រប់គ្នា។',
            'Each front carries the person’s own QR code in the bottom-left corner for check-in (training, cafeteria, dormitory). The back is the same for everyone.')}</p>
          {(!design.has_front || !design.has_back) && <p className="nstc-field__hint cards-warn">{L('គំរូនេះមិនទាន់មានរូបផ្ទៃប័ណ្ណគ្រប់ទាំងសងខាងទេ។', 'This design is missing the artwork of a side.')}</p>}
          <p className="nstc-field__hint">{L('ពេលបោះពុម្ព សូមជ្រើសក្រដាស A4 និងទំហំ 100% (Actual size) កុំប្រើ «Fit to page»។', 'When printing, choose A4 paper at 100 % (Actual size), not “Fit to page”.')}</p>
        </Panel>
      </aside>
    </div>
  );
}

/* ----------------------------------------------------------------- designs ----------------------------------------------------------------- */

function DesignsTab({ designs, reload }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(null);
  const files = useRef({});

  const current = designs.find((d) => d.id === editing);
  if (current) return <DesignEditor design={current} onClose={() => setEditing(null)} onSaved={reload} />;

  const replace = async (d, side, file) => {
    if (!file) return;
    const form = new FormData(); form.append('file', file);
    setBusy(`${d.id}-${side}`);
    try { await api.upload(`/card-designs/${d.id}/artwork/${side}`, form, 'PUT'); fb.success(L('បានផ្ទុកឡើងរូបផ្ទៃប័ណ្ណ', 'Artwork uploaded'), `${d.name} · ${L(...SIDE[side])}`); reload(); }
    catch (err) { fb.error(err); } finally { setBusy(null); }
  };
  const remove = async (d) => {
    const ok = await fb.confirm({ title: L('ដកគំរូប័ណ្ណនេះចេញ?', 'Remove this card design?'),
      body: L(`«${d.name}» នឹងមិនអាចប្រើសម្រាប់បោះពុម្ពបានទៀតទេ។ លេខប័ណ្ណដែលបានចេញនៅតែរក្សាទុកក្នុងប្រព័ន្ធ។`, `“${d.name}” can no longer be used for printing. The card numbers issued with it stay on record.`),
      confirmLabel: L('ដកចេញ', 'Remove') });
    if (!ok) return;
    try { await api.del(`/card-designs/${d.id}`); fb.success(L('បានដកចេញ', 'Design removed')); reload(); } catch (err) { fb.error(err); }
  };
  const test = async (d, side) => { try { await openPdf(`/card-designs/${d.id}/test`, null, { body: { side } }); } catch (err) { fb.error(err); } };

  return (
    <>
      <div className="callout">
        <Info aria-hidden="true" />
        <div>
          <strong>{L('របៀបរៀបចំរូបផ្ទៃប័ណ្ណ', 'Preparing the artwork')}</strong>
          <p>{L('ក្នុង Photoshop សូមលាក់ស្រទាប់ដែលប្រែប្រួលតាមបុគ្គល (លេខ រូបថត ប្រភេទកីឡា តួនាទី ឈ្មោះ ថ្ងៃកំណើត បន្ទាត់កាលបរិច្ឆេទ និងសុពលភាព) រួចកាត់យកតែប័ណ្ណមួយ ហើយ Export ជា PNG ឬ JPEG សម្រាប់ខាងមុខ និងខាងក្រោយ។ ស្លាកដូចជា «ប្រភេទកីឡា :» ហត្ថលេខា និងឈ្មោះប្រធាន រក្សាទុកក្នុងរូបដដែល។',
            'In Photoshop, hide the layers that change per person (number, photo, sport, role, names, date of birth, the date lines and the validity), crop to a single card, and export the front and the back as PNG or JPEG. Labels such as “ប្រភេទកីឡា :”, the signature and the director’s name stay in the picture.')}</p>
        </div>
      </div>
      <div className="row-actions" style={{ marginBottom: 16 }}>
        <button className="nstc-btn nstc-btn--primary" onClick={() => setCreating(true)}><Plus />{L('គំរូប័ណ្ណថ្មី', 'New card design')}</button>
      </div>
      {!designs.length ? <EmptyState title={L('មិនទាន់មានគំរូប័ណ្ណ', 'No card design yet')} icon={Palette} /> : (
        <div className="design-grid">
          {designs.map((d) => (
            <Panel key={d.id} title={d.name} icon={IdCard} actions={d.team && <Pill kind="info">{L(...TEAM[d.team])}</Pill>}>
              <div className="design-card__sides">
                {['front', 'back'].map((side) => (
                  <div key={side} className="design-card__side">
                    <CardCanvas design={d} side={side} texts={{ issue_line1: d.issue_line1, issue_line2: d.issue_line2, validity_text: d.validity_text }} />
                    <div className="design-card__label">{L(...SIDE[side])}</div>
                    <input ref={(el) => { files.current[`${d.id}-${side}`] = el; }} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1}
                      onChange={(e) => { replace(d, side, e.target.files?.[0]); e.target.value = ''; }} />
                    <div className="row-actions">
                      <button type="button" className="nstc-btn nstc-btn--sm" disabled={busy === `${d.id}-${side}`} aria-busy={busy === `${d.id}-${side}`} onClick={() => files.current[`${d.id}-${side}`]?.click()}>
                        {busy === `${d.id}-${side}` ? <Spinner /> : <Upload />}{(side === 'front' ? d.has_front : d.has_back) ? L('ប្ដូររូប', 'Replace') : L('ផ្ទុកឡើង', 'Upload')}</button>
                      <button type="button" className="nstc-btn nstc-btn--sm" disabled={!(side === 'front' ? d.has_front : d.has_back)} onClick={() => test(d, side)}><ScanSearch />{L('សន្លឹកសាកល្បង', 'Test sheet')}</button>
                    </div>
                  </div>
                ))}
              </div>
              <p className="nstc-field__hint">{d.card_width_mm} × {d.card_height_mm} mm · {L(`${d.per_sheet} ប័ណ្ណក្នុងមួយសន្លឹក A4`, `${d.per_sheet} cards per A4 sheet`)}{!d.fits_a4 && ` · ${L('ធំជាង A4', 'larger than A4')}`}</p>
              <div className="row-actions">
                <button type="button" className="nstc-btn nstc-btn--primary" onClick={() => setEditing(d.id)}><Move />{L('កែទីតាំង និងការកំណត់', 'Edit layout and settings')}</button>
                <button type="button" className="nstc-btn nstc-btn--ghost" onClick={() => remove(d)} aria-label={L(`ដកចេញ ${d.name}`, `Remove ${d.name}`)}><Trash2 /></button>
              </div>
            </Panel>
          ))}
        </div>
      )}
      {creating && <NewDesign onClose={() => setCreating(false)} onCreated={(d) => { setCreating(false); reload(); setEditing(d.id); }} />}
    </>
  );
}

function NewDesign({ onClose, onCreated }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const [v, setV] = useState({ name: '', team: '', card_width_mm: '92', card_height_mm: '137' });
  const [front, setFront] = useState(null); const [back, setBack] = useState(null);
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({})); const [formError, setFormError] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };
  const submit = async (ev) => {
    ev.preventDefault();
    if (!v.name.trim()) { setErrors({ name: L('ត្រូវបំពេញ', 'Required') }); document.getElementById('nd-name')?.focus(); return; }
    const form = new FormData();
    for (const [k, val] of Object.entries(v)) form.append(k, val);
    if (front) form.append('front', front); if (back) form.append('back', back);
    setBusy(true); setFormError(null);
    try { const d = await api.upload('/card-designs', form); fb.success(L('បានបង្កើតគំរូប័ណ្ណ', 'Card design created'), d.name); onCreated(d); }
    catch (err) { setErrors(err.fields || {}); setFormError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={L('គំរូប័ណ្ណថ្មី', 'New card design')} onClose={onClose}
      footer={<><button type="button" className="nstc-btn" onClick={onClose}>{L('បោះបង់', 'Cancel')}</button>
        <button type="submit" form="nd-form" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('បង្កើត', 'Create')}</button></>}>
      <form id="nd-form" onSubmit={submit} noValidate className="form-stack">
        {formError && <div className="form-error" role="alert">{formError}</div>}
        <div className="nstc-field"><label htmlFor="nd-name"><span className="nstc-field__req">* </span>{L('ឈ្មោះគំរូ', 'Design name')}</label>
          <input id="nd-name" className="nstc-input" maxLength={120} value={v.name} onChange={set('name')} placeholder={L('ឧ. ក្រុមកីឡាជម្រើសជាតិ ២០២៦', 'e.g. National team 2026')} aria-invalid={errors.name ? 'true' : undefined} />
          {errors.name && <span className="nstc-field__error">{errors.name}</span>}</div>
        <div className="nstc-field"><label htmlFor="nd-team">{L('ក្រុម', 'Team')}</label>
          <select id="nd-team" className="nstc-select" value={v.team} onChange={set('team')}><option value="">—</option>{Object.entries(TEAM).map(([k, t]) => <option key={k} value={k}>{L(...t)}</option>)}</select></div>
        <div className="form-grid">
          <div className="nstc-field"><label htmlFor="nd-w">{L('ទទឹងប័ណ្ណ (mm)', 'Card width (mm)')}</label>
            <input id="nd-w" className="nstc-input" type="number" min="40" max="200" step="0.1" value={v.card_width_mm} onChange={set('card_width_mm')} />{errors.card_width_mm && <span className="nstc-field__error">{errors.card_width_mm}</span>}</div>
          <div className="nstc-field"><label htmlFor="nd-h">{L('កម្ពស់ប័ណ្ណ (mm)', 'Card height (mm)')}</label>
            <input id="nd-h" className="nstc-input" type="number" min="40" max="287" step="0.1" value={v.card_height_mm} onChange={set('card_height_mm')} />{errors.card_height_mm && <span className="nstc-field__error">{errors.card_height_mm}</span>}</div>
        </div>
        <div className="nstc-field"><label htmlFor="nd-front">{L('រូបផ្ទៃខាងមុខ (PNG/JPEG)', 'Front artwork (PNG / JPEG)')}</label>
          <input id="nd-front" className="nstc-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFront(e.target.files?.[0] || null)} /></div>
        <div className="nstc-field"><label htmlFor="nd-back">{L('រូបផ្ទៃខាងក្រោយ (PNG/JPEG)', 'Back artwork (PNG / JPEG)')}</label>
          <input id="nd-back" className="nstc-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setBack(e.target.files?.[0] || null)} />
          <span className="nstc-field__hint">{L('រូបមួយសម្រាប់ប័ណ្ណមួយ (មិនមែនសន្លឹក A4 ទាំងមូលទេ) រហូតដល់ 60MB។ អាចផ្ទុកឡើងពេលក្រោយក៏បាន។', 'One picture of a single card (not the whole A4 sheet), up to 60 MB. It can also be uploaded later.')}</span></div>
      </form>
    </Modal>
  );
}

/** Drag each detail to its place on the artwork; set its size, typeface and colour; try a test sheet; save. */
function DesignEditor({ design, onClose, onSaved }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const defaults = useFetch('/card-designs/defaults');
  const [side, setSide] = useState('front');
  const [layout, setLayout] = useState(design.layout);
  const [meta, setMeta] = useState({ name: design.name, team: design.team || '', card_width_mm: String(design.card_width_mm), card_height_mm: String(design.card_height_mm) });
  const [selected, setSelected] = useState('sport');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const dirty = useMemo(() => JSON.stringify(layout) !== JSON.stringify(design.layout) || meta.name !== design.name || meta.team !== (design.team || '')
    || Number(meta.card_width_mm) !== design.card_width_mm || Number(meta.card_height_mm) !== design.card_height_mm, [layout, meta, design]);
  useEffect(() => { setSelected(side === 'front' ? 'sport' : 'validity'); }, [side]);

  const change = (key, patch) => setLayout((l) => ({ ...l, [side]: { ...l[side], [key]: { ...l[side][key], ...patch } } }));
  const f = layout[side][selected] || {};
  const pct = (v) => Math.round((v ?? 0) * 1000) / 10;
  const setPct = (k) => (e) => change(selected, { [k]: Math.min(1, Math.max(0, Number(e.target.value) / 100)) });
  const live = { ...design, card_width_mm: Number(meta.card_width_mm) || design.card_width_mm, card_height_mm: Number(meta.card_height_mm) || design.card_height_mm };

  const save = async () => {
    if (!meta.name.trim()) { setErrors({ name: L('ត្រូវបំពេញ', 'Required') }); return; }
    setBusy(true); setErrors({});
    try {
      await api.patch(`/card-designs/${design.id}`, { name: meta.name.trim(), team: meta.team || null, card_width_mm: Number(meta.card_width_mm), card_height_mm: Number(meta.card_height_mm), layout });
      fb.success(L('បានរក្សាទុកគំរូប័ណ្ណ', 'Card design saved')); onSaved();
    } catch (err) { setErrors(err.fields || {}); fb.error(err); } finally { setBusy(false); }
  };
  const test = async () => { try { await openPdf(`/card-designs/${design.id}/test`, null, { body: { side, layout } }); } catch (err) { fb.error(err); } };
  const reset = () => { if (defaults.data) setLayout((l) => ({ ...l, [side]: defaults.data.layout[side] })); };
  const close = async () => {
    if (dirty && !(await fb.confirm({ title: L('បោះបង់ការកែប្រែ?', 'Discard your changes?'), body: L('ការកែប្រែដែលមិនទាន់រក្សាទុកនឹងបាត់។', 'Changes that were not saved will be lost.'), confirmLabel: L('បោះបង់', 'Discard') }))) return;
    onClose();
  };

  return (
    <Panel title={L(`កែគំរូប័ណ្ណ៖ ${design.name}`, `Edit card design: ${design.name}`)} icon={Move}
      actions={<button type="button" className="nstc-btn" onClick={close}><ArrowLeft />{L('ត្រឡប់', 'Back')}</button>}>
      <div className="editor">
        <div className="editor__stage">
          <div className="seg" role="group" aria-label={L('ផ្នែកនៃប័ណ្ណ', 'Side of the card')}>
            {Object.entries(SIDE).map(([k, v]) => <button key={k} type="button" className={side === k ? 'is-on' : ''} aria-pressed={side === k} onClick={() => setSide(k)}>{L(...v)}</button>)}
          </div>
          <CardCanvas design={live} side={side} layout={layout} selected={selected} onSelect={setSelected} onChange={change}
            texts={{ issue_line1: design.issue_line1, issue_line2: design.issue_line2, validity_text: design.validity_text }} />
          <p className="nstc-field__hint">{L('អូសព័ត៌មាននីមួយៗទៅកន្លែងរបស់វា ឬចុចលើវា រួចប្រើគ្រាប់ចុចព្រួញ (Shift = លឿន)។', 'Drag each detail to its place, or click it and use the arrow keys (Shift = bigger steps).')}</p>
        </div>

        <div className="editor__panel">
          <fieldset className="editor__group">
            <legend>{L('ព័ត៌មានលើប័ណ្ណ', 'Details on the card')}</legend>
            <div className="editor__fields">
              {Object.keys(layout[side]).map((k) => (
                <button key={k} type="button" className={`editor__field ${selected === k ? 'is-on' : ''} ${layout[side][k].show ? '' : 'is-hidden'}`} aria-pressed={selected === k} onClick={() => setSelected(k)}>{L(...CARD_FIELD[k])}</button>
              ))}
            </div>
          </fieldset>

          <fieldset className="editor__group">
            <legend>{L(...(CARD_FIELD[selected] || ['', '']))}</legend>
            <label className="nstc-check"><input type="checkbox" checked={Boolean(f.show)} onChange={() => change(selected, { show: !f.show })} />{L('បង្ហាញលើប័ណ្ណ', 'Print on the card')}</label>
            <div className="form-grid editor__props">
              <div className="nstc-field"><label htmlFor="e-x">{L('ពីឆ្វេង (%)', 'From left (%)')}</label><input id="e-x" className="nstc-input" type="number" min="0" max="100" step="0.1" value={pct(f.x)} onChange={setPct('x')} /></div>
              <div className="nstc-field"><label htmlFor="e-y">{L('ពីលើ (%)', 'From top (%)')}</label><input id="e-y" className="nstc-input" type="number" min="0" max="100" step="0.1" value={pct(f.y)} onChange={setPct('y')} /></div>
              {selected === 'qr' ? <>
                <div className="nstc-field"><label htmlFor="e-w">{L('ទំហំ (% នៃទទឹងប័ណ្ណ)', 'Size (% of the card width)')}</label>
                  <input id="e-w" className="nstc-input" type="number" min="10" max="100" step="0.1" value={pct(f.w)} onChange={(e) => change('qr', { w: Math.min(1, Math.max(0.1, Number(e.target.value) / 100)) })} />
                  <span className="nstc-field__hint">{L(`≈ ${Math.round((f.w || 0) * live.card_width_mm)} mm។ កុំឱ្យតូចជាង 15 mm ដើម្បីងាយស្កេន។`, `≈ ${Math.round((f.w || 0) * live.card_width_mm)} mm. Keep it at least 15 mm so it scans easily.`)}</span></div>
              </> : selected === 'photo' ? <>
                <div className="nstc-field"><label htmlFor="e-w">{L('ទទឹង (%)', 'Width (%)')}</label><input id="e-w" className="nstc-input" type="number" min="1" max="100" step="0.1" value={pct(f.w)} onChange={setPct('w')} /></div>
                <div className="nstc-field"><label htmlFor="e-h">{L('កម្ពស់ (%)', 'Height (%)')}</label><input id="e-h" className="nstc-input" type="number" min="1" max="100" step="0.1" value={pct(f.h)} onChange={setPct('h')} /></div>
              </> : <>
                <div className="nstc-field"><label htmlFor="e-size">{L('ទំហំអក្សរ (pt)', 'Text size (pt)')}</label>
                  <input id="e-size" className="nstc-input" type="number" min="3" max="60" step="0.1" value={f.size ?? ''} onChange={(e) => change(selected, { size: Math.min(60, Math.max(3, Number(e.target.value) || 3)) })} /></div>
                <div className="nstc-field"><label htmlFor="e-color">{L('ពណ៌', 'Colour')}</label>
                  <input id="e-color" className="nstc-input editor__color" type="color" value={f.color || '#000000'} onChange={(e) => change(selected, { color: e.target.value })} /></div>
                <div className="nstc-field"><label htmlFor="e-font">{L('ពុម្ពអក្សរ', 'Typeface')}</label>
                  <select id="e-font" className="nstc-select" value={f.font} onChange={(e) => change(selected, { font: e.target.value })}>{Object.entries(CARD_FONT).map(([k, v]) => <option key={k} value={k}>{L(...v)}</option>)}</select></div>
                <div className="nstc-field"><label htmlFor="e-align">{L('តម្រឹម', 'Alignment')}</label>
                  <select id="e-align" className="nstc-select" value={f.align} onChange={(e) => change(selected, { align: e.target.value })}>
                    <option value="left">{L('ចាប់ពីចំណុចនេះទៅស្ដាំ', 'Starts at this point')}</option><option value="center">{L('កណ្ដាលចំណុចនេះ', 'Centred on this point')}</option><option value="right">{L('បញ្ចប់ត្រឹមចំណុចនេះ', 'Ends at this point')}</option>
                  </select></div>
              </>}
            </div>
            {selected !== 'photo' && selected !== 'qr' && <label className="nstc-check"><input type="checkbox" checked={Boolean(f.bold)} onChange={() => change(selected, { bold: !f.bold })} />{L('អក្សរដិត', 'Bold')}</label>}
            {selected === 'number' && (
              <div className="nstc-field"><label htmlFor="e-prefix">{L('អក្សរនៅពីមុខលេខ', 'Text before the number')}</label>
                <input id="e-prefix" className="nstc-input" maxLength={30} value={f.prefix ?? ''} onChange={(e) => change(selected, { prefix: e.target.value })} /></div>
            )}
          </fieldset>

          <fieldset className="editor__group">
            <legend>{L('ការកំណត់គំរូ', 'Design settings')}</legend>
            <div className="nstc-field"><label htmlFor="e-name">{L('ឈ្មោះគំរូ', 'Design name')}</label>
              <input id="e-name" className="nstc-input" maxLength={120} value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} aria-invalid={errors.name ? 'true' : undefined} />
              {errors.name && <span className="nstc-field__error">{errors.name}</span>}</div>
            <div className="form-grid editor__props">
              <div className="nstc-field"><label htmlFor="e-team">{L('ក្រុម', 'Team')}</label>
                <select id="e-team" className="nstc-select" value={meta.team} onChange={(e) => setMeta({ ...meta, team: e.target.value })}><option value="">—</option>{Object.entries(TEAM).map(([k, t]) => <option key={k} value={k}>{L(...t)}</option>)}</select></div>
              <div className="nstc-field"><label htmlFor="e-cw">{L('ទទឹង (mm)', 'Width (mm)')}</label>
                <input id="e-cw" className="nstc-input" type="number" min="40" max="200" step="0.1" value={meta.card_width_mm} onChange={(e) => setMeta({ ...meta, card_width_mm: e.target.value })} />
                {errors.card_width_mm && <span className="nstc-field__error">{errors.card_width_mm}</span>}</div>
              <div className="nstc-field"><label htmlFor="e-ch">{L('កម្ពស់ (mm)', 'Height (mm)')}</label>
                <input id="e-ch" className="nstc-input" type="number" min="40" max="287" step="0.1" value={meta.card_height_mm} onChange={(e) => setMeta({ ...meta, card_height_mm: e.target.value })} />
                {errors.card_height_mm && <span className="nstc-field__error">{errors.card_height_mm}</span>}</div>
            </div>
          </fieldset>

          <div className="editor__actions">
            <button type="button" className="nstc-btn" onClick={reset} disabled={!defaults.data}><RotateCcw />{L('ទីតាំងដើម', 'Reset this side')}</button>
            <button type="button" className="nstc-btn" onClick={test} disabled={!(side === 'front' ? design.has_front : design.has_back)}><ScanSearch />{L('សន្លឹកសាកល្បង', 'Test sheet')}</button>
            <button type="button" className="nstc-btn nstc-btn--primary" onClick={save} disabled={busy || !dirty} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Save')}</button>
          </div>
        </div>
      </div>
    </Panel>
  );
}
