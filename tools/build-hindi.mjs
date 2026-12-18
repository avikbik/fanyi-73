// Builds what the Hindi app (EN | हिन्दी switch) needs:
// - hindi-ui.js: Hindi for the app's menus, buttons and messages (window.HI_UI = [[english, hindi], …]).
//   tools/hindi/ui-core.tsv is written and checked by hand and always wins; tools/hindi/ui-machine.tsv is the
//   Firefox translator's first draft for the rest (lines that look like program code are left out).
// - The "hi-data" pack (downloaded only by people who switch to Hindi): Hindi meaning and example sentence for every
//   built-in card (tools/hindi/cards-hi.tsv) and the Chinese words they belong to, for the dictionary (शब्दकोश).
// - The Devanagari font (Noto Sans Devanagari, SIL Open Font License) from npm, so Hindi looks right on every device.
//   Its files are fetched only when Hindi is on screen (unicode-range), so English users download nothing extra.
import { readFileSync, writeFileSync, existsSync, mkdirSync, cpSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { builtinDecks } from './hindi/decks.mjs';

const T = new URL('hindi/', import.meta.url);
const tsv = f => readFileSync(new URL(f, T), 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split('\t'));
const CJK = /[\u3400-\u9fff]/;

/** Machine lines kept: real sentences, same numbers and placeholders, no program code. */
export function machineOk(en, hi) {
  if (!en || !hi || en === hi || !/[A-Za-z]{2}/.test(en)) return false;
  if (/[`=;<>\\]|&&|\|\||\(\)|=>|^['"+]|['"+]$|\bpx\b|\.replace\b|\bidx\b/.test(en)) return false;
  // A pattern with gaps ({1}) needs enough fixed words of its own, or it would match ordinary text ("{1} of {2}").
  if (/\{\d+\}/.test(en) && en.replace(/\{\d+\}/g, '').replace(/[^A-Za-z]/g, '').length < 12) return false;
  if (/[A-Za-z]{3}/.test(hi.replace(/\{\d+\}|SenseVoice|Paraformer|Moonshine|Pleco|PDF|Word|Wi-Fi|USB|ZIP|ISO|CD|PC|EN|MB|GB|Chrome|Edge|Windows|Android|iPhone|Safari|Firefox|GitHub|Claude|Anthropic|API|OK|HSK|NPCR|GNP|BMC|CC-CEDICT|CC|BY|SA/gi, ''))) return false;
  const nums = s => (s.match(/\{\d+\}|\d+/g) || []).sort().join();
  if (nums(en) !== nums(hi)) return false;
  if (CJK.test(hi.replace(/[中文]/g, '')) && !CJK.test(en)) return false;
  return true;
}

export function uiPairs() {
  // ui-core.tsv (written by hand) wins, then ui-extra.tsv (checked by hand), then ui-machine.tsv (first drafts).
  const core = [...tsv('ui-core.tsv'), ...tsv('ui-extra.tsv')].filter(r => r.length >= 2 && r[1]), seen = new Set();
  const keep = core.filter(r => !seen.has(r[0]) && seen.add(r[0]));
  const machine = tsv('ui-machine.tsv').filter(r => r.length >= 2 && !seen.has(r[0]) && machineOk(r[0], r[1]));
  return [...keep.map(r => [r[0], r[1]]), ...machine.map(r => [r[0], r[1]])];
}

export function buildHindi(out) {
  // Menus and messages
  const pairs = uiPairs();
  writeFileSync(`${out}/hindi-ui.js`, `/* Hindi for Fanyi 73's menus and messages (tools/build-hindi.mjs) */\nself.HI_UI=${JSON.stringify(pairs)};\n`);

  // Cards: card id (unique across the books) -> [meaning, sentence, checked (0/1), hanzi]
  const B = builtinDecks(`${out}/index.html`), hanzi = {};
  for (const [deck, d] of Object.entries(B)) for (const c of d.cards || []) hanzi[c[7]] = c[0];
  const cards = {}; let ok = 0;
  for (const r of tsv('cards-hi.tsv')) {
    const [, id, , m, , s, chk] = r, k = id;
    if (!(k in hanzi) || !m) continue;
    cards[k] = [m, s || '', chk === '1' ? 1 : 0, hanzi[k]]; if (chk === '1') ok++;
  }
  const gz = gzipSync(Buffer.from(JSON.stringify({ v: 1, cards }), 'utf8'), { level: 9 });
  mkdirSync(`${out}/models/hi-data`, { recursive: true });
  writeFileSync(`${out}/models/hi-data/hindi.json.gz`, gz);
  const mf = `${out}/models/manifest.json`;
  const manifest = existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')) : { packs: [] };
  manifest.packs = manifest.packs.filter(p => p.id !== 'hi-data');
  const sha256 = createHash('sha256').update(gz).digest('hex');
  manifest.packs.push({ id: 'hi-data', name: `Hindi meanings for the cards and dictionary (${Object.keys(cards).length.toLocaleString('en')} cards)`,
    license: 'All rights reserved (Fanyi 73)', credit: 'Fanyi 73; first drafts by the Firefox translator, checked by hand', source: 'Fanyi 73',
    revision: sha256.slice(0, 16), bytes: gz.length, files: [{ name: 'hindi.json.gz', bytes: gz.length, sha256 }] });
  writeFileSync(mf, JSON.stringify(manifest, null, 2));

  // The recorded Hindi voice (Kokoro hm_omega, Apache-2.0), when it has been recorded (tools/hindi/bundle-voice.mjs).
  const VD = new URL('hindi/voice/', import.meta.url).pathname;
  let voice = 0;
  if (existsSync(VD + 'index.json')) {
    const idx = JSON.parse(readFileSync(VD + 'index.json', 'utf8')), files = [];
    mkdirSync(`${out}/models/hi-voice`, { recursive: true });
    for (const n of ['index.json', ...idx.files]) {
      const b = readFileSync(VD + n); writeFileSync(`${out}/models/hi-voice/${n}`, b);
      files.push({ name: n, bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') });
    }
    manifest.packs = manifest.packs.filter(p => p.id !== 'hi-voice');
    const bytes = files.reduce((a, f) => a + f.bytes, 0);
    manifest.packs.push({ id: 'hi-voice', name: `Recorded Hindi voice for the cards (${Object.keys(idx.clips).length.toLocaleString('en')} clips)`,
      license: 'Apache-2.0', credit: 'Kokoro-82M multi-lang v1.0 (hexgrad), voice hm_omega, via k2-fsa sherpa-onnx', source: 'Fanyi 73',
      revision: createHash('sha256').update(files.map(f => f.sha256).join()).digest('hex').slice(0, 16), bytes, files });
    writeFileSync(mf, JSON.stringify(manifest, null, 2));
    voice = Object.keys(idx.clips).length;
  }

  // Devanagari font, regular and bold
  const FS = 'node_modules/@fontsource/noto-sans-devanagari', ver = JSON.parse(readFileSync(`${FS}/package.json`, 'utf8')).version;
  let css = `/* Noto Sans Devanagari ${ver} (SIL Open Font License 1.1), via @fontsource/noto-sans-devanagari */\n`;
  mkdirSync(`${out}/fonts`, { recursive: true });
  for (const w of [400, 700]) css += readFileSync(`${FS}/devanagari-${w}.css`, 'utf8')
    .replace(/, url\(\.\/files\/[^)]+\.woff\) format\('woff'\)/g, '')
    .replace(/url\(\.\/files\/([^)]+\.woff2)\)/g, (m, f) => { cpSync(`${FS}/files/${f}`, `${out}/fonts/${f}`); return `url(${f})`; });
  writeFileSync(`${out}/fonts/noto-sans-devanagari.css`, css);
  return { ui: pairs.length, cards: Object.keys(cards).length, checked: ok, packBytes: gz.length, voiceClips: voice };
}
