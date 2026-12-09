// Builds the site into _site/: copies app/ and bundles the Claude connection.
import { build } from 'esbuild';
import { buildDict } from './tools/build-dict.mjs';
import { buildVoice } from './tools/build-voice.mjs';
import { cpSync, rmSync, readFileSync, writeFileSync, writeFileSync as w } from 'node:fs';

const out = '_site';
rmSync(out, { recursive: true, force: true });
cpSync('app', out, { recursive: true });
w(`${out}/.nojekyll`, '');
// Offline dictionary (CC-CEDICT), downloaded by the app the first time Analyse is opened.
const dict = buildDict(`${out}/dict`);
console.log('Voice packs', JSON.stringify(buildVoice(out)));
w(`${out}/dict/index.json`, JSON.stringify({ file: dict.name, version: dict.version, entries: dict.entries, bytes: dict.bytes }));
await build({
  entryPoints: ['src/claude.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  globalName: 'HanyuClaude',
  target: ['es2020'],
  outfile: `${out}/vendor/claude.js`,
});
// PDF and Word readers ship inside the app, so reading those files works offline too (pinned npm versions).
for (const [src, name] of [['pdfjs-dist/build/pdf.min.js', 'pdf.min.js'], ['pdfjs-dist/build/pdf.worker.min.js', 'pdf.worker.min.js'], ['mammoth/mammoth.browser.min.js', 'mammoth.browser.min.js']])
  cpSync(`node_modules/${src}`, `${out}/vendor/${name}`);
// Each build gets its own offline cache name so installed apps pick up updates.
const id = (process.env.BUILD_SHA || process.env.GITHUB_SHA || Date.now().toString(36)).slice(0, 8);
const sw = `${out}/sw.js`;
writeFileSync(sw, readFileSync(sw, 'utf8').replace('__BUILD__', id));
console.log('Built', out, 'build', id);
