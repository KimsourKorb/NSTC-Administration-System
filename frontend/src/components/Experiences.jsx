import { Plus, X } from 'lucide-react';
import { useI18n } from '../lib/i18n.jsx';
import { fmtDate } from '../lib/format.js';

const EMPTY = { title: '', organizer: '', location: '', start_date: '', end_date: '' };

/** Editable list of attendance experiences (courses or competitions) with an "Add Experiences" button. */
export function ExperiencesEditor({ value, onChange, kind, errors = {} }) {
  const { L } = useI18n();
  const rows = value || [];
  const set = (i, k, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const titleLabel = kind === 'course' ? L('វគ្គសិក្សា', 'Course') : L('ការប្រកួត', 'Competition');
  return (
    <div className="exp">
      {rows.length > 0 && (
        <div className="exp__head" aria-hidden="true">
          <span>{titleLabel} *</span><span>{L('រៀបចំដោយ', 'Organizer')}</span><span>{L('ទីកន្លែង', 'Location')}</span><span>{L('ពីថ្ងៃ', 'From')}</span><span>{L('ដល់ថ្ងៃ', 'To')}</span><span />
        </div>
      )}
      {rows.map((r, i) => (
        <div key={i} className="exp__row">
          <input className="nstc-input" aria-label={`${titleLabel} ${i + 1}`} value={r.title || ''} onChange={(e) => set(i, 'title', e.target.value)}
            aria-invalid={errors[`${i}.title`] ? 'true' : undefined} placeholder={titleLabel} />
          <input className="nstc-input" aria-label={L('រៀបចំដោយ', 'Organizer')} value={r.organizer || ''} onChange={(e) => set(i, 'organizer', e.target.value)} placeholder={L('រៀបចំដោយ', 'Organizer')} />
          <input className="nstc-input" aria-label={L('ទីកន្លែង', 'Location')} value={r.location || ''} onChange={(e) => set(i, 'location', e.target.value)} placeholder={L('ទីកន្លែង', 'Location')} />
          <input className="nstc-input" type="date" aria-label={L('ពីថ្ងៃ', 'From')} value={r.start_date || ''} onChange={(e) => set(i, 'start_date', e.target.value)} />
          <input className="nstc-input" type="date" aria-label={L('ដល់ថ្ងៃ', 'To')} value={r.end_date || ''} onChange={(e) => set(i, 'end_date', e.target.value)} />
          <button type="button" className="nstc-btn nstc-btn--ghost nstc-btn--icon" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={L('លុបជួរនេះ', 'Remove this entry')}><X /></button>
        </div>
      ))}
      <button type="button" className="nstc-btn nstc-btn--primary nstc-btn--sm exp__add" onClick={() => onChange([...rows, { ...EMPTY }])}><Plus />{L('បន្ថែមបទពិសោធន៍', 'Add Experiences')}</button>
    </div>
  );
}

/** Read-only table of experiences for the person page. */
export function ExperiencesTable({ rows, kind }) {
  const { L } = useI18n();
  if (!rows?.length) return <p className="nstc-field__hint" style={{ padding: '0 16px 12px' }}>{L('មិនទាន់មាន', 'None recorded')}</p>;
  return (
    <table className="nstc-table">
      <thead><tr><th>{kind === 'course' ? L('វគ្គសិក្សា', 'Course') : L('ការប្រកួត', 'Competition')}</th><th>{L('រៀបចំដោយ', 'Organizer')}</th><th>{L('ទីកន្លែង', 'Location')}</th><th>{L('កាលបរិច្ឆេទ', 'Dates')}</th></tr></thead>
      <tbody>{rows.map((r, i) => (
        <tr key={i}><td>{r.title}</td><td>{r.organizer || '—'}</td><td>{r.location || '—'}</td>
          <td>{r.start_date ? fmtDate(r.start_date) : '—'}{r.end_date ? ` – ${fmtDate(r.end_date)}` : ''}</td></tr>))}</tbody>
    </table>
  );
}
