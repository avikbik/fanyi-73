/* Fānyì 73: the Progress tab's numbers.
   Pure functions only (no screen code), so the counting can be tested on its own.
   The daily answer log lives in S.log: { "<day number>": { zh:[got, again], en:[…], ls:[…], gr:[…] } }.
   It is saved, backed up and restored with the rest of the progress. Days older than KEEP are dropped. */
(function (root) {
  'use strict';

  const WAYS = ['zh', 'en', 'ls', 'gr'];
  const KEEP = 400;

  /** Adds one answer to today's log. */
  function logAnswer(log, day, way, good) {
    if (!WAYS.includes(way)) way = 'zh';
    const d = log[day] || (log[day] = {});
    const x = d[way] || (d[way] = [0, 0]);
    x[good ? 0 : 1]++;
    for (const k in log) if (+k < day - KEEP) delete log[k];
    return log;
  }

  /** Joins a restored log into this one: for each day and way keep the larger counts. */
  function mergeLog(into, from) {
    for (const day in from || {}) {
      const f = from[day]; if (!f || typeof f !== 'object') continue;
      const d = into[day] || (into[day] = {});
      for (const w of WAYS) {
        const b = f[w]; if (!Array.isArray(b)) continue;
        const a = d[w] || [0, 0];
        d[w] = [Math.max(a[0] | 0, b[0] | 0), Math.max(a[1] | 0, b[1] | 0)];
      }
    }
    return into;
  }

  /** Got it / Again totals for each of the last n days (oldest first). way = one way, or all when left out. */
  function days(log, today, n, way) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const day = today - i, d = log[day] || {};
      let g = 0, a = 0;
      for (const w of way ? [way] : WAYS) if (d[w]) { g += d[w][0] | 0; a += d[w][1] | 0; }
      out.push({ day, got: g, again: a });
    }
    return out;
  }

  /** Share of "Got it" answers over the last 7 days, 0–100, or null with no answers. */
  function rightPct(log, today, way) {
    let g = 0, a = 0;
    for (const x of days(log, today, 7, way)) { g += x.got; a += x.again; }
    return g + a ? Math.round(g * 100 / (g + a)) : null;
  }

  /** Days in a row with any answers, ending today (or yesterday, when today has none yet). */
  function streak(log, today) {
    const any = day => { const d = log[day]; return !!d && WAYS.some(w => d[w] && (d[w][0] + d[w][1]) > 0); };
    let day = any(today) ? today : today - 1, n = 0;
    while (any(day)) { n++; day--; }
    return n;
  }

  /** Known (box 3+), learning (studied, not yet known) and new counts for a list of cards. */
  function bookCounts(cards, boxes, srs) {
    let known = 0, learning = 0;
    const seen = new Set();
    for (const c of cards) {
      const id = c[7]; if (seen.has(id)) continue; seen.add(id);
      const b = boxes[id] | 0;
      if (b >= 3) known++;
      else if (b > 0 || (srs && srs[id])) learning++;
    }
    return { known, learning, fresh: seen.size - known - learning, total: seen.size };
  }

  /** One row per lesson (category, in book order) with its counts. */
  function lessons(cards, boxes, srs) {
    const order = [], by = new Map();
    for (const c of cards) {
      const cat = c[6] || ''; // '' = cards with no lesson
      if (!by.has(cat)) { by.set(cat, []); order.push(cat); }
      by.get(cat).push(c);
    }
    return order.map(cat => Object.assign({ cat }, bookCounts(by.get(cat), boxes, srs)));
  }

  /** The furthest lesson with any study, and the weakest started lesson (5+ cards, lowest share known). */
  function lessonInfo(rows) {
    let upTo = null, weak = null;
    for (const r of rows) if (r.known + r.learning > 0) upTo = r;
    for (const r of rows) {
      if (r.known + r.learning === 0 || r.total < 5) continue;
      if (!weak || r.known / r.total < weak.known / weak.total) weak = r;
    }
    if (weak && weak.known === weak.total) weak = null;
    return { upTo, weak };
  }

  /** How many reviews fall on each of the next n days (overdue ones count for today). */
  function upcoming(decks, keys, srs, today, n) {
    const out = new Array(n).fill(0), seen = new Set();
    for (const k of keys) {
      const d = decks[k]; if (!d) continue;
      for (const c of d.cards) {
        const id = c[7]; if (seen.has(id)) continue; seen.add(id);
        const s = srs[id]; if (!s) continue;
        const i = Math.max(0, s.d - today);
        if (i < n) out[i]++;
      }
    }
    return out;
  }

  /** Weekday letter for a day number (M T W T F S S). */
  const dayLetter = day => 'SMTWTFS'[new Date(day * 864e5).getUTCDay()];
  /** Short weekday name for a day number (Mon, Tue…). */
  const dayName = day => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(day * 864e5).getUTCDay()];

  const api = { WAYS, logAnswer, mergeLog, days, rightPct, streak, bookCounts, lessons, lessonInfo, upcoming, dayLetter, dayName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Progress = api;
})(typeof window !== 'undefined' ? window : globalThis);
