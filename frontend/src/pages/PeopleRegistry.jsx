import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Filter, User, Calendar, Mail, Phone, Table2, PlusCircle, Download, Columns3, Eye, Pencil, Trash2, Search } from 'lucide-react';
import { api, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, GENDER, PERSON_ROLE, REGISTRY_ROLES, LEVEL, VERIFICATION, MEDAL_STATUS, KIND_BASE, TEAM_PROGRAMME } from '../lib/i18n.jsx';
import { useFetch, useList, useOptions } from '../lib/hooks.js';
import { fmtDate } from '../lib/format.js';
import { DataTable, Panel, Pill, Avatar, FilterSelect, useFeedback, Spinner } from '../components/ui.jsx';
import { BasicDataHeader } from '../components/BasicData.jsx';

const EMPTY = {
  last_name_km: '', given_name_km: '', last_name_en: '', given_name_en: '', date_of_birth: '', email: '', phone: '', role: '',
  created_on: '', created_year: '', programme_id: '', department_id: '', gender: [], state: [], level: '', license: '', medal: '',
};
const COLS_KEY = 'nstc.people.columns';
const readHidden = () => { try { return JSON.parse(localStorage.getItem(COLS_KEY)) || []; } catch { return []; } };

const ARRAY_KEYS = Object.keys(EMPTY).filter((k) => Array.isArray(EMPTY[k]));
const INITIAL = { sort: 'created_at', dir: 'desc', pageSize: 25 };

function IconInput({ icon: Icon, label, type = 'text', value, onChange, maxLength = 80 }) {
  return (
    <div className="nstc-inputgroup">
      <input className="nstc-input" type={type} placeholder={type === 'date' ? undefined : label} aria-label={label} title={label} value={value}
        maxLength={type === 'date' ? undefined : maxLength} onChange={(e) => onChange(e.target.value)} />
      <span className="nstc-inputgroup__addon"><Icon /></span>
    </div>
  );
}

/**
 * Column filter box: waits until typing pauses before searching, and for number columns (ID, age) only accepts digits,
 * so half-typed or invalid values never reach the server. Follows the list when it is reset.
 */
function ColumnInput({ value, onChange, label, numeric = false, type = 'text' }) {
  const { L } = useI18n();
  const [local, setLocal] = useState(value ?? '');
  const timer = useRef(null);
  useEffect(() => { setLocal(value ?? ''); }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = (raw) => {
    const v = numeric ? raw.replace(/\D/g, '').slice(0, 10) : raw;
    setLocal(v);
    clearTimeout(timer.current);
    if (type === 'date') onChange(v || undefined);
    else timer.current = setTimeout(() => onChange(v.trim() || undefined), 350);
  };
  return (
    <input className="nstc-input" type={type} inputMode={numeric ? 'numeric' : undefined} maxLength={type === 'date' ? undefined : numeric ? 10 : 100}
      placeholder={type === 'date' ? undefined : label} aria-label={L(`តម្រង ${label}`, `Filter by ${label}`)}
      value={local} onChange={(e) => change(e.target.value)} />
  );
}

export default function PeopleRegistry() {
  const { L, nm, lang } = useI18n();
  const { can } = useAuth();
  const fb = useFeedback();
  const nav = useNavigate();
  const list = useList('/people', INITIAL);
  const facets = useFetch('/people/facets');
  const departments = useOptions('/departments/options');
  const [draft, setDraft] = useState(EMPTY);
  const [hidden, setHidden] = useState(readHidden);
  const [showCols, setShowCols] = useState(false);
  const [exporting, setExporting] = useState(false);
  const colsRef = useRef(null);

  useEffect(() => { try { localStorage.setItem(COLS_KEY, JSON.stringify(hidden)); } catch { /* storage unavailable */ } }, [hidden]);
  useEffect(() => {
    const close = (e) => {
      if (colsRef.current && !colsRef.current.contains(e.target)) setShowCols(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setShowCols(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, []);

  const set = (k) => (v) => setDraft((d) => ({ ...d, [k]: v }));
  const toggle = (k, v) => setDraft((d) => ({ ...d, [k]: d[k].includes(v) ? d[k].filter((x) => x !== v) : [...d[k], v] }));
  const toParams = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Array.isArray(v) ? (v.length ? v.join(',') : undefined) : (v || undefined)]));
  // Search applies the Advanced Search form and always fetches again; the column filters stay as they are.
  const search = (e) => { e?.preventDefault(); list.apply(toParams(draft)); };
  // Reset clears everything: the form, the column filters, the quick search and the sort order.
  const reset = () => { setDraft(EMPTY); list.reset(); };
  // The column filters for gender, state, role, date of birth, created date, licence and medal are the same filters as
  // in Advanced Search: keep both in step so pressing Search never silently undoes a column filter (or the reverse).
  const setFilter = (key, value) => {
    list.set({ [key]: value || undefined });
    if (key in EMPTY) setDraft((d) => ({ ...d, [key]: ARRAY_KEYS.includes(key) ? (value ? String(value).split(',') : []) : (value || '') }));
  };

  const canAdd = ['athletes', 'coaches', 'officials'].some((m) => can(`${m}.create`));
  const canExport = ['athletes', 'coaches', 'officials'].some((m) => can(`${m}.export`));
  const exportExcel = async () => {
    setExporting(true);
    try { await download('/people/export', { ...list.params, page: undefined, pageSize: undefined, format: 'xlsx' }); } catch (err) { fb.error(err); } finally { setExporting(false); }
  };
  const archive = async (p) => {
    const base = KIND_BASE[p.kind];
    const ok = await fb.confirm({
      title: L('ដកចេញពីបញ្ជី?', 'Remove from the list?'),
      body: L(`${nm(p, 'full_name')} នឹងត្រូវទុកក្នុងបណ្ណសារ។ កំណត់ត្រា និងឯកសាររបស់គាត់នៅតែរក្សាទុក ហើយអាចស្ដារវិញបាន។`,
        `${nm(p, 'full_name')} will be archived. Their record and documents are kept and can be restored from their page.`),
      confirmLabel: L('ទុកក្នុងបណ្ណសារ', 'Archive'),
    });
    if (!ok) return;
    try { await api.post(`/${base}/${p.id}/archive`, { reason: 'Removed from the people list' }); fb.success(L('បានទុកក្នុងបណ្ណសារ', 'Archived'), nm(p, 'full_name')); list.reload(); }
    catch (err) { fb.error(err); }
  };

  const stateLabel = (s) => (s === 'active' ? ['verified', 'success', L('បានផ្ទៀងផ្ទាត់', 'verified')] : s === 'pending' ? ['requesting', 'warning', L('កំពុងស្នើ', 'requesting')] : [s, '', s]);
  const allColumns = useMemo(() => [
    { key: 'id', header: 'ID', sort: 'id', render: (p) => p.id },
    { key: 'picture', header: L('រូបថត', 'Picture'), render: (p) => <Avatar size={44} name={p.full_name_en} src={p.has_photo ? api.photo(`/${KIND_BASE[p.kind]}/${p.id}/photo`) : null} /> },
    { key: 'name_km', header: L('ឈ្មោះជាខ្មែរ', 'Name In Khmer'), sort: 'name_km', render: (p) => <Link to={`/${KIND_BASE[p.kind]}/${p.id}`} className="org-name">{p.full_name_km}</Link> },
    { key: 'name_en', header: L('ឈ្មោះជាអង់គ្លេស', 'Name In English'), sort: 'name_en', render: (p) => p.full_name_en },
    { key: 'gender', header: L('ភេទ', 'Gender'), sort: 'gender', render: (p) => L(...GENDER[p.gender]) },
    { key: 'date_of_birth', header: L('ថ្ងៃខែឆ្នាំកំណើត', 'Date of Birth'), sort: 'date_of_birth', render: (p) => fmtDate(p.date_of_birth) },
    { key: 'age', header: L('អាយុ', 'Age'), sort: 'age', render: (p) => p.age ?? '—' },
    { key: 'state', header: L('ស្ថានភាព', 'State'), sort: 'state', render: (p) => { const [, kind, label] = stateLabel(p.status); return <Pill kind={kind}>{label}</Pill>; } },
    { key: 'role', header: L('តួនាទី', 'Role'), sort: 'role', render: (p) => <>{L(...PERSON_ROLE[p.role])}{p.level && <div className="nstc-field__hint">{L(...LEVEL[p.level])}</div>}</> },
    { key: 'competition', header: L('ប្រភេទកីឡា', 'Competition'), sort: lang === 'km' ? 'competition_km' : 'competition', render: (p) => nm(p, 'sport_name') || '' },
    { key: 'organization', header: L('អង្គភាព', 'Organization'), sort: lang === 'km' ? 'organization_km' : 'organization', render: (p) => nm(p, 'department_name') || '' },
    { key: 'license', header: L('អាជ្ញាប័ណ្ណ', 'License'), sort: 'license', render: (p) => (p.license_status
      ? <Pill kind={VERIFICATION[p.license_status][2]}>{L(VERIFICATION[p.license_status][0], VERIFICATION[p.license_status][1])}</Pill> : '') },
    { key: 'medal', header: L('មេដាយ', 'Medal'), sort: 'medal', render: (p) => (p.medal_status
      ? <><Pill kind={MEDAL_STATUS[p.medal_status][2]}>{L(...MEDAL_STATUS[p.medal_status])}</Pill>{p.medal_count > 0 && <span className="nstc-field__hint"> ×{p.medal_count}</span>}</> : '') },
    { key: 'created_at', header: L('កាលបរិច្ឆេទបង្កើត', 'Created At'), sort: 'created_at', render: (p) => fmtDate(p.created_at) },
    { key: 'actions', header: L('សកម្មភាព', 'Actions'), render: (p) => {
      const base = KIND_BASE[p.kind];
      return (
        <span className="act-btns">
          <Link className="act-btn act-btn--view" to={`/${base}/${p.id}`} aria-label={L(`មើល ${nm(p, 'full_name')}`, `View ${nm(p, 'full_name')}`)}><Eye /></Link>
          {can(`${base}.edit`) && p.status !== 'archived' && <Link className="act-btn act-btn--edit" to={`/${base}/${p.id}/edit`} aria-label={L(`កែប្រែ ${nm(p, 'full_name')}`, `Edit ${nm(p, 'full_name')}`)}><Pencil /></Link>}
          {can(`${base}.edit`) && p.status !== 'archived' && <button type="button" className="act-btn act-btn--delete" onClick={() => archive(p)} aria-label={L(`ដកចេញ ${nm(p, 'full_name')}`, `Remove ${nm(p, 'full_name')}`)}><Trash2 /></button>}
        </span>
      );
    } },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [L, nm, can, lang]);
  const columns = allColumns.filter((c) => !hidden.includes(c.key));
  const rowKeyed = list.rows.map((r) => ({ ...r, __key: `${r.kind}-${r.id}` }));

  const colInput = (key, label, type = 'text') => (
    <ColumnInput label={label} type={type === 'number' ? 'text' : type} numeric={type === 'number'} value={list.query[key]} onChange={(v) => setFilter(key, v)} />
  );
  // A two-value pick in Advanced Search (e.g. both genders) shows as "All" in the column filter, which means the same.
  const single = (v) => (v && !String(v).includes(',') ? v : undefined);
  const roleOptions = REGISTRY_ROLES.map((k) => ({ value: k, label: L(...PERSON_ROLE[k]) }));

  return (
    <>
      <BasicDataHeader crumbs={[{ label: L('បញ្ជីសមាជិក', 'People list') }]} />

      <Panel title={L('ស្វែងរកកម្រិតខ្ពស់', 'Advanced Search')} icon={Filter} controls bodyClass="">
        <form onSubmit={search}>
          <div className="adv">
            <div className="adv__title">{L('ត្រងទិន្នន័យ', 'Filter client data')}</div>
            <div className="adv__grid">
              <IconInput icon={User} label={L('នាមត្រកូលជាខ្មែរ', 'Last Name In Khmer')} value={draft.last_name_km} onChange={set('last_name_km')} />
              <IconInput icon={User} label={L('នាមខ្លួនជាខ្មែរ', 'Given Name In Khmer')} value={draft.given_name_km} onChange={set('given_name_km')} />
              <IconInput icon={User} label={L('នាមត្រកូលជាអង់គ្លេស', 'Last Name In English')} value={draft.last_name_en} onChange={set('last_name_en')} />
              <IconInput icon={User} label={L('នាមខ្លួនជាអង់គ្លេស', 'Given Name In English')} value={draft.given_name_en} onChange={set('given_name_en')} />
              <IconInput icon={Calendar} label={L('ថ្ងៃខែឆ្នាំកំណើត', 'Date of Birth')} type="date" value={draft.date_of_birth} onChange={set('date_of_birth')} />
              <IconInput icon={Mail} label={L('អ៊ីមែល', 'Email')} value={draft.email} onChange={set('email')} maxLength={100} />
              <IconInput icon={Phone} label={L('លេខទូរស័ព្ទ', 'Phone Number')} type="tel" value={draft.phone} onChange={set('phone')} maxLength={30} />
              <select className="nstc-select" aria-label={L('ជ្រើសតួនាទី', 'Choose Role')} value={draft.role} onChange={(e) => set('role')(e.target.value)}>
                <option value="">{L('ជ្រើសតួនាទី', 'Choose Role')}</option>{roleOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <IconInput icon={Calendar} label={L('កាលបរិច្ឆេទបង្កើត', 'Created At')} type="date" value={draft.created_on} onChange={set('created_on')} />
              <select className="nstc-select" aria-label={L('ជ្រើសឆ្នាំបង្កើត', 'Choose Year Created')} value={draft.created_year} onChange={(e) => set('created_year')(e.target.value)}>
                <option value="">{L('ជ្រើសឆ្នាំបង្កើត', 'Choose Year Created')}</option>{(facets.data?.years || []).map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
              <select className="nstc-select" aria-label={L('ជ្រើសក្រុម', 'Choose Team')} value={draft.programme_id} onChange={(e) => set('programme_id')(e.target.value)}>
                <option value="">{L('ជ្រើសក្រុម', 'Choose Team')}</option>{(facets.data?.programmes || []).map((t) => <option key={t.id} value={t.id}>{L(...TEAM_PROGRAMME[t.team])} ({t.season})</option>)}
              </select>
              <select className="nstc-select" aria-label={L('ជ្រើសអង្គភាព', 'Choose Organization')} value={draft.department_id} onChange={(e) => set('department_id')(e.target.value)}>
                <option value="">{L('ជ្រើសអង្គភាព', 'Choose Organization')}</option>{departments.map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}
              </select>
            </div>
            <div className="adv__groups">
              <fieldset><legend>{L('ភេទ', 'Gender')}</legend>
                {['male', 'female'].map((g) => <label key={g} className="nstc-check"><input type="checkbox" checked={draft.gender.includes(g)} onChange={() => toggle('gender', g)} />{L(...GENDER[g])}</label>)}
              </fieldset>
              <fieldset><legend>{L('ស្ថានភាព', 'State')}</legend>
                {[['verified', 'បានផ្ទៀងផ្ទាត់', 'Verified'], ['requesting', 'កំពុងស្នើ', 'Requesting']].map(([k, km, en]) => <label key={k} className="nstc-check"><input type="checkbox" checked={draft.state.includes(k)} onChange={() => toggle('state', k)} />{L(km, en)}</label>)}
              </fieldset>
              <fieldset><legend>{L('កម្រិត', 'Level')}</legend>
                {Object.entries(LEVEL).map(([k, v]) => <label key={k} className="nstc-check"><input type="radio" name="adv-level" checked={draft.level === k} onClick={() => draft.level === k && set('level')('')} onChange={() => set('level')(k)} />{v[0]}</label>)}
              </fieldset>
              <fieldset><legend>{L('អាជ្ញាប័ណ្ណ', 'License')}</legend>
                {Object.entries(VERIFICATION).map(([k, v]) => <label key={k} className="nstc-check"><input type="radio" name="adv-license" checked={draft.license === k} onClick={() => draft.license === k && set('license')('')} onChange={() => set('license')(k)} />{L(v[0], v[1])}</label>)}
              </fieldset>
              <fieldset><legend>{L('មេដាយ', 'Medal')}</legend>
                {Object.entries(MEDAL_STATUS).map(([k, v]) => <label key={k} className="nstc-check"><input type="radio" name="adv-medal" checked={draft.medal === k} onClick={() => draft.medal === k && set('medal')('')} onChange={() => set('medal')(k)} />{L(v[0], v[1])}</label>)}
              </fieldset>
            </div>
          </div>
          <div className="hform__foot">
            <button type="button" className="nstc-btn" onClick={reset}>{L('កំណត់ឡើងវិញ', 'Reset')}</button>
            <button type="submit" className="nstc-btn nstc-btn--primary"><Search />{L('ស្វែងរក', 'Search')}</button>
          </div>
        </form>
      </Panel>

      {canAdd && (
        <div className="add-person-bar">
          <button className="nstc-btn nstc-btn--primary" onClick={() => nav('/people/new')}><PlusCircle />{L('បន្ថែមសមាជិក', 'Add Person')}</button>
        </div>
      )}

      <Panel title={L('បញ្ជីសមាជិក', 'People list')} icon={Table2} controls bodyClass="" className="mt">
        <DataTable list={{ ...list, rows: rowKeyed }} rowKey="__key" columns={columns} pageSizeInPager
          emptyTitle={L('រកមិនឃើញសមាជិក', 'No people match these filters')}
          toolbar={<>
            <label className="page-size">{L('ស្វែងរក៖', 'Search:')}
              <input className="nstc-input" type="search" maxLength={100} value={list.query.q} onChange={(e) => list.set({ q: e.target.value })} style={{ width: 200 }} />
            </label>
            <span style={{ flex: 1 }} />
            {canExport && <button className="nstc-btn nstc-btn--primary" onClick={exportExcel} disabled={exporting} aria-busy={exporting}>{exporting ? <Spinner /> : <Download />}{L('ទាញយក Excel', 'Download Excel')}</button>}
            <div className="menu-wrap" ref={colsRef}>
              <button className="nstc-btn" onClick={() => setShowCols((v) => !v)} aria-haspopup="true" aria-expanded={showCols}><Columns3 />{L('បង្ហាញជួរឈរ', 'Column visibility')}</button>
              {showCols && (
                <div className="menu menu--checks">
                  {allColumns.filter((c) => c.key !== 'actions').map((c) => (
                    <label key={c.key} className="nstc-check"><input type="checkbox" checked={!hidden.includes(c.key)}
                      onChange={() => setHidden((h) => (h.includes(c.key) ? h.filter((x) => x !== c.key) : [...h, c.key]))} />{c.header}</label>
                  ))}
                </div>
              )}
            </div>
          </>}
          filterRow={{
            id: colInput('id', 'ID', 'number'),
            name_km: colInput('name_km', L('ឈ្មោះជាខ្មែរ', 'Name In Khmer')),
            name_en: colInput('name_en', L('ឈ្មោះជាអង់គ្លេស', 'Name In English')),
            gender: <FilterSelect label={L('ភេទ', 'Gender')} value={single(list.query.gender)} onChange={(v) => setFilter('gender', v)} options={['male', 'female'].map((g) => ({ value: g, label: L(...GENDER[g]) }))} />,
            date_of_birth: colInput('date_of_birth', L('ថ្ងៃកំណើត', 'Date of Birth'), 'date'),
            age: colInput('age', L('អាយុ', 'Age'), 'number'),
            state: <FilterSelect label={L('ស្ថានភាព', 'State')} value={single(list.query.state)} onChange={(v) => setFilter('state', v)} options={[{ value: 'verified', label: L('បានផ្ទៀងផ្ទាត់', 'Verified') }, { value: 'requesting', label: L('កំពុងស្នើ', 'Requesting') }]} />,
            role: <FilterSelect label={L('តួនាទី', 'Role')} value={single(list.query.role)} onChange={(v) => setFilter('role', v)} options={roleOptions} />,
            competition: colInput('competition', L('ប្រភេទកីឡា', 'Competition')),
            organization: colInput('organization', L('អង្គភាព', 'Organization')),
            license: <FilterSelect label={L('អាជ្ញាប័ណ្ណ', 'License')} value={single(list.query.license)} onChange={(v) => setFilter('license', v)} options={[...Object.entries(VERIFICATION).map(([k, v]) => ({ value: k, label: L(v[0], v[1]) })), { value: 'none', label: L('គ្មាន', 'None') }]} />,
            medal: <FilterSelect label={L('មេដាយ', 'Medal')} value={single(list.query.medal)} onChange={(v) => setFilter('medal', v)} options={Object.entries(MEDAL_STATUS).map(([k, v]) => ({ value: k, label: L(v[0], v[1]) }))} />,
            created_at: colInput('created_on', L('កាលបរិច្ឆេទបង្កើត', 'Created At'), 'date'),
          }} />
      </Panel>
    </>
  );
}
