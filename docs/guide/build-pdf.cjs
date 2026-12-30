// Builds docs/USER_GUIDE.km.pdf from docs/USER_GUIDE.km.md: a cover page, the guide in Khmer OS fonts, the pictures
// from docs/guide embedded, and page numbers.
//
// Needs pandoc (Markdown → HTML) and Playwright with Chromium (HTML → PDF). From the repository root:
//   node docs/guide/build-pdf.cjs
// The screenshots in docs/guide are taken from a running system with test data; retake one when its page changes.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(ROOT, 'docs/USER_GUIDE.km.md');
const OUT = path.join(ROOT, 'docs/USER_GUIDE.km.pdf');
const FONTS = path.join(ROOT, 'backend/assets/fonts');
const LOGO = path.join(ROOT, 'frontend/public/brand/nstc-logo.png');
const COVER = { title: ['សៀវភៅណែនាំការប្រើប្រាស់', 'ប្រព័ន្ធគ្រប់គ្រង មជ្ឈមណ្ឌលជាតិហ្វឹកហ្វឺនកីឡា'], subtitle: 'សម្រាប់បុគ្គលិក NSTC និងអ្នកតំណាងអង្គភាព' };

const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
const font = (name, file) => `@font-face { font-family: '${name}'; src: url('${dataUrl(path.join(FONTS, file), 'font/ttf')}'); }`;

// The first heading is the cover's title, so it is left out of the body.
const md = fs.readFileSync(SRC, 'utf8').replace(/^# .*\n/, '');
let body = execFileSync('pandoc', ['-f', 'gfm', '-t', 'html5', '--wrap=none'], { input: md, maxBuffer: 64 << 20 }).toString();
// Short link targets: PDF readers warn about the long Khmer heading names as destination names.
const ids = new Map();
body = body.replace(/ id="([^"]+)"/g, (m, id) => { ids.set(id, `s${ids.size + 1}`); return ` id="${ids.get(id)}"`; });
body = body.replace(/href="#([^"]+)"/g, (m, id) => `href="#${ids.get(id) || ids.get(decodeURIComponent(id)) || id}"`);
body = body.replace(/src="(guide\/[^"]+\.(jpe?g|png))"/g, (m, f, ext) => `src="${dataUrl(path.join(path.dirname(SRC), f), ext === 'png' ? 'image/png' : 'image/jpeg')}"`);

const html = `<!doctype html><html lang="km"><head><meta charset="utf-8"><style>
${font('Khmer OS Siemreap', 'KhmerOSsiemreap.ttf')}
${font('Khmer OS Muol Light', 'KhmerOSmuollight.ttf')}
@page { size: A4; margin: 16mm 17mm 18mm; }
html { font-family: 'Khmer OS Siemreap', sans-serif; font-size: 10.5pt; line-height: 1.75; color: #1b2430; }
body { margin: 0; }
.cover { height: 255mm; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; page-break-after: always; }
.cover img { width: 46mm; margin-bottom: 14mm; }
.cover h1 { font-family: 'Khmer OS Muol Light', serif; font-weight: normal; color: #0a3d91; font-size: 21pt; line-height: 1.9; margin: 0; }
.cover p { color: #44505e; margin-top: 8mm; }
h2 { font-family: 'Khmer OS Muol Light', serif; font-weight: normal; color: #0a3d91; font-size: 16pt; line-height: 1.9;
  border-bottom: 1.2mm solid #d9a520; padding-bottom: 1mm; margin: 8mm 0 3mm; page-break-after: avoid; }
h3 { font-size: 12pt; color: #0a3d91; margin: 6mm 0 2mm; page-break-after: avoid; }
p, li { orphans: 3; widows: 3; }
ul, ol { padding-left: 7mm; }
a { color: #0a3d91; text-decoration: none; }
hr { border: 0; border-top: 0.3mm solid #c7ced8; margin: 6mm 0; }
table { border-collapse: collapse; width: 100%; margin: 3mm 0; font-size: 9.5pt; page-break-inside: auto; }
tr { page-break-inside: avoid; }
th, td { border: 0.3mm solid #c7ced8; padding: 1.5mm 2.5mm; text-align: left; vertical-align: top; }
th { background: #eef1f5; }
p img { display: block; width: 100%; border: 1px solid #c7ced8; border-radius: 2mm; margin: 2mm 0 0; page-break-inside: avoid; }
p:has(> img) { page-break-inside: avoid; page-break-after: avoid; }
em { color: #44505e; font-size: 9.5pt; }
code { font-family: monospace; font-size: 9pt; background: #f2f3f5; padding: 0 1mm; border-radius: 1mm; }
blockquote { margin: 3mm 0; padding: 2mm 4mm; border-left: 1.2mm solid #d9a520; background: #fbf6e6; }
</style></head><body>
<section class="cover"><img src="${dataUrl(LOGO, 'image/png')}" alt=""><h1>${COVER.title.join('<br>')}</h1><p>${COVER.subtitle}</p></section>
${body}
</body></html>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: OUT, format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: '<div style="width:100%;text-align:center;font-size:8px;color:#6b7785"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    margin: { top: '16mm', bottom: '18mm', left: '17mm', right: '17mm' } });
  await browser.close();
  console.log(`${path.relative(ROOT, OUT)} written`);
})();
