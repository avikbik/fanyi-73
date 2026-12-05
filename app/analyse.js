/* Vocabulary analysis for Fānyì 73: split Chinese text into words, give each word its pinyin and meaning,
   and say whether it is known, still being learned, or new, using the learner's own decks and progress.
   Dictionary: CC-CEDICT (CC BY-SA 4.0), built into dict/ by tools/build-dict.mjs.
   Works in the browser (window.Analyse) and in Node tests (module.exports). */
(function (root) {
  'use strict';
  const HAN = /[㐀-鿿豈-﫿]/;
  const ALLHAN = /^[㐀-鿿豈-﫿]+$/;
  const MAXLEN = 8;

  /** Dictionary text (one entry per line: simp, trad, pinyin, meanings) → Map simplified → entries. */
  function parseDict(text) {
    const map = new Map();
    for (const line of String(text).split('\n')) {
      if (!line || line[0] === '#') continue;
      const [s, t, p, e] = line.split('\t');
      if (!s) continue;
      const add = (k) => { let l = map.get(k); if (!l) map.set(k, l = []); l.push({ s, t: t || '', p: p || '', e: e || '' }); };
      add(s);
      if (t && t !== s && !map.has(t)) add(t); // traditional input finds the same entry
    }
    return map;
  }

  /** Decks + Leitner boxes → Map word → { cards:[{deck, name, card}], best box }. Only all-Chinese card fronts are indexed. */
  function deckIndex(decks, boxes) {
    const idx = new Map();
    for (const id of Object.keys(decks || {})) {
      const d = decks[id];
      for (const c of d.cards || []) {
        const w = String(c[0] || '').trim();
        if (!ALLHAN.test(w)) continue;
        let r = idx.get(w);
        if (!r) idx.set(w, r = { cards: [], box: 0 });
        r.cards.push({ deck: id, name: d.name, card: c });
        r.box = Math.max(r.box, (boxes && boxes[c[7]]) || 0);
      }
    }
    return idx;
  }

  /** Splits text into tokens: {w, han:true} for Chinese words (longest match first), {w, han:false} for everything else. */
  function segment(text, has) {
    const out = [];
    const chars = [...String(text || '')];
    let i = 0, other = '';
    const flush = () => { if (other) { out.push({ w: other, han: false }); other = ''; } };
    while (i < chars.length) {
      if (!HAN.test(chars[i])) { other += chars[i++]; continue; }
      flush();
      let n = 1;
      for (let len = Math.min(MAXLEN, chars.length - i); len > 1; len--) {
        const cand = chars.slice(i, i + len);
        if (!cand.every(c => HAN.test(c))) continue;
        if (has(cand.join(''))) { n = len; break; }
      }
      out.push({ w: chars.slice(i, i + n).join(''), han: true });
      i += n;
    }
    flush();
    return out;
  }

  const KNOWN_BOX = 3; // the same line the flashcards use for "known"

  /** Full analysis: tokens with pinyin, meaning, status (known | learning | new) and the decks a word is in. */
  function analyse(text, dict, idx) {
    dict = dict || new Map(); idx = idx || new Map();
    const toks = segment(text, w => idx.has(w) || dict.has(w));
    const counts = { known: 0, learning: 0, new: 0 };
    const seen = new Set();
    for (const t of toks) {
      if (!t.han) continue;
      const mine = idx.get(t.w), de = dict.get(t.w) || [];
      const c = mine && mine.cards[0].card;
      t.p = (c && c[1] ? String(c[1]).replace(/\|/g, '') : de.length ? de[0].p.replace(/ /g, '') : '');
      t.e = c && c[2] ? c[2] : de.map(x => x.e).filter(Boolean).slice(0, 3).join(' | ');
      t.dict = de;
      t.decks = mine ? [...new Set(mine.cards.map(x => x.name))] : [];
      t.status = mine ? (mine.box >= KNOWN_BOX ? 'known' : 'learning') : 'new';
      if (!seen.has(t.w)) { seen.add(t.w); counts[t.status]++; }
    }
    return { tokens: toks, counts };
  }

  const api = { parseDict, deckIndex, segment, analyse, KNOWN_BOX };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Analyse = api;
})(typeof self !== 'undefined' ? self : this);
