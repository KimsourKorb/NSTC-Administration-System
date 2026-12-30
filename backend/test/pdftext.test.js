// Khmer in generated PDFs: drawn like the browser draws it, and read back exactly as typed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { text, fixGlyphMap, prepare } from '../src/lib/pdfText.js';

const require = createRequire(import.meta.url);
const SIEMREAP = new URL('../assets/fonts/KhmerOSsiemreap.ttf', import.meta.url).pathname;
const MOUL = new URL('../assets/fonts/KhmerOSmuollight.ttf', import.meta.url).pathname;

function makePdf(lines, fontFile = SIEMREAP) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, compress: false }); prepare(doc);
    const chunks = []; doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.registerFont('k', fontFile); doc.font('k').fontSize(14);
    lines.forEach((l, i) => text(doc, l, 40, 40 + i * 24, { lineBreak: false }));
    fixGlyphMap(doc); doc.end();
  });
}
/** PDF literal string body → bytes (handles \\ \( \) \n \r \t \b \f and octal escapes). */
function literalBytes(body) {
  const out = [];
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c !== '\\') { out.push(c.charCodeAt(0)); continue; }
    const n = body[++i];
    if (/[0-7]/.test(n)) { let o = n; while (o.length < 3 && /[0-7]/.test(body[i + 1])) o += body[++i]; out.push(parseInt(o, 8)); }
    else out.push({ n: 10, r: 13, t: 9, b: 8, f: 12 }[n] ?? n.charCodeAt(0));
  }
  return Buffer.from(out);
}
/** Strings tagged as /ActualText (literal or hex), decoded from UTF-16BE. */
function actualTexts(pdf) {
  const raw = pdf.toString('latin1');
  return [...raw.matchAll(/\/ActualText (?:<([0-9a-fA-F]+)>|\(((?:\\[\s\S]|[^\\)])*)\))/g)].map((m) => {
    const b = m[1] ? Buffer.from(m[1], 'hex') : literalBytes(m[2]);
    const body = b.subarray(0, 2).equals(Buffer.from([0xfe, 0xff])) ? b.subarray(2) : b;
    return Buffer.from(body).swap16().toString('utf16le');
  });
}
/** The fallback glyph → letters table (ToUnicode). */
function toUnicode(pdf) {
  const raw = pdf.toString('latin1'); const map = new Map();
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let s = m[1]; if (!s.includes('beginbf')) { try { s = zlib.inflateSync(Buffer.from(s, 'latin1')).toString('latin1'); } catch { continue; } }
    for (const r of s.matchAll(/<([0-9a-f]{4})> <([0-9a-f]{4})> \[([^\]]*)\]/g)) {
      const start = parseInt(r[1], 16);
      [...r[3].matchAll(/<([0-9a-f ]*)>/g)].forEach((v, i) => map.set(start + i, v[1].split(' ').filter(Boolean).map((h) => String.fromCharCode(parseInt(h, 16))).join('')));
    }
  }
  return map;
}

test('every line keeps the exact typed text (ActualText), ី stays ី after a ើ', async () => {
  const lines = ['ថ្ងៃពុធ ១៤កើត ខែចេត្រ ឆ្នាំម្សាញ់ សប្តស័ក ព.ស.២៥៦៩', 'រាជធានីភ្នំពេញ ថ្ងៃទី១ ខែមេសា ឆ្នាំ២០២៦', 'ទើ ទី ទេ ទែ ទៃ ទោ ទៅ ទឿ ទៀ', 'ស្រី ក្រុមសុខ គ្រូបង្វឹក'];
  for (const font of [SIEMREAP, MOUL]) {
    const pdf = await makePdf(lines, font);
    assert.deepEqual(actualTexts(pdf), lines);
    // Fallback table: no glyph stands for ើ alone where the typed letter was ី (the reported bug).
    const values = [...toUnicode(pdf).values()];
    assert.ok(values.includes('ី'), 'ី has its own entry');
    assert.ok(!values.some((v) => v === 'ើ'), 'no glyph is read back as ើ by itself');
  }
});

test('glyphs come from HarfBuzz, as in the browser: vowel under subscript រ, ំ after a pre-written vowel', () => {
  const doc = new PDFDocument({ autoFirstPage: true }); prepare(doc);
  doc.registerFont('k', SIEMREAP); doc.font('k');
  const names = (s) => /** @type {any} */ (doc)._font.layout(s).glyphs.map((g) => g.name);
  assert.deepEqual(names('ក្រុ'), ['uni179a.sub', 'uni1780', 'uni17bb.alt']); // fontkit alone gave uni17bb (colliding)
  assert.deepEqual(names('ក្រូ'), ['uni179a.sub', 'uni1780', 'uni17bc.alt']);
  assert.deepEqual(names('កេំ'), ['uni17c1', 'uni1780', 'uni17c6']); // fontkit alone put ំ before the consonant
  assert.ok(/** @type {any} */ (doc)._font.layout('ថ្ងៃទី').advanceWidth > 0);
  doc.end();
});

test('pdf.js (a reader that ignores ActualText) still reads ី as ី', async () => {
  const pdfjs = await import(require.resolve('pdfjs-dist/legacy/build/pdf.mjs'));
  const pdf = await makePdf(['ទើ', 'ទី', 'ថ្ងៃទី១']);
  const task = pdfjs.getDocument({ data: new Uint8Array(pdf), verbosity: 0, disableFontFace: true });
  const doc = await task.promise;
  const got = (await (await doc.getPage(1)).getTextContent()).items.map((i) => i.str).filter(Boolean);
  await task.destroy();
  assert.ok(got.some((s) => s === 'ទី'), JSON.stringify(got));
  assert.ok(got.some((s) => s.includes('ថ្ងទី') || s.includes('ថ្ងៃទី')), JSON.stringify(got));
});
