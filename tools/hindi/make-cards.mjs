// First-draft Hindi for every built-in card, from the card's own English (meaning and example sentence).
// Keeps every line already in tools/hindi/cards-hi.tsv (checked or edited lines are never overwritten); adds new cards.
// Run: node tools/hindi/make-cards.mjs <folder with the Firefox en-hi model>
import fs from 'node:fs';
import { builtinDecks } from './decks.mjs';
import { translator } from './mt.mjs';
import { hiMeaning } from './hi-fix.mjs';
const FILE = 'tools/hindi/cards-hi.tsv';
const HEAD = '# deck\tid\tEnglish meaning\tHindi meaning\tEnglish sentence\tHindi sentence\tchecked (1 = checked by a person)';
const have = new Map();
if (fs.existsSync(FILE)) for (const l of fs.readFileSync(FILE, 'utf8').split('\n')) if (l && !l.startsWith('#')) { const f = l.split('\t'); have.set(f[0] + '\t' + f[1], f); }
const mt = await translator(process.argv[2], 'en', 'hi');
const memo = new Map(), T = async s => { if (!memo.has(s)) memo.set(s, await mt.t(s)); return memo.get(s); };
const out = [HEAD];
let made = 0;
for (const [deck, d] of Object.entries(builtinDecks())) for (const c of d.cards) {
  const k = deck + '\t' + c[7], old = have.get(k);
  const sentEn = c[8] ? c[8][2] : '';
  if (old && old[2] === c[2] && old[4] === (c[5] || '')) { out.push(old.join('\t')); continue; }
  out.push([deck, c[7], c[2], await hiMeaning(c[2], T), c[5] || '', c[5] ? await T(c[5]) : '', '0'].join('\t'));
  if (++made % 200 === 0) console.log(made);
}
fs.writeFileSync(FILE, out.join('\n') + '\n');
console.log('cards', out.length - 1, 'new drafts', made);
mt.close();
process.exit(0);
