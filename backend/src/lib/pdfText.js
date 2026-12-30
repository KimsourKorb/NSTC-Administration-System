// Khmer text in PDFs made with pdfkit.
//
// 1. Shaping: pdfkit's own engine (fontkit) gets some Khmer wrong — under a subscript រ it keeps ុ ូ ួ in their normal
//    place, colliding with the subscript (ក្រុម), and it puts ំ after a pre-written vowel on the wrong letter (េំ ែំ ៃំ).
//    `prepare(doc)` makes the document shape text with HarfBuzz, the engine browsers use, so a PDF looks exactly like
//    the on-screen preview.
//
// 2. Text layer: what a PDF reader copies, searches or re-reads must be exactly what was typed.
//
// A PDF draws glyphs, and readers turn glyphs back into letters through the font's ToUnicode table. Khmer breaks that:
//   - one glyph serves several letters (Khmer OS Siemreap draws ើ as េ + the top mark of ី, so after a ើ every ី was
//     read back as ើ), and
//   - vowels written before the consonant (េ ែ ៃ) are drawn first, so "ថ្ងៃ" was read back as "ៃថ្ង".
// For the text layer, two fixes:
//   1. `text()` wraps every piece of text in a marked-content span carrying the typed text (/ActualText), which readers
//      use instead of guessing from glyphs;
//   2. `fixGlyphMap()` makes the fallback table map a letter's own glyph to that letter, never to a longer sequence.

const hb = await (await import('harfbuzzjs')).default;

/** One HarfBuzz font per typeface, kept for the life of the process (WebAssembly memory is not freed per document). */
const hbFonts = new Map();
function hbFontFor(fkFont) {
  const bytes = fkFont.stream?.buffer;
  if (!bytes) return null;
  const key = `${fkFont.postscriptName}:${bytes.length}`;
  if (!hbFonts.has(key)) {
    const blob = hb.createBlob(bytes); const face = hb.createFace(blob, 0);
    hbFonts.set(key, hb.createFont(face)); // scale defaults to units per em, the unit fontkit uses
  }
  return hbFonts.get(key);
}

/** pdfkit run layout (fontkit GlyphRun shape) computed by HarfBuzz. */
function harfbuzzRun(embedded, text) {
  const fk = embedded.font; const font = hbFontFor(fk);
  if (!font) return null;
  const buf = hb.createBuffer();
  try {
    buf.addText(text); buf.guessSegmentProperties(); hb.shape(font, buf);
    const out = buf.json();
    // Letters each glyph stands for (the fallback text map, for readers that ignore /ActualText). Clusters are UTF-16
    // offsets. Within a cluster, a glyph that is a letter's own glyph takes that letter; the letters left over (a
    // subscript, a vowel drawn in two parts) go to the cluster's other glyphs, so no letter is lost or counted twice.
    const starts = [...new Set(out.map((g) => g.cl))].sort((a, b) => a - b);
    const direct = directMap(fk);
    const cpsOf = new Array(out.length).fill(null).map(() => []);
    for (const cl of starts) {
      const end = starts.find((x) => x > cl) ?? text.length;
      const left = [...text.slice(cl, end)].map((c) => c.codePointAt(0));
      const idx = out.map((g, i) => (g.cl === cl ? i : -1)).filter((i) => i >= 0);
      const others = [];
      for (const i of idx) {
        const cp = direct.get(out[i].g); const at = cp === undefined ? -1 : left.indexOf(cp);
        if (at >= 0) { cpsOf[i] = [cp]; left.splice(at, 1); } else others.push(i);
      }
      if (left.length) cpsOf[others[0] ?? idx[idx.length - 1]].push(...left);
    }
    const glyphs = []; const positions = []; let advance = 0;
    for (const [k, g] of out.entries()) {
      const glyph = fk.getGlyph(g.g, cpsOf[k]);
      glyphs.push(glyph);
      const pos = { xAdvance: g.ax * embedded.scale, yAdvance: g.ay * embedded.scale, xOffset: g.dx * embedded.scale, yOffset: g.dy * embedded.scale };
      pos.advanceWidth = glyph.advanceWidth * embedded.scale;
      positions.push(pos); advance += pos.xAdvance;
    }
    return { glyphs, positions, advanceWidth: advance };
  } finally { buf.destroy(); }
}

/**
 * Call right after creating a PDFDocument: every font it uses lays text out with HarfBuzz
 * (special OpenType feature requests, which this application does not make, still go to fontkit).
 */
export function prepare(doc) {
  const font = doc.font.bind(doc);
  doc.font = (...args) => {
    font(...args);
    const f = doc._font;
    if (f && f.font && !f.__harfbuzz && typeof f.layoutRun === 'function') {
      const fontkitRun = f.layoutRun.bind(f);
      f.layoutRun = (text, features) => (features ? fontkitRun(text, features) : (harfbuzzRun(f, text) ?? fontkitRun(text, features)));
      f.__harfbuzz = true;
    }
    return doc;
  };
  return doc;
}

/** Draw text like doc.text() (same arguments after the text), tagged with the exact characters it stands for. */
export function text(doc, value, ...args) {
  const s = String(value ?? '');
  if (!s) return doc;
  doc.markContent('Span', { actual: s });
  doc.text(s, ...args);
  doc.endMarkedContent();
  return doc;
}

/** Glyph id → the code point it is the direct glyph of (from the font's character map). */
const directCache = new WeakMap();
function directMap(font) {
  if (directCache.has(font)) return directCache.get(font);
  const map = new Map();
  for (const cp of font.characterSet || []) {
    let g; try { g = font.glyphForCodePoint(cp); } catch { continue; }
    if (g && g.id && !map.has(g.id)) map.set(g.id, cp);
  }
  directCache.set(font, map);
  return map;
}

/**
 * Call just before doc.end(): in every embedded font, a glyph that is the font's own glyph for a letter maps back to
 * that letter alone. Glyphs made only by shaping (subscript forms, ligatures) keep the letters they were made from.
 */
export function fixGlyphMap(doc) {
  for (const f of Object.values(doc._fontFamilies || {})) {
    if (!f?.font || !f.subset || !Array.isArray(f.unicode)) continue;
    const direct = directMap(f.font);
    const originals = f.subset.glyphs || [];
    for (let gid = 0; gid < originals.length; gid += 1) {
      const cp = direct.get(originals[gid]);
      if (cp !== undefined && f.unicode[gid] != null) f.unicode[gid] = [cp];
    }
  }
  return doc;
}
