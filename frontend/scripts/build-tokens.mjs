// Generates src/styles/tokens.css from design/tokens.json (the NSTC Admin design system).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const t = JSON.parse(fs.readFileSync(path.join(root, 'design/tokens.json'), 'utf8'));
const theme = t.color.themes[0].id;
const val = (v) => (typeof v === 'string' ? v : v[theme]);
const lines = ['/* Generated from design/tokens.json by scripts/build-tokens.mjs — do not edit. */', ':root {'];
for (const c of t.color.tokens) lines.push(`  --${c.name}: ${val(c.value)};`);
for (const fam of ['spacing', 'radius', 'size']) for (const x of t[fam]?.tokens || []) lines.push(`  --${x.name}: ${x.value};`);
for (const x of t.shadow?.tokens || []) lines.push(`  --${x.name}: ${val(x.value)};`);
for (const [k, v] of Object.entries(t.type.families)) lines.push(`  --font-${k}: ${v};`);
lines.push('}');
fs.writeFileSync(path.join(root, 'frontend/src/styles/tokens.css'), `${lines.join('\n')}\n`);
fs.copyFileSync(path.join(root, 'design/components.css'), path.join(root, 'frontend/src/styles/nstc.css'));
console.log('tokens.css and nstc.css generated');
