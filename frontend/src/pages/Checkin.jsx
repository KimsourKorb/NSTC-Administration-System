// Check-in with the QR code on the front of the ID card (bottom-left corner).
//   Scan: a phone or tablet camera (or a handheld USB scanner, which types the code) records training attendance,
//         cafeteria meals (once each per day) and dormitory check-in. The photo shows so staff can see it is the right person.
//   Kitchen: meals served on a day, per meal and organization, with the usual numbers (scanning staff see it too).
//   Reports: per day and per person for a period, with Excel / PDF export, and athletes who keep missing training.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import jsQR from 'jsqr';
import { ScanLine, Camera, CameraOff, UtensilsCrossed, Dumbbell, BedDouble, CheckCircle2, AlertTriangle, XCircle, BarChart3, Keyboard, History } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n } from '../lib/i18n.jsx';
import { useFetch, useOptions } from '../lib/hooks.js';
import { fmtDate, fmtNum } from '../lib/format.js';
import { Panel, PageHeader, Loading, ErrorState, EmptyState, Spinner, ExportButtons, Tabs } from '../components/ui.jsx';

const POINT = { training: ['ហ្វឹកហាត់', 'Training', Dumbbell], meal: ['អាហារដ្ឋាន', 'Cafeteria', UtensilsCrossed], dormitory: ['អន្តេវាសិកដ្ឋាន', 'Dormitory', BedDouble] };
const MEAL = { breakfast: ['អាហារពេលព្រឹក', 'Breakfast'], lunch: ['អាហារថ្ងៃត្រង់', 'Lunch'], dinner: ['អាហារពេលល្ងាច', 'Dinner'] };
const SAME_CODE_MS = 4000; // the camera sees the same card many times a second
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

/** A short tone: high for "go", low twice for "stop". Created on a tap, so browsers allow it. */
function useBeep() {
  const ctx = useRef(null);
  const unlock = useCallback(() => { try { ctx.current ||= new (window.AudioContext || /** @type {any} */ (window).webkitAudioContext)(); ctx.current.resume?.(); } catch { /* no audio */ } }, []);
  const beep = useCallback((good) => {
    const a = ctx.current; if (!a) return;
    const tones = good ? [[880, 0, 0.12]] : [[330, 0, 0.15], [330, 0.2, 0.15]];
    for (const [f, at, len] of tones) {
      const o = a.createOscillator(); const g = a.createGain();
      o.frequency.value = f; g.gain.value = 0.15; o.connect(g); g.connect(a.destination);
      o.start(a.currentTime + at); o.stop(a.currentTime + at + len);
    }
    try { navigator.vibrate?.(good ? 80 : [120, 80, 120]); } catch { /* no vibration */ }
  }, []);
  return { unlock, beep };
}

export default function Checkin() {
  const { L } = useI18n();
  const { can } = useAuth();
  const { tab } = useParams();
  const navigate = useNavigate();
  const today = useFetch('/checkin/today');
  const canScan = can('checkin.create'); const canView = can('checkin.view');
  if (!tab && !canScan) return <Navigate to="/checkin/reports" replace />;
  if (tab === 'reports' && !canView) return <Navigate to="/checkin" replace />;
  if (tab && !['reports', 'kitchen'].includes(tab)) return <Navigate to="/checkin" replace />;
  const tabs = [
    canScan && { key: 'scan', icon: ScanLine, label: L('ស្កេន', 'Scan') },
    { key: 'kitchen', icon: UtensilsCrossed, label: L('អាហារដ្ឋាន', 'Kitchen') },
    canView && { key: 'reports', icon: BarChart3, label: L('របាយការណ៍', 'Reports') },
  ].filter(Boolean);
  const current = tab || 'scan';
  return (
    <>
      <PageHeader title={L('ស្កេនចូល', 'Check-in')} icon={ScanLine} />
      {tabs.length > 1 && <Tabs value={current} onChange={(k) => navigate(k === 'scan' ? '/checkin' : `/checkin/${k}`)} tabs={tabs} />}
      {current === 'reports' ? <Reports tz={today.data?.timezone} /> : current === 'kitchen' ? <Kitchen tz={today.data?.timezone} /> : <Scanner today={today} />}
    </>
  );
}

/* ---------------------------------------------------------------- scanning */

function Scanner({ today }) {
  const { L, nm } = useI18n();
  const tz = today.data?.timezone;
  const [point, setPoint] = useState(() => (POINT[store.get('nstc.checkin.point')] ? store.get('nstc.checkin.point') : 'training'));
  const [meal, setMeal] = useState(''); // '' = the meal being served now
  const [camera, setCamera] = useState('off'); // off | starting | on | denied
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [recent, setRecent] = useState([]);
  const [typed, setTyped] = useState('');
  const video = useRef(null); const stream = useRef(null); const timer = useRef(null); const last = useRef({ code: '', at: 0 });
  const busyRef = useRef(false); const input = useRef(null);
  const { unlock, beep } = useBeep();
  const current = today.data?.current_meal || null;
  const servingMeal = meal || current;

  // The current meal changes during the day: check the time every minute.
  useEffect(() => { const t = setInterval(() => today.reload(), 60_000); return () => clearInterval(t); }, [today.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { store.set('nstc.checkin.point', point); }, [point]);

  const submit = useCallback(async (code) => {
    const now = Date.now();
    if (!code || busyRef.current || (code === last.current.code && now - last.current.at < SAME_CODE_MS)) return;
    last.current = { code, at: now }; busyRef.current = true; setBusy(true);
    try {
      const r = await api.post('/checkin/scan', { code, point, meal: point === 'meal' ? meal || null : null });
      setResult({ ...r, at: new Date() });
      beep(r.result === 'ok');
      if (r.person) setRecent((list) => [{ ...r, at: new Date(), key: now }, ...list].slice(0, 12));
    } catch (err) {
      setResult({ result: 'error', message: err.message, at: new Date() }); beep(false);
    } finally { busyRef.current = false; setBusy(false); }
  }, [point, meal, beep]);

  const stop = useCallback(() => {
    clearTimeout(timer.current);
    stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null;
    setCamera((c) => (c === 'denied' ? c : 'off'));
  }, []);
  useEffect(() => stop, [stop]);

  const canvasRef = useRef(/** @type {HTMLCanvasElement|null} */ (null)); // reused for every frame
  const scanFrame = useCallback(() => {
    const v = video.current;
    if (v && v.readyState >= 2 && v.videoWidth && !busyRef.current) {
      const w = Math.min(640, v.videoWidth); const h = Math.round((v.videoHeight / v.videoWidth) * w);
      const c = canvasRef.current ||= document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(v, 0, 0, w, h);
      const found = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
      if (found?.data) submit(found.data.trim());
    }
    timer.current = setTimeout(scanFrame, 120);
  }, [submit]);
  // Keep the loop on the latest submit (point or meal changed).
  useEffect(() => { if (camera === 'on') { clearTimeout(timer.current); timer.current = setTimeout(scanFrame, 120); } }, [camera, scanFrame]);

  const start = async () => {
    unlock();
    if (!navigator.mediaDevices?.getUserMedia) { setCamera('denied'); return; }
    setCamera('starting');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      video.current.srcObject = stream.current;
      await video.current.play();
      setCamera('on');
    } catch { stop(); setCamera('denied'); }
  };

  const typedSubmit = (e) => { e.preventDefault(); unlock(); const v = typed.trim(); setTyped(''); last.current = { code: '', at: 0 }; submit(v); input.current?.focus(); };

  return (
    <div className="checkin">
      <div className="checkin__main">
        <Panel title={L('កន្លែងស្កេន', 'Where you are scanning')} icon={ScanLine} className="checkin__where">
          <div className="seg checkin__points" role="group" aria-label={L('កន្លែងស្កេន', 'Where you are scanning')}>
            {Object.entries(POINT).map(([k, [km, en, Icon]]) => (
              <button key={k} type="button" className={point === k ? 'is-on' : ''} aria-pressed={point === k} onClick={() => setPoint(k)}><Icon size={16} />{L(km, en)}</button>))}
          </div>
          {point === 'meal' && (
            <div className="checkin__meal">
              <div className="seg" role="group" aria-label={L('អាហារ', 'Meal')}>
                <button type="button" className={!meal ? 'is-on' : ''} aria-pressed={!meal} onClick={() => setMeal('')}>
                  {L('តាមម៉ោង', 'By the time')}{current ? ` (${L(...MEAL[current])})` : ''}</button>
                {Object.entries(MEAL).map(([k, v]) => <button key={k} type="button" className={meal === k ? 'is-on' : ''} aria-pressed={meal === k} onClick={() => setMeal(k)}>{L(...v)}</button>)}
              </div>
              <p className="nstc-field__hint">{servingMeal
                ? L(`កំពុងបម្រើ៖ ${L(...MEAL[servingMeal])}។ ម្នាក់ទទួលបានម្ដងក្នុងមួយថ្ងៃ។`, `Serving: ${MEAL[servingMeal][1]}. Each person once a day.`)
                : L('ឥឡូវនេះមិនមែនម៉ោងបម្រើអាហារទេ។ ជ្រើសអាហារ ប្រសិនបើត្រូវបម្រើក្រៅម៉ោង។', 'No meal is being served at this time. Choose a meal to serve one outside its hours.')}
                {today.data && <> · {Object.entries(today.data.meal_times).map(([k, v]) => `${L(...MEAL[k])} ${v}`).join(' · ')}</>}</p>
            </div>
          )}
        </Panel>

        <Panel title={`${L('ស្កេនប័ណ្ណ', 'Scan a card')} · ${L(POINT[point][0], POINT[point][1])}${point === 'meal' && servingMeal ? ` · ${L(...MEAL[servingMeal])}` : ''}`} icon={Camera} className="mt checkin__scan">
          <div className={`checkin__camera ${camera === 'on' ? 'is-on' : ''}`}>
            <video ref={video} muted playsInline aria-label={L('កាមេរ៉ា', 'Camera')} />
            {camera !== 'on' && (
              <div className="checkin__camera-off">
                {camera === 'denied'
                  ? <p>{L('មិនអាចបើកកាមេរ៉ាបានទេ។ សូមអនុញ្ញាតកាមេរ៉ាក្នុងកម្មវិធីរុករក ឬប្រើម៉ាស៊ីនស្កេន ឬវាយលេខកូដខាងក្រោម។', 'The camera could not be opened. Allow the camera in the browser, or use a handheld scanner or type the code below.')}</p>
                  : <p>{L('ដាក់កូដ QR នៅជ្រុងខាងក្រោមខាងឆ្វេងនៃប័ណ្ណ នៅមុខកាមេរ៉ា។', 'Hold the QR code in the bottom-left corner of the card in front of the camera.')}</p>}
                <button type="button" className="nstc-btn nstc-btn--primary" onClick={start} disabled={camera === 'starting'} aria-busy={camera === 'starting'}>
                  {camera === 'starting' ? <Spinner /> : <Camera />}{L('បើកកាមេរ៉ា', 'Start the camera')}</button>
              </div>
            )}
            {camera === 'on' && <span className="checkin__frame" aria-hidden="true" />}
          </div>
          <div className="checkin__controls">
            {camera === 'on' && <button type="button" className="nstc-btn" onClick={stop}><CameraOff />{L('បិទកាមេរ៉ា', 'Stop the camera')}</button>}
            <form className="checkin__typed" onSubmit={typedSubmit}>
              <label htmlFor="ck-code" className="sr-only">{L('កូដ', 'Code')}</label>
              <Keyboard size={16} aria-hidden="true" />
              <input id="ck-code" ref={input} className="nstc-input" autoComplete="off" spellCheck="false" maxLength={200} value={typed} onChange={(e) => setTyped(e.target.value)}
                placeholder={L('ម៉ាស៊ីនស្កេន ឬវាយកូដ ហើយចុច Enter', 'Handheld scanner, or type the code and press Enter')} />
              <button type="submit" className="nstc-btn" disabled={!typed.trim() || busy}>{L('ពិនិត្យ', 'Check')}</button>
            </form>
          </div>
        </Panel>
      </div>

      <div className="checkin__side">
        <ScanResult result={result} busy={busy} tz={tz} />
        {recent.length > 0 && (
          <Panel title={L('ស្កេនថ្មីៗលើឧបករណ៍នេះ', 'Recent scans on this device')} icon={History} className="mt" bodyClass="">
            <ul className="checkin__recent">
              {recent.map((r) => (
                <li key={r.key} className={`is-${tone(r.result)}`}>
                  <span>{nm(r.person, 'full_name')}</span>
                  <span className="nstc-field__hint">{time(r.at, tz)} · {L(...resultText(r, tz).short)}</span>
                </li>))}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  );
}

const tone = (r) => (r === 'ok' ? 'ok' : ['already', 'repeat'].includes(r) ? 'warn' : 'bad');
/** HH:MM on the Centre's clock (setting locale.timezone), whatever the device's own time zone. */
const time = (d, tz) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(tz ? { timeZone: tz } : {}) });
const day = (d, tz) => new Date(d).toLocaleDateString('en-CA', tz ? { timeZone: tz } : {});

function resultText(r, tz) {
  const meal = r.meal ? MEAL[r.meal] : null;
  const earlier = r.earlier_at ? time(r.earlier_at, tz) : '';
  switch (r.result) {
    case 'ok':
      if (r.point === 'meal') return { title: [`${meal[0]}៖ អនុញ្ញាត`, `${meal[1]}: go ahead`], short: [`${meal[0]} ✓`, `${meal[1]} ✓`] };
      if (r.point === 'dormitory') return { title: ['បានចុះឈ្មោះចូលអន្តេវាសិកដ្ឋាន', 'Dormitory check-in recorded'], short: ['អន្តេវាសិកដ្ឋាន ✓', 'Dormitory ✓'] };
      return { title: ['បានកត់ត្រាវត្តមានហ្វឹកហាត់', 'Training attendance recorded'], short: ['ហ្វឹកហាត់ ✓', 'Training ✓'] };
    case 'already': return { title: [`បានទទួល${meal[0]}រួចហើយ នៅម៉ោង ${earlier}`, `Already had ${meal[1].toLowerCase()} today, at ${earlier}`], short: ['ទទួលរួចហើយ', 'Already served'] };
    case 'repeat': return { title: [`បានស្កេនរួចហើយ នៅម៉ោង ${earlier}`, `Already scanned at ${earlier}`], short: ['ស្កេនម្ដងទៀត', 'Repeat'] };
    case 'replaced': return { title: ['ប័ណ្ណនេះត្រូវបានជំនួសហើយ៖ មិនអាចប្រើបានទៀតទេ', 'This card was replaced: it no longer works'], short: ['ប័ណ្ណចាស់', 'Old card'] };
    case 'inactive': return { title: ['សមាជិកនេះមិនសកម្ម', 'This person is not active'], short: ['មិនសកម្ម', 'Not active'] };
    case 'no_meal': return { title: ['ឥឡូវនេះមិនមែនម៉ោងបម្រើអាហារទេ', 'No meal is being served now'], short: ['ក្រៅម៉ោង', 'Outside meal times'] };
    case 'other_organization': return { title: ['ប័ណ្ណនេះជារបស់អង្គភាពផ្សេង', 'This card belongs to another organization'], short: ['អង្គភាពផ្សេង', 'Other organization'] };
    case 'unknown': return { title: ['មិនមែនជាប័ណ្ណរបស់មជ្ឈមណ្ឌលទេ', 'Not a Centre ID card'], short: ['មិនស្គាល់', 'Unknown'] };
    default: return { title: ['មិនអាចកត់ត្រាបានទេ', 'The scan could not be recorded'], short: ['កំហុស', 'Error'] };
  }
}

function ScanResult({ result, busy, tz }) {
  const { L } = useI18n();
  if (!result) {
    return (
      <Panel title={L('លទ្ធផល', 'Result')} icon={CheckCircle2}>
        <p className="nstc-field__hint">{busy ? <Spinner /> : L('លទ្ធផលនៃការស្កេននឹងបង្ហាញនៅទីនេះ ជាមួយរូបថតរបស់សមាជិក។', 'The result of each scan shows here, with the person’s photo.')}</p>
      </Panel>
    );
  }
  const t = tone(result.result); const text = resultText(result, tz);
  const Icon = t === 'ok' ? CheckCircle2 : t === 'warn' ? AlertTriangle : XCircle;
  const p = result.person;
  return (
    <section className={`checkin__result is-${t}`} aria-live="assertive" aria-atomic="true">
      <h2 className="checkin__verdict"><Icon aria-hidden="true" />{L(...text.title)}</h2>
      {result.message && <p>{result.message}</p>}
      {p && (
        <div className="checkin__person">
          {p.photo ? <img src={p.photo} alt={L(`រូបថត ${p.full_name_km}`, `Photo of ${p.full_name_en}`)} /> : <div className="checkin__nophoto">{L('គ្មានរូបថត', 'No photo')}</div>}
          <div>
            <strong className="checkin__name">{p.full_name_km}</strong>
            <div>{p.full_name_en}</div>
            <div className="nstc-field__hint">{L(...p.role)}{p.team ? ` · ${L(...p.team)}` : ''}</div>
            {(p.sport[0] || p.sport[1]) && <div className="nstc-field__hint">{L(...p.sport) || p.sport[0] || p.sport[1]}</div>}
            {(p.organization[0] || p.organization[1]) && <div className="nstc-field__hint">{L(...p.organization) || p.organization[0] || p.organization[1]}</div>}
          </div>
        </div>
      )}
      <p className="nstc-field__hint">{time(result.at, tz)}{busy ? ' · …' : ''}</p>
    </section>
  );
}

/* ---------------------------------------------------------------- kitchen */

/** Meals served on a day, for the kitchen: per meal (with the usual numbers), per organization, and the week. */
function Kitchen({ tz }) {
  const { L } = useI18n();
  const [date, setDate] = useState(() => day(Date.now(), tz || CENTRE_TZ));
  const k = useFetch('/checkin/kitchen', { date });
  const d = k.data;
  const isToday = Boolean(d && d.date === d.today);
  // While it shows today, the numbers follow the scans.
  useEffect(() => {
    if (!isToday) return undefined;
    const t = setInterval(() => k.reload(), 60_000);
    return () => clearInterval(t);
  }, [isToday, k.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const usual = (m) => (d.average.days ? L(`ជាធម្មតា ${d.average[m]}`, `Usually ${d.average[m]}`) : '');
  return (
    <>
      <Panel title={L('អាហារដ្ឋាន៖ អាហារបានបម្រើ', 'Cafeteria: meals served')} icon={UtensilsCrossed} className="mt"
        actions={<ExportButtons url="/checkin/kitchen" params={{ date }} />}>
        <div className="kitchen__date">
          <div className="nstc-field"><label htmlFor="ck-kdate">{L('ថ្ងៃ', 'Date')}</label>
            <input id="ck-kdate" className="nstc-input" type="date" value={date} max={d?.today} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
          {d && !isToday && <button type="button" className="nstc-btn" onClick={() => setDate(d.today)}>{L('ថ្ងៃនេះ', 'Today')}</button>}
          {isToday && <span className="nstc-field__hint">{L('ថ្ងៃនេះ៖ ចំនួនធ្វើបច្ចុប្បន្នភាពរៀងរាល់នាទី។', 'Today: the numbers update every minute.')}</span>}
        </div>
        {k.loading && !d ? <Loading /> : k.error ? <ErrorState error={k.error} onRetry={k.reload} /> : (
          <div className="kitchen__meals">
            {Object.keys(MEAL).map((m) => (
              <div key={m} className={`kitchen__meal ${d.current_meal === m ? 'is-now' : ''}`}>
                <span className="kitchen__label">{L(...MEAL[m])}{d.current_meal === m && <span className="kitchen__now">{L('កំពុងបម្រើ', 'Serving now')}</span>}</span>
                <strong className="kitchen__count">{fmtNum(d.meals[m])}</strong>
                <span className="nstc-field__hint">{[d.meal_times[m], usual(m)].filter(Boolean).join(' · ')}</span>
              </div>
            ))}
            <div className="kitchen__meal is-total">
              <span className="kitchen__label">{L('សរុប', 'Total')}</span>
              <strong className="kitchen__count">{fmtNum(d.meals.total)}</strong>
              <span className="nstc-field__hint">{d.average.days ? L(`ជាធម្មតា ${d.average.total} (មធ្យមនៃ ${d.average.days} ថ្ងៃមុន)`, `Usually ${d.average.total} (average of the previous ${d.average.days} days)`) : L('គ្មានទិន្នន័យសម្រាប់ប្រៀបធៀប', 'Nothing to compare with yet')}</span>
            </div>
          </div>
        )}
      </Panel>
      {d && (
        <div className="kitchen__tables">
          <Panel title={L('តាមអង្គភាព', 'By organization')} icon={UtensilsCrossed} className="mt" bodyClass="">
            {!d.organizations.length ? <EmptyState title={L('មិនទាន់មានអាហារបានបម្រើនៅថ្ងៃនេះ', 'No meals served on this day yet')} /> : (
              <div className="nstc-tablewrap">
                <table className="nstc-table">
                  <thead><tr><th>{L('អង្គភាព', 'Organization')}</th>{Object.keys(MEAL).map((m) => <th key={m} className="num">{L(...MEAL[m])}</th>)}<th className="num">{L('សរុប', 'Total')}</th></tr></thead>
                  <tbody>{d.organizations.map((o) => (
                    <tr key={o.id ?? 'none'}><td>{L(o.name_km || o.name_en, o.name_en || o.name_km) || '—'}</td>
                      {Object.keys(MEAL).map((m) => <td key={m} className="num">{fmtNum(o[m])}</td>)}<td className="num"><strong>{fmtNum(o.total)}</strong></td></tr>))}</tbody>
                </table>
              </div>
            )}
          </Panel>
          <Panel title={L('៧ ថ្ងៃចុងក្រោយ', 'Last 7 days')} icon={History} className="mt" bodyClass="">
            <div className="nstc-tablewrap">
              <table className="nstc-table">
                <thead><tr><th>{L('ថ្ងៃ', 'Date')}</th>{Object.keys(MEAL).map((m) => <th key={m} className="num">{L(...MEAL[m])}</th>)}<th className="num">{L('សរុប', 'Total')}</th></tr></thead>
                <tbody>{[...d.week].reverse().map((w) => (
                  <tr key={w.date} className={w.total ? '' : 'is-muted'}><td>{fmtDate(w.date)}</td>
                    {Object.keys(MEAL).map((m) => <td key={m} className="num">{fmtNum(w[m])}</td>)}<td className="num"><strong>{fmtNum(w.total)}</strong></td></tr>))}</tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- missed training */

/** Athletes who missed several of their organization's training days in a row (the same list the warnings come from). */
function MissedTraining({ dept, showOrg }) {
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const a = useFetch('/checkin/absences', dept ? { department_id: dept } : {});
  if (a.loading && !a.data) return null;
  const n = a.data?.min_days;
  return (
    <Panel title={L('ខកខានហ្វឹកហាត់', 'Missed training')} icon={AlertTriangle} className="mt" bodyClass="">
      {a.error ? <ErrorState error={a.error} onRetry={a.reload} /> : n === 0 ? (
        <p className="checkin__note">{L('ការព្រមានត្រូវបានបិទ (ការកំណត់ប្រព័ន្ធ → ស្កេនចូល)។', 'Warnings are turned off (System settings → Check-in).')}</p>
      ) : !a.data.athletes.length ? (
        <EmptyState icon={CheckCircle2} title={L(`គ្មានកីឡាករខកខានហ្វឹកហាត់ ${n} ថ្ងៃជាប់គ្នាទេ`, `No athlete has missed ${n} training days in a row`)} />
      ) : (
        <div className="nstc-tablewrap">
          <table className="nstc-table">
            <thead><tr><th>{L('កីឡាករ', 'Athlete')}</th>{showOrg && <th>{L('អង្គភាព', 'Organization')}</th>}
              <th className="num">{L('ថ្ងៃខកខានជាប់គ្នា', 'Days missed in a row')}</th><th>{L('ហ្វឹកហាត់ចុងក្រោយ', 'Last at training')}</th></tr></thead>
            <tbody>{a.data.athletes.map((x) => (
              <tr key={x.id}>
                <td>{can('athletes.view') ? <Link to={`/athletes/${x.id}`}><strong>{x.full_name_km}</strong></Link> : <strong>{x.full_name_km}</strong>}<div className="nstc-field__hint">{x.full_name_en}</div></td>
                {showOrg && <td>{L(...x.organization) || x.organization[0]}</td>}
                <td className="num"><strong>{x.missed}</strong></td>
                <td>{x.last_came ? fmtDate(x.last_came) : L('មិនទាន់មកតាំងពីចុះឈ្មោះ', 'Not since registering')}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {n > 0 && <p className="checkin__note">{L(
        `បង្ហាញកីឡាករសកម្មដែលខកខាន ${n} ថ្ងៃហ្វឹកហាត់ ឬច្រើនជាងនេះជាប់គ្នា រហូតដល់ម្សិលមិញ។ ថ្ងៃហ្វឹកហាត់ គឺជាថ្ងៃដែលមានអ្នកណាម្នាក់ក្នុងអង្គភាពត្រូវបានស្កេននៅកន្លែងហ្វឹកហាត់ ដូច្នេះថ្ងៃសម្រាក មិនត្រូវបានរាប់ទេ។ អ្នកតំណាងអង្គភាព និងអ្នកគ្រប់គ្រងទទួលបានការជូនដំណឹងម្ដង។`,
        `Active athletes who missed ${n} or more of their organization’s training days in a row, up to yesterday. A training day is a day on which someone of the organization was scanned at training, so rest days do not count. The organization’s account and the Centre are notified once.`)}</p>}
    </Panel>
  );
}

/* ---------------------------------------------------------------- reports */

const CENTRE_TZ = 'Asia/Phnom_Penh'; // until /checkin/today answers with the configured zone

function Reports({ tz }) {
  const { L, nm } = useI18n();
  const { user } = useAuth();
  const system = user?.role?.scope !== 'department';
  const departments = useOptions(system ? '/departments/options' : null);
  const [from, setFrom] = useState(() => day(Date.now() - 6 * 86400000, tz || CENTRE_TZ));
  const [to, setTo] = useState(() => day(Date.now(), tz || CENTRE_TZ));
  const [dept, setDept] = useState('');
  const [page, setPage] = useState(1);
  const params = { from, to, ...(dept ? { department_id: dept } : {}) };
  const summary = useFetch('/checkin/summary', params);
  const scans = useFetch('/checkin/scans', { ...params, page, pageSize: 25 });
  useEffect(() => { setPage(1); }, [from, to, dept]);
  const d = summary.data;
  const totals = d?.days.reduce((t, x) => ({ breakfast: t.breakfast + x.breakfast, lunch: t.lunch + x.lunch, dinner: t.dinner + x.dinner }), { breakfast: 0, lunch: 0, dinner: 0 });

  return (
    <>
      <Panel title={L('រយៈពេល', 'Period')} icon={BarChart3} actions={<ExportButtons url="/checkin/export" params={params} />}>
        <div className="form-grid checkin__filters">
          <div className="nstc-field"><label htmlFor="ck-from">{L('ចាប់ពី', 'From')}</label><input id="ck-from" className="nstc-input" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></div>
          <div className="nstc-field"><label htmlFor="ck-to">{L('ដល់', 'To')}</label><input id="ck-to" className="nstc-input" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></div>
          {system && (
            <div className="nstc-field"><label htmlFor="ck-dept">{L('អង្គភាព', 'Organization')}</label>
              <select id="ck-dept" className="nstc-select" value={dept} onChange={(e) => setDept(e.target.value)}>
                <option value="">{L('ទាំងអស់ (អ្នកដែលបានស្កេន)', 'All (people scanned)')}</option>
                {departments.map((x) => <option key={x.id} value={x.id}>{nm(x)}</option>)}
              </select></div>
          )}
        </div>
        {summary.error && <ErrorState error={summary.error} onRetry={summary.reload} />}
      </Panel>

      <MissedTraining dept={dept} showOrg={system && !dept} />

      {summary.loading && !d ? <Loading /> : d && (
        <>
          <Panel title={L('ប្រចាំថ្ងៃ', 'By day')} icon={UtensilsCrossed} className="mt" bodyClass="">
            {!d.days.length ? <EmptyState title={L('គ្មានការស្កេនក្នុងរយៈពេលនេះ', 'No scans in this period')} /> : (
              <div className="nstc-tablewrap">
                <table className="nstc-table">
                  <thead><tr><th>{L('ថ្ងៃ', 'Date')}</th><th className="num">{L(...MEAL.breakfast)}</th><th className="num">{L(...MEAL.lunch)}</th><th className="num">{L(...MEAL.dinner)}</th>
                    <th className="num">{L('ហ្វឹកហាត់ (នាក់)', 'Training (people)')}</th><th className="num">{L('អន្តេវាសិកដ្ឋាន (នាក់)', 'Dormitory (people)')}</th></tr></thead>
                  <tbody>{d.days.map((x) => (
                    <tr key={x.date}><td>{fmtDate(x.date)}</td><td className="num">{fmtNum(x.breakfast)}</td><td className="num">{fmtNum(x.lunch)}</td><td className="num">{fmtNum(x.dinner)}</td>
                      <td className="num">{fmtNum(x.training)}</td><td className="num">{fmtNum(x.dormitory)}</td></tr>))}</tbody>
                  <tfoot><tr><th>{L('សរុបអាហារ', 'Meals in total')}</th><th className="num">{fmtNum(totals.breakfast)}</th><th className="num">{fmtNum(totals.lunch)}</th><th className="num">{fmtNum(totals.dinner)}</th><th /><th /></tr></tfoot>
                </table>
              </div>
            )}
          </Panel>

          <Panel title={L('តាមសមាជិក', 'By person')} icon={Dumbbell} className="mt" bodyClass="">
            {!d.people.length ? <EmptyState title={L('គ្មានសមាជិក', 'Nobody to show')}>{L('ជ្រើសអង្គភាព ដើម្បីឃើញសមាជិកទាំងអស់ រួមទាំងអ្នកដែលមិនបានស្កេន។', 'Choose an organization to see all its people, including those never scanned.')}</EmptyState> : (
              <div className="nstc-tablewrap">
                <table className="nstc-table">
                  <thead><tr><th>{L('ឈ្មោះ', 'Name')}</th><th>{L('តួនាទី', 'Role')}</th>{(system && !dept) && <th>{L('អង្គភាព', 'Organization')}</th>}
                    <th className="num">{L('ថ្ងៃហ្វឹកហាត់', 'Training days')}</th><th className="num">{L('អាហារ', 'Meals')}</th><th className="num">{L('យប់នៅអន្តេវាសិកដ្ឋាន', 'Dormitory days')}</th><th>{L('ស្កេនចុងក្រោយ', 'Last scan')}</th></tr></thead>
                  <tbody>{d.people.map((p) => (
                    <tr key={`${p.kind}:${p.id}`} className={p.training_days === 0 && p.meals === 0 && p.dormitory_days === 0 ? 'is-muted' : ''}>
                      <td><strong>{p.full_name_km}</strong><div className="nstc-field__hint">{p.full_name_en}</div></td>
                      <td>{L(...p.role)}</td>{(system && !dept) && <td>{L(...p.organization) || p.organization[0]}</td>}
                      <td className="num">{p.training_days}</td><td className="num">{p.meals}</td><td className="num">{p.dormitory_days}</td>
                      <td>{p.last_at ? `${fmtDate(day(p.last_at, tz))} ${time(p.last_at, tz)}` : '—'}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}

      <Panel title={L('ការស្កេនចុងក្រោយ', 'Latest scans')} icon={History} className="mt" bodyClass="">
        {scans.loading && !scans.data ? <Loading /> : scans.error ? <ErrorState error={scans.error} onRetry={scans.reload} /> : !scans.data.total ? <EmptyState title={L('គ្មានការស្កេន', 'No scans')} /> : (
          <>
            <div className="nstc-tablewrap">
              <table className="nstc-table">
                <thead><tr><th>{L('ពេលវេលា', 'Time')}</th><th>{L('ឈ្មោះ', 'Name')}</th><th>{L('កន្លែង', 'Where')}</th><th>{L('ស្កេនដោយ', 'Scanned by')}</th></tr></thead>
                <tbody>{scans.data.data.map((s) => (
                  <tr key={s.id}><td>{fmtDate(day(s.scanned_at, tz))} {time(s.scanned_at, tz)}</td><td>{nm(s, 'full_name')}</td>
                    <td>{L(POINT[s.point][0], POINT[s.point][1])}{s.meal ? ` · ${L(...MEAL[s.meal])}` : ''}</td><td>{L(s.scanned_by_km || s.scanned_by_en || '—', s.scanned_by_en || '—')}</td></tr>))}</tbody>
              </table>
            </div>
            <div className="checkin__pager">
              <span className="nstc-field__hint">{L(`${scans.data.total} ការស្កេន`, `${scans.data.total} scans`)}</span>
              <button type="button" className="nstc-btn nstc-btn--sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{L('មុន', 'Previous')}</button>
              <span>{page} / {scans.data.totalPages}</span>
              <button type="button" className="nstc-btn nstc-btn--sm" disabled={page >= scans.data.totalPages} onClick={() => setPage(page + 1)}>{L('បន្ទាប់', 'Next')}</button>
            </div>
          </>
        )}
      </Panel>
    </>
  );
}
