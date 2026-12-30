import { useState, useId, useMemo } from 'react';
import { useI18n } from '../lib/i18n.jsx';
import { Modal, Spinner } from './ui.jsx';

/**
 * Generic form dialog. `fields`: [{ name, label, type, options, required, hint, span, placeholder, render, show(values) }].
 * `onSubmit(values)` returns a promise; server validation errors (ApiError.fields) are shown under each field.
 * @typedef {{ name: string, label?: import('react').ReactNode, type?: string, options?: { value: any, label: string }[],
 *   required?: boolean, hint?: import('react').ReactNode, span?: number|boolean, placeholder?: string,
 *   render?: (p: { value: any, onChange: (v: any) => void, values: object }) => import('react').ReactNode, show?: (values: object) => boolean,
 *   [k: string]: any }} FieldDef
 * @param {{ title?: import('react').ReactNode, fields: FieldDef[], initial?: Record<string, any>, onSubmit: (values: Record<string, any>) => Promise<any>|any,
 *   onClose: () => void, submitLabel?: import('react').ReactNode, wide?: boolean, intro?: import('react').ReactNode }} props
 */
export function FormDialog({ title, fields, initial = {}, onSubmit, onClose, submitLabel, wide = true, intro }) {
  const { L } = useI18n();
  const [values, setValues] = useState(() => {
    const v = {};
    for (const f of fields) v[f.name] = initial[f.name] ?? (f.type === 'checkbox' ? false : f.type === 'multi' ? [] : '');
    return v;
  });
  const [errors, setErrors] = useState(/** @type {Record<string, any>} */ ({}));
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (name, value) => { setValues((v) => ({ ...v, [name]: value })); setErrors((e) => ({ ...e, [name]: undefined })); };

  const submit = async (e) => {
    e.preventDefault();
    const missing = {};
    for (const f of fields) {
      if (f.show && !f.show(values)) continue;
      const v = values[f.name];
      if (f.required && (v === '' || v == null || (Array.isArray(v) && !v.length))) missing[f.name] = L('ត្រូវបំពេញ', 'Required');
    }
    if (Object.keys(missing).length) { setErrors(missing); return; }
    setBusy(true); setFormError(null);
    try {
      await onSubmit(values);
    } catch (err) {
      setErrors(err.fields || {});
      setFormError(err.message);
    } finally { setBusy(false); }
  };

  return (
    <Modal title={title} wide={wide} onClose={() => !busy && onClose()}
      footer={<>
        <button type="button" className="nstc-btn nstc-btn--ghost" onClick={onClose} disabled={busy}>{L('បោះបង់', 'Cancel')}</button>
        <button type="submit" form="nstc-form" className="nstc-btn nstc-btn--primary" disabled={busy} aria-busy={busy}>
          {busy && <Spinner />}{submitLabel || L('រក្សាទុក', 'Save')}
        </button>
      </>}>
      {intro}
      {formError && <div className="form-error" role="alert">{formError}</div>}
      <form id="nstc-form" className="form-grid" onSubmit={submit} noValidate>
        {fields.filter((f) => !f.show || f.show(values)).map((f) => (
          <Field key={f.name} field={f} value={values[f.name]} error={errors[f.name]} onChange={(v) => set(f.name, v)} values={values} />
        ))}
      </form>
    </Modal>
  );
}

/** @param {{ field: FieldDef, value: any, error?: string, onChange: (v: any) => void, values?: Record<string, any> }} props */
export function Field({ field: f, value, error, onChange, values }) {
  const id = useId();
  const errId = `${id}-err`;
  const common = { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? errId : undefined, required: f.required, placeholder: f.placeholder };
  let control;
  switch (f.type) {
    case 'textarea':
      control = <textarea className="nstc-textarea" value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />; break;
    case 'select':
      control = (
        <select className="nstc-select" value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...common}>
          {!f.required && <option value="">—</option>}
          {f.required && value === '' && <option value="">—</option>}
          {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ); break;
    case 'checkbox':
      return (
        <div className={`form-span-${f.span || 1}`}>
          <label className="nstc-check"><input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />{f.label}</label>
          {f.hint && <div className="nstc-field__hint">{f.hint}</div>}
        </div>
      );
    case 'file':
      control = <input className="nstc-input" type="file" accept={f.accept} onChange={(e) => onChange(e.target.files?.[0] || null)} {...common} />; break;
    case 'multi':
      control = <MultiPick options={f.options} value={value || []} onChange={onChange} />; break;
    case 'custom':
      control = f.render({ value, onChange, values }); break;
    default:
      control = <input className="nstc-input" type={f.type || 'text'} value={value ?? ''} onChange={(e) => onChange(e.target.value)} autoComplete={f.autoComplete || 'off'} {...common} />;
  }
  return (
    <div className={`nstc-field form-span-${f.span || 1}`}>
      <label htmlFor={id}>{f.label}{f.required && <span className="nstc-field__req"> *</span>}</label>
      {control}
      {f.hint && !error && <span className="nstc-field__hint">{f.hint}</span>}
      {error && <span id={errId} className="nstc-field__error">{error}</span>}
    </div>
  );
}

/** @param {{ options: { value: any, label: string }[], value: any[], onChange: (v: any[]) => void }} props */
function MultiPick({ options, value, onChange }) {
  const { L } = useI18n();
  const [q, setQ] = useState('');
  const shown = useMemo(() => options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())).slice(0, 200), [options, q]);
  const toggle = (v) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <div className="multipick">
      <input className="nstc-input" type="search" placeholder={L('ស្វែងរក…', 'Search…')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={L('ស្វែងរក', 'Search')} />
      <div className="multipick__list">
        {shown.map((o) => (
          <label key={o.value} className="nstc-check"><input type="checkbox" checked={value.includes(o.value)} onChange={() => toggle(o.value)} />{o.label}</label>
        ))}
        {!shown.length && <div className="nstc-field__hint">{L('គ្មានលទ្ធផល', 'No matches')}</div>}
      </div>
      <div className="nstc-field__hint">{L(`បានជ្រើស ${value.length}`, `${value.length} selected`)}</div>
    </div>
  );
}

/** Strip empty strings to null and coerce numeric select ids. @param {object} values @param {string[]} [numeric] */
export function clean(values, numeric = []) {
  const out = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === '') out[k] = null;
    else if (numeric.includes(k) && v != null) out[k] = Number(v);
    else out[k] = v;
  }
  return out;
}
