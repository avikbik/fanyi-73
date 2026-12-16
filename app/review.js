/* Fānyì 73: Daily review (spaced repetition).
   Every card you have studied gets a next review date. "Got it" pushes the date further out each time
   (1 day, 3 days, about a week, two weeks, a month…); "Again" brings the card back today. This is a simple form
   of the SM-2 method that Anki uses.
   The schedule lives next to your other progress (S.srs and S.rv), so it is saved, backed up and restored with it.
   The old 0–4 boxes keep working exactly as before: this file only adds dates on top of them.
   Pure functions only: no screen code, so the maths can be tested on its own. */
(function (root) {
  'use strict';

  const START_EASE = 250;   // the gap grows 2.5 times after each "Got it"
  const MIN_EASE = 130;
  const MAX_GAP = 365;      // never wait more than a year
  const BOX_GAP = [0, 1, 3, 7, 14]; // what each old box is worth when the schedule is first made

  /** Today's date as a whole day number in the phone's own time zone (midnight to midnight). */
  function dayNum(now) {
    const d = new Date(now == null ? Date.now() : now);
    return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 864e5);
  }

  /** A small stable number per card, so seeded cards are spread over several days instead of all due at once. */
  function spread(id, n) {
    if (n <= 1) return 0;
    let h = 0;
    for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h % n;
  }

  /** Gives every card that has a box but no schedule yet a schedule, based on its box. Never changes an existing one.
      Returns how many cards were added. */
  function seed(srs, boxes, today) {
    let n = 0;
    for (const id in boxes || {}) {
      if (srs[id]) continue;
      const b = Math.max(0, Math.min(4, boxes[id] | 0));
      const gap = BOX_GAP[b];
      // Known cards come due somewhere within their gap, so the first days are not flooded.
      srs[id] = { d: today + spread(id, gap), i: gap, e: START_EASE, r: b, l: 0 };
      n++;
    }
    return n;
  }

  /** The next gap in days for each answer, without changing anything (used for the hints under the buttons). */
  function preview(s) {
    const r = s ? s.r : 0, i = s ? s.i : 0, e = s ? s.e : START_EASE;
    const good = r <= 0 ? 1 : r === 1 ? 3 : Math.max(i + 1, Math.round(i * e / 100));
    return {
      again: 0,
      hard: r <= 0 ? 1 : Math.max(i + 1, Math.round(i * 1.2)),
      good: Math.min(MAX_GAP, good),
      easy: Math.min(MAX_GAP, r <= 0 ? 4 : Math.max(good + 1, Math.round(good * 1.3)))
    };
  }

  /** Records an answer ('again' | 'hard' | 'good' | 'easy') for one card and returns its new schedule.
      w = when it was answered (seconds), so two copies of the progress (two windows) can be joined card by card. */
  function grade(srs, id, ans, today, now) {
    const s = srs[id] || { d: today, i: 0, e: START_EASE, r: 0, l: 0 };
    const p = preview(srs[id]);
    if (ans === 'again') {
      s.l = (s.l || 0) + (s.r > 0 ? 1 : 0);
      s.r = 0; s.i = 0; s.e = Math.max(MIN_EASE, s.e - 20); s.d = today;
    } else {
      const gap = Math.max(1, p[ans] || p.good);
      if (ans === 'hard') s.e = Math.max(MIN_EASE, s.e - 15);
      if (ans === 'easy') s.e = s.e + 15;
      s.r = (s.r || 0) + 1; s.i = gap; s.d = today + gap;
    }
    s.w = Math.floor((now == null ? Date.now() : now) / 1000);
    srs[id] = s;
    return s;
  }

  /** True when a card is new (never scheduled) or due today or earlier. */
  const isDue = (s, today) => !s || s.d <= today;

  /** Joins two schedules (for Restore from backup): for each card keep the one that has seen more reviews. */
  function merge(into, from) {
    for (const id in from || {}) {
      const a = into[id], b = from[id];
      if (!b || typeof b.d !== 'number') continue;
      if (!a || (b.r || 0) > (a.r || 0) || ((b.r || 0) === (a.r || 0) && b.d > a.d)) into[id] = Object.assign({}, b);
    }
    return into;
  }

  /** Books that count as "started": any card in them has a schedule. */
  function startedBooks(decks, srs) {
    const out = [];
    for (const k in decks) if (decks[k].cards.some(c => srs[c[7]])) out.push(k);
    return out;
  }

  /** Builds today's list: every due card from the chosen books (most overdue first, then book order),
      followed by up to `newLeft` new cards, taken in book order. */
  function buildQueue(decks, keys, srs, today, newLeft) {
    const due = [], fresh = [], seen = new Set();
    let pos = 0;
    for (const k of keys) {
      const d = decks[k]; if (!d) continue;
      for (const c of d.cards) {
        const id = c[7]; if (seen.has(id)) continue; seen.add(id);
        const s = srs[id];
        if (s && s.d <= today) due.push({ id, d: s.d, pos: pos++ });
        else if (!s && fresh.length < newLeft) fresh.push(id);
      }
    }
    due.sort((a, b) => a.d - b.d || a.pos - b.pos);
    return { due: due.map(x => x.id), fresh };
  }

  /** How many cards are due today in the chosen books (new cards not counted). */
  function dueCount(decks, keys, srs, today) {
    let n = 0; const seen = new Set();
    for (const k of keys) {
      const d = decks[k]; if (!d) continue;
      for (const c of d.cards) { const id = c[7]; if (seen.has(id)) continue; seen.add(id); const s = srs[id]; if (s && s.d <= today) n++; }
    }
    return n;
  }

  /** Updates the streak when a review is done today. rv = { last, streak }. */
  function markDay(rv, today) {
    if (rv.last === today) return rv;
    rv.streak = rv.last === today - 1 ? (rv.streak || 0) + 1 : 1;
    rv.last = today;
    return rv;
  }
  /** The streak as it stands today (0 when a day was missed). */
  const streakNow = (rv, today) => (rv && (rv.last === today || rv.last === today - 1)) ? (rv.streak || 0) : 0;

  /** "today", "tomorrow", "3 days", "2 weeks", "1 month"… */
  function gapText(n) {
    if (n <= 0) return 'today';
    if (n === 1) return 'tomorrow';
    if (n < 14) return n + ' days';
    if (n < 28) return Math.round(n / 7) + ' weeks';
    if (n < 365) { const m = Math.round(n / 30); return m + (m === 1 ? ' month' : ' months'); }
    return '1 year';
  }

  const api = { dayNum, seed, preview, grade, isDue, merge, startedBooks, buildQueue, dueCount, markDay, streakNow, gapText, START_EASE };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Review = api;
})(typeof window !== 'undefined' ? window : globalThis);
