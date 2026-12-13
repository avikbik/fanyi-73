// Builds drills-data.js (practice sentences for "Test me on: Grammar") from tools/drills/*.txt.
// Each line: card id ‖ Chinese pieces split by " / ", gap words in [ ] ‖ pinyin ‖ English ‖ 3 wrong choices split by " ; "
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const dir = new URL('drills/', import.meta.url);
export function readDrills() {
  const data = {};
  for (const f of readdirSync(dir).filter(f => f.endsWith('.txt')).sort()) {
    readFileSync(new URL(f, dir), 'utf8').split('\n').forEach((line, i) => {
      if (!line.trim() || line.startsWith('#')) return;
      const p = line.split(' ‖ ').map(x => x.trim());
      if (p.length !== 5) throw new Error(`${f}:${i + 1} needs 5 fields`);
      const [id, zh, py, en, wrong] = p;
      (data[id] || (data[id] = [])).push([zh, py, en, wrong.split(' ; ').map(x => x.trim())]);
    });
  }
  return data;
}
export function buildDrills(out) {
  const data = readDrills();
  writeFileSync(`${out}/drills-data.js`, '/* Practice sentences for Test me on: Grammar, built from tools/drills/*.txt */\n' +
    `(typeof window!=='undefined'?window:globalThis).DRILL_DATA=${JSON.stringify(data)};\n`);
  return { points: Object.keys(data).length, sentences: Object.values(data).reduce((a, l) => a + l.length, 0) };
}
