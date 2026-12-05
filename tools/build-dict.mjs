// Builds the offline dictionary file from CC-CEDICT (the cedict-json npm package).
// Output: one line per entry, "simplified<TAB>traditional<TAB>pinyin with tone marks<TAB>meaning; meaning",
// gzip-compressed. The app reads it with DecompressionStream, so it works offline once downloaded.
// CC-CEDICT is licensed CC BY-SA 4.0 (https://www.mdbg.net/chinese/dictionary?page=cc-cedict).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Pleco = require('../app/pleco.js');

export function buildDict(outDir) {
  const dir = new URL('../node_modules/cedict-json/', import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL('package.json', dir), 'utf8'));
  const entries = JSON.parse(readFileSync(new URL('cedict.json', dir), 'utf8'));
  const clean = s => String(s).replace(/[\t\r\n]+/g, ' ').trim();
  const lines = [`#CC-CEDICT ${pkg.version} CC BY-SA 4.0 https://www.mdbg.net/chinese/dictionary?page=cc-cedict`];
  for (const e of entries) {
    if (!e.simplified || !/[\u3400-\u9fff]/.test(e.simplified)) continue;
    const py = Pleco.toMarks(String(e.pinyin || '').replace(/u:/g, 'ü'));
    const en = (e.english || []).map(clean).filter(Boolean).join('; ').replace(/\[([a-zA-Z:1-5 ]+)\]/g, (m, p) => '[' + Pleco.toMarks(p) + ']');
    lines.push([clean(e.simplified), e.traditional === e.simplified ? '' : clean(e.traditional), py, en].join('\t'));
  }
  const gz = gzipSync(Buffer.from(lines.join('\n') + '\n', 'utf8'), { level: 9 });
  const name = `cedict-${pkg.version}.txt.gz`;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}/${name}`, gz);
  return { name, version: pkg.version, entries: lines.length - 1, bytes: gz.length };
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(buildDict(process.argv[2] || '_site/dict'));
