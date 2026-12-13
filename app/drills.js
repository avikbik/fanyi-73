/* Fānyì 73: grammar drills for "Test me on: Grammar" (NPCR grammar books).
   Each grammar point has practice sentences (drills-data.js, from tools/drills/*.txt):
     [pieces "我 / [把] / 词典 / 带来了 / 。", pinyin, English, [3 wrong choices]]
   Gap words are in [ ]; a point with two gaps (是…的) has wrong choices written "是…了".
   Three kinds of question, taken in turn so each sentence is met in each kind:
   - gap:   the sentence with the gap words missing; pick the right ones from 4.
   - order: the pieces mixed up; tap them in order (a wrong tap shakes and counts as a mistake).
   - means: the English; pick the Chinese sentence that says it (the others use the wrong choices). */
(function (root) {
  'use strict';
  const TYPES = ['gap', 'order', 'means'];
  const NAMES = { gap: 'Fill the gap', order: 'Put it in order', means: 'Which one means…' };
  const GAP = /\[([^\]]+)\]/g;

  function parse(s) {
    const raw = s[0];
    const pieces = raw.split(' / ').map(p => p.replace(/[[\]]/g, ''));
    const gaps = [...raw.matchAll(GAP)].map(m => m[1]);
    return { raw, pieces, zh: pieces.join(''), gaps, answer: gaps.join('…'), py: s[1], en: s[2], wrong: s[3] };
  }
  /** The sentence with its gaps filled by other words (a wrong choice "是…了" fills two gaps). */
  function fill(raw, choice) {
    const parts = String(choice).split('…'); let i = 0;
    return raw.replace(GAP, () => parts[Math.min(i++, parts.length - 1)]).split(' / ').join('');
  }
  /** The sentence as parts: plain text and gaps, for showing blanks. */
  function segments(raw) {
    const out = [], s = raw.split(' / ').join('');
    let last = 0;
    for (const m of s.matchAll(GAP)) { if (m.index > last) out.push({ t: s.slice(last, m.index) }); out.push({ gap: m[1] }); last = m.index + m[0].length; }
    if (last < s.length) out.push({ t: s.slice(last) });
    return out;
  }
  function shuffle(a, rnd) {
    const r = a.slice(), R = rnd || Math.random;
    for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
    return r;
  }
  /** Question number seq for a grammar point: sentence seq % n, kind rotating so every sentence meets every kind. */
  function question(list, seq, rnd) {
    const n = list.length, si = seq % n, type = TYPES[(seq + Math.floor(seq / n)) % TYPES.length];
    const s = parse(list[si]);
    const q = { type, name: NAMES[type], si, s };
    if (type === 'gap') q.options = shuffle([s.answer, ...s.wrong], rnd);
    else if (type === 'means') q.options = shuffle([s.zh, ...s.wrong.map(w => fill(s.raw, w))], rnd);
    else {
      // Mixed-up pieces; never shown already in the right order
      let t = shuffle(s.pieces.map((p, i) => ({ p, i })), rnd);
      for (let k = 0; k < 5 && t.every((x, i) => x.p === s.pieces[i]); k++) t = shuffle(t, rnd);
      if (t.every((x, i) => x.p === s.pieces[i]) && t.length > 1) t.push(t.shift());
      q.tiles = t; q.placed = []; q.mistakes = 0;
    }
    q.right = type === 'means' ? s.zh : s.answer;
    return q;
  }
  /** A tap on tile k in "Put it in order": 'ok' (placed), 'no' (wrong piece, a mistake) or 'done' (last piece placed). */
  function tap(q, k) {
    if (q.placed.includes(k)) return 'used';
    const want = q.s.pieces[q.placed.length];
    if (q.tiles[k].p !== want) { q.mistakes++; return 'no'; }
    q.placed.push(k);
    return q.placed.length === q.s.pieces.length ? 'done' : 'ok';
  }

  root.Drills = { TYPES, NAMES, parse, fill, segments, shuffle, question, tap };
})(typeof window !== 'undefined' ? window : globalThis);
