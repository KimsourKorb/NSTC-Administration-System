// Excel and PDF generation for list exports and reports.
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { text as pdfText, fixGlyphMap, prepare } from './pdfText.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSetting } from './settings.js';

const FONT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts/KantumruyPro.ttf');
const BLUE = '#032ea1'; const RED = '#e00025';

const fmt = (v) => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 16).replace('T', ' ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
};

export function sendExcel(res, { filename, title, columns, rows, meta = [] }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'NSTC Admin'; wb.created = new Date();
  const ws = wb.addWorksheet(title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));
  ws.addRow([title]).font = { bold: true, size: 14 };
  for (const m of meta) ws.addRow([m]).font = { italic: true, color: { argb: 'FF5B6573' } };
  ws.addRow([]);
  const header = ws.addRow(columns.map((c) => c.header));
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF032EA1' } }; });
  for (const r of rows) {
    // Neutralise spreadsheet formula injection for user-supplied text.
    ws.addRow(columns.map((c) => {
      const v = c.value ? c.value(r) : r[c.key];
      if (typeof v === 'string' && /^[=+\-@\t\r]/.test(v)) return `'${v}`;
      return v instanceof Date ? v : (v ?? '');
    }));
  }
  columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.width || Math.min(40, Math.max(12, c.header.length + 4)); });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}.xlsx"`);
  return wb.xlsx.write(res).then(() => res.end());
}

export async function sendPdf(res, { filename, title, columns, rows, meta = [] }) {
  const orgKm = await getSetting('institution.name_km');
  const orgEn = await getSetting('institution.name_en');
  const landscape = columns.length > 5;
  const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 36, bufferPages: true,
    info: { Title: title, Author: orgEn, Creator: 'NSTC Admin' } });
  prepare(doc);
  doc.registerFont('kh', FONT);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}.pdf"`);
  doc.pipe(res);
  const W = doc.page.width - 72;
  const band = () => {
    doc.rect(0, 0, doc.page.width, 6).fill(BLUE);
    doc.rect(0, 6, doc.page.width, 8).fill(RED);
    doc.rect(0, 14, doc.page.width, 6).fill(BLUE);
    doc.fillColor('#1f2933');
  };
  band();
  doc.font('kh').fontSize(13); pdfText(doc, orgKm, 36, 32, { width: W, align: 'center' });
  doc.fontSize(10).fillColor('#5b6573'); pdfText(doc, orgEn, { width: W, align: 'center' });
  doc.moveDown(0.6).fillColor('#1f2933').fontSize(14); pdfText(doc, title, { width: W, align: 'center' });
  doc.fontSize(8.5).fillColor('#5b6573');
  for (const m of meta) pdfText(doc, m, { width: W, align: 'center' });
  doc.moveDown(0.8);

  const weights = columns.map((c) => c.width || 14);
  const total = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / total) * W);
  const pad = 4;
  const drawRow = (cells, { header = false, shade = false } = {}) => {
    doc.font('kh').fontSize(header ? 8.5 : 8);
    const heights = cells.map((t, i) => doc.heightOfString(t, { width: widths[i] - pad * 2 }));
    const h = Math.max(...heights) + pad * 2;
    if (doc.y + h > doc.page.height - 48) { doc.addPage(); band(); doc.y = 32; if (!header) drawRow(columns.map((c) => c.header), { header: true }); }
    const y = doc.y; let x = 36;
    if (header) doc.rect(36, y, W, h).fill(BLUE);
    else if (shade) doc.rect(36, y, W, h).fill('#f6f7f9');
    cells.forEach((t, i) => {
      doc.fillColor(header ? '#ffffff' : '#1f2933'); pdfText(doc, t, x + pad, y + pad, { width: widths[i] - pad * 2, lineBreak: true });
      x += widths[i];
    });
    doc.moveTo(36, y + h).lineTo(36 + W, y + h).lineWidth(0.4).strokeColor('#dcdfe4').stroke();
    doc.x = 36; doc.y = y + h;
  };
  drawRow(columns.map((c) => c.header), { header: true });
  if (!rows.length) { doc.moveDown().fillColor('#5b6573'); pdfText(doc, 'No records match the selected filters.', { width: W, align: 'center' }); }
  rows.forEach((r, i) => drawRow(columns.map((c) => fmt(c.value ? c.value(r) : r[c.key])), { shade: i % 2 === 1 }));

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.font('kh').fontSize(7.5).fillColor('#5b6573');
    pdfText(doc, `Generated ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Phnom_Penh' })} · Page ${i + 1} of ${range.count}`,
        36, doc.page.height - 30, { width: W, align: 'right', lineBreak: false });
  }
  fixGlyphMap(doc);
  doc.end();
}

export function sendExport(res, format, spec) {
  if (format === 'xlsx') return sendExcel(res, spec);
  if (format === 'pdf') return sendPdf(res, spec);
  return res.json({ title: spec.title, meta: spec.meta || [], columns: spec.columns.map(({ key, header }) => ({ key, header })), rows: spec.rows });
}
