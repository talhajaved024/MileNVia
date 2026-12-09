// Measures the initial JavaScript a first visit downloads (entry + modulepreload chunks referenced by
// dist/index.html), gzip-compressed, against the spec §12 budget of 250 KB. Run after `npm run build`.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dist = new URL('../dist/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const initial = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
const gz = (file) => gzipSync(readFileSync(join(dist, file)), { level: 9 }).length;
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

const initialBytes = initial.reduce((sum, f) => sum + gz(f), 0);
const lazy = readdirSync(join(dist, 'assets'))
  .filter((f) => f.endsWith('.js') && !initial.includes(`assets/${f}`))
  .map((f) => ({ f, size: gz(`assets/${f}`), raw: statSync(join(dist, 'assets', f)).size }))
  .sort((a, b) => b.size - a.size);

console.log('Initial JS (gzip):');
for (const f of initial) console.log(`  ${f}  ${kb(gz(f))}`);
console.log(`  TOTAL ${kb(initialBytes)} / budget 250.0 KB -> ${initialBytes <= 250 * 1024 ? 'PASS' : 'FAIL'}`);
console.log(`Lazy route chunks: ${lazy.length}, largest:`);
for (const { f, size } of lazy.slice(0, 5)) console.log(`  ${f}  ${kb(size)}`);
process.exitCode = initialBytes <= 250 * 1024 ? 0 : 1;
