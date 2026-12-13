// Builds the "Stroke pack" for writing practice (Watch / Trace / Write on the Practice Writing pad):
// stroke shapes and stroke order from hanzi-writer-data (Make Me a Hanzi, Arphic Public License), for every Chinese
// character used in the app's books plus the 3,500 common characters of the 现代汉语常用字表 (tools/common-3500.txt,
// the 2,500 常用字 + 1,000 次常用字 list). One gzip file, models/strokes/strokes.json.gz: { "你": {strokes, medians}, … }.
// Hanzi Writer itself (MIT) is copied to vendor/ so drawing and checking work offline.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const nm = new URL('../node_modules/', import.meta.url);
const ver = (p) => JSON.parse(readFileSync(new URL(p + '/package.json', nm), 'utf8')).version;
const HAN = /\p{Script=Han}/u;

/** The characters the pack covers: every Han character in the app page (its books) and the common list. */
export function strokeChars(html) {
  const common = readFileSync(new URL('common-3500.txt', import.meta.url), 'utf8');
  return [...new Set([...html, ...common].filter(ch => HAN.test(ch)))].sort();
}

export function buildStrokes(out) {
  const html = readFileSync(`${out}/index.html`, 'utf8');
  const data = {}; let missing = 0;
  for (const ch of strokeChars(html)) {
    const f = new URL(`hanzi-writer-data/${ch}.json`, nm);
    if (!existsSync(f)) { missing++; continue; }
    const d = JSON.parse(readFileSync(f, 'utf8'));
    data[ch] = { strokes: d.strokes, medians: d.medians };
  }
  const gz = gzipSync(Buffer.from(JSON.stringify(data), 'utf8'), { level: 9 });
  mkdirSync(`${out}/models/strokes`, { recursive: true });
  writeFileSync(`${out}/models/strokes/strokes.json.gz`, gz);
  // The Arphic Public License asks for its text to travel with the data.
  copyFileSync(new URL('hanzi-writer-data/ARPHICPL.TXT', nm), `${out}/models/strokes/ARPHICPL.TXT`);
  mkdirSync(`${out}/vendor`, { recursive: true });
  copyFileSync(new URL('hanzi-writer/dist/hanzi-writer.min.js', nm), `${out}/vendor/hanzi-writer.min.js`);
  const mf = `${out}/models/manifest.json`;
  const manifest = existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')) : { packs: [] };
  manifest.packs = manifest.packs.filter(p => p.id !== 'strokes');
  const sha256 = createHash('sha256').update(gz).digest('hex');
  manifest.packs.push({ id: 'strokes', name: `Stroke order (writing practice, ${Object.keys(data).length.toLocaleString('en')} characters)`,
    license: 'Arphic Public License', credit: `Make Me a Hanzi via hanzi-writer-data ${ver('hanzi-writer-data')}`, source: 'npm',
    revision: `${ver('hanzi-writer-data')}-${sha256.slice(0, 8)}`, bytes: gz.length,
    files: [{ name: 'strokes.json.gz', bytes: gz.length, sha256 }] });
  writeFileSync(mf, JSON.stringify(manifest, null, 2));
  return { chars: Object.keys(data).length, missing, bytes: gz.length };
}
