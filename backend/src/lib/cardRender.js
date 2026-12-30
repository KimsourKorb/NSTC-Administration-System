// ID cards for athletes, coaches, inspectors and managers.
//
// A card design is two pictures (front and back artwork without the details that change) plus a layout that says
// where each detail goes. Positions are fractions of the card (0–1, measured from its top-left corner) so a design
// can be uploaded at any resolution; text sizes are points on the printed card.
// Cards are laid out on A4 sheets (as many as fit, 2 × 2 for the standard 92 × 137 mm card).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { kh } from './formFill.js';
import { text as pdfText, fixGlyphMap, prepare } from './pdfText.js';

const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts');
/** Typefaces of the official cards (Khmer OS fonts: LGPL-2.1+; Roboto Condensed: Apache-2.0). */
export const CARD_FONTS = {
  moul: path.join(FONT_DIR, 'KhmerOSmuollight.ttf'),
  siemreap: path.join(FONT_DIR, 'KhmerOSsiemreap.ttf'),
  latin: path.join(FONT_DIR, 'RobotoCondensed-Regular.ttf'),
};
export const FONT_KEYS = Object.keys(CARD_FONTS);

const MM = 72 / 25.4;
const A4 = { w: 595.28, h: 841.89 };
export const TEXT_FIELDS = { front: ['number', 'sport', 'role', 'name_km', 'name_latin', 'dob', 'issue_line1', 'issue_line2'], back: ['validity'] };

/** Where each detail sits on the 2026 design (measured from the Centre's own cards). `y` is the text baseline. */
export const DEFAULT_LAYOUT = {
  front: {
    photo: { show: true, x: 0.069, y: 0.3695, w: 0.2885, h: 0.2522 },
    number: { show: true, x: 0.118, y: 0.352, size: 9.2, font: 'siemreap', color: '#111111', align: 'left', bold: false, prefix: 'លេខ: ' },
    sport: { show: true, x: 0.612, y: 0.374, size: 8.8, font: 'moul', color: '#1f5fae', align: 'left', bold: false },
    role: { show: true, x: 0.612, y: 0.4355, size: 8.8, font: 'moul', color: '#1f5fae', align: 'left', bold: false },
    name_km: { show: true, x: 0.612, y: 0.4965, size: 8.8, font: 'moul', color: '#1f5fae', align: 'left', bold: false },
    name_latin: { show: true, x: 0.622, y: 0.5625, size: 11, font: 'latin', color: '#1f5fae', align: 'left', bold: false },
    dob: { show: true, x: 0.622, y: 0.624, size: 10.2, font: 'siemreap', color: '#1f5fae', align: 'left', bold: false },
    issue_line1: { show: true, x: 0.557, y: 0.695, size: 8.9, font: 'siemreap', color: '#111111', align: 'center', bold: false },
    issue_line2: { show: true, x: 0.559, y: 0.7315, size: 8.9, font: 'siemreap', color: '#111111', align: 'center', bold: false },
    // The check-in QR code in the bottom-left corner, under the photo and left of the signature: a white square
    // (x, y = its top-left corner; w = its width as a fraction of the card width; 0.2 ≈ 18 mm on a 92 mm card).
    // On the 2026 artwork it stays clear of the director's title line (from x 0.261, y 0.74–0.78) and the bottom band (from y 0.93).
    qr: { show: true, x: 0.05, y: 0.785, w: 0.2 },
  },
  back: {
    validity: { show: true, x: 0.5, y: 0.968, size: 10.3, font: 'siemreap', color: '#ffffff', align: 'center', bold: false },
  },
};

/** Fill anything missing in a stored layout from the defaults (new fields added later keep old designs working). */
export function withDefaults(layout) {
  const out = {};
  for (const side of ['front', 'back']) {
    out[side] = {};
    for (const [key, def] of Object.entries(DEFAULT_LAYOUT[side])) out[side][key] = { ...def, ...(layout?.[side]?.[key] || {}) };
  }
  return out;
}

/** How cards are placed on an A4 sheet: as many columns and rows as fit, centred, with a gap for cutting. */
export function sheetGrid(widthMm, heightMm, gapMm = 5, marginMm = 4) {
  const w = widthMm * MM; const h = heightMm * MM; const gap = gapMm * MM; const margin = marginMm * MM;
  const cols = Math.max(1, Math.floor((A4.w - 2 * margin + gap) / (w + gap)));
  const rows = Math.max(1, Math.floor((A4.h - 2 * margin + gap) / (h + gap)));
  const x0 = (A4.w - (cols * w + (cols - 1) * gap)) / 2; const y0 = (A4.h - (rows * h + (rows - 1) * gap)) / 2;
  const slots = [];
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) slots.push({ x: x0 + c * (w + gap), y: y0 + r * (h + gap), w, h });
  return { cols, rows, perSheet: cols * rows, slots, fits: w + 2 * margin <= A4.w && h + 2 * margin <= A4.h };
}

/** Artwork is stored as a print-ready JPEG: flattened on white, at most 2600 px on the long side (≈ 480 dpi for a 137 mm card). */
export async function prepareArtwork(buffer) {
  const img = sharp(buffer, { limitInputPixels: 120_000_000 }).rotate();
  const meta = await img.metadata();
  if (!meta.width || !meta.height) throw new Error('unreadable image');
  const out = await img.flatten({ background: '#ffffff' }).toColourspace('srgb')
    .resize({ width: 2600, height: 2600, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 93, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer({ resolveWithObject: true });
  return { buffer: out.data, width: out.info.width, height: out.info.height };
}

/** A member's photo cropped to the photo frame (any format the system accepts, WebP included). Faces sit high in portraits, so tall photos keep their top. */
async function preparePhoto(buffer, frameWpt, frameHpt) {
  const px = (pt) => Math.max(40, Math.round((pt / 72) * 420)); // 420 dpi in the frame
  try {
    const img = sharp(buffer, { limitInputPixels: 80_000_000 }).rotate();
    const meta = await img.metadata();
    const taller = meta.width && meta.height && meta.height / meta.width > frameHpt / frameWpt;
    return await img.flatten({ background: '#ffffff' }).toColourspace('srgb')
      .resize({ width: px(frameWpt), height: px(frameHpt), fit: 'cover', position: taller ? 'top' : 'centre' })
      .jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
  } catch { return null; }
}

function drawText(doc, text, f, card) {
  if (!f.show || text == null || String(text).trim() === '') return;
  const value = `${f.prefix || ''}${String(text).trim()}`;
  doc.font(FONT_KEYS.includes(f.font) ? f.font : 'siemreap');
  // Room: from the anchor to the card edge (both ways for centred text), keeping a small margin.
  const edge = 0.03;
  const room = (f.align === 'center' ? 2 * Math.min(f.x, 1 - f.x) - edge : f.align === 'right' ? f.x - edge : 1 - f.x - edge) * card.w;
  let size = f.size; let shown = value;
  doc.fontSize(size);
  const natural = doc.widthOfString(shown);
  if (natural > room) {
    size = Math.max(f.size * 0.6, (f.size * room) / natural); doc.fontSize(size);
    while (doc.widthOfString(shown) > room && shown.length > 2) shown = `${shown.slice(0, -2)}…`;
  }
  const width = doc.widthOfString(shown);
  const ax = card.x + f.x * card.w;
  const x = f.align === 'center' ? ax - width / 2 : f.align === 'right' ? ax - width : ax;
  doc.save().fillColor(f.color).strokeColor(f.color).lineWidth(size * 0.04).lineJoin('round');
  pdfText(doc, shown, x, card.y + f.y * card.h, { lineBreak: false, baseline: 'alphabetic', fill: true, stroke: Boolean(f.bold) });
  doc.restore();
}

/** The check-in QR code on a white square, drawn as vector shapes so it stays sharp at any print size. */
function drawQr(doc, code, f, card) {
  if (!f.show || !code) return;
  const qr = QRCode.create(code, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size; const quiet = 3;
  const box = f.w * card.w; const cell = box / (n + 2 * quiet);
  const x0 = card.x + f.x * card.w; const y0 = card.y + f.y * card.h;
  doc.save().rect(x0, y0, box, box).fill('#ffffff').fillColor('#000000');
  for (let r = 0; r < n; r += 1) {
    // One rectangle per run of dark modules in a row keeps the PDF small.
    for (let c = 0; c < n;) {
      if (!qr.modules.get(r, c)) { c += 1; continue; }
      let e = c; while (e < n && qr.modules.get(r, e)) e += 1;
      doc.rect(x0 + (quiet + c) * cell, y0 + (quiet + r) * cell, (e - c) * cell + 0.01, cell + 0.01);
      c = e;
    }
  }
  doc.fill('#000000').restore();
}

function cropMarks(doc, s) {
  const len = 3 * MM; const off = 1 * MM;
  doc.save().lineWidth(0.3).strokeColor('#555555');
  for (const [cx, dx] of [[s.x, -1], [s.x + s.w, 1]]) {
    for (const [cy, dy] of [[s.y, -1], [s.y + s.h, 1]]) {
      doc.moveTo(cx + dx * off, cy).lineTo(cx + dx * (off + len), cy).stroke();
      doc.moveTo(cx, cy + dy * off).lineTo(cx, cy + dy * (off + len)).stroke();
    }
  }
  doc.restore();
}

/**
 * Build the A4 sheets of one side.
 *   design: { card_width_mm, card_height_mm, layout }      artwork: prepared JPEG buffer of this side, or null
 *   side: 'front' | 'back'                                  items: [{ card_no, sport, role, name_km, name_latin, dob, photo: Buffer|null, qr }]
 *   texts: { issue_line1, issue_line2, validity_text }      flip: mirror the whole sheet; marks: draw cutting marks
 * Each front carries its person's check-in QR code; the backs are the same for everyone.
 * @param {{ design: any, artwork: Buffer|null, side: 'front'|'back', items: any[],
 *   texts?: { issue_line1?: string, issue_line2?: string, validity_text?: string },
 *   flip?: boolean, marks?: boolean, title?: string }} opts
 */
export async function renderCards({ design, artwork, side, items, texts = {}, flip = false, marks = true, title }) {
  const layout = withDefaults(design.layout)[side];
  const grid = sheetGrid(Number(design.card_width_mm), Number(design.card_height_mm));
  const photos = side === 'front' && layout.photo.show
    ? await Promise.all(items.map((it) => (it.photo ? preparePhoto(it.photo, layout.photo.w * grid.slots[0].w, layout.photo.h * grid.slots[0].h) : null)))
    : [];
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false, compress: true, info: { Title: title || 'ID cards', Creator: 'NSTC', Producer: 'NSTC' } });
    prepare(doc);
    const chunks = []; doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    for (const [key, file] of Object.entries(CARD_FONTS)) doc.registerFont(key, file);
    const art = artwork ? doc.openImage(artwork) : null;
    const sheets = Math.max(1, Math.ceil(items.length / grid.perSheet));
    for (let p = 0; p < sheets; p += 1) {
      doc.addPage({ size: 'A4', margin: 0 });
      doc.save();
      if (flip) doc.transform(-1, 0, 0, 1, A4.w, 0); // mirror image, for printing on the reverse of a transparent sheet
      grid.slots.forEach((_, k) => {
        const i = p * grid.perSheet + k;
        const s = grid.slots[k];
        const it = items[i];
        if (!it) return;
        if (art) doc.image(art, s.x, s.y, { width: s.w, height: s.h });
        if (side === 'front') {
          const ph = layout.photo;
          if (ph.show && photos[i]) {
            const [px, py, pw, phh] = [s.x + ph.x * s.w, s.y + ph.y * s.h, ph.w * s.w, ph.h * s.h];
            doc.save().rect(px, py, pw, phh).clip().image(photos[i], px, py, { width: pw, height: phh }).restore();
          }
          drawText(doc, it.card_no ? kh(it.card_no) : '', layout.number, s);
          drawText(doc, it.sport, layout.sport, s); drawText(doc, it.role, layout.role, s);
          drawText(doc, it.name_km, layout.name_km, s); drawText(doc, it.name_latin, layout.name_latin, s); drawText(doc, it.dob, layout.dob, s);
          drawText(doc, texts.issue_line1, layout.issue_line1, s); drawText(doc, texts.issue_line2, layout.issue_line2, s);
          drawQr(doc, it.qr, layout.qr, s);
        } else {
          drawText(doc, texts.validity_text, layout.validity, s);
        }
        if (marks) cropMarks(doc, s);
      });
      doc.restore();
    }
    fixGlyphMap(doc);
    doc.end();
  });
}
