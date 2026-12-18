// Builds the site into _site/: copies app/ and bundles the Claude connection.
import { build } from 'esbuild';
import { buildDict } from './tools/build-dict.mjs';
import { buildVoice } from './tools/build-voice.mjs';
import { buildStrokes } from './tools/build-strokes.mjs';
import { buildDrills } from './tools/build-drills.mjs';
import { buildHindi } from './tools/build-hindi.mjs';
import { gzipPacks } from './tools/gzip-packs.mjs';
import { makeStamp, publicKey } from './tools/stamp.mjs';
import { cpSync, rmSync, readdirSync, readFileSync, writeFileSync, mkdirSync, writeFileSync as w } from 'node:fs';

const out = '_site';
rmSync(out, { recursive: true, force: true });
cpSync('app', out, { recursive: true });
w(`${out}/.nojekyll`, '');
// Offline dictionary (CC-CEDICT), downloaded by the app the first time Analyse is opened.
const dict = buildDict(`${out}/dict`);
console.log('Voice packs', JSON.stringify(buildVoice(out)));
// Stroke order pack (after the voice packs, so it comes last in Settings → Voice packs) and Hanzi Writer.
console.log('Stroke pack', JSON.stringify(buildStrokes(out)));
// The Hindi app: menus in Hindi, the Hindi card pack and the Devanagari font (tools/build-hindi.mjs).
console.log('Hindi', JSON.stringify(buildHindi(out)));
// Every pack is sent compressed and unpacked on the phone (smaller downloads, same files).
console.log('Compressed packs [id, bytes, download]', JSON.stringify(await gzipPacks(out)));
// Grammar drill sentences (Test me on: Grammar)
console.log('Grammar drills', JSON.stringify(buildDrills(out)));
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
// Ed25519 checker for PC/CD product codes on older browsers (app/licence.js loads it only when the browser lacks Ed25519).
await build({ entryPoints: ['src/ed25519.js'], bundle: true, minify: true, format: 'iife', globalName: 'F73Ed', target: ['es2020'], outfile: `${out}/vendor/ed25519.js` });
// PDF and Word readers ship inside the app, so reading those files works offline too (pinned npm versions).
// PDF reader: pdf.js (Apache-2.0), its "legacy" edition, which also runs on older Chrome (the newest edition needs
// browser features from late 2026). Its helper files (Chinese character tables for PDFs without their own fonts,
// the 14 standard PDF fonts, image decoders) sit in vendor/pdfjs/ and are listed in list.json for offline saving.
const PJ = 'node_modules/pdfjs-dist', pdfjsVer = JSON.parse(readFileSync(`${PJ}/package.json`, 'utf8')).version;
mkdirSync(`${out}/vendor/pdfjs`, { recursive: true });
cpSync(`${PJ}/legacy/build/pdf.min.mjs`, `${out}/vendor/pdfjs/pdf.min.mjs`);
cpSync(`${PJ}/legacy/build/pdf.worker.min.mjs`, `${out}/vendor/pdfjs/pdf.worker.min.mjs`);
cpSync(`${PJ}/LICENSE`, `${out}/vendor/pdfjs/LICENSE`);
const pdfjsExtra = [];
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    // quickjs is pdf.js's sandbox for scripts inside PDFs; the app never runs those, so it is left out.
  cpSync(`${PJ}/${d}`, `${out}/vendor/pdfjs/${d}`, { recursive: true, filter: f => !/quickjs/.test(f) });
  for (const f of readdirSync(`${PJ}/${d}`)) if (!/LICENSE|quickjs/.test(f)) pdfjsExtra.push(`${d}/${f}`);
}
writeFileSync(`${out}/vendor/pdfjs/list.json`, JSON.stringify({ version: pdfjsVer, files: pdfjsExtra }));
for (const [src, name] of [['mammoth/mammoth.browser.min.js', 'mammoth.browser.min.js'], ['qrcode-generator/dist/qrcode.js', 'qrcode.js'],
  // Unpacks compressed voice packs on older browsers that lack DecompressionStream (MIT, loaded only when needed).
  ['fflate/umd/index.js', 'fflate.js']])
  cpSync(`node_modules/${src}`, `${out}/vendor/${name}`);
// Chinese font: Noto Serif SC (SIL Open Font License) from npm, weights 500 and 700, served by the app itself instead
// of Google Fonts. It comes in small pieces by character range; the app keeps all of them for offline use.
const FS = 'node_modules/@fontsource/noto-serif-sc', fontVer = JSON.parse(readFileSync(`${FS}/package.json`, 'utf8')).version;
mkdirSync(`${out}/fonts`, { recursive: true });
let fontCss = `/* Noto Serif SC ${fontVer} (SIL Open Font License 1.1), via @fontsource/noto-serif-sc */\n`;
const fontFiles = [];
for (const w of [500, 700]) {
  fontCss += readFileSync(`${FS}/${w}.css`, 'utf8')
    .replace(/, url\(\.\/files\/[^)]+\.woff\) format\('woff'\)/g, '')
    .replace(/url\(\.\/files\/([^)]+\.woff2)\)/g, (m, f) => { fontFiles.push(f); cpSync(`${FS}/files/${f}`, `${out}/fonts/${f}`); return `url(${f})`; });
}
writeFileSync(`${out}/fonts/noto-serif-sc.css`, fontCss);
writeFileSync(`${out}/fonts/list.json`, JSON.stringify({ version: fontVer, files: fontFiles }));
// Each build gets its own offline cache name so installed apps pick up updates.
const id = (process.env.BUILD_SHA || process.env.GITHUB_SHA || Date.now().toString(36)).slice(0, 8);
const ver = `${new Date().toISOString().slice(0, 10)} (${id})`;
writeFileSync(`${out}/index.html`, readFileSync(`${out}/index.html`, 'utf8').replaceAll('__APPVER__', ver));
writeFileSync(`${out}/version.txt`, `Fanyi 73 version ${ver}\n`);
const sw = `${out}/sw.js`;
writeFileSync(sw, readFileSync(sw, 'utf8').replace('__BUILD__', id).replace('__FONTVER__', fontVer).replace('__PDFJSVER__', pdfjsVer));
// Ownership stamp (tools/stamp.mjs), signed when the owner key is available (the GitHub build); hidden in every app file.
const STAMP = makeStamp({ ownerKey: process.env.HUB_OWNER_KEY, build: id, commit: process.env.BUILD_SHA || process.env.GITHUB_SHA || '', date: new Date().toISOString() });
console.log('Ownership stamp', process.env.HUB_OWNER_KEY ? 'signed, public key ' + publicKey(process.env.HUB_OWNER_KEY).pub.toString('hex') : 'unsigned (no HUB_OWNER_KEY)');
await protect(out, STAMP);
console.log('Built', out, 'build', id);

// Published code is compressed (minified) and stamped with the copyright line, and the page gets a content security
// policy: the browser runs only this app's own scripts (exact fingerprints of the two built-in scripts plus files from
// the app's own address) and talks only to the app itself, the learner hubs, GitHub (PC download count) and Anthropic.
async function protect(dir, stamp) {
  const { transform } = await import('esbuild');
  const { readdirSync } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  const NOTICE = '/*! Fanyi 73 (c) Bikash Thapa. All rights reserved. https://avikbik.github.io/fanyi-73/ */\n';
  const mini = async (code, opts = {}) => (await transform(code, { minify: true, target: 'es2020', legalComments: 'none', charset: 'utf8', ...opts })).code;
  const files = [...readdirSync(dir).filter(f => f.endsWith('.js')).map(f => `${dir}/${f}`),
    // Firefox's translation engine loader (MPL-2.0) is published as it comes, with its own licence.
    ...readdirSync(`${dir}/voice`).filter(f => /\.m?js$/.test(f) && f !== 'bergamot-glue.js').map(f => `${dir}/voice/${f}`)];
  // Each file ends with the ownership stamp (a harmless line that keeps it in memory, so tidying tools leave it in).
  const mark = `globalThis.__f73s=${JSON.stringify(stamp)};\n`;
  for (const f of files) writeFileSync(f, NOTICE + await mini(readFileSync(f, 'utf8'), f.endsWith('.mjs') ? { format: 'esm', target: 'es2022' } : {}) + mark);
  let html = readFileSync(`${dir}/index.html`, 'utf8');
  const hashes = [];
  // Inline scripts (the small start-up line and the main app); a <script> written inside a string never starts a line like these.
  html = await replaceAsync(html, /<script>([\s\S]*?)<\/script\s*>/gi, async (m, code) => {
    const c = await mini(code) + mark;
    hashes.push(`'sha256-${createHash('sha256').update(c, 'utf8').digest('base64')}'`);
    return `<script>${c}</script>`;
  });
  const hubs = [...readFileSync('app/hub-config.js', 'utf8').matchAll(/'(https:\/\/[^'\/]+)/g)].map(x => x[1]);
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}`,
    "worker-src 'self' blob:",
    `connect-src 'self' blob: data: ${hubs.join(' ')} https://api.github.com https://api.anthropic.com http://127.0.0.1:* http://localhost:*`,
    "img-src 'self' data: blob:", "media-src 'self' data: blob:", "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'", "object-src 'none'", "base-uri 'self'", "form-action 'none'",
  ].join('; ');
  const head = '<meta charset="utf-8">';
  if (!html.includes(head)) throw new Error('index.html head changed; update protect() in build.mjs');
  html = html.replace(head, `${head}<meta http-equiv="Content-Security-Policy" content="${csp}"><!-- Fanyi 73 (c) Bikash Thapa. All rights reserved. --><meta name="f73-owner" content="${stamp}">`);
  writeFileSync(`${dir}/index.html`, html);
}
async function replaceAsync(s, re, fn) {
  const parts = []; let last = 0;
  for (const m of s.matchAll(re)) { parts.push(s.slice(last, m.index), await fn(...m)); last = m.index + m[0].length; }
  return parts.join('') + s.slice(last);
}
