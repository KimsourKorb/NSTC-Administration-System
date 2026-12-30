import { z } from 'zod';
import { badRequest } from './errors.js';

export { z };

export function parse(schema, data) {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const fields = {};
  for (const issue of r.error.issues) {
    const key = issue.path.join('.') || '_';
    fields[key] ??= issue.message;
  }
  throw badRequest('Some fields are invalid', { fields });
}

const trimmed = (max) => z.string().trim().max(max);
export const str = (max = 200) => trimmed(max).min(1, 'Required');
export const optStr = (max = 500) => trimmed(max).optional().nullable().transform((v) => (v === '' || v == null ? null : v));
export const optEmail = () => z.union([z.literal(''), z.null(), z.email('Invalid email').max(200)]).optional().transform((v) => v || null);
export const email = () => z.email('Invalid email').max(200).transform((v) => v.toLowerCase());
export const phone = () => z.union([z.literal(''), z.null(), z.string().trim().regex(/^\+?[0-9 ()-]{6,20}$/, 'Invalid phone number')]).optional().transform((v) => v || null);
/** A real calendar date written YYYY-MM-DD (2026-02-30 and 2026-13-01 are refused, also inside JSON where the database cannot check). */
const realDate = (v) => { const [y, m, d] = v.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d)); return y >= 1000 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
export const isoDate = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine(realDate, 'Invalid date');
export const optDate = () => z.union([z.literal(''), z.null(), isoDate()]).optional().transform((v) => v || null);
export const MAX_INT = 2147483647;
export const optId = () => z.union([z.literal(''), z.null(), z.coerce.number().int().positive().max(MAX_INT)]).optional().transform((v) => (v === '' || v == null ? null : v));
export const id = z.coerce.number().int().positive().max(MAX_INT);

export const idParam = (req) => parse(z.object({ id }), req.params).id;

/** Common list query: page, pageSize, q, sort, dir. */
export function listQuery(query, sortable, defaultSort) {
  const q = parse(z.object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(10),
    q: z.string().optional().transform((v) => (v == null ? v : v.trim().slice(0, 100))),
    sort: z.string().optional(),
    dir: z.enum(['asc', 'desc']).default('asc'),
  }), query);
  const sortCol = sortable[q.sort] ?? sortable[defaultSort];
  return { ...q, offset: (q.page - 1) * q.pageSize, orderBy: `${sortCol} ${q.dir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST` };
}

/** Tiny builder for parameterised WHERE clauses. */
export class Where {
  constructor() { this.parts = []; this.params = []; }
  add(sqlWithQ, ...values) {
    // `?` placeholders are replaced with $n in order.
    let s = sqlWithQ;
    for (const v of values) { this.params.push(v); s = s.replace('?', `$${this.params.length}`); }
    this.parts.push(s); return this;
  }
  param(v) { this.params.push(v); return `$${this.params.length}`; }
  get sql() { return this.parts.length ? `WHERE ${this.parts.join(' AND ')}` : ''; }
}

export const page = (rows, total, q) => ({ data: rows, page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) });
