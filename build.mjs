// Builds the site into _site/: copies app/ and bundles the Claude connection.
import { build } from 'esbuild';
import { buildDict } from './tools/build-dict.mjs';
import { buildVoice } from './tools/build-voice.mjs';
import { buildStrokes } from './tools/build-strokes.mjs';
import { buildDrills } from './tools/build-drills.mjs';
import { cpSync, rmSync, readFileSync, writeFileSync, mkdirSync, writeFileSync as w } from 'node:fs';

const out = '_site';
rmSync(out, { recursive: true, force: true });
cpSync('app', out, { recursive: true });
w(`${out}/.nojekyll`, '');
// Offline dictionary (CC-CEDICT), downloaded by the app the first time Analyse is opened.
const dict = buildDict(`${out}/dict`);
console.log('Voice packs', JSON.stringify(buildVoice(out)));
// Stroke order pack (after the voice packs, so it comes last in Settings → Voice packs) and Hanzi Writer.
console.log('Stroke pack', JSON.stringify(buildStrokes(out)));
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
// PDF and Word readers ship inside the app, so reading those files works offline too (pinned npm versions).
for (const [src, name] of [['pdfjs-dist/build/pdf.min.js', 'pdf.min.js'], ['pdfjs-dist/build/pdf.worker.min.js', 'pdf.worker.min.js'], ['mammoth/mammoth.browser.min.js', 'mammoth.browser.min.js']])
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
writeFileSync(sw, readFileSync(sw, 'utf8').replace('__BUILD__', id).replace('__FONTVER__', fontVer));
console.log('Built', out, 'build', id);
