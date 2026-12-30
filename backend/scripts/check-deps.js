// Runs before `npm run dev` and `npm test`: after a `git pull` that added packages, say what to do
// instead of failing with ERR_MODULE_NOT_FOUND.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const missing = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((name) => {
  try { require.resolve(`${name}/package.json`); return false; } catch {
    try { require.resolve(name); return false; } catch { return true; }
  }
});
if (missing.length) {
  console.error(`\nMissing packages: ${missing.join(', ')}`);
  console.error('The code was updated with new packages. Install them, then start again:\n\n    npm install\n');
  process.exit(1);
}
