/* Fānyì 73: word exercises in the Daily review.
   A card you got right last time sometimes comes back as an exercise made from its own example sentence:
   - gap:   the sentence with the card's word taken out; pick the word from 4 (the other 3 are words from the same lesson).
   - order: the sentence cut into words and mixed up; tap them in order.
   Nothing new is written: only the card's own sentence and the app's own words are used, so there is nothing to check.
   If a wrong choice also fits a sentence, the learner taps "My answer also fits"; that choice is then never offered
   for that card again (kept in S.wxDrop, saved with the other progress).
   Pure functions only: no screen code, so it can be tested on its own. */
(function (root) {
  'use strict';
  const HAN = /^[\u3400-\u9fff]+$/;
  const IS_HAN = ch => /[\u3400-\u9fff]/.test(ch);
  const PUNCT = /[，。？！、；：“”‘’「」『』（）《》…—,.?!;:'"()~～·]/;

  /** The word as it appears in a sentence: brackets and "……" left out ("由……组成" → "由组成" is not used). */
  function core(w) {
    const s = String(w || '').replace(/[（(][^）)]*[）)]/g, '').trim();
    return /…|\.\.\./.test(s) ? '' : s;
  }
  /** A small stable number for a piece of text. */
  function hash(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; }
  /** Repeatable random numbers from a seed, so a question looks the same each time the screen is drawn. */
  function rng(seed) { let a = hash(seed) || 1; return () => { a ^= a << 13; a >>>= 0; a ^= a >>> 17; a ^= a << 5; a >>>= 0; return a / 4294967296; }; }
  function shuffle(a, rnd) { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; }

  /** Whether this card, at this place in today's review, becomes an exercise, and which one first.
      level: 0 = Off, 1 = Some (about 1 in 3), 2 = Most (about 2 in 3). kinds: { gap, order } that are switched on. */
  function kind(key, level, kinds) {
    const k = kinds || { gap: true, order: true };
    if (!level || (!k.gap && !k.order)) return null;
    const h = hash(key), use = level >= 2 ? h % 3 !== 0 : h % 3 === 0;
    if (!use) return null;
    if (k.gap && k.order) return (h >>> 4) % 2 ? 'order' : 'gap';
    return k.gap ? 'gap' : 'order';
  }

  /** Cuts a Chinese sentence into words: the longest known word at each place (isWord), else one character.
      Punctuation stays with the word before it; runs of letters or numbers stay together. */
  function segment(sent, isWord) {
    const s = String(sent || '').replace(/\s+/g, ' ').trim(), out = [];
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === ' ') { i++; continue; }
      if (PUNCT.test(ch)) { if (out.length) out[out.length - 1] += ch; else out.push(ch); i++; continue; }
      if (!IS_HAN(ch)) { let j = i; while (j < s.length && !IS_HAN(s[j]) && !PUNCT.test(s[j]) && s[j] !== ' ') j++; out.push(s.slice(i, j)); i = j; continue; }
      let L = 1;
      for (let n = Math.min(6, s.length - i); n > 1; n--) { const w = s.substr(i, n); if (HAN.test(w) && isWord(w)) { L = n; break; } }
      out.push(s.substr(i, L)); i += L;
    }
    return out;
  }

  /** Fill the gap: the card's word taken out of its sentence, with 3 wrong choices.
      pools: lists of words to take wrong choices from, nearest first (the same lesson, then the same book).
      drop: wrong choices the learner said also fit (never offered again). Returns null when it can't be made. */
  function gapQ(word, sent, pools, rnd, drop) {
    const w = core(word);
    if (!w || !HAN.test(w) || !sent) return null;
    const at = sent.indexOf(w);
    if (at < 0) return null;
    const bad = new Set(drop || []), seen = new Set([w]), picks = [];
    for (const pool of pools || []) {
      const c = [];
      for (const x of pool) {
        const v = core(x);
        if (!v || seen.has(v) || bad.has(v) || !HAN.test(v) || sent.includes(v) || v.includes(w) || w.includes(v)) continue;
        seen.add(v); c.push(v);
      }
      // Words of the same length first, so the answer doesn't stand out by its size.
      const ord = shuffle(c, rnd).sort((a, b) => Math.abs(a.length - w.length) - Math.abs(b.length - w.length));
      for (const v of ord) { if (picks.length >= 3) break; picks.push(v); }
      if (picks.length >= 3) break;
    }
    if (picks.length < 3) return null;
    return { type: 'gap', word: w, before: sent.slice(0, at), after: sent.slice(at + w.length), options: shuffle([w, ...picks], rnd), right: w };
  }

  /** Put in order: the sentence cut into 3 to 10 pieces, mixed up. Returns null when it can't be made. */
  function orderQ(sent, isWord, rnd) {
    const pieces = segment(sent, isWord);
    if (pieces.length < 3 || pieces.length > 10) return null;
    let tiles = pieces.map(p => ({ p }));
    for (let n = 0; n < 6; n++) { tiles = shuffle(tiles, rnd); if (tiles.some((t, i) => t.p !== pieces[i])) break; }
    if (tiles.every((t, i) => t.p === pieces[i])) return null;
    return { type: 'order', pieces, tiles, placed: [], mistakes: 0 };
  }

  /** The exercise for a card: the preferred kind first, the other one if that can't be made, else null. */
  function make(pref, o) {
    const rnd = rng(o.seed), order = pref === 'order' ? ['order', 'gap'] : ['gap', 'order'];
    for (const k of order) {
      if (o.kinds && !o.kinds[k]) continue;
      const q = k === 'gap' ? gapQ(o.word, o.sent, o.pools, rnd, o.drop) : orderQ(o.sent, o.isWord, rnd);
      if (q) return q;
    }
    return null;
  }

  /** A tap on tile i: 'ok', 'done' (sentence finished), 'no' (wrong piece: counts as a mistake) or 'used'. */
  function tap(q, i) {
    if (q.placed.includes(i) || !q.tiles[i]) return 'used';
    const want = q.pieces[q.placed.length];
    if (q.tiles[i].p !== want) { q.mistakes++; return 'no'; }
    q.placed.push(i);
    return q.placed.length === q.pieces.length ? 'done' : 'ok';
  }
  /** One wrong tap is forgiven; two or more count as not remembered. */
  const orderOK = q => q.mistakes <= 1;

  const api = { core, hash, rng, kind, segment, gapQ, orderQ, make, tap, orderOK };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WordEx = api;
})(typeof window !== 'undefined' ? window : globalThis);
