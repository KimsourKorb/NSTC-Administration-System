// Details for the contract and the individual record (សលាកបត្រឯកត្តជន) of an athlete or coach.
// The sections follow the numbering of the paper form so it can be filled in side by side with it.
// Details marked * are the ones the official lists need: they are required before the contract or the individual record
// can be printed (the server refuses until they are filled in). Saving with some still empty is allowed, to finish later.
// The other details are optional: what is entered is printed, the rest stays blank on the form for handwriting.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Save, ClipboardList, Pencil } from 'lucide-react';
import { api } from '../lib/api.js';
import { useI18n, GENDER, OCCUPATION, LANGUAGE_LEVEL, MARITAL, SHIFT, CLASS_DAYS } from '../lib/i18n.jsx';
import { useFetch } from '../lib/hooks.js';
import { fmtDate } from '../lib/format.js';
import { Panel, Loading, ErrorState, Spinner, useFeedback } from '../components/ui.jsx';
import { BasicDataHeader } from '../components/BasicData.jsx';
import { requiredPaths } from '../lib/requiredDetails.js';

const ROWS = 3; // the paper form has room for three entries
const PLACE = [['house', 'ផ្ទះលេខ', 'House no.'], ['street', 'ផ្លូវលេខ', 'Street'], ['village', 'ភូមិ', 'Village'], ['commune', 'ឃុំ/សង្កាត់', 'Commune / Sangkat'],
  ['district', 'ស្រុក/ខណ្ឌ', 'District / Khan'], ['province', 'រាជធានី/ខេត្ត', 'Capital / Province']];
const CIVIL = ['civil_servant', 'contract_officer'];
const WORKING = ['civil_servant', 'contract_officer', 'private'];

const read = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
/** Immutable set of a nested value ("address.house", "sea_games.1.year"). */
function write(obj, path, value) {
  const [head, ...rest] = path.split('.');
  const copy = obj == null ? (/^\d+$/.test(head) ? [] : {}) : (Array.isArray(obj) ? [...obj] : { ...obj });
  copy[head] = rest.length ? write(copy[head], rest.join('.'), value) : value;
  return copy;
}

/** @param {{ no?: string, title: import('react').ReactNode, children?: import('react').ReactNode, hint?: import('react').ReactNode }} props */
function Section({ no, title, children, hint }) {
  return (
    <section className="rec-sec">
      <h3 className="rec-sec__title">{no && <span className="rec-sec__no">{no}</span>}{title}</h3>
      {hint && <p className="nstc-field__hint rec-sec__hint">{hint}</p>}
      <div className="rec-grid">{children}</div>
    </section>
  );
}

export default function PersonRecord({ base }) {
  const { id } = useParams();
  const athlete = base === 'athletes';
  const { L, nm } = useI18n();
  const fb = useFeedback();
  const nav = useNavigate();
  const person = useFetch(`/${base}/${id}`);
  const programmes = useFetch(`/${base}/${id}/teams`); // a para team's record asks for the ASEAN Para Games
  const [p, setP] = useState(/** @type {Record<string, any>} */ ({}));
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (person.data) setP(person.data.profile || {}); }, [person.data]);

  if (person.loading && !person.data) return <Loading />;
  if (person.error) return <ErrorState error={person.error} onRetry={person.reload} />;
  const r = person.data;
  const back = `/${base}/${id}`;

  const need = requiredPaths({ coach: !athlete, nationality: r.nationality }, p);
  const star = (path) => need.has(path) && <span className="nstc-field__req" aria-hidden="true"> *</span>;
  /** Required details still empty (the ID card number may come from the registration form, the passport from Documents). */
  const missing = [...need].filter((path) => {
    const v = read(p, path);
    if (v !== undefined && v !== null && String(v).trim() !== '') return false;
    if (path === 'id_card_no' && r.national_id) return false;
    if (path === 'work.office' && p.work?.unit) return false;
    return !path.startsWith('passport_');
  });
  if (!r.phone) missing.unshift('phone');
  const set = (path, value) => { setP((cur) => write(cur, path, value)); setErrors((e) => ({ ...e, [`profile.${path}`]: undefined })); };
  const err = (path) => errors[`profile.${path}`];
  /**
   * Text / number / date box bound to a profile path.
   * @param {string} path @param {string} km @param {string} en
   * @param {{ type?: string, span?: number, max?: number, min?: number|string, placeholder?: string, hint?: import('react').ReactNode, [k: string]: any }} [o]
   */
  const box = (path, km, en, { type = 'text', span, max = 120, placeholder, hint, ...rest } = {}) => (
    <div className={`nstc-field ${span ? `rec-span-${span}` : ''}`} key={path}>
      <label htmlFor={`r-${path}`}>{L(km, en)}{star(path)}</label>
      <input className="nstc-input" id={`r-${path}`} type={type} aria-required={need.has(path) || undefined} maxLength={type === 'text' ? max : undefined} placeholder={placeholder} value={read(p, path) ?? ''}
        aria-invalid={err(path) ? 'true' : undefined} aria-describedby={err(path) ? `re-${path}` : undefined}
        onChange={(e) => set(path, e.target.value)} {...rest} />
      {hint && !err(path) && <span className="nstc-field__hint">{hint}</span>}
      {err(path) && <span className="nstc-field__error" id={`re-${path}`}>{err(path)}</span>}
    </div>
  );
  const year = (path, km, en, opts = {}) => box(path, km, en, { type: 'number', min: 1950, max: 2100, inputMode: 'numeric', ...opts });
  /** One-of choice shown like the tick boxes of the form; clicking the chosen one again clears it. */
  const choice = (path, km, en, options, { span = 'full' } = {}) => (
    <fieldset className={`rec-choice rec-span-${span}`} key={path}>
      <legend>{L(km, en)}{star(path)}</legend>
      <div className="radio-row">
        {options.map(([value, label]) => (
          <label key={value} className="nstc-check">
            <input type="radio" name={`r-${path}`} checked={read(p, path) === value} onClick={() => read(p, path) === value && set(path, '')} onChange={() => set(path, value)} />{label}
          </label>
        ))}
      </div>
      {err(path) && <span className="nstc-field__error">{err(path)}</span>}
    </fieldset>
  );
  const place = (prefix) => PLACE.map(([k, km, en]) => box(`${prefix}.${k}`, km, en, { max: k === 'house' ? 30 : 80 }));
  const options = (labels) => Object.entries(labels).map(([k, v]) => [k, L(...v)]);
  const para = Boolean(programmes.data?.some((t) => t.team === 'youth_para' || t.team === 'national_para') || p.para_participated || p.para_games?.length);
  const yesNo = [['yes', L('ធ្លាប់', 'Yes')], ['no', L('មិនធ្លាប់', 'No')]];

  const submit = async (ev) => {
    ev.preventDefault();
    // Only the details of the chosen occupation are printed: drop the others so nothing stale lands on the form.
    const body = { ...p };
    // Rows can be filled in any order: send every row as an object (empty ones are dropped by the server).
    for (const k of ['sea_games', 'para_games', 'international', 'certificates']) if (body[k]) body[k] = Array.from(body[k], (row) => row || {});
    if (body.occupation !== 'student') delete body.school;
    if (body.occupation !== 'university') delete body.university;
    if (!WORKING.includes(body.occupation)) delete body.work;
    if (!athlete) { for (const k of ['father_name', 'father_job', 'mother_name', 'mother_job', 'best_result', 'email']) delete body[k]; }
    else { delete body.certificates; delete body.has_certificates; }
    setBusy(true); setFormError(null);
    try {
      await api.patch(`/${base}/${id}`, { profile: body });
      fb.success(L('បានរក្សាទុក', 'Details saved'), missing.length
        ? L(`នៅខ្វះព័ត៌មានចាំបាច់ ${missing.length} ចំណុច (*) មុនពេលអាចបោះពុម្ពបាន។`, `${missing.length} required detail${missing.length === 1 ? ' is' : 's are'} (*) still missing before the forms can be printed.`)
        : L('អាចបោះពុម្ពកិច្ចសន្យា និងសលាកបត្របានហើយ។', 'The contract and the individual record can now be printed.'));
      nav(back);
    } catch (e) {
      setErrors(e.fields || {}); setFormError(e.message);
      const first = Object.keys(e.fields || {})[0];
      if (first) setTimeout(() => document.getElementById(`r-${first.replace(/^profile\./, '')}`)?.focus(), 0);
    } finally { setBusy(false); }
  };

  return (
    <>
      <BasicDataHeader crumbs={[{ label: L('បញ្ជីសមាជិក', 'People list'), to: '/people' }, { label: nm(r, 'full_name'), to: back }, { label: L('ព័ត៌មានសម្រាប់ទម្រង់ឯកសារ', 'Form details') }]} />
      <Panel title={L('ព័ត៌មានសម្រាប់កិច្ចសន្យា និងសលាកបត្រឯកត្តជន', 'Details for the contract and the individual record')} icon={ClipboardList} controls bodyClass="">
        <form onSubmit={submit} noValidate className="rec">
          <p className="rec__intro">{L('ព័ត៌មានដែលបំពេញនៅទីនេះ នឹងត្រូវបោះពុម្ពលើកិច្ចសន្យា និងសលាកបត្រឯកត្តជន។ ចំណុចដែលមិនបានបំពេញ នឹងទុកចន្លោះសម្រាប់សរសេរដោយដៃ។',
            'What you enter here is printed on the contract and the individual record. Anything left empty stays blank on the form, to be written by hand.')}</p>
          <p className="rec__intro rec__required"><span className="nstc-field__req">*</span> {L('ព័ត៌មានចាំបាច់ដែលប្រើក្នុងបញ្ជីរាយនាមផ្លូវការ។ មិនអាចបោះពុម្ពកិច្ចសន្យា ឬសលាកបត្រឯកត្តជនបានទេ រហូតដល់បំពេញគ្រប់ចំណុចទាំងនេះ។',
            'Required: these details are used in the official lists. The contract and the individual record cannot be printed until they are all filled in.')}</p>
          {formError && <div className="form-error" role="alert">{formError}</div>}

          <section className="rec-sec rec-sec--known">
            <h3 className="rec-sec__title">{L('ព័ត៌មានពីទម្រង់ចុះឈ្មោះ', 'From the registration form')}
              <Link className="linkbtn" to={`/${base}/${id}/edit`}><Pencil size={13} />{L('កែប្រែ', 'Edit')}</Link></h3>
            <dl className="rec-known">
              <div><dt>{L('នាមត្រកូល-នាមខ្លួន', 'Name')}</dt><dd>{r.full_name_km}</dd></div>
              <div><dt>{L('អក្សរឡាតាំង', 'Latin')}</dt><dd>{r.full_name_en}</dd></div>
              <div><dt>{L('ភេទ', 'Gender')}</dt><dd>{L(...GENDER[r.gender])}</dd></div>
              <div><dt>{L('ថ្ងៃខែឆ្នាំកំណើត', 'Date of birth')}</dt><dd>{fmtDate(r.date_of_birth)}</dd></div>
              <div><dt>{L('ប្រភេទកីឡា', 'Sport')}</dt><dd>{nm(r, 'sport_name') || '—'}</dd></div>
              <div><dt>{L('ទូរស័ព្ទ', 'Phone')}<span className="nstc-field__req" aria-hidden="true"> *</span></dt>
                <dd>{r.phone || <span className="nstc-field__error">{L('មិនទាន់មាន — ចុច «កែប្រែ» ដើម្បីបញ្ចូល', 'Missing — use “Edit” to add it')}</span>}</dd></div>
              {!athlete && <div><dt>{L('អ៊ីមែល', 'E-mail')}</dt><dd>{r.email || '—'}</dd></div>}
            </dl>
          </section>

          <Section title={L('កិច្ចសន្យា', 'Contract')}>
            {box('ethnicity', 'ជនជាតិ', 'Ethnicity', { max: 60 })}
            {athlete && box('email', 'អ៊ីមែល', 'E-mail', { type: 'email' })}
            {athlete && <>
              {box('father_name', 'ឪពុកឈ្មោះ', "Father's name")}{box('father_job', 'មុខរបរឪពុក', "Father's occupation")}
              {box('mother_name', 'ម្ដាយឈ្មោះ', "Mother's name")}{box('mother_job', 'មុខរបរម្ដាយ', "Mother's occupation")}
            </>}
          </Section>

          <Section no="៣" title={L('ទីកន្លែងកំណើត', 'Place of birth')}>{place('birth_place')}</Section>

          <Section no="៤-៥" title={L('ក្រុមឈាម និងទំហំ', 'Blood group and sizes')}>
            {choice('blood_group', 'ក្រុមឈាម', 'Blood group', ['A', 'B', 'AB', 'O'].map((g) => [g, g]))}
            {box('height_cm', 'កម្ពស់ (ស.ម)', 'Height (cm)', { type: 'number', min: 50, max: 260, step: '0.1', inputMode: 'decimal' })}
            {box('weight_kg', 'ទម្ងន់ (គ.ក)', 'Weight (kg)', { type: 'number', min: 15, max: 300, step: '0.1', inputMode: 'decimal' })}
            {box('shoe_size', 'ទំហំស្បែកជើង', 'Shoe size', { max: 10 })}{box('shirt_size', 'ទំហំអាវ', 'Shirt size', { max: 10 })}{box('pants_size', 'ទំហំខោ', 'Trouser size', { max: 10 })}
          </Section>

          {athlete ? (
            <Section no="៦-៨" title={L('កីឡា និងលទ្ធផល', 'Sport and results')}>
              {box('discipline', 'វិញ្ញាសា', 'Discipline / event')}
              {box('best_result.result', 'ឯតទគ្គកម្មល្អបំផុតចុងក្រោយ', 'Latest best result')}{box('best_result.discipline', 'លើវិញ្ញាសា', 'In discipline')}
              {box('best_result.competition', 'ក្នុងការប្រកួត', 'At competition', { max: 160 })}{box('best_result.venue', 'ទីកន្លែងប្រកួត', 'Venue')}
              {year('started_year', 'ចាប់ផ្ដើមហ្វឹកហាត់នៅឆ្នាំ', 'Started training in')}{box('club', 'ក្នុងក្លឹប ឬសមាគម', 'Club or association', { max: 160 })}
              {year('national_team_year', 'ជាប់ជម្រើសជាតិឆ្នាំ', 'In the national team since')}
            </Section>
          ) : (
            <>
              <Section no="៦-៧" title={L('កីឡា និងការបង្ហាត់', 'Sport and coaching')}>
                {box('discipline', 'វិញ្ញាសា', 'Discipline / event')}
                {year('started_year', 'ចូលបង្ហាត់នៅឆ្នាំ', 'Started coaching in')}{box('club', 'ក្នុងសមាគម ឬក្លឹប', 'Association or club', { max: 160 })}
                {year('national_team_year', 'ជាប់ជាគ្រូជម្រើសជាតិឆ្នាំ', 'National team coach since')}
              </Section>
              <Section no="៨" title={L('សញ្ញាបត្រ ឬលិខិតបញ្ជាក់គ្រូបង្វឹកជាតិ ឬអន្តរជាតិ', 'National or international coaching certificates')}>
                {choice('has_certificates', 'មានសញ្ញាបត្រ', 'Holds a certificate', [['yes', L('មាន', 'Yes')], ['no', L('គ្មាន', 'No')]])}
                {Array.from({ length: ROWS }, (_, i) => (
                  <div className="rec-row rec-span-full" key={i}>
                    {box(`certificates.${i}.name`, 'សញ្ញាបត្រ', 'Certificate', { max: 160 })}{year(`certificates.${i}.year`, 'ឆ្នាំ', 'Year')}{box(`certificates.${i}.issuer`, 'ផ្ដល់ជូនដោយ', 'Issued by', { max: 160 })}
                  </div>
                ))}
              </Section>
            </>
          )}

          <Section no="៩-១០" title={L('កម្រិតវប្បធម៌ និងភាសាបរទេស', 'Education and foreign language')}>
            {box('education_level', 'កម្រិតវប្បធម៌', 'Education level')}{box('foreign_language', 'ភាសាបរទេស', 'Foreign language', { max: 80 })}
            {choice('language_level', 'កម្រិតភាសា', 'Language level', Object.entries(LANGUAGE_LEVEL).map(([k, v]) => [k, L(...v)]))}
          </Section>

          <Section no="១១" title={L('មុខរបរបច្ចុប្បន្ន', 'Current occupation')}>
            {choice('occupation', 'មុខរបរ', 'Occupation', Object.entries(OCCUPATION).map(([k, v]) => [k, L(...v)]))}
            {p.occupation === 'student' && <>
              {box('school.grade', 'ថ្នាក់ទី', 'Grade', { max: 20 })}{box('school.class_name', 'ថ្នាក់ (ក/ខ/គ ឬ A/B/C)', 'Class (A/B/C)', { max: 20 })}
              {choice('school.shift', 'វេនសិក្សា', 'Shift', options(SHIFT))}{box('school.name', 'នៃ (សាលា)', 'School', { max: 160 })}
              {box('school.academic_year', 'ឆ្នាំសិក្សា', 'Academic year', { max: 20, placeholder: '2025-2026' })}{box('school.province', 'រាជធានី/ខេត្ត', 'Capital / Province', { max: 80 })}
            </>}
            {p.occupation === 'university' && <>
              {box('university.year', 'និស្សិតឆ្នាំទី', 'Year', { max: 20 })}{box('university.generation', 'ជំនាន់ទី', 'Generation', { max: 20 })}
              {choice('university.class_days', 'ថ្នាក់', 'Class days', options(CLASS_DAYS))}{choice('university.shift', 'វេនសិក្សា', 'Shift', options(SHIFT))}{box('university.major', 'ឯកទេស', 'Major')}{box('university.name', 'នៃ (សាកលវិទ្យាល័យ)', 'University', { max: 160 })}
              {box('university.academic_year', 'ឆ្នាំសិក្សា', 'Academic year', { max: 20, placeholder: '2025-2026' })}{box('university.province', 'រាជធានី/ខេត្ត', 'Capital / Province', { max: 80 })}
            </>}
            {WORKING.includes(p.occupation) && <>
              {box('work.position', CIVIL.includes(p.occupation) ? 'មុខតំណែងក្នុងអង្គភាព' : 'តួនាទី', 'Position')}
              {CIVIL.includes(p.occupation) && <>
                {box('work.office', 'ការិយាល័យ', 'Office', { max: 160, placeholder: p.work?.unit || undefined })}{box('work.department', 'នាយកដ្ឋាន', 'Department', { max: 160 })}
                {box('work.general_department', 'អគ្គនាយកដ្ឋាន', 'General department', { max: 160 })}
              </>}
              {(!CIVIL.includes(p.occupation) || r.profile?.work?.unit) && box('work.unit', 'អង្គភាព ឬកន្លែងធ្វើការ', 'Unit or workplace', { max: 160 })}
              {box('work.ministry', 'ក្រសួង', 'Ministry', { max: 160 })}{box('work.province', 'រាជធានី/ខេត្ត', 'Capital / Province', { max: 80 })}
            </>}
          </Section>

          <Section no="១២-១៤" title={L('ស្ថានភាពគ្រួសារ និងឯកសារអត្តសញ្ញាណ', 'Family status and identity documents')}>
            {choice('marital_status', 'ស្ថានភាពគ្រួសារ', 'Family status', Object.entries(MARITAL).map(([k, v]) => [k, L(...v)]))}
            {box('id_card_no', 'អត្តសញ្ញាណប័ណ្ណលេខ', 'ID card number', { max: 30, placeholder: r.national_id || undefined,
              hint: r.national_id ? L('បើទុកទទេ នឹងប្រើលេខពីទម្រង់ចុះឈ្មោះ', 'If empty, the number from the registration form is used') : undefined })}
            {box('id_card_expiry', 'សុពលភាពអត្តសញ្ញាណប័ណ្ណ', 'ID card valid until', { type: 'date' })}
            {box('passport_no', 'លិខិតឆ្លងដែនលេខ', 'Passport number', { max: 30, hint: L('បើទុកទទេ នឹងប្រើលិខិតឆ្លងដែនដែលបានចុះក្នុងប្រព័ន្ធ', 'If empty, the passport registered in the system is used') })}
            {box('passport_expiry', 'សុពលភាពលិខិតឆ្លងដែន', 'Passport valid until', { type: 'date' })}
          </Section>

          <Section no="១៥" title={L('អាសយដ្ឋានបច្ចុប្បន្ន', 'Current address')}>{place('address')}</Section>

          <Section no="១៧" title={athlete ? L('ប្រកួតជើងឯកទូទាំងប្រទេសចុងក្រោយ', 'Latest national championship') : L('ដឹកនាំប្រកួតជើងឯកទូទាំងប្រទេសចុងក្រោយ', 'Latest national championship led')}>
            {year('national_championship.year', 'នៅឆ្នាំ', 'Year')}{athlete && box('national_championship.discipline', 'វិញ្ញាសា', 'Discipline')}
            {box('national_championship.venue', 'ទីកន្លែងប្រកួត', 'Venue')}{box('national_championship.rank', 'ចំណាត់ថ្នាក់លេខ', 'Rank', { max: 60 })}
          </Section>

          <Section no="១៨" title={athlete ? L('ប្រកួតកីឡាស៊ីហ្គេម (SEA Games)', 'SEA Games') : L('ដឹកនាំការប្រកួតកីឡាស៊ីហ្គេម (SEA Games)', 'SEA Games led')}>
            {choice('sea_participated', 'ធ្លាប់ចូលរួម', 'Has taken part', yesNo)}
            {Array.from({ length: ROWS }, (_, i) => (
              <div className="rec-row rec-row--4 rec-span-full" key={i}>
                {box(`sea_games.${i}.edition`, 'លើកទី', 'Edition', { max: 20 })}{year(`sea_games.${i}.year`, 'នៅឆ្នាំ', 'Year')}
                {box(`sea_games.${i}.country`, 'ប្រទេស', 'Country', { max: 80 })}{box(`sea_games.${i}.result`, 'ចំណាត់ថ្នាក់ ឬមេដាយ', 'Rank or medal', { max: 80 })}
              </div>
            ))}
          </Section>

          {para && (
            <Section no="១៨" title={athlete ? L('ប្រកួតកីឡាអាស៊ានប៉ារ៉ាហ្គេម (ASEAN Para Games)', 'ASEAN Para Games') : L('ដឹកនាំការប្រកួតកីឡាអាស៊ានប៉ារ៉ាហ្គេម (ASEAN Para Games)', 'ASEAN Para Games led')}
              hint={L('បោះពុម្ពលើសលាកបត្ររបស់ក្រុមជនពិការ ជំនួសកីឡាស៊ីហ្គេម។', 'Printed on the para teams’ individual record in place of the SEA Games.')}>
              {choice('para_participated', 'ធ្លាប់ចូលរួម', 'Has taken part', yesNo)}
              {Array.from({ length: ROWS }, (_, i) => (
                <div className="rec-row rec-row--4 rec-span-full" key={i}>
                  {box(`para_games.${i}.edition`, 'លើកទី', 'Edition', { max: 20 })}{year(`para_games.${i}.year`, 'នៅឆ្នាំ', 'Year')}
                  {box(`para_games.${i}.country`, 'ប្រទេស', 'Country', { max: 80 })}{box(`para_games.${i}.result`, 'ចំណាត់ថ្នាក់ ឬមេដាយ', 'Rank or medal', { max: 80 })}
                </div>
              ))}
            </Section>
          )}

          <Section no="១៩" title={athlete ? L('ការប្រកួតកីឡាអន្តរជាតិនានា', 'Other international competitions') : L('ដឹកនាំការប្រកួតកីឡាអន្តរជាតិផ្សេងៗ', 'Other international competitions led')}>
            {choice('intl_participated', 'ធ្លាប់ចូលរួម', 'Has taken part', yesNo)}
            {Array.from({ length: ROWS }, (_, i) => (
              <div className={`rec-row ${athlete ? '' : 'rec-row--4'} rec-span-full`} key={i}>
                {box(`international.${i}.competition`, 'ការប្រកួត', 'Competition', { max: 160 })}{!athlete && year(`international.${i}.year`, 'ឆ្នាំ', 'Year')}
                {box(`international.${i}.country`, 'នៅប្រទេស', 'Country', { max: 80 })}{box(`international.${i}.result`, 'ចំណាត់ថ្នាក់ ឬមេដាយ', 'Rank or medal', { max: 80 })}
              </div>
            ))}
          </Section>

          <div className="hform__foot rec__foot">
            <button type="button" className="nstc-btn" onClick={() => nav(back)}>{L('ត្រឡប់', 'Back')}</button>
            <button type="submit" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy ? <Spinner /> : <Save />}{L('រក្សាទុក', 'Save')}</button>
          </div>
        </form>
      </Panel>
    </>
  );
}
