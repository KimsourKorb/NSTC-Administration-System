import { useEffect, useMemo, useState } from 'react';
import { GraduationCap, FileSpreadsheet, Pencil, Save, X, Building2, Info } from 'lucide-react';
import { api, download } from '../lib/api.js';
import { useI18n } from '../lib/i18n.jsx';
import { useFetch, useOptions } from '../lib/hooks.js';
import { fmtNum } from '../lib/format.js';
import { PageHeader, Panel, Loading, ErrorState, Spinner, useFeedback, SearchBox } from '../components/ui.jsx';

const dmy = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');

/** ASEAN University Games: athletes of age per organization and per age, for all organizations and the chosen ones. */
export default function UniversityGames() {
  const { L, nm } = useI18n();
  const fb = useFeedback();
  const departments = useOptions('/departments/options');
  const [chosen, setChosen] = useState([]);
  const [find, setFind] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const params = chosen.length ? { department_ids: [...chosen].sort((a, b) => a - b).join(',') } : undefined;
  const data = useFetch('/university-games', params);
  const d = data.data;

  const toggle = (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const shownDepts = useMemo(() => {
    const q = find.trim().toLowerCase();
    return departments.filter((o) => !q || `${o.name_km} ${o.name_en} ${o.code || ''}`.toLowerCase().includes(q));
  }, [departments, find]);

  const exportXlsx = async () => {
    setBusy(true);
    try { await download('/university-games', { ...(params || {}), format: 'xlsx' }); } catch (err) { fb.error(err); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title={L('កីឡាសាកលវិទ្យាល័យអាស៊ាន', 'ASEAN University Games')} icon={GraduationCap}
        actions={d?.may_export && (
          <button className="nstc-btn" onClick={exportXlsx} disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <FileSpreadsheet />}Excel</button>
        )} />
      {data.error && !d ? <ErrorState error={data.error} onRetry={data.reload} /> : !d ? <Loading /> : (
        <>
          {editing
            ? <RuleForm settings={d.settings} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); data.reload(); }} />
            : (
              <Panel title={L(d.settings.name_km, d.settings.name_en)} icon={Info}
                actions={d.editable && <button className="nstc-btn nstc-btn--sm" onClick={() => setEditing(true)}><Pencil />{L('កែលក្ខខណ្ឌអាយុ', 'Edit the age rule')}</button>}>
                <p className="aug-rule">
                  {L(`អាយុពី ${d.settings.min_age} ដល់ ${d.settings.max_age} ឆ្នាំ គិតត្រឹមថ្ងៃទី ${dmy(d.settings.age_on)}`,
                    `Aged ${d.settings.min_age} to ${d.settings.max_age} on ${dmy(d.settings.age_on)}`)}
                  {' — '}
                  <strong>{L(`កើតពី ${dmy(d.settings.born_from)} ដល់ ${dmy(d.settings.born_to)}`, `born ${dmy(d.settings.born_from)} to ${dmy(d.settings.born_to)}`)}</strong>
                </p>
                <p className="lists-hint">{L(
                  'រាប់កីឡាករសកម្ម និងកីឡាកររង់ចាំអនុម័ត។ "និស្សិត" គឺកីឡាករគ្រប់អាយុដែលមុខរបរក្នុងប្រវត្តិរូបជា និស្សិត។',
                  'Counts active athletes and those waiting for approval. "Students" are athletes of age whose occupation in their profile is university student.')}</p>
              </Panel>
            )}

          <div className="aug-totals mt">
            <Total label={L('អង្គភាពទាំងអស់', 'All organizations')} b={d.all} L={L} />
            {d.selected && <Total label={L(`អង្គភាពដែលបានជ្រើស (${chosen.length})`, `Chosen organizations (${chosen.length})`)} b={d.selected} L={L} accent />}
          </div>

          <div className="aug-grid mt">
            <Panel title={L('ជ្រើសអង្គភាព', 'Choose organizations')} icon={Building2}
              actions={chosen.length > 0 && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => setChosen([])}><X />{L('សម្អាត', 'Clear')}</button>}>
              <p className="lists-hint">{chosen.length
                ? L(`បានជ្រើស ${chosen.length} អង្គភាព`, `${chosen.length} chosen`)
                : L('មិនទាន់ជ្រើស៖ បង្ហាញអង្គភាពទាំងអស់ដែលមានកីឡាករ', 'None chosen: every organization with athletes is shown')}</p>
              {departments.length > 6 && <SearchBox value={find} onChange={setFind} placeholder={L('ស្វែងរកអង្គភាព', 'Find an organization')} />}
              <div className="aug-orgs" role="group" aria-label={L('អង្គភាព', 'Organizations')}>
                {shownDepts.map((o) => (
                  <label key={o.id} className={`aug-org ${chosen.includes(o.id) ? 'is-selected' : ''}`}>
                    <input type="checkbox" checked={chosen.includes(o.id)} onChange={() => toggle(o.id)} />
                    <span>{nm(o)}</span>
                  </label>
                ))}
              </div>
            </Panel>

            <Panel title={L('ចំនួនកីឡាករតាមអាយុ', 'Athletes by age')} bodyClass="" className="aug-table-panel">
              {data.loading && <div className="aug-loading"><Spinner /></div>}
              <AgeTable d={d} L={L} nm={nm} />
            </Panel>
          </div>
        </>
      )}
    </>
  );
}

/** @param {{ label: import('react').ReactNode, b: any, L: (km: string, en: string) => string, accent?: boolean }} props */
function Total({ label, b, L, accent }) {
  return (
    <div className={`aug-total ${accent ? 'aug-total--accent' : ''}`}>
      <div className="aug-total__label">{label}</div>
      <div className="aug-total__value">{fmtNum(b.eligible.t)}<span>{L('នាក់គ្រប់អាយុ', 'of age')}</span></div>
      <div className="aug-total__split">
        <span>{L('ប្រុស', 'Male')} <strong>{fmtNum(b.eligible.m)}</strong></span>
        <span>{L('ស្រី', 'Female')} <strong>{fmtNum(b.eligible.f)}</strong></span>
        <span>{L('និស្សិត', 'Students')} <strong>{fmtNum(b.students.t)}</strong></span>
      </div>
      <div className="aug-total__rest">
        {L(`មិនគ្រប់អាយុ ${b.younger} · លើសអាយុ ${b.older} · គ្មានថ្ងៃកំណើត ${b.no_dob} · កីឡាករសរុប ${b.total}`,
          `Too young ${b.younger} · too old ${b.older} · no date of birth ${b.no_dob} · all athletes ${b.total}`)}
      </div>
    </div>
  );
}

function AgeTable({ d, L, nm }) {
  const cells = (b, strong) => {
    const W = strong ? 'strong' : 'span';
    return (
      <>
        {d.ages.map((a) => {
          const c = b.ages[a];
          return <td key={a} className="num" title={c ? L(`ប ${c.m} · ស ${c.f}`, `Male ${c.m} · Female ${c.f}`) : undefined}>{c ? <W>{c.t}</W> : <span className="aug-zero">0</span>}</td>;
        })}
        <td className="num aug-sep">{b.eligible.m}</td>
        <td className="num">{b.eligible.f}</td>
        <td className="num"><strong>{b.eligible.t}</strong></td>
        <td className="num aug-sep">{b.students.t}</td>
        <td className="num aug-sep aug-muted">{b.younger}</td>
        <td className="num aug-muted">{b.older}</td>
        <td className="num aug-muted">{b.no_dob}</td>
        <td className="num aug-sep">{b.total}</td>
      </>
    );
  };
  return (
    <div className="nstc-tablewrap">
      <table className="nstc-table aug-table">
        <caption className="sr-only">{L('ចំនួនកីឡាករតាមអាយុ និងអង្គភាព', 'Athletes by age and organization')}</caption>
        <thead>
          <tr>
            <th rowSpan={2} scope="col">{L('អង្គភាព', 'Organization')}</th>
            <th colSpan={d.ages.length} scope="colgroup" className="center">{L('អាយុ (ឆ្នាំ)', 'Age (years)')}</th>
            <th colSpan={3} scope="colgroup" className="center aug-sep">{L('គ្រប់អាយុ', 'Of age')}</th>
            <th rowSpan={2} scope="col" className="num aug-sep">{L('និស្សិត', 'Students')}</th>
            <th rowSpan={2} scope="col" className="num aug-sep">{L('មិនគ្រប់អាយុ', 'Too young')}</th>
            <th rowSpan={2} scope="col" className="num">{L('លើសអាយុ', 'Too old')}</th>
            <th rowSpan={2} scope="col" className="num">{L('គ្មានថ្ងៃកំណើត', 'No date of birth')}</th>
            <th rowSpan={2} scope="col" className="num aug-sep">{L('កីឡាករសរុប', 'All athletes')}</th>
          </tr>
          <tr>
            {d.ages.map((a) => <th key={a} scope="col" className="num">{a}</th>)}
            <th scope="col" className="num aug-sep">{L('ប', 'M')}</th>
            <th scope="col" className="num">{L('ស', 'F')}</th>
            <th scope="col" className="num">{L('សរុប', 'Total')}</th>
          </tr>
        </thead>
        <tbody>
          {d.rows.length === 0 && (
            <tr><td colSpan={d.ages.length + 9} className="aug-empty">{L('គ្មានកីឡាករ', 'No athletes')}</td></tr>
          )}
          {d.rows.map((r) => (
            <tr key={r.department_id ?? 'none'}><th scope="row">{nm(r)}</th>{cells(r)}</tr>
          ))}
        </tbody>
        <tfoot>
          {d.selected && <tr className="aug-foot"><th scope="row">{L('សរុបអង្គភាពដែលបានជ្រើស', 'Total of chosen organizations')}</th>{cells(d.selected, true)}</tr>}
          <tr className="aug-foot"><th scope="row">{L('សរុបអង្គភាពទាំងអស់', 'Total of all organizations')}</th>{cells(d.all, true)}</tr>
        </tfoot>
      </table>
    </div>
  );
}

function RuleForm({ settings, onClose, onSaved }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const [v, setV] = useState({ name_km: settings.name_km, name_en: settings.name_en, age_on: settings.age_on, min_age: settings.min_age, max_age: settings.max_age });
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [busy, setBusy] = useState(false);
  useEffect(() => { document.getElementById('aug-name_km')?.focus(); }, []);
  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      await api.put('/university-games/settings', { ...v, min_age: Number(v.min_age), max_age: Number(v.max_age) });
      fb.success(L('បានរក្សាទុក', 'Saved'));
      onSaved();
    } catch (err) { setErrors(err.fields || {}); fb.error(err); } finally { setBusy(false); }
  };
  const field = (k, km, en, props = {}) => (
    <div className="nstc-field" key={k}>
      <label htmlFor={`aug-${k}`}>{L(km, en)}</label>
      <input id={`aug-${k}`} className="nstc-input" value={v[k] ?? ''} onChange={set(k)} aria-invalid={!!errors[k]} aria-describedby={errors[k] ? `aug-${k}-err` : undefined} {...props} />
      {errors[k] && <div className="nstc-field__error" id={`aug-${k}-err`}>{errors[k]}</div>}
    </div>
  );
  return (
    <Panel title={L('លក្ខខណ្ឌអាយុ', 'Age rule')} icon={Pencil}>
      <form className="aug-form" onSubmit={submit} noValidate>
        {field('name_km', 'ឈ្មោះព្រឹត្តិការណ៍ (ខ្មែរ)', 'Name of the Games (Khmer)', { maxLength: 200 })}
        {field('name_en', 'ឈ្មោះព្រឹត្តិការណ៍ (អង់គ្លេស)', 'Name of the Games (English)', { maxLength: 200 })}
        {field('age_on', 'គិតអាយុត្រឹមថ្ងៃ', 'Age counted on', { type: 'date' })}
        {field('min_age', 'អាយុតិចបំផុត', 'Youngest age', { type: 'number', min: 10, max: 60 })}
        {field('max_age', 'អាយុច្រើនបំផុត', 'Oldest age', { type: 'number', min: 10, max: 60 })}
        <div className="lists-actions aug-form__actions">
          <button type="button" className="nstc-btn" onClick={onClose}>{L('បោះបង់', 'Cancel')}</button>
          <button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Save')}</button>
        </div>
      </form>
    </Panel>
  );
}
