// Photos are kept as uploaded (up to 2400 pixels, for printing). On screen a list shows them as small circles, so it asks
// for a small copy instead: ?size=thumb (lists) or ?size=view (a person's page). Copies are made on request and kept in
// memory only; who may see a photo is checked by the route before this is called, for a copy as for the original.
import sharp from 'sharp';
import { z } from './validate.js';
import { onFileRemoved, resolveKey, sendStored, setStoredHeaders } from './storage.js';

const SIDES = { thumb: 160, view: 720 }; // longest side in pixels: sharp on high-density phone screens
const MAX_BYTES = 24 * 1024 * 1024; // per API process
const MIME = { png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg' };

/** @type {Map<string, Promise<Buffer>>} oldest use first */
const copies = new Map();
/** @type {Map<string, number>} */
const sizes = new Map();
let total = 0;

export const photoQuery = z.object({ size: z.enum(['thumb', 'view']).optional() });

function forget(id) {
  copies.delete(id);
  total -= sizes.get(id) || 0;
  sizes.delete(id);
}
onFileRemoved((key) => { for (const size of Object.keys(SIDES)) forget(`${size}:${key}`); });

/** @param {string} key @param {keyof typeof SIDES} size */
function smallCopy(key, size) {
  const id = `${size}:${key}`;
  const kept = copies.get(id);
  if (kept) { copies.delete(id); copies.set(id, kept); return kept; }
  const made = sharp(resolveKey(key)).rotate().resize(SIDES[size], SIDES[size], { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: size === 'thumb' ? 78 : 84 }).toBuffer();
  copies.set(id, made);
  made.then((b) => {
    if (copies.get(id) !== made) return; // the photo was removed meanwhile
    sizes.set(id, b.length); total += b.length;
    for (const old of copies.keys()) { if (total <= MAX_BYTES || old === id) break; forget(old); }
  }, () => { if (copies.get(id) === made) forget(id); });
  return made;
}

/** @param {any} res @param {{ key: string, name: string, size?: keyof typeof SIDES }} photo name: without extension */
export async function sendPhoto(res, { key, name, size }) {
  const ext = key.split('.').pop();
  const original = () => sendStored(res, { key, mime: MIME[ext] || MIME.jpg, name: `${name}.${ext}` });
  if (!size) return original();
  let copy;
  try { copy = await smallCopy(key, size); } catch { return original(); } // unreadable picture: as before
  setStoredHeaders(res, { mime: MIME.webp, name: `${name}.webp` });
  res.send(copy);
}
