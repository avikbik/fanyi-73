/* Fānyì 73: "Say it" on a flashcard. Compares what the offline speech recogniser heard with the card's Chinese,
   character by character. A different character with the same sound (他/她, 在/再) counts as right, because the
   recogniser writes what it hears and the learner can't control which of two same-sounding characters it picks.
   Tones are not judged here (the recogniser ignores them); that is the next step.
   Pure functions only, so they can be tested on their own. */
(function (root) {
  'use strict';

  const HAN = /[㐀-鿿豈-﫿]/;
  const VOW = 'aeiouüāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ';
  const SYL = new RegExp(`(?:[zcs]h|[bpmfdtnlgkhjqxrzcsyw])?[${VOW}]+(?:ng(?![${VOW}])|n(?![${VOW}g])|r(?![${VOW}]))?`, 'gi');
  const TONE = { 'ā': 1, 'á': 2, 'ǎ': 3, 'à': 4, 'ē': 1, 'é': 2, 'ě': 3, 'è': 4, 'ī': 1, 'í': 2, 'ǐ': 3, 'ì': 4, 'ō': 1, 'ó': 2, 'ǒ': 3, 'ò': 4, 'ū': 1, 'ú': 2, 'ǔ': 3, 'ù': 4, 'ǖ': 1, 'ǘ': 2, 'ǚ': 3, 'ǜ': 4 };

  /** Pinyin without tone marks, lower case, ü as v: "Nǚ" → "nv". */
  function toneless(p) {
    return String(p || '').toLowerCase().replace(/[ǖǘǚǜü]/g, 'v').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/u:/g, 'v').replace(/[^a-z]/g, '');
  }
  /** The tone of one syllable: 1–4, or 0 for the neutral tone. */
  function toneOf(s) { for (const c of String(s || '')) if (TONE[c]) return TONE[c]; return 0; }
  /** "Nǐ hǎo ma?" → ["Nǐ","hǎo","ma"]; also splits joined syllables like "shēntǐ". */
  function syllables(p) { return String(p || '').match(SYL) || []; }
  const hanOf = t => [...String(t || '')].filter(ch => HAN.test(ch));

  /** Each Chinese character of `text` with its pinyin syllable from `py` (when the counts agree), e.g. 你 nǐ. */
  function targetItems(text, py) {
    const chars = hanOf(text), syl = syllables(py);
    return chars.map((ch, i) => ({ ch, py: syl.length === chars.length ? syl[i] : '' }));
  }

  /** Compares the card with what was heard.
      readings(ch) → list of pinyin readings for a character (from the dictionary), or [] when unknown.
      Returns { items:[{ch, py, got, ok, same}], right, total, heard } where same = right sound, other character. */
  function check(text, py, heard, readings) {
    const T = targetItems(text, py), H = hanOf(heard);
    const rd = readings || (() => []);
    const sounds = (it) => it.py ? [toneless(it.py)] : rd(it.ch).map(toneless);
    const alike = (it, h) => h === it.ch || (sounds(it).some(s => s && rd(h).some(r => toneless(r) === s)));
    // Alignment by edit distance: a matching or same-sounding character costs 0, anything else 1. Extra words said
    // before or after the card's text (嗯…, 是…吗) cost nothing, so the card's text is found inside what was heard.
    const n = T.length, m = H.length, D = [];
    for (let i = 0; i <= n; i++) { D.push(new Array(m + 1).fill(0)); D[i][0] = i; }
    for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++)
      D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (alike(T[i - 1], H[j - 1]) ? 0 : 1));
    let end = m;
    for (let j = m; j >= 0; j--) if (D[n][j] < D[n][end]) end = j;
    const got = new Array(n).fill('');
    for (let i = n, j = end; i > 0;) {
      if (j > 0 && D[i][j] === D[i - 1][j - 1] + (alike(T[i - 1], H[j - 1]) ? 0 : 1)) { got[i - 1] = H[j - 1]; i--; j--; }
      else if (D[i][j] === D[i - 1][j] + 1) i--;
      else j--;
    }
    const items = T.map((it, i) => {
      const g = got[i], ok = !!g && alike(it, g);
      return { ch: it.ch, py: it.py, got: g, ok, same: ok && g !== it.ch };
    });
    return { items, right: items.filter(x => x.ok).length, total: items.length, heard: H.join('') };
  }

  /** True once enough has been heard to stop listening by itself. */
  const enough = (text, heard) => { const n = hanOf(text).length; return hanOf(heard).length >= Math.max(1, Math.ceil(n * 0.75)); };

  const api = { toneless, toneOf, syllables, targetItems, check, enough, hanOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SayIt = api;
})(typeof window !== 'undefined' ? window : globalThis);
