// Reads an uploaded form (PDF) and finds where it can be filled in:
//   - blanks:  runs of leader dots ("..........") — position, width and text size; more: true when text follows on the line
//   - boxes:   small tick boxes
//   - photo:   the photo frame near the top right
//   - games:   'sea' or 'para' when the page names the SEA Games or the ASEAN Para Games (tells a para team's record apart)
// Coordinates are PDF points with the origin at the bottom-left of the page.
// The Khmer text of Word-exported PDFs cannot be read back reliably, so forms are recognised by this structure, not by their wording.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let pdfjsPromise;
const loadPdfjs = () => (pdfjsPromise ||= import(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')));

const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const IDENTITY = [1, 0, 0, 1, 0, 0];
const MIN_DOTS = 4;

async function scanPage(pdfjs, page) {
  const { OPS } = pdfjs;
  const view = page.view; // [x0, y0, x1, y1]
  const ops = await page.getOperatorList();
  const dots = []; // { x0, x1, y, size }
  const ink = [];  // everything else that is written: { x, y } of the middle of each letter
  let latin = '';
  const rects = [];
  let ctm = IDENTITY; const stack = [];
  let t = null; // text state
  const text = { font: null, size: 0, charSpacing: 0, wordSpacing: 0, hScale: 1, rise: 0, leading: 0 };
  const fontMatrix0 = (name) => { try { return page.commonObjs.get(name)?.fontMatrix?.[0] ?? 0.001; } catch { return 0.001; } };

  const show = (glyphs) => {
    if (!t) return;
    const scale = text.size * fontMatrix0(text.font);
    let run = null;
    const flush = () => { if (run) dots.push({ x0: run.x0, x1: run.x1, y: run.y, size: run.size, n: run.n }); run = null; };
    for (const g of glyphs) {
      if (typeof g === 'number') { t.x += (-g * text.size / 1000) * text.hScale; continue; }
      const adv = (g.width * scale + text.charSpacing + (g.isSpace ? text.wordSpacing : 0)) * text.hScale;
      if (g.unicode === '.' || g.unicode === '…') {
        const m = mul(ctm, t.tm);
        const [x0, y0] = apply(m, t.x, t.y + text.rise);
        const [x1] = apply(m, t.x + adv, t.y + text.rise);
        const size = Math.abs(text.size * Math.hypot(m[2], m[3]));
        if (run) { run.x1 = x1; run.n += 1; } else run = { x0, x1, y: y0, size, n: 1 };
      } else {
        flush();
        if (/^[A-Za-z]+$/.test(g.unicode || '')) latin += g.unicode;
        if (!g.isSpace && (g.unicode || '').trim()) { const [x, y] = apply(mul(ctm, t.tm), t.x + adv / 2, t.y + text.rise); ink.push({ x, y }); }
      }
      t.x += adv;
    }
    flush();
  };

  for (let i = 0; i < ops.fnArray.length; i += 1) {
    const fn = ops.fnArray[i]; const a = ops.argsArray[i];
    switch (fn) {
      case OPS.save: stack.push(ctm); break;
      case OPS.restore: ctm = stack.pop() || IDENTITY; break;
      case OPS.transform: ctm = mul(ctm, a); break;
      case OPS.beginText: t = { tm: IDENTITY, x: 0, y: 0, lineX: 0, lineY: 0 }; break;
      case OPS.endText: t = null; break;
      case OPS.setFont: text.font = a[0]; text.size = a[1]; break;
      case OPS.setCharSpacing: text.charSpacing = a[0]; break;
      case OPS.setWordSpacing: text.wordSpacing = a[0]; break;
      case OPS.setHScale: text.hScale = a[0] / 100; break;
      case OPS.setTextRise: text.rise = a[0]; break;
      case OPS.setLeading: text.leading = -a[0]; break;
      case OPS.setTextMatrix: if (t) { t.tm = Array.from(a.length === 6 ? a : a[0]); t.x = 0; t.y = 0; t.lineX = 0; t.lineY = 0; } break;
      case OPS.moveText: if (t) { t.lineX += a[0]; t.lineY += a[1]; t.x = t.lineX; t.y = t.lineY; } break;
      case OPS.setLeadingMoveText: if (t) { text.leading = a[1]; t.lineX += a[0]; t.lineY += a[1]; t.x = t.lineX; t.y = t.lineY; } break;
      case OPS.nextLine: if (t) { t.lineY += text.leading; t.x = t.lineX; t.y = t.lineY; } break;
      case OPS.showText: show(a[0]); break;
      case OPS.constructPath: {
        // args: [ops[], coords[], minMax]; a rectangle consumes x, y, w, h.
        const [pathOps, coords] = a; let k = 0;
        for (const op of pathOps) {
          if (op === OPS.rectangle) {
            const [x, y, w, h] = [coords[k], coords[k + 1], coords[k + 2], coords[k + 3]]; k += 4;
            const [ax, ay] = apply(ctm, x, y); const [bx, by] = apply(ctm, x + w, y + h);
            rects.push({ x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) });
          } else if (op === OPS.moveTo || op === OPS.lineTo) k += 2;
          else if (op === OPS.curveTo) k += 6;
          else if (op === OPS.curveTo2 || op === OPS.curveTo3) k += 4;
        }
        break;
      }
      default:
    }
  }

  // Join dot runs that continue across text chunks on the same line.
  dots.sort((p, q) => (Math.abs(p.y - q.y) > 2 ? q.y - p.y : p.x0 - q.x0));
  // Word sometimes writes one dotted line as two pieces that overlap a little or leave a small gap: they are still one
  // blank when nothing is written between them.
  const blanks = [];
  const between = (from, to, y) => ink.some((c) => Math.abs(c.y - y) <= 5 && c.x > from && c.x < to);
  for (const d of dots) {
    const last = blanks[blanks.length - 1];
    const gap = last ? d.x0 - (last.x + last.w) : 0;
    if (last && Math.abs(last.y - d.y) <= 2 && ((gap < 2.5 && gap > -1.5) || (gap > -10 && gap < 10 && !between(last.x + last.w - 1, d.x0 + 1, d.y)))) {
      last.w = Math.max(last.w, d.x1 - last.x); last.n += d.n; continue;
    }
    blanks.push({ x: d.x0, y: d.y, w: d.x1 - d.x0, size: d.size, n: d.n });
  }
  // A blank is a run of at least MIN_DOTS dots; shorter ones are ordinary full stops.
  const runs = blanks.filter((b) => b.n >= MIN_DOTS).map(({ n, ...b }) => (between(b.x + b.w + 1, Infinity, b.y) ? { ...b, more: true } : b));
  const uniq = (list, tol) => list.filter((r, i) => !list.slice(0, i).some((o) => Math.abs(o.x - r.x) < tol && Math.abs(o.y - r.y) < tol && Math.abs(o.w - r.w) < tol * 2 && Math.abs(o.h - r.h) < tol * 2));
  const boxes = uniq(rects.filter((r) => r.w >= 10 && r.w <= 34 && r.h >= 7 && r.h <= 20), 3)
    .sort((p, q) => (Math.abs(p.y - q.y) > 6 ? q.y - p.y : p.x - q.x));
  const height = view[3] - view[1];
  const photo = rects.filter((r) => r.w >= 36 && r.w <= 130 && r.h >= 40 && r.h <= 180 && r.y > height * 0.6 && r.x > (view[2] - view[0]) * 0.5)
    .sort((p, q) => q.w * q.h - p.w * p.h)[0] || null;
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 100) / 100 : v]));
  const games = /ASEANPARA/i.test(latin) ? 'para' : /SEAGames/i.test(latin) ? 'sea' : null;
  return { width: view[2] - view[0], height, blanks: runs.map(round), boxes: boxes.map(round), photo: photo && round(photo), ...(games ? { games } : {}) };
}

/** Scan every page of a PDF. Throws when the file cannot be read as a PDF. */
export async function scanPdf(buffer) {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0, stopAtErrors: false });
  const doc = await task.promise;
  try {
    const pages = [];
    for (let n = 1; n <= doc.numPages; n += 1) pages.push(await scanPage(pdfjs, await doc.getPage(n)));
    return pages;
  } finally { await task.destroy(); }
}
