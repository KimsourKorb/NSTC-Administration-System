const TZ = 'Asia/Phnom_Penh';

export function fmtDate(v) {
  if (!v) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { const [y, m, d] = v.split('-'); return `${d}/${m}/${y}`; }
  return new Date(v).toLocaleDateString('en-GB', { timeZone: TZ });
}
export function fmtDateTime(v) {
  if (!v) return '—';
  return new Date(v).toLocaleString('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}
export const fmtNum = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
export function fmtSize(b) {
  if (!b) return '—';
  return b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`;
}
/** Value for <input type="datetime-local"> in Phnom Penh time (UTC+7, no DST). */
export function toLocalInput(iso) {
  const d = new Date(new Date(iso).getTime() + 7 * 3600_000);
  return d.toISOString().slice(0, 16);
}
export const fromLocalInput = (v) => new Date(`${v}:00+07:00`).toISOString();
export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
