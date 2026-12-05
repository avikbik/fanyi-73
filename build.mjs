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
// Each build gets its own offline cache name so installed apps pick up updates.
const id = (process.env.GITHUB_SHA || Date.now().toString(36)).slice(0, 8);
const sw = `${out}/sw.js`;
writeFileSync(sw, readFileSync(sw, 'utf8').replace('__BUILD__', id));
console.log('Built', out, 'build', id);
