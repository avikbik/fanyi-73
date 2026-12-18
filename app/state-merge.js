/* Fānyì 73: joining two copies of a learner's saved progress.
   Used when the app finds two different copies and can't be sure which one holds the latest work:
   - the browser database and local storage disagree when the app opens (review H5), or the browser database
     answers late, after the app already opened with the local storage copy;
   - two windows (the installed app and a browser tab) both changed progress before seeing each other's save (H6).
   Nothing is thrown away: every studied card, uploaded deck, written sentence and day of the log from both copies is kept.
   Where both copies changed the same card, the answer given most recently wins (cards answered before this file
   existed have no time, so the copy that has seen more reviews wins, as in Restore from backup).
   Pure functions only, so it can be tested on its own. */
(function (root) {
  'use strict';

  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x)) ? x : {};

  /** Which of two schedules for one card to keep: 'a' or 'b'. */
  function newerCard(a, b) {
    if (!b || typeof b.d !== 'number') return 'a';
    if (!a || typeof a.d !== 'number') return 'b';
    if (a.w && b.w) return b.w > a.w ? 'b' : 'a';
    if (a.w || b.w) return b.w ? 'b' : 'a'; // only one has a time: it was answered after the update, so it is newer
    if ((b.r || 0) !== (a.r || 0)) return (b.r || 0) > (a.r || 0) ? 'b' : 'a';
    return b.d > a.d ? 'b' : 'a';
  }

  /** Joins one way of studying: schedules (srs) and the old 0–4 boxes, card by card.
      A card's box follows its schedule (both change on the same answer); cards without a schedule keep the higher box. */
  function mergeWay(srsA, boxA, srsB, boxB) {
    const fromB = new Set();
    for (const id in obj(srsB)) if (newerCard(srsA[id], srsB[id]) === 'b') { srsA[id] = Object.assign({}, srsB[id]); fromB.add(id); }
    for (const id in obj(boxB)) {
      const b = boxB[id]; if (typeof b !== 'number') continue;
      if (fromB.has(id) || boxA[id] == null) boxA[id] = b;
      else if (!srsA[id] && !obj(srsB)[id]) boxA[id] = Math.max(boxA[id] || 0, b);
    }
  }

  /** Joins copy `from` into copy `into` (changes and returns `into`). `into` keeps its own screen settings (ui). */
  function mergeState(into, from) {
    if (!into || !from || from.v !== 2) return into;
    // Decks deleted in either copy stay deleted.
    const gone = into.gone = Object.assign({}, obj(from.gone), obj(into.gone));
    for (const id in obj(from.gone)) gone[id] = Math.max(gone[id] || 0, from.gone[id]);
    into.decks = obj(into.decks);
    for (const id in obj(from.decks)) {
      const d = from.decks[id]; if (!d || !Array.isArray(d.cards)) continue;
      const mine = into.decks[id];
      if (!mine) into.decks[id] = d;
      else { const have = new Set(mine.cards.map(c => c[7])); for (const c of d.cards) if (!have.has(c[7])) mine.cards.push(c); }
    }
    for (const id in gone) {
      // A deck made again later than it was deleted (same id is very unlikely) is kept.
      const d = into.decks[id]; if (d && !(d.added > gone[id])) delete into.decks[id];
    }
    into.sent = obj(into.sent); for (const k in obj(from.sent)) if (!into.sent[k]) into.sent[k] = from.sent[k];
    into.best = obj(into.best); for (const k in obj(from.best)) { const b = from.best[k]; if (typeof b === 'number' && !(into.best[k] >= b)) into.best[k] = b; }
    into.nav = obj(into.nav); for (const k in obj(from.nav)) if (!into.nav[k]) into.nav[k] = from.nav[k];
    // Studying: Chinese (srs/boxes), and the other ways (srs2/boxes2: English, listening, grammar).
    into.srs = obj(into.srs); into.boxes = obj(into.boxes);
    mergeWay(into.srs, into.boxes, from.srs, from.boxes);
    into.srs2 = obj(into.srs2); into.boxes2 = obj(into.boxes2);
    const ways = new Set([...Object.keys(obj(from.srs2)), ...Object.keys(obj(from.boxes2))]);
    for (const m of ways) mergeWay(into.srs2[m] = obj(into.srs2[m]), into.boxes2[m] = obj(into.boxes2[m]), obj(from.srs2)[m], obj(from.boxes2)[m]);
    // Daily answer log: for each day and way, the larger counts.
    into.log = obj(into.log);
    for (const day in obj(from.log)) {
      const f = from.log[day]; if (!f || typeof f !== 'object') continue;
      const d = into.log[day] = obj(into.log[day]);
      for (const w in f) { const b = f[w]; if (!Array.isArray(b)) continue; const a = d[w] || [0, 0]; d[w] = [Math.max(a[0] | 0, b[0] | 0), Math.max(a[1] | 0, b[1] | 0)]; }
    }
    // Daily review: streak from the copy that studied last; new cards today = the larger count.
    const ra = into.rv = obj(into.rv), rb = obj(from.rv);
    if ((rb.last || 0) > (ra.last || 0)) { ra.last = rb.last; ra.streak = rb.streak || 0; }
    if ((rb.newDay || 0) > (ra.newDay || 0)) { ra.newDay = rb.newDay; ra.newN = rb.newN || 0; ra.nm = Object.assign({}, obj(rb.nm)); }
    else if (rb.newDay === ra.newDay) {
      ra.newN = Math.max(ra.newN || 0, rb.newN || 0);
      const nm = ra.nm = obj(ra.nm); for (const k in obj(rb.nm)) if (typeof rb.nm[k] === 'number') nm[k] = Math.max(nm[k] || 0, rb.nm[k]);
    }
    // Grammar drills: how far each grammar point has got.
    if (from.gdn) { const g = into.gdn = obj(into.gdn); for (const k in obj(from.gdn)) g[k] = Math.max(g[k] || 0, from.gdn[k] | 0); }
    // Word exercises: wrong choices the learner said also fit, from both copies.
    if (from.wxDrop) { const w = into.wxDrop = obj(into.wxDrop); for (const k in obj(from.wxDrop)) if (Array.isArray(from.wxDrop[k])) w[k] = [...new Set([...(Array.isArray(w[k]) ? w[k] : []), ...from.wxDrop[k]])]; }
    if (Array.isArray(from.pending)) into.pending = [...new Set([...(into.pending || []), ...from.pending])].filter(id => !gone[id]);
    // Anything else only the other copy has (settings added by a newer version of the app).
    for (const k in from) if (into[k] === undefined) into[k] = from[k];
    return into;
  }

  const api = { mergeState, newerCard };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.StateMerge = api;
})(typeof self !== 'undefined' ? self : this);
