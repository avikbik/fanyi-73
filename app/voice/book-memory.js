/* Book memory for the Hindi interpreter (中文 ↔ हिन्दी).
   There is no free offline Chinese–Hindi translator, so the app translates through English, and meaning can drift
   (人口工作要立足基层 → "population related work…" → 人们相关工作…). But every built-in card has a Chinese sentence and
   a Hindi sentence checked by a person. When what was said or typed is one of those sentences (or very nearly), or one
   of the card words / Hindi meanings, the book's own translation is used instead of the machine one.
   BookMemory.build([{ zh, hi, kind: 's' | 'w' }]) → { find(text, dir) → { text, kind, score } | null, size }. */
(function (root) {
  'use strict';
  // Hindi: same letters however they were typed or heard (nukta, chandrabindu, punctuation, spaces don't matter).
  const normHi = t => String(t || '').normalize('NFC').replace(/\u093C/g, '').replace(/\u0901/g, '\u0902')
    .replace(/[\s।॥.,!?;:'"“”‘’()\[\]{}\-–—…\/|]+/g, '').toLowerCase();
  // Chinese: only the characters (no punctuation, spaces or Latin letters' case).
  const normZh = t => String(t || '').normalize('NFKC').replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase();
  const grams = s => { const g = new Set(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g; };
  const dice = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return (2 * n) / (a.size + b.size || 1); };
  // How close a heard sentence must be to a book sentence to count as the same one. Speech recognition often
  // gets a letter or two wrong, so not only exact matches count; but short texts must match exactly.
  const NEAR = 0.86, MIN_NEAR = { hi: 12, zh: 6 };
  // Hindi meanings have several senses ("आधार बनाना; अपनी जड़ें जमाना"); each sense alone finds the word.
  // A near match must not differ in "not": "I am going" and "I am not going" look almost the same letter by letter.
  const NEG = { hi: /(?<=^|\s)(नहीं|मत|ना|न)(?=[\s।,.?!]|$)/g, zh: /不|没|别|未|无|非|莫|勿/g };
  const negs = (lang, t) => (String(t).match(NEG[lang]) || []).length;
  const senses = m => String(m || '').split(/\s+·\s+/)[0].replace(/\([^)]*\)/g, '').split(/[;；,，]/).map(x => x.trim()).filter(x => x.length > 1);

  function build(pairs) {
    const side = { hi: { exact: new Map(), list: [] }, zh: { exact: new Map(), list: [] } };
    const add = (lang, key, out, kind, raw) => {
      if (!key || !out) return;
      const s = side[lang], e = s.exact.get(key);
      if (e) { if (!e.outs.includes(out)) e.outs.push(out); return; }
      const item = { key, outs: [out], kind };
      s.exact.set(key, item);
      if (kind === 's' && key.length >= MIN_NEAR[lang]) s.list.push(Object.assign(item, { g: grams(key), neg: negs(lang, raw) }));
    };
    for (const p of pairs || []) {
      if (!p || !p.zh || !p.hi) continue;
      if (p.kind === 's') { add('hi', normHi(p.hi), p.zh, 's', p.hi); add('zh', normZh(p.zh), p.hi, 's', p.zh); }
      else { for (const s of senses(p.hi)) add('hi', normHi(s), p.zh, 'w'); add('zh', normZh(p.zh), p.hi, 'w'); }
    }
    function find(text, dir) {
      const lang = dir === 'hi-zh' ? 'hi' : dir === 'zh-hi' ? 'zh' : null;
      if (!lang) return null;
      const s = side[lang], key = (lang === 'hi' ? normHi : normZh)(text);
      if (!key) return null;
      const e = s.exact.get(key);
      // A word with several book translations: show up to three, so the learner sees them all.
      if (e) return { text: e.outs.slice(0, 3).join(lang === 'hi' ? '；' : '; '), kind: e.kind, score: 1 };
      if (key.length < MIN_NEAR[lang]) return null;
      const g = grams(key), neg = negs(lang, text);
      let best = null, bs = 0;
      for (const it of s.list) {
        const r = it.key.length / key.length;
        if (r < 0.8 || r > 1.25 || it.neg !== neg) continue;
        const d = dice(g, it.g);
        if (d > bs) { bs = d; best = it; }
      }
      return best && bs >= NEAR ? { text: best.outs[0], kind: 's', score: bs } : null;
    }
    return { find, size: side.hi.exact.size + side.zh.exact.size };
  }
  const api = { build, normHi, normZh };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BookMemory = api;
})(typeof self !== 'undefined' ? self : this);
