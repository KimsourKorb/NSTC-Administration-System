import { useState } from 'react';
import { User, Lock, Globe, ShieldCheck, KeyRound, Copy, Download } from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { useI18n } from '../lib/i18n.jsx';
import { usePublicSettings } from '../lib/settings.jsx';
import { api } from '../lib/api.js';
import { Spinner } from '../components/ui.jsx';

function PublicFrame({ children }) {
  const { L, lang, setLang } = useI18n();
  const s = usePublicSettings();
  return (
    <div className="nstc login">
      <header className="nstc-publicbar">
        <img src={s['institution.logo_url'] || '/brand/nstc-logo.png'} alt={L('និមិត្តសញ្ញា NSTC', 'NSTC crest')} className="login__crest" />
        <div className="nstc-publicbar__title">{lang === 'km' ? s['site.title_km'] : s['site.title_en']}</div>
        <span style={{ flex: 1 }} />
        <button className="nstc-lang" onClick={() => setLang(lang === 'km' ? 'en' : 'km')}><Globe size={16} />{lang === 'km' ? 'English' : 'ភាសាខ្មែរ'}</button>
      </header>
      {s['maintenance.enabled'] && <div className="maint-banner" role="status">{s['maintenance.message']}</div>}
      {children}
    </div>
  );
}

export default function Login() {
  const { login } = useAuth();
  const { L } = useI18n();
  const s = usePublicSettings();
  const [form, setForm] = useState({ login: '', password: '', remember: true });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!form.login || !form.password) { setError(L('សូមបញ្ចូលអ៊ីមែល ឬឈ្មោះអ្នកប្រើ និងពាក្យសម្ងាត់', 'Enter your e-mail or username and password')); return; }
    setBusy(true); setError(null);
    try { await login(form.login.trim(), form.password, form.remember); }
    catch (err) { setError(err.code === 'rate_limited' ? err.message : L('ឈ្មោះអ្នកប្រើ ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវ ឬគណនីត្រូវបានចាក់សោ', 'Invalid username or password, or the account is locked or inactive.')); }
    finally { setBusy(false); }
  };

  return (
    <PublicFrame>
      <div className="login__grid">
        <section className="login__intro">
          <div className="login__hero">
            <div>
              <h1 className="login__centre">{s['institution.name_km'] || 'មជ្ឈមណ្ឌលជាតិហ្វឹកហ្វឺនកីឡា'}</h1>
              <p className="login__lead">
                {L('មជ្ឈមណ្ឌលជាតិហ្វឹកហ្វឺនកីឡា ដើម្បីធ្វើឱ្យប្រសិទ្ធភាពនៅក្នុងវិស័យកីឡា និងធ្វើឱ្យកីឡានុភាពជាតិកាន់តែលើកកម្ពស់។ មជ្ឈមណ្ឌលជាតិហ្វឹកហ្វឺនកីឡា ត្រូវតែរៀបចំយ៉ាងណាឱ្យកីឡាផ្សារភ្ជាប់ទៅនឹងវិទ្យាសាស្ត្រ និងមានគម្រោងនៅក្នុងគោលនយោបាយជាតិ។',
                  'The National Sports Training Centre works to make the sports sector more effective and to raise national sporting performance, linking sport with science within national policy.')}
              </p>
            </div>
            <img src="/brand/nstc-logo.png" alt="" className="login__logo" />
          </div>
          <div className="login__cols">
            <div>
              <h2>{L('អំពី មជ្ឈមណ្ឌលជាតិហ្វឹកហ្វឺនកីឡា', 'About the National Sports Training Centre')}</h2>
              <p>{L('យើងតាមដានរាល់សកម្មភាពរបស់កីឡាករ ជើងឯក ពានរង្វាន់ និងព័ត៌មានសំខាន់ៗដែលពាក់ព័ន្ធនឹងពួកគេ។', 'We keep track of every athlete, champion and award, and the key information related to them.')}</p>
            </div>
            <div>
              <h2>{L('ភារកិច្ច/មុខងារ និងរចនាសម្ព័ន្ធអង្គភាព', 'Mission and structure')}</h2>
              <p>{L('ប្រមូលផ្តុំកីឡាករ-ការិនីជម្រើសជាតិគ្រប់ប្រភេទកីឡា ធ្វើការបំប៉នហាត់ហ្វឹកហ្វឺន ដើម្បីត្រៀមលក្ខណៈចូលរួមប្រកួតជាលក្ខណៈអន្តរជាតិ។', 'We bring together national-team athletes of every sport and train them to compete internationally.')}</p>
            </div>
          </div>
        </section>

        <section className="login__card nstc-panel" aria-labelledby="signin-title">
          <div className="nstc-panel__head"><h2 id="signin-title">{forgot ? L('ភ្លេចពាក្យសម្ងាត់', 'Forgot password') : L('ចូលប្រើប្រព័ន្ធ', 'Sign in')}</h2></div>
          {forgot ? <ForgotForm onBack={() => setForgot(false)} /> : (
            <form onSubmit={submit} noValidate>
              <div className="nstc-panel__body" style={{ display: 'grid', gap: 16 }}>
                {error && <div className="form-error" role="alert">{error}</div>}
                <div className="nstc-field">
                  <label htmlFor="login">{L('អ៊ីមែល ឬឈ្មោះអ្នកប្រើ', 'E-mail or username')}</label>
                  <div className="nstc-inputgroup">
                    <input id="login" className="nstc-input" autoComplete="username" value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value })} autoFocus />
                    <span className="nstc-inputgroup__addon"><User /></span>
                  </div>
                </div>
                <div className="nstc-field">
                  <label htmlFor="password">{L('ពាក្យសម្ងាត់', 'Password')}</label>
                  <div className="nstc-inputgroup">
                    <input id="password" type="password" className="nstc-input" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                    <span className="nstc-inputgroup__addon"><Lock /></span>
                  </div>
                  <button type="button" className="linkbtn" onClick={() => setForgot(true)}>{L('ភ្លេចពាក្យសម្ងាត់?', 'Forgot password?')}</button>
                </div>
                <label className="nstc-check"><input type="checkbox" checked={form.remember} onChange={(e) => setForm({ ...form, remember: e.target.checked })} />{L('រក្សាការចូល', 'Stay signed in')}</label>
              </div>
              <div className="login__foot">
                <button className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy && <Spinner />}{L('ចូល', 'Sign in')}</button>
              </div>
            </form>
          )}
        </section>
      </div>
    </PublicFrame>
  );
}

function ForgotForm({ onBack }) {
  const { L } = useI18n();
  const [login, setLogin] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    if (!login.trim()) return;
    setBusy(true); setError(null);
    try { await api.post('/auth/forgot', { login: login.trim() }); setDone(true); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit}>
      <div className="nstc-panel__body" style={{ display: 'grid', gap: 16 }}>
        {done ? (
          <div className="form-ok" role="status">{L('ប្រសិនបើគណនីមាន អ្នកគ្រប់គ្រងនឹងទទួលបានសំណើកំណត់ពាក្យសម្ងាត់ឡើងវិញ។ ពួកគេនឹងទាក់ទងអ្នកបន្ទាប់ពីផ្ទៀងផ្ទាត់អត្តសញ្ញាណ។', 'If the account exists, an administrator has been asked to reset the password. They will contact you after verifying your identity.')}</div>
        ) : (
          <>
            <p style={{ margin: 0, color: 'var(--ink-muted)' }}>{L('បញ្ចូលអ៊ីមែល ឬឈ្មោះអ្នកប្រើរបស់អ្នក។ អ្នកគ្រប់គ្រងប្រព័ន្ធនឹងទទួលបានសំណើ។', 'Enter your e-mail or username. A system administrator will receive the request.')}</p>
            {error && <div className="form-error" role="alert">{error}</div>}
            <div className="nstc-field">
              <label htmlFor="flogin">{L('អ៊ីមែល ឬឈ្មោះអ្នកប្រើ', 'E-mail or username')}</label>
              <input id="flogin" className="nstc-input" value={login} onChange={(e) => setLogin(e.target.value)} autoFocus />
            </div>
          </>
        )}
      </div>
      <div className="login__foot" style={{ justifyContent: 'space-between' }}>
        <button type="button" className="nstc-btn nstc-btn--ghost" onClick={onBack}>{L('ត្រឡប់ទៅចូល', 'Back to sign in')}</button>
        {!done && <button className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>{busy && <Spinner />}{L('ផ្ញើសំណើ', 'Send request')}</button>}
      </div>
    </form>
  );
}

/** Second-step screens: MFA verification, MFA enrolment, forced password change. */
export function AuthStep() {
  const { next, refresh, logout } = useAuth();
  const { L } = useI18n();
  return (
    <PublicFrame>
      <div className="step">
        <section className="nstc-panel">
          {next === 'mfa' && <MfaVerify onDone={refresh} />}
          {next === 'mfa_setup' && <MfaSetup onDone={refresh} />}
          {next === 'change_password' && <ChangePassword onDone={refresh} forced />}
          <div className="login__foot" style={{ justifyContent: 'flex-start' }}>
            <button className="nstc-btn nstc-btn--ghost" onClick={logout}>{L('ចាកចេញ', 'Sign out')}</button>
          </div>
        </section>
      </div>
    </PublicFrame>
  );
}

function CodeInput({ value, onChange }) {
  return <input className="nstc-input code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" value={value}
    onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-label="6-digit code" autoFocus />;
}

function MfaVerify({ onDone }) {
  const { L } = useI18n();
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [left, setLeft] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      if (!recovery) { await api.post('/auth/mfa/verify', { code }); await onDone(); return; }
      const res = await api.post('/auth/mfa/recover', { code });
      // Running low: say so before going on, so the person makes new codes or moves to a new phone.
      if (res.remaining <= 3) setLeft(res.remaining); else await onDone();
    }
    catch (err) { setError(err.message); setCode(''); }
    finally { setBusy(false); }
  };
  const toggle = () => { setRecovery(!recovery); setCode(''); setError(null); };
  if (left !== null) {
    return (
      <div>
        <div className="nstc-panel__head"><h2><ShieldCheck />{L('ការផ្ទៀងផ្ទាត់ពីរជំហាន', 'Two-step verification')}</h2></div>
        <div className="nstc-panel__body" style={{ display: 'grid', gap: 12 }}>
          <div className="form-error" role="alert">{L(`អ្នកនៅសល់លេខកូដសង្គ្រោះតែ ${left} ប៉ុណ្ណោះ។ សូមរៀបចំកម្មវិធីផ្ទៀងផ្ទាត់ថ្មី ឬបង្កើតលេខកូដថ្មីនៅក្នុង «គណនីរបស់ខ្ញុំ»។`, `You have only ${left} recovery code(s) left. Set up your authenticator again or make new codes in My account.`)}</div>
          <button className="nstc-btn nstc-btn--primary" onClick={onDone}>{L('បន្ត', 'Continue')}</button>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={submit}>
      <div className="nstc-panel__head"><h2><ShieldCheck />{L('ការផ្ទៀងផ្ទាត់ពីរជំហាន', 'Two-step verification')}</h2></div>
      <div className="nstc-panel__body" style={{ display: 'grid', gap: 12 }}>
        <p style={{ margin: 0 }}>{recovery
          ? L('បញ្ចូលលេខកូដសង្គ្រោះមួយដែលអ្នកបានរក្សាទុក។ លេខកូដនីមួយៗប្រើបានតែម្ដង។', 'Enter one of the recovery codes you saved. Each code works once.')
          : L('បញ្ចូលលេខកូដ ៦ ខ្ទង់ពីកម្មវិធីផ្ទៀងផ្ទាត់របស់អ្នក។', 'Enter the 6-digit code from your authenticator app.')}</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        {recovery
          ? <input className="nstc-input code-input code-input--recovery" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20}
              value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXXX-XXXXX" aria-label={L('លេខកូដសង្គ្រោះ', 'Recovery code')} autoFocus />
          : <CodeInput value={code} onChange={setCode} />}
        <button className="nstc-btn nstc-btn--primary" disabled={busy || (recovery ? code.replace(/[\s-]/g, '').length !== 10 : code.length !== 6)} aria-busy={busy}>{busy && <Spinner />}{L('ផ្ទៀងផ្ទាត់', 'Verify')}</button>
        <button type="button" className="nstc-btn nstc-btn--ghost" onClick={toggle}>{recovery
          ? L('ប្រើកម្មវិធីផ្ទៀងផ្ទាត់វិញ', 'Use the authenticator app instead')
          : L('បាត់ទូរស័ព្ទ? ប្រើលេខកូដសង្គ្រោះ', 'Lost your phone? Use a recovery code')}</button>
      </div>
    </form>
  );
}

/** The recovery codes, shown once, with copy and download, and a confirmation that they were saved. */
export function RecoveryCodes({ codes, onDone }) {
  const { L } = useI18n();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = `NSTC Admin – ${L('លេខកូដសង្គ្រោះ', 'recovery codes')}\n${new Date().toISOString().slice(0, 10)}\n\n${codes.join('\n')}\n`;
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); } catch { /* clipboard blocked: the codes are on screen */ } };
  const save = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = 'nstc-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p style={{ margin: 0 }}>{L('រក្សាទុកលេខកូដសង្គ្រោះទាំងនេះនៅកន្លែងសុវត្ថិភាព (ឧ. បោះពុម្ព ហើយទុកក្នុងទូចាក់សោ)។ ប្រសិនបើអ្នកបាត់ទូរស័ព្ទ លេខកូដនីមួយៗអាចប្រើចូលបានម្ដង។ វានឹងមិនបង្ហាញម្ដងទៀតទេ។',
        'Keep these recovery codes somewhere safe, such as printed in a locked drawer. If you lose your phone, each code signs you in once. They will not be shown again.')}</p>
      <ol className="recovery-codes">{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ol>
      <div className="row-actions" style={{ justifyContent: 'center' }}>
        <button type="button" className="nstc-btn" onClick={copy}><Copy />{copied ? L('បានចម្លង', 'Copied') : L('ចម្លង', 'Copy')}</button>
        <button type="button" className="nstc-btn" onClick={save}><Download />{L('ទាញយក', 'Download')}</button>
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        {L('ខ្ញុំបានរក្សាទុកលេខកូដទាំងនេះហើយ', 'I have saved these codes')}
      </label>
      <button type="button" className="nstc-btn nstc-btn--primary" disabled={!saved} onClick={onDone}>{L('បន្ត', 'Continue')}</button>
    </div>
  );
}

export function MfaSetup({ onDone, embedded = false }) {
  const { L } = useI18n();
  const [setup, setSetup] = useState(null);
  const [codes, setCodes] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true); setError(null);
    try { setSetup(await api.post('/auth/mfa/setup')); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const enable = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { setCodes((await api.post('/auth/mfa/enable', { code })).recoveryCodes); } catch (err) { setError(err.message); setCode(''); } finally { setBusy(false); }
  };
  if (codes) {
    return (
      <div>
        {!embedded && <div className="nstc-panel__head"><h2><ShieldCheck />{L('លេខកូដសង្គ្រោះ', 'Recovery codes')}</h2></div>}
        <div className={embedded ? '' : 'nstc-panel__body'}><RecoveryCodes codes={codes} onDone={onDone} /></div>
      </div>
    );
  }
  return (
    <form onSubmit={enable}>
      {!embedded && <div className="nstc-panel__head"><h2><ShieldCheck />{L('រៀបចំការផ្ទៀងផ្ទាត់ពីរជំហាន', 'Set up two-step verification')}</h2></div>}
      <div className={embedded ? '' : 'nstc-panel__body'} style={{ display: 'grid', gap: 12 }}>
        {!embedded && <p style={{ margin: 0 }}>{L('គណនីអ្នកគ្រប់គ្រងត្រូវការការផ្ទៀងផ្ទាត់ពីរជំហាន។ ប្រើកម្មវិធីដូចជា Google Authenticator ឬ Microsoft Authenticator។', 'Administrator accounts require two-step verification. Use an app such as Google Authenticator or Microsoft Authenticator.')}</p>}
        {error && <div className="form-error" role="alert">{error}</div>}
        {!setup ? (
          <button type="button" className="nstc-btn nstc-btn--primary" onClick={start} disabled={busy} aria-busy={busy}>{busy && <Spinner />}{L('ចាប់ផ្ដើម', 'Start setup')}</button>
        ) : (
          <>
            <ol className="steps">
              <li>{L('ស្កេនកូដ QR នេះដោយកម្មវិធីផ្ទៀងផ្ទាត់។', 'Scan this QR code with your authenticator app.')}</li>
              <li>{L('ឬបញ្ចូលកូនសោនេះដោយដៃ៖', 'Or enter this key manually:')} <code className="secret">{setup.secret}</code></li>
              <li>{L('បញ្ចូលលេខកូដ ៦ ខ្ទង់ដែលកម្មវិធីបង្ហាញ។', 'Enter the 6-digit code the app shows.')}</li>
            </ol>
            <img src={setup.qrDataUrl} alt={L('កូដ QR សម្រាប់កម្មវិធីផ្ទៀងផ្ទាត់', 'QR code for the authenticator app')} width="200" height="200" style={{ justifySelf: 'center' }} />
            <CodeInput value={code} onChange={setCode} />
            <button className="nstc-btn nstc-btn--primary" disabled={busy || code.length !== 6} aria-busy={busy}>{busy && <Spinner />}{L('បើកដំណើរការ', 'Turn on')}</button>
          </>
        )}
      </div>
    </form>
  );
}

export function ChangePassword({ onDone, forced = false }) {
  const { L } = useI18n();
  const s = usePublicSettings();
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const rules = [
    L(`យ៉ាងតិច ${s['password.min_length'] || 12} តួ`, `At least ${s['password.min_length'] || 12} characters`),
    s['password.require_upper'] && L('អក្សរធំ', 'an uppercase letter'), s['password.require_lower'] && L('អក្សរតូច', 'a lowercase letter'),
    s['password.require_digit'] && L('លេខ', 'a digit'), s['password.require_symbol'] && L('និមិត្តសញ្ញា', 'a symbol'),
  ].filter(Boolean).join(', ');
  const submit = async (e) => {
    e.preventDefault(); setError(null); setOk(false);
    if (f.newPassword !== f.confirm) { setError(L('ពាក្យសម្ងាត់ថ្មីមិនដូចគ្នា', 'The new passwords do not match')); return; }
    setBusy(true);
    try {
      await api.post('/auth/password', { currentPassword: f.currentPassword, newPassword: f.newPassword });
      setF({ currentPassword: '', newPassword: '', confirm: '' }); setOk(true);
      await onDone?.();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit}>
      {forced && <div className="nstc-panel__head"><h2><KeyRound />{L('ប្ដូរពាក្យសម្ងាត់', 'Change your password')}</h2></div>}
      <div className={forced ? 'nstc-panel__body' : ''} style={{ display: 'grid', gap: 12, maxWidth: 420 }}>
        {forced && <p style={{ margin: 0 }}>{L('អ្នកត្រូវប្ដូរពាក្យសម្ងាត់មុនពេលបន្ត។', 'You need to change your password before continuing.')}</p>}
        {error && <div className="form-error" role="alert">{error}</div>}
        {ok && <div className="form-ok" role="status">{L('ពាក្យសម្ងាត់ត្រូវបានប្ដូរ។ វគ្គផ្សេងទៀតត្រូវបានបិទ។', 'Password changed. Your other sessions were signed out.')}</div>}
        {[['currentPassword', L('ពាក្យសម្ងាត់បច្ចុប្បន្ន', 'Current password'), 'current-password'], ['newPassword', L('ពាក្យសម្ងាត់ថ្មី', 'New password'), 'new-password'], ['confirm', L('បញ្ជាក់ពាក្យសម្ងាត់ថ្មី', 'Confirm new password'), 'new-password']].map(([k, label, ac]) => (
          <div key={k} className="nstc-field">
            <label htmlFor={`pw-${k}`}>{label}</label>
            <input id={`pw-${k}`} type="password" className="nstc-input" autoComplete={ac} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} required />
          </div>
        ))}
        <span className="nstc-field__hint">{L('ត្រូវការ៖ ', 'Must contain: ')}{rules}</span>
        <button className="nstc-btn nstc-btn--primary" disabled={busy || !f.currentPassword || !f.newPassword} aria-busy={busy}>{busy && <Spinner />}{L('ប្ដូរពាក្យសម្ងាត់', 'Change password')}</button>
      </div>
    </form>
  );
}
