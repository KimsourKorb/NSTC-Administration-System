// Private file storage outside the web root. Files are only served through authorised API routes.
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import config from '../config.js';
import { randomToken, sha256Hex } from './crypto.js';
import { badRequest } from './errors.js';

const SIGNATURES = [
  { mime: 'application/pdf', ext: 'pdf', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'image/png', ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/webp', ext: 'webp', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx', test: (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 },
];

/** Detects type from content (never from the client-supplied name or MIME). */
export function sniff(buffer, allowed) {
  const hit = SIGNATURES.find((s) => allowed.includes(s.ext) && s.test(buffer));
  if (!hit) throw badRequest(`File type not allowed. Accepted: ${allowed.join(', ')}`);
  return hit;
}

/** In-memory multer for small uploads; the buffer is validated then written by saveFile. */
export const upload = (maxMb) => multer({ storage: multer.memoryStorage(), limits: { fileSize: maxMb * 1024 * 1024, files: 1, fields: 40 } });

export async function saveFile(area, file, allowed) {
  if (!file?.buffer?.length) throw badRequest('No file uploaded');
  const type = sniff(file.buffer, allowed);
  const now = new Date();
  const rel = path.posix.join(area, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), `${randomToken(18)}.${type.ext}`);
  const abs = resolveKey(rel);
  await fs.mkdir(path.dirname(abs), { recursive: true, mode: 0o750 });
  await fs.writeFile(abs, file.buffer, { mode: 0o640, flag: 'wx' });
  const name = String(file.originalname || `file.${type.ext}`).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 150);
  return { key: rel, mime: type.mime, size: file.buffer.length, sha256: sha256Hex(file.buffer), name };
}

export function resolveKey(key) {
  const root = path.resolve(config.storageDir);
  const abs = path.resolve(root, key);
  if (!abs.startsWith(root + path.sep)) throw badRequest('Invalid file key');
  return abs;
}

/** @type {((key: string) => void)[]} */
const removedListeners = [];
/** Called with the key whenever a stored file is removed, so copies kept elsewhere go too. */
export const onFileRemoved = (fn) => { removedListeners.push(fn); };

export async function removeFile(key) {
  if (key) for (const fn of removedListeners) fn(key);
  if (key) await fs.rm(resolveKey(key), { force: true });
}

/** Headers for private files: never cached, never run as a page. */
export function setStoredHeaders(res, { mime, name, inline = true }) {
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name || 'file')}`);
}

export function sendStored(res, { key, mime, name, inline = true }) {
  setStoredHeaders(res, { mime, name, inline });
  res.sendFile(resolveKey(key));
}
