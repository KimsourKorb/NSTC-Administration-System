import { Suspense, lazy } from 'react';
import { RefreshCw } from 'lucide-react';
import { Loading, EmptyState } from '../components/ui.jsx';
import { useI18n } from './i18n.jsx';

const RELOADED = 'nstc.page-reload';
/** @type {(() => Promise<any>)[]} */
const loaders = [];

function PageFailed() {
  const { L } = useI18n();
  return <EmptyState title={L('មិនអាចផ្ទុកទំព័រនេះបានទេ', 'This page could not be loaded')}
    action={<button className="nstc-btn" onClick={() => window.location.reload()}><RefreshCw />{L('ព្យាយាមម្ដងទៀត', 'Try again')}</button>}>
    {L('សូមពិនិត្យមើលអ៊ីនធឺណិត រួចព្យាយាមម្ដងទៀត។', 'Check the internet connection, then try again.')}</EmptyState>;
}

/**
 * A page whose code is downloaded when it is first shown. After an update of the server, a tab that was left open asks
 * for files that no longer exist: it then reloads itself once, and shows "try again" if that did not help.
 * @param {() => Promise<any>} load @param {string} [name] the export to show
 */
export function page(load, name = 'default') {
  loaders.push(load);
  const Page = lazy(async () => {
    try {
      const m = await load();
      sessionStorage.removeItem(RELOADED);
      return { default: m[name] };
    } catch {
      if (navigator.onLine && !sessionStorage.getItem(RELOADED)) {
        sessionStorage.setItem(RELOADED, '1');
        window.location.reload();
        return new Promise(() => {});
      }
      return { default: PageFailed };
    }
  });
  return function LazyPage(props) { return <Suspense fallback={<Loading />}><Page {...props} /></Suspense>; };
}

/** Downloads the other pages one by one once the first one has settled, so opening them later is immediate. Returns a stop function. */
export function preloadPages() {
  if (/** @type {any} */ (navigator).connection?.saveData) return undefined;
  let stopped = false;
  const timer = setTimeout(async () => {
    for (const load of loaders) {
      if (stopped) return;
      try { await load(); } catch { return; }
    }
  }, 1500);
  return () => { stopped = true; clearTimeout(timer); };
}
