// Builds the Claude artifact version (dist/artifact.html) from the same app/index.html.
// It drops the hosted-app head (manifest, service worker, window.__PWA) so the page runs
// in artifact mode, where Claude features come from the page around it.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const src = readFileSync('app/index.html', 'utf8');
const start = '<!doctype html><html lang="en"><head><meta charset="utf-8">';
const fix = '<style>.tabs button{font-size:.85rem!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}@media (max-width:520px){div.tabs{gap:2px}div.tabs>button{flex:1 1 auto;padding:9px 3px}}@media (max-width:380px){div.tabs>button{font-size:.8rem!important;padding:9px 2px}}</style>';
const end = ".catch(()=>{}));</script>";
const i = src.indexOf(end);
if (!src.startsWith(start) || i < 0 || !src.includes(fix)) throw new Error('app/index.html head has changed; update build-artifact.mjs');
// Keep the tab-label fix, which suits the artifact too.
// The artifact is one file, so the Pleco helper is placed inline.
let body = src.slice(i + end.length);
for (const f of ['pleco.js', 'analyse.js', 'audio.js', 'books.js', 'writepad.js', 'strokes.js', 'drills.js', 'review.js', 'wordex.js', 'state-merge.js', 'progress.js', 'hub-config.js', 'guard.js', 'hub.js', 'edition.js', 'licence.js', 'access.js', 'sayit.js', 'tones.js']) {
  const tag = `<script src="${f}"></script>`;
  if (!body.includes(tag)) throw new Error(f + ' tag missing; update build-artifact.mjs');
  const code = readFileSync('app/' + f, 'utf8').replace(/<\/script/gi, '<\\/script');
  body = body.replace(tag, () => '<script>' + code + '</script>');
}
const out = '<!doctype html><html><head><meta charset=utf8>' + fix + body;
mkdirSync('dist', { recursive: true });
writeFileSync('dist/artifact.html', out);
console.log('Built dist/artifact.html', out.length, 'bytes');
