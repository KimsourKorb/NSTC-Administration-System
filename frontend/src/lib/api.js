// Thin fetch wrapper: JSON in/out, CSRF header on writes, typed errors, downloads and uploads.
let csrfToken = null;
let onUnauthorized = () => {};

export const setCsrf = (t) => { csrfToken = t; };
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code;
    this.fields = body?.error?.details?.fields || {};
    this.details = body?.error?.details || null;
    this.body = body;
  }
}

function qs(params) {
  if (!params) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** @param {string} method @param {string} url @param {{ body?: any, params?: object, form?: FormData }} [opts] */
async function request(method, url, { body, params, form } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(`/api${url}${qs(params)}`, { method, headers, body: payload, credentials: 'same-origin' });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new ApiError(res.status, data);
    if (res.status === 401 && !url.startsWith('/auth/')) onUnauthorized();
    throw err;
  }
  return data;
}

export const api = {
  get: (url, params) => request('GET', url, { params }),
  post: (url, body) => request('POST', url, { body }),
  patch: (url, body) => request('PATCH', url, { body }),
  put: (url, body) => request('PUT', url, { body }),
  del: (url) => request('DELETE', url),
  upload: (url, form, method = 'POST') => request(method, url, { form }),
  url: (url, params) => `/api${url}${qs(params)}`,
  /** A small copy of a photo or logo for the screen: 'thumb' in lists, 'view' on a page. The original is kept for printing. */
  photo: (url, size = 'thumb') => `/api${url}?size=${size}`,
};

/** Download a file from the API (cookie-authenticated GET) and save it with the server's filename. */
export async function download(url, params) {
  const res = await fetch(api.url(url, params), { credentials: 'same-origin' });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  const name = m ? decodeURIComponent(m[1]) : 'download';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/**
 * Open a PDF from the API in a new tab (for printing). The tab is opened first, inside the click, so pop-up blockers
 * allow it; if the request fails the tab is closed and the error is thrown for the caller to show.
 * Returns { shortened }: labels of form details that were too long for their space and were cut short.
 */
/** @param {string} url @param {object} [params] @param {{ body?: any }} [opts] */
export async function openPdf(url, params, { body } = {}) {
  const tab = window.open('', '_blank');
  try {
    // With a body the PDF is requested by POST (it carries what to print); the CSRF token goes with it.
    const res = body === undefined
      ? await fetch(api.url(url, params), { credentials: 'same-origin' })
      : await fetch(api.url(url, params), { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/pdf, application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify(body) });
    if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
    let shortened = [];
    try { shortened = JSON.parse(decodeURIComponent(res.headers.get('x-form-shortened') || '%5B%5D')); } catch { /* header absent or malformed */ }
    const blobUrl = URL.createObjectURL(new Blob([await res.blob()], { type: 'application/pdf' }));
    if (tab) tab.location.href = blobUrl; else { const a = document.createElement('a'); a.href = blobUrl; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 5 * 60_000);
    return { shortened };
  } catch (err) { tab?.close(); throw err; }
}
