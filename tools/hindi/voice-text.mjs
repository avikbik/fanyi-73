// The Hindi that the recorded voice says for each built-in card: its meaning (as read aloud: no brackets, at most three
// senses) and its example sentence. Clip names = first 16 hex of SHA-1 of the text (same as record-voice.py).
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
export const sayHi = m => {
  let e = String(m || '').split(/\s+·\s+/)[0].replace(/\([^)]*\)/g, '').replace(/[“”"]/g, '');
  e = e.split(/[;；]/).map(x => x.trim()).filter(Boolean).slice(0, 3).join('; ');
  return e.replace(/\s+/g, ' ').replace(/^[\s;,/]+|[\s;,/]+$/g, '');
};
export const clipName = t => createHash('sha1').update(t, 'utf8').digest('hex').slice(0, 16);
export function voiceTexts(tsv = new URL('cards-hi.tsv', import.meta.url)) {
  const out = new Set();
  for (const l of readFileSync(tsv, 'utf8').split('\n')) {
    if (!l || l.startsWith('#')) continue;
    const r = l.split('\t'), m = sayHi(r[3]);
    if (m) out.add(m);
    if (r[5]) out.add(r[5].trim());
  }
  return [...out];
}
if (process.argv[1] && process.argv[1].endsWith('voice-text.mjs')) process.stdout.write(voiceTexts().join('\n') + '\n');
