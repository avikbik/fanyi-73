// Lists the English words the app shows on screen (buttons, headings, messages), so they can be given Hindi.
// Writes tools/hindi/ui-en.txt: one string per line; {1}, {2}… stand for numbers or names filled in when the app runs.
// Run: node tools/hindi/extract-ui.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const FILES = ['app/index.html', ...['camera', 'books', 'audio', 'writepad', 'strokes', 'sayit', 'progress', 'hub', 'licence', 'review', 'pleco', 'drills', 'tones', 'builtin-voice', 'edition', 'analyse', 'guard'].map(f => `app/${f}.js`), 'app/voice/pipeline.js', 'app/voice/packs.js'];
const out = new Set();
const clean = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&rsquo;|’/g, '’').replace(/\s+/g, ' ').trim();
const useful = s => /[A-Za-z]{2}/.test(s) && !/^[a-z-]+$/.test(s) && !/[{};=]|=>|\(\)|\$\{|^\.|^#|https?:|\.js$|\.mjs$|^[a-z]+[A-Z]/.test(s.replace(/\{\d+\}/g, '')) && s.length < 400;
function tmpl(s) { // ${...} → {n}; refuse when nesting makes it unreadable
  let n = 0, r = '', i = 0;
  while (i < s.length) {
    if (s[i] === '$' && s[i + 1] === '{') {
      let d = 1, j = i + 2;
      while (j < s.length && d) { if (s[j] === '{') d++; else if (s[j] === '}') d--; j++; }
      if (d) return null;
      const inner = s.slice(i + 2, j - 1);
      if (/[<>`]/.test(inner)) return null;
      r += `{${++n}}`; i = j;
    } else r += s[i++];
  }
  return r;
}
for (const f of FILES) {
  let src = readFileSync(f, 'utf8');
  if (f.endsWith('.html')) src = src.split('\n').filter(l => l.length < 10000).join('\n');
  // Text between tags in markup and template strings.
  for (const m of src.matchAll(/>([^<>]{2,400})</g)) {
    const t = tmpl(m[1]); if (t == null) continue;
    const c = clean(t); if (useful(c)) out.add(c);
  }
  // aria-label, placeholder, title attributes.
  for (const m of src.matchAll(/(?:aria-label|placeholder|title)="([^"]{2,200})"/g)) { const t = tmpl(m[1]); if (t) { const c = clean(t); if (useful(c)) out.add(c); } }
  // Plain sentences in quotes (messages, labels): start with a capital letter or symbol, contain a space.
  for (const m of src.matchAll(/(['`])((?:(?!\1)[^\\\n]|\\.){3,300})\1/g)) {
    if (/[<>]/.test(m[2])) continue;
    const t = tmpl(m[2]); if (t == null) continue;
    const c = clean(t.replace(/\\'/g, "'").replace(/\\n/g, ' '));
    if (/^[A-Z✓✗▶⏸■↺🎤‹›«»0-9{]/.test(c) && / /.test(c) && /[a-z]/.test(c) && useful(c)) out.add(c);
    else if (/^[A-Z][a-z]+[.!?]?$/.test(c) && c.length > 2) out.add(c); // single words: Cards, Listen, Saved.
  }
}
const list = [...out].sort();
writeFileSync('tools/hindi/ui-en.txt', list.join('\n') + '\n');
console.log(list.length, 'strings');
