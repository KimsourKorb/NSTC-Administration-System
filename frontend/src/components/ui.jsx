import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, AlertCircle, X, Inbox, ChevronUp, ChevronDown, FileSpreadsheet, FileText, RefreshCw, Minus, Plus, Maximize2, Minimize2 } from 'lucide-react';
import { useI18n, STATUS } from '../lib/i18n.jsx';
import { download } from '../lib/api.js';

/** @typedef {import('react').ReactNode} Node */
/** @typedef {import('react').ElementType} Icon */
/**
 * A list loaded page by page (lib/useList.js): what the table, pager and page-size picker need from it.
 * @typedef {{ rows?: any[], loading?: boolean, error?: any, total: number, totalPages: number, reload?: () => any,
 *   query: { page: number, pageSize: number, sort?: string, dir?: string, [k: string]: any },
 *   set: (q: object) => void, sortBy: (key: string) => void, [k: string]: any }} List
 */

/* ------------------------------------------------------------------ feedback: toasts + confirm */

const FeedbackContext = createContext(null);
export const useFeedback = () => useContext(FeedbackContext);

/** @param {{ children?: Node }} props */
export function FeedbackProvider({ children }) {
  const { L } = useI18n();
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const remove = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((kind, title, msg) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t.slice(-3), { id, kind, title, msg }]);
    if (kind === 'success') setTimeout(() => remove(id), 5000);
  }, [remove]);
  const value = {
    success: (title, msg) => push('success', title, msg),
    error: (err, title) => push('error', title || L('មិនអាចបញ្ចប់បានទេ', 'Could not complete the action'), err?.message || String(err)),
    confirm: (opts) => new Promise((resolve) => setDialog({ ...opts, resolve })),
  };
  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`nstc-toast nstc-toast--${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            {t.kind === 'success' ? <CheckCircle2 /> : <AlertCircle />}
            <div style={{ flex: 1 }}><div className="nstc-toast__title">{t.title}</div>{t.msg && <div className="nstc-toast__msg">{t.msg}</div>}</div>
            <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={() => remove(t.id)} aria-label={L('បិទ', 'Dismiss')}><X /></button>
          </div>
        ))}
      </div>
      {dialog && (
        <ConfirmDialog {...dialog} onClose={(ok) => { dialog.resolve(ok); setDialog(null); }} />
      )}
    </FeedbackContext.Provider>
  );
}

/** @param {{ title?: Node, body?: Node, confirmLabel?: Node, danger?: boolean, onClose: (ok: boolean) => void }} props */
function ConfirmDialog({ title, body, confirmLabel, danger = true, onClose }) {
  const { L } = useI18n();
  const cancelRef = useRef(null);
  useEffect(() => { cancelRef.current?.focus(); }, []);
  return (
    <Modal title={title} onClose={() => onClose(false)} role="alertdialog"
      footer={<>
        <button ref={cancelRef} className="nstc-btn nstc-btn--ghost" onClick={() => onClose(false)}>{L('បោះបង់', 'Cancel')}</button>
        <button className={`nstc-btn ${danger ? 'nstc-btn--danger' : 'nstc-btn--primary'}`} onClick={() => onClose(true)}>{confirmLabel || L('បញ្ជាក់', 'Confirm')}</button>
      </>}>
      {body}
    </Modal>
  );
}

/* ------------------------------------------------------------------ modal */

/** @param {{ title?: Node, children?: Node, footer?: Node, onClose: () => void, wide?: boolean, role?: import('react').AriaRole }} props */
export function Modal({ title, children, footer, onClose, wide = false, role = 'dialog' }) {
  const ref = useRef(null);
  // The latest onClose, read when needed. Callers usually pass a new function on every render (on every keystroke in
  // a form), so it must not restart the effect below: that would move the focus back to the first field each time.
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  // Once per opening: focus the first field, trap Tab inside the dialog, close on Escape, and give the focus back
  // to where it was when the dialog closes.
  useEffect(() => {
    const prev = /** @type {HTMLElement|null} */ (document.activeElement);
    const onKey = (e) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0]; const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    if (!ref.current.contains(document.activeElement)) /** @type {HTMLElement|null} */ (ref.current.querySelector('input, select, textarea, button'))?.focus();
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, []);
  return createPortal(
    <div className="nstc nstc-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={`nstc-dialog ${wide ? 'nstc-dialog--wide' : ''}`} role={role} aria-modal="true" aria-labelledby="dlg-title">
        <div className="nstc-dialog__head"><h2 id="dlg-title">{title}</h2></div>
        <div className="nstc-dialog__body">{children}</div>
        {footer && <div className="nstc-dialog__foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ small pieces */

/** @param {{ label?: string }} props */
export const Spinner = ({ label = 'Loading' }) => <span className="nstc-spinner" role="status" aria-label={label} />;

export function Loading() {
  const { L } = useI18n();
  return <div className="nstc-empty"><Spinner label={L('កំពុងផ្ទុក', 'Loading')} /><div style={{ marginTop: 8 }}>{L('កំពុងផ្ទុក…', 'Loading…')}</div></div>;
}

/** @param {{ title?: Node, children?: Node, icon?: Icon, action?: Node }} props */
export function EmptyState({ title, children, icon: Icon = Inbox, action }) {
  return (
    <div className="nstc-empty">
      <Icon aria-hidden="true" />
      <div className="nstc-empty__title">{title}</div>
      {children && <div>{children}</div>}
      {action && <div style={{ marginTop: 12 }}>{action}</div>}
    </div>
  );
}

/** @param {{ error: any, onRetry?: () => any }} props */
export function ErrorState({ error, onRetry }) {
  const { L } = useI18n();
  return (
    <EmptyState icon={AlertCircle} title={error?.status === 403 ? L('អ្នកមិនមានសិទ្ធិ', 'You do not have access') : L('មិនអាចផ្ទុកទិន្នន័យបានទេ', 'Could not load data')}
      action={onRetry && error?.status !== 403 && <button className="nstc-btn nstc-btn--sm" onClick={onRetry}><RefreshCw />{L('ព្យាយាមម្ដងទៀត', 'Try again')}</button>}>
      {error?.message}
    </EmptyState>
  );
}

/** @param {{ status?: string, children?: Node, kind?: string }} props  status: a known status (STATUS), or give children and kind */
export function Pill({ status, children, kind }) {
  const { L } = useI18n();
  const s = STATUS[status];
  const k = kind ?? s?.[2] ?? '';
  return <span className={`nstc-pill ${k ? `nstc-pill--${k}` : ''}`}>{children ?? (s ? L(s[0], s[1]) : status)}</span>;
}

/**
 * Card container. `controls` adds the widget buttons of the original system: minimise and full screen.
 * @param {{ title?: Node, icon?: Icon, actions?: Node, children?: Node, dark?: boolean, bodyClass?: string, className?: string, controls?: boolean }} props
 */
export function Panel({ title, icon: Icon, actions, children, dark, bodyClass = 'nstc-panel__body', className = '', controls = false }) {
  const { L } = useI18n();
  const [collapsed, setCollapsed] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setFull(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [full]);
  return (
    <section className={`nstc-panel ${dark ? 'nstc-panel--dark' : ''} ${full ? 'is-fullscreen' : ''} ${className}`}>
      {(title || actions || controls) && (
        <div className="nstc-panel__head">
          <h2>{Icon && <Icon aria-hidden="true" />}{title}</h2>
          {actions}
          {controls && (
            <span className="panel-controls">
              <button type="button" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed}
                aria-label={collapsed ? L('ពង្រីក', 'Expand panel') : L('បង្រួម', 'Minimise panel')} title={collapsed ? L('ពង្រីក', 'Expand') : L('បង្រួម', 'Minimise')}>
                {collapsed ? <Plus /> : <Minus />}
              </button>
              <button type="button" onClick={() => setFull((f) => !f)} aria-pressed={full}
                aria-label={full ? L('ចាកចេញពីពេញអេក្រង់', 'Exit full screen') : L('ពេញអេក្រង់', 'Full screen')} title={full ? L('ចាកចេញពីពេញអេក្រង់', 'Exit full screen') : L('ពេញអេក្រង់', 'Full screen')}>
                {full ? <Minimize2 /> : <Maximize2 />}
              </button>
            </span>
          )}
        </div>
      )}
      {!collapsed && <div className={bodyClass}>{children}</div>}
    </section>
  );
}

/** True inside a section of a hub page (System settings): its page header becomes a section heading. */
export const SubPageContext = createContext(false);

/** @param {{ title?: Node, icon?: Icon, crumbs?: Node, actions?: Node }} props */
export function PageHeader({ title, icon: Icon, crumbs, actions }) {
  const sub = useContext(SubPageContext);
  const H = sub ? 'h2' : 'h1';
  return (
    <>
      {crumbs && <div className="nstc-crumb">{crumbs}</div>}
      <div className={`nstc-pagehead ${sub ? 'nstc-pagehead--sub' : ''}`}>
        <H>{Icon && <Icon aria-hidden="true" />}{title}</H>
        {actions && <div className="row-actions">{actions}</div>}
      </div>
    </>
  );
}

/** @param {{ tabs: { key: string, label: Node, icon?: Icon }[], value: string, onChange: (key: string) => void }} props */
export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="nstc-tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}>{t.icon && <t.icon size={16} />}{t.label}</button>
      ))}
    </div>
  );
}

/** @param {{ src?: string|null, name?: string, size?: number }} props */
export function Avatar({ src, name, size = 40 }) {
  const [broken, setBroken] = useState(false);
  const initials = (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  return (
    <span className="nstc-avatar" style={{ width: size, height: size, fontSize: size / 2.6 }}>
      {src && !broken ? <img src={src} alt="" onError={() => setBroken(true)} /> : initials}
    </span>
  );
}

/** @param {{ url: string, params?: object, can?: boolean }} props */
export function ExportButtons({ url, params, can = true }) {
  const { L } = useI18n();
  const fb = useFeedback();
  const [busy, setBusy] = useState(null);
  if (!can) return null;
  const go = async (format) => {
    setBusy(format);
    try { await download(url, { ...params, page: undefined, pageSize: undefined, format }); }
    catch (e) { fb.error(e); }
    finally { setBusy(null); }
  };
  return (
    <>
      <button className="nstc-btn" onClick={() => go('xlsx')} aria-busy={busy === 'xlsx'} disabled={!!busy}><FileSpreadsheet />Excel</button>
      <button className="nstc-btn" onClick={() => go('pdf')} aria-busy={busy === 'pdf'} disabled={!!busy}><FileText />PDF</button>
    </>
  );
}

/* ------------------------------------------------------------------ data table */

/**
 * @typedef {{ key: string, header?: Node, render?: (row: any) => Node, sort?: string, num?: boolean, width?: number|string }} Column
 * @param {{ columns: Column[], list?: List, rows?: any[], loading?: boolean, error?: any, empty?: Node, emptyTitle?: Node,
 *   onRetry?: () => any, rowKey?: string, toolbar?: Node, filterRow?: Record<string, Node>, pageSizeInPager?: boolean }} props
 */
export function DataTable({ columns, list, rows, loading, error, empty, emptyTitle, onRetry, rowKey = 'id', toolbar, filterRow, pageSizeInPager = true }) {
  const { L } = useI18n();
  const data = rows ?? list?.rows ?? [];
  const isLoading = loading ?? list?.loading;
  const err = error ?? list?.error;
  return (
    <>
      {toolbar && <div className="nstc-toolbar">{toolbar}</div>}
      <div className="nstc-tablewrap">
        <table className="nstc-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={c.num ? 'num' : undefined} style={c.width ? { width: c.width } : undefined} scope="col"
                  aria-sort={list && c.sort && list.query.sort === c.sort ? (list.query.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {list && c.sort ? (
                    <button onClick={() => list.sortBy(c.sort)}>
                      {c.header}
                      {list.query.sort === c.sort && (list.query.dir === 'asc' ? <ChevronUp size={14} /> : <ChevronDown size={14} />)}
                    </button>
                  ) : c.header}
                </th>
              ))}
            </tr>
            {filterRow && <tr className="filter-row">{columns.map((c) => <th key={c.key}>{filterRow[c.key] ?? null}</th>)}</tr>}
          </thead>
          <tbody>
            {isLoading && !data.length && Array.from({ length: 4 }).map((_, i) => (
              <tr key={`sk${i}`}>{columns.map((c) => <td key={c.key}><div className="nstc-skeleton" style={{ height: 16, width: '70%' }} /></td>)}</tr>
            ))}
            {!isLoading && !err && data.map((r) => (
              <tr key={r[rowKey]}>{columns.map((c) => <td key={c.key} className={c.num ? 'num' : undefined}>{c.render ? c.render(r) : (r[c.key] ?? '—')}</td>)}</tr>
            ))}
            {isLoading && data.length > 0 && data.map((r) => (
              <tr key={r[rowKey]} style={{ opacity: 0.55 }}>{columns.map((c) => <td key={c.key} className={c.num ? 'num' : undefined}>{c.render ? c.render(r) : (r[c.key] ?? '—')}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {err && <ErrorState error={err} onRetry={onRetry ?? list?.reload} />}
      {!isLoading && !err && !data.length && (empty || <EmptyState title={emptyTitle || L('មិនមានទិន្នន័យ', 'No records found')}>{L('សាកល្បងស្វែងរកផ្សេង ឬលុបតម្រង។', 'Try another search, or clear the filters.')}</EmptyState>)}
      {list && <Pager list={list} showSize={pageSizeInPager} />}
    </>
  );
}

/** @param {{ list: List, showSize?: boolean }} props */
export function Pager({ list, showSize = true }) {
  const { L } = useI18n();
  const { page, pageSize } = list.query;
  const { total, totalPages } = list;
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  const pages = [];
  const start = Math.max(1, Math.min(page - 2, totalPages - 4));
  for (let p = start; p <= Math.min(totalPages, start + 4); p++) pages.push(p);
  return (
    <div className="nstc-pager">
      <span>{L(`បង្ហាញ ${from} ដល់ ${to} នៃ ${total}`, `Showing ${from} to ${to} of ${total} entries`)}</span>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {showSize && <PageSize list={list} compact />}
        <nav className="nstc-pager__pages" aria-label={L('ទំព័រ', 'Pagination')}>
          <button disabled={page <= 1} onClick={() => list.set({ page: page - 1 })}>{L('មុន', 'Previous')}</button>
          {pages.map((p) => <button key={p} aria-current={p === page ? 'page' : undefined} onClick={() => list.set({ page: p })}>{p}</button>)}
          <button disabled={page >= totalPages} onClick={() => list.set({ page: page + 1 })}>{L('បន្ទាប់', 'Next')}</button>
        </nav>
      </div>
    </div>
  );
}

/** "Show [10] entries" page-size picker. @param {{ list: List, compact?: boolean }} props */
export function PageSize({ list, compact = false }) {
  const { L } = useI18n();
  const select = (
    <select className="nstc-select" style={{ width: 80, minHeight: 32 }} value={list.query.pageSize} onChange={(e) => list.set({ pageSize: Number(e.target.value) })}
      aria-label={L('ចំនួនក្នុងមួយទំព័រ', 'Rows per page')}>
      {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  );
  if (compact) return select;
  return <label className="page-size">{L('បង្ហាញ', 'Show')} {select} {L('ធាតុ', 'entries')}</label>;
}

/** @param {{ value: string, onChange: (v: string) => void, placeholder?: string }} props */
export function SearchBox({ value, onChange, placeholder }) {
  return (
    <div className="nstc-inputgroup search">
      <input className="nstc-input" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </div>
  );
}

/** @param {{ label: string, value?: string|number, onChange: (v: string|undefined) => void, options: { value: string|number, label: Node }[], allLabel?: string }} props */
export function FilterSelect({ label, value, onChange, options, allLabel }) {
  return (
    <select className="nstc-select filter" aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
      <option value="">{allLabel ?? label}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
