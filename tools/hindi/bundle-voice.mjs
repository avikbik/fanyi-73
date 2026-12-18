// Packs the recorded Hindi clips (record-voice.py output, <dir>/mp3/<name>.mp3) into a few files for the "hi-voice"
// pack: tools/hindi/voice/voice-N.bin (clips one after another, about 12 MB each) and index.json
// { files: [...], clips: { name: [file number, offset, length] } }. Only clips for the cards' current Hindi are kept.
// Usage: node tools/hindi/bundle-voice.mjs <dir>
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { voiceTexts, clipName } from './voice-text.mjs';
const dir = process.argv[2], out = new URL('voice/', import.meta.url).pathname, MAX = 12 * 1048576;
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) rmSync(out + f);
const idx = { files: [], clips: {} }; let buf = [], size = 0, missing = 0;
const flush = () => { if (!size) return; const n = `voice-${idx.files.length}.bin`; writeFileSync(out + n, Buffer.concat(buf)); idx.files.push(n); buf = []; size = 0; };
for (const t of voiceTexts().sort()) {
  const h = clipName(t), f = `${dir}/mp3/${h}.mp3`;
  if (idx.clips[h]) continue;
  if (!existsSync(f)) { missing++; continue; }
  const b = readFileSync(f);
  if (size + b.length > MAX) flush();
  idx.clips[h] = [idx.files.length, size, b.length]; buf.push(b); size += b.length;
}
flush();
writeFileSync(out + 'index.json', JSON.stringify(idx));
console.log(JSON.stringify({ clips: Object.keys(idx.clips).length, files: idx.files.length, missing }));
