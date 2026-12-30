import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

/** Fetch once (and on deps change). Returns { data, error, loading, reload }. */
export function useFetch(url, params, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const key = JSON.stringify([url, params]);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!url) { setState({ data: null, error: null, loading: false }); return; }
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await api.get(url, params);
      if (n === seq.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (n === seq.current) setState({ data: null, error, loading: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

/** Server-side paginated list with filters, search (debounced) and sorting. */
export function useList(url, initial = {}) {
  const start = useRef(null);
  if (!start.current) start.current = { page: 1, pageSize: 10, sort: undefined, dir: 'asc', q: '', ...initial };
  const [query, setQuery] = useState(start.current);
  const [debouncedQ, setDebouncedQ] = useState(query.q);
  useEffect(() => { const t = setTimeout(() => setDebouncedQ(query.q), 300); return () => clearTimeout(t); }, [query.q]);
  const params = { ...query, q: debouncedQ };
  const res = useFetch(url, params);
  // After a delete or a narrower filter the current page can be past the end: step back to the last page.
  const lastPage = res.data?.totalPages;
  useEffect(() => {
    if (!res.loading && lastPage && query.page > lastPage) setQuery((q) => ({ ...q, page: lastPage }));
  }, [res.loading, lastPage, query.page]);
  return {
    /** Back to the starting filters and sort (the page size the user picked is kept). */
    reset: () => { setDebouncedQ(start.current.q); setQuery((q) => ({ ...start.current, pageSize: q.pageSize })); },
    /** Apply a patch and always fetch again, even when nothing changed (for an explicit "Search" button). */
    apply: (patch) => {
      const next = { ...query, page: 1, ...patch };
      if (JSON.stringify(next) === JSON.stringify(query)) res.reload(); else setQuery(next);
    },
    ...res,
    query,
    rows: res.data?.data || [],
    total: res.data?.total || 0,
    totalPages: res.data?.totalPages || 1,
    params,
    set: (patch) => setQuery((q) => ({ ...q, page: 'page' in patch ? patch.page : 1, ...patch })),
    sortBy: (col) => setQuery((q) => ({ ...q, sort: col, dir: q.sort === col && q.dir === 'asc' ? 'desc' : 'asc', page: 1 })),
  };
}

/** Cached option lists for selects (departments, roles, sports...). */
const optionCache = new Map();
export function useOptions(url) {
  const [data, setData] = useState(() => optionCache.get(url) || []);
  useEffect(() => {
    let alive = true;
    if (!url) return undefined;
    api.get(url).then((d) => { optionCache.set(url, d); if (alive) setData(d); }).catch(() => {});
    return () => { alive = false; };
  }, [url]);
  return data;
}
export const invalidateOptions = (url) => (url ? optionCache.delete(url) : optionCache.clear());
