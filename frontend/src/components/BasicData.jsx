import { Link } from 'react-router-dom';
import { Table2, RefreshCw } from 'lucide-react';
import { useI18n } from '../lib/i18n.jsx';
import StatsBar from './StatsBar.jsx';

/** Breadcrumb + "Basic Data" title with header statistics, as on the original system's data pages. */
export function BasicDataHeader({ crumbs }) {
  const { L } = useI18n();
  return (
    <>
      <div className="nstc-crumb basic-crumb">
        <RefreshCw size={14} aria-hidden="true" />
        <Link to="/">{L('ទំព័រដើម', 'Home')}</Link> /
        {crumbs.map((c, i) => (c.to ? <span key={i}><Link to={c.to}>{c.label}</Link> /</span> : <span key={i}>{c.label}</span>))}
      </div>
      <div className="nstc-pagehead basic-head">
        <h1><Table2 aria-hidden="true" />{L('ទិន្នន័យមូលដ្ឋាន', 'Basic Data')}</h1>
        <StatsBar />
      </div>
    </>
  );
}

/**
 * One horizontal form row: label on the left, control and message on the right.
 * @param {{ label?: import('react').ReactNode, required?: boolean, name?: string, children?: import('react').ReactNode, hint?: import('react').ReactNode, error?: string }} props
 */
export function HRow({ label, required, name, children, hint, error }) {
  return (
    <div className="hform__row">
      <label className="hform__label" htmlFor={`f-${name}`}>{required && <span className="nstc-field__req">* </span>}{label}</label>
      <div className="hform__control">
        {children}
        {hint && !error && <span className="nstc-field__hint">{hint}</span>}
        {error && <span className="nstc-field__error" id={`e-${name}`}>{error}</span>}
      </div>
    </div>
  );
}

/** Props that link an input to its row label and error message. */
export const fieldProps = (name, errors) => ({
  id: `f-${name}`, 'aria-invalid': errors[name] ? true : undefined, 'aria-describedby': errors[name] ? `e-${name}` : undefined,
});
