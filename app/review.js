/* Fānyì 73: Daily review (spaced repetition).
   Every card you have studied gets a next review date, chosen with FSRS (the Free Spaced Repetition Scheduler, the
   method Anki uses): for each card it keeps how strongly you remember it (stability, in days) and how hard it is for
   you (difficulty, 1–10), and brings it back on the day you would still have a 90% chance (or the chosen target) to
   remember it. "Again" brings the card back today.
   Cards scheduled before FSRS (SM-2: gap i and ease e) keep their date; at their next answer the gap becomes the
   stability and the ease becomes the difficulty, so nobody's progress resets. The old fields (d, i, e, r, l, w) stay
   on every card, so backups, Restore, the two-window join and older copies of the app still read them.
   The schedule lives next to your other progress (S.srs and S.rv), so it is saved, backed up and restored with it.
   The old 0–4 boxes keep working exactly as before: this file only adds dates on top of them.
   Pure functions only: no screen code, so the maths can be tested on its own (tests check it against ts-fsrs). */
(function (root) {
  'use strict';

  const START_EASE = 250;   // SM-2 ease of cards made from boxes (read as difficulty 5)
  const MAX_GAP = 365;      // never wait more than a year
  const BOX_GAP = [0, 1, 3, 7, 14]; // what each old box is worth when the schedule is first made
  const RETENTION = 0.9;    // default chance to remember a card on its review day

  // FSRS-6 default parameters (open-spaced-repetition, as in ts-fsrs 6.0.1) and its formulas.
  const W = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614,
    0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];
  const S_MIN = 0.001, S_MAX = 36500, DECAY = -W[20];
  const r8 = x => Math.round(x * 1e8) / 1e8, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const FACTOR = r8(Math.exp(Math.log(0.9) / DECAY) - 1);
  const G = { again: 1, hard: 2, good: 3, easy: 4 };
  const recall = (t, s) => r8(Math.pow(1 + FACTOR * t / s, DECAY));
  const initD = g => r8(W[4] - Math.exp((g - 1) * W[5]) + 1);
  const nextD = (d, g) => clamp(r8(W[7] * initD(4) + (1 - W[7]) * (d + r8(-W[6] * (g - 3) * (10 - d) / 9))), 1, 10);
  function step(m, t, g) {
    if (!m) return { s: clamp(W[g - 1], S_MIN, S_MAX), f: clamp(initD(g), 1, 10) };
    const { s, f: d } = m, r = recall(t, s);
    let ns;
    if (t === 0) { const inc = Math.pow(s, -W[19]) * Math.exp(W[17] * (g - 3 + W[18])); ns = r8(clamp(s * (g >= 2 ? Math.max(inc, 1) : inc), S_MIN, S_MAX)); }
    else if (g === 1) ns = clamp(r8(s / Math.exp(W[17] * W[18])), S_MIN, r8(clamp(W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]), S_MIN, S_MAX)));
    else ns = r8(clamp(s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * (g === 2 ? W[15] : 1) * (g === 4 ? W[16] : 1)), S_MIN, S_MAX));
    return { s: ns, f: nextD(d, g) };
  }
  const gapFor = (s, ret) => Math.min(MAX_GAP, Math.max(1, Math.round(s / FACTOR * (Math.pow(ret || RETENTION, 1 / DECAY) - 1))));

  /** A card's memory today, or null for a card that has never been answered.
      Cards from before FSRS: the gap becomes the stability, the ease the difficulty, counted from the day it was set. */
  function memory(c, today) {
    if (!c) return null;
    if (typeof c.s === 'number' && typeof c.f === 'number') return { s: c.s, f: c.f, t: Math.max(0, today - (c.lr == null ? today : c.lr)) };
    if (!(c.r > 0) && !(c.i > 0)) return null;
    const i = Math.max(1, c.i | 0), e = typeof c.e === 'number' ? c.e : START_EASE;
    return { s: i, f: clamp(5 + (START_EASE - e) * 4.5 / 120, 1, 10), t: Math.max(0, today - (c.d - i)) };
  }

  /** The gaps in days that each answer would give, from memory state m (FSRS keeps Hard ≤ Got it < Easy). */
  function gaps(m, ret) {
    const hard = gapFor(step(m, m ? m.t : 0, 2).s, ret);
    let good = gapFor(step(m, m ? m.t : 0, 3).s, ret), easy = gapFor(step(m, m ? m.t : 0, 4).s, ret);
    const h = Math.min(hard, good); good = Math.min(MAX_GAP, Math.max(good, h + 1)); easy = Math.min(MAX_GAP, Math.max(easy, good + 1));
    return { again: 0, hard: h, good, easy };
  }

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

  /** The next gap in days for each answer, without changing anything (used for the hints under the buttons).
      today defaults to now; ret = the chance to remember to aim for (0.85, 0.9 or 0.95). */
  function preview(s, today, ret) {
    return gaps(memory(s, today == null ? dayNum() : today), ret);
  }

  /** Records an answer ('again' | 'hard' | 'good' | 'easy') for one card and returns its new schedule.
      w = when it was answered (seconds), so two copies of the progress (two windows) can be joined card by card. */
  function grade(srs, id, ans, today, now, ret) {
    const old = srs[id], s = Object.assign({ d: today, i: 0, e: START_EASE, r: 0, l: 0 }, old);
    const g = G[ans] || 3, m = memory(old, today), next = step(m, m ? m.t : 0, g);
    if (g === 1) {
      s.l = (s.l || 0) + (s.r > 0 ? 1 : 0);
      s.r = 0; s.i = 0; s.d = today;
    } else {
      const gap = Math.max(1, gaps(m, ret)[ans] || 1);
      s.r = (s.r || 0) + 1; s.i = gap; s.d = today + gap;
    }
    // SM-2's ease follows the difficulty, so an older copy of the app keeps sensible gaps.
    s.e = Math.round(clamp(START_EASE - (next.f - 5) * 120 / 4.5, 130, 370));
    s.s = Math.round(next.s * 1e4) / 1e4; s.f = Math.round(next.f * 1e4) / 1e4; s.lr = today;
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

  const api = { dayNum, seed, preview, grade, isDue, merge, startedBooks, buildQueue, dueCount, markDay, streakNow, gapText, START_EASE, RETENTION, memory, step, recall, gapFor, W };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Review = api;
})(typeof window !== 'undefined' ? window : globalThis);
