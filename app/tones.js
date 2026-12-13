/* Fānyì 73: tone check for "Say it". Runs on the phone, offline, in plain JavaScript.
   1. Pitch: how high the voice is, every 10 ms (the YIN method), with breaths and consonants left out.
   2. Syllables: the voiced stretches are matched to the card's syllables (joined or split at the quietest point).
   3. Tone: each syllable's pitch shape, measured in semitones against the speaker's own middle pitch, is compared
      with the four tone shapes: 1 high and level, 2 rising, 3 low (dipping), 4 falling. The neutral tone is not judged.
   Tone changes in normal speech are expected, not marked wrong: 3+3 → 2+3, 不 before a 4th tone → 2, 一 → 2 or 4.
   Machine tone checking is approximate, so the screen says "sounded like" rather than "wrong", and a syllable that
   can't be measured (whispered, too short) is shown as not checked. */
(function (root) {
  'use strict';

  const RATE = 16000, HOP = 160, WIN = 640, FMIN = 70, FMAX = 450;

  /** Pitch track: { f0: Float32Array (Hz, 0 = no voice), rms: Float32Array }, one value per 10 ms. */
  function pitchTrack(x, rate) {
    if ((rate || RATE) !== RATE) x = resample(x, rate);
    const n = Math.max(0, Math.floor((x.length - WIN) / HOP) + 1);
    const f0 = new Float32Array(n), rms = new Float32Array(n);
    const tmin = Math.floor(RATE / FMAX), tmax = Math.ceil(RATE / FMIN), W = WIN - tmax;
    const d = new Float32Array(tmax + 1);
    for (let k = 0; k < n; k++) {
      const o = k * HOP;
      let e = 0; for (let i = 0; i < WIN; i++) e += x[o + i] * x[o + i];
      rms[k] = Math.sqrt(e / WIN);
      // difference function, then cumulative mean normalised (YIN)
      d[0] = 1; let run = 0;
      for (let t = 1; t <= tmax; t++) {
        let s = 0; for (let i = 0; i < W; i++) { const v = x[o + i] - x[o + i + t]; s += v * v; }
        run += s; d[t] = run ? s * t / run : 1;
      }
      let best = -1;
      for (let t = tmin; t <= tmax; t++) if (d[t] < 0.15) { while (t + 1 <= tmax && d[t + 1] < d[t]) t++; best = t; break; }
      if (best < 0) { let m = tmin; for (let t = tmin; t <= tmax; t++) if (d[t] < d[m]) m = t; if (d[m] < 0.45) best = m; }
      if (best > tmin && best < tmax) {
        const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c;
        const sh = den ? 0.5 * (a - c) / den : 0;
        f0[k] = RATE / (best + Math.max(-1, Math.min(1, sh)));
      }
    }
    // quiet frames are not voice
    let top = 0; for (const v of rms) if (v > top) top = v;
    for (let k = 0; k < n; k++) if (rms[k] < top * 0.06) f0[k] = 0;
    cleanTrack(f0);
    return { f0, rms };
  }
  function resample(x, from) {
    const n = Math.floor(x.length * RATE / from), y = new Float32Array(n), k = from / RATE;
    for (let i = 0; i < n; i++) { const p = i * k, j = Math.floor(p), f = p - j; y[i] = x[j] * (1 - f) + (x[j + 1] ?? x[j]) * f; }
    return y;
  }
  /** Fixes octave jumps, removes 1–2 frame blips, smooths with a median of 5. */
  function cleanTrack(f0) {
    const n = f0.length, med = medianOf([...f0].filter(v => v > 0));
    if (!med) return;
    for (let k = 0; k < n; k++) {
      if (!f0[k]) continue;
      if (f0[k] > med * 1.75) f0[k] /= 2; else if (f0[k] < med / 1.75) f0[k] *= 2;
    }
    for (let k = 0; k < n; k++) if (f0[k] && !(f0[k - 1] > 0 && f0[k + 1] > 0) && !(f0[k + 1] > 0 && f0[k + 2] > 0) && !(f0[k - 1] > 0 && f0[k - 2] > 0)) f0[k] = 0;
    const c = Float32Array.from(f0);
    for (let k = 0; k < n; k++) {
      if (!c[k]) continue;
      const w = []; for (let j = k - 2; j <= k + 2; j++) if (c[j] > 0) w.push(c[j]);
      f0[k] = medianOf(w);
    }
  }
  function medianOf(a) { if (!a.length) return 0; const s = [...a].sort((p, q) => p - q), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  const st = hz => 12 * Math.log2(hz / 100);

  /** Splits the voice into n syllables: [{a, b}] frame ranges (b exclusive). */
  function syllableSpans(tr, n) {
    const { f0, rms } = tr;
    let runs = [];
    for (let k = 0; k < f0.length;) {
      if (!f0[k]) { k++; continue; }
      let j = k; while (j < f0.length && f0[j]) j++;
      if (j - k >= 4) runs.push({ a: k, b: j });
      k = j;
    }
    if (!runs.length || !n) return [];
    // too many: drop tiny bits far from the rest, then join across the shortest gaps
    while (runs.length > n) {
      let gi = 0, g = Infinity;
      for (let i = 0; i < runs.length - 1; i++) { const gap = runs[i + 1].a - runs[i].b; if (gap < g) { g = gap; gi = i; } }
      const small = runs.reduce((m, r, i) => (r.b - r.a) < (runs[m].b - runs[m].a) ? i : m, 0);
      if (runs[small].b - runs[small].a < 6 && g > 8) { runs.splice(small, 1); continue; }
      runs.splice(gi, 2, { a: runs[gi].a, b: runs[gi + 1].b });
    }
    // too few: split the longest stretch (per expected syllable) at its quietest / lowest-pitch point
    const want = runs.map(() => 1);
    for (let left = n - runs.length; left > 0; left--) {
      let bi = 0; for (let i = 1; i < runs.length; i++) if ((runs[i].b - runs[i].a) / want[i] > (runs[bi].b - runs[bi].a) / want[bi]) bi = i;
      want[bi]++;
    }
    const out = [];
    runs.forEach((r, i) => {
      let a = r.a;
      for (let p = want[i]; p > 1; p--) {
        const len = r.b - a, lo = a + Math.floor(len / p * 0.6), hi = a + Math.ceil(len / p * 1.4);
        let cut = a + Math.round(len / p), m = Infinity;
        for (let k = Math.max(a + 3, lo); k <= Math.min(r.b - 3, hi); k++) { if (rms[k] < m) { m = rms[k]; cut = k; } }
        out.push({ a, b: cut }); a = cut;
      }
      out.push({ a, b: r.b });
    });
    return out;
  }

  /* Typical pitch shapes of the four tones, as average and spread of seven measurements (start, middle, end, end minus
     start, middle dip, where the lowest point is, overall level; in semitones from the speaker's middle pitch).
     Measured on 400 textbook words (tools/tone-model notes in the PR). */
  const MODEL = {
    1: { mu: [0.634, 1.126, 1.169, 0.535, 0.224, 0.318, 1.003], sd: [2.218, 2.23, 2.298, 2.161, 0.881, 0.705, 2.099] },
    2: { mu: [-2.033, -1.715, 0.567, 2.6, -0.982, 0.258, -1.161], sd: [2.178, 2.454, 2.868, 3.015, 1.554, 0.541, 2.162] },
    3: { mu: [-0.611, -2.183, -2.631, -2.019, -0.562, 0.726, -1.874], sd: [2.984, 3.086, 3.508, 3.693, 1.658, 0.598, 2.8] },
    4: { mu: [1.724, 0.178, -1.794, -3.518, 0.214, 0.928, 0.06], sd: [2.115, 2.34, 2.353, 2.242, 1.057, 0.486, 2.109] }
  };
  /** A tone counts as heard unless its likelihood is below this: few false alarms, most wrong tones still caught. */
  const ACCEPT = 0.15;

  /** Measurements of one syllable's pitch. c = semitones (relative to the speaker's middle), one per 10 ms. */
  function features(c) {
    const n = c.length;
    if (n < 5) return null;
    const a = Math.floor(n * 0.12), cut = c.slice(a, Math.max(a + 3, Math.ceil(n * 0.92)));
    const m = cut.length, q = Math.max(1, Math.round(m * 0.25));
    const avg = x => x.reduce((s, v) => s + v, 0) / x.length;
    const s = avg(cut.slice(0, q)), e = avg(cut.slice(m - q)), mid = avg(cut.slice(Math.floor(m * 0.35), Math.max(Math.floor(m * 0.35) + 1, Math.ceil(m * 0.65))));
    let mn = Infinity, mi = 0; cut.forEach((v, i) => { if (v < mn) { mn = v; mi = i; } });
    const mp = mi / (m - 1 || 1), lvl = avg(cut);
    return { s, mid, e, mn, mp, lvl, n, v: [s, mid, e, e - s, mid - (s + e) / 2, mp, lvl] };
  }
  /** How likely each tone is for these measurements: { 1: p, 2: p, 3: p, 4: p }, adding up to 1. */
  function likely(v) {
    const L = {}; let mx = -Infinity;
    for (const t in MODEL) { let l = 0; const M = MODEL[t]; for (let k = 0; k < v.length; k++) l += -Math.log(M.sd[k]) - ((v[k] - M.mu[k]) ** 2) / (2 * M.sd[k] ** 2); L[t] = l; if (l > mx) mx = l; }
    let z = 0; for (const t in L) z += Math.exp(L[t] - mx);
    const P = {}; for (const t in L) P[t] = Math.exp(L[t] - mx) / z; return P;
  }
  /** The tone a syllable's pitch sounds like. */
  function classify(c) {
    const f = features(c);
    if (!f) return { tone: 0, sure: false, f: null, P: null };
    const P = likely(f.v);
    // A full 3rd tone (down then up again, as said slowly or at the end) is a clear dip: it counts as a 3rd tone.
    if (f.mp >= 0.25 && f.mp < 0.8 && f.s - f.mn >= 1.5 && f.e - f.mn >= 1.5 && f.mn < -2) { for (const t in P) P[t] = t === '3' ? Math.max(P[3], 0.6) : P[t] * (1 - Math.max(P[3], 0.6)) / ((1 - P[3]) || 1); }
    const tone = +Object.keys(P).reduce((x, y) => P[x] > P[y] ? x : y);
    return { tone, sure: true, f, P };
  }

  /** The tones the card expects as actually spoken: 3+3 → 2+3, 不 before 4 → 2, 一 before 4 → 2 / before 1,2,3 → 4. */
  function spokenTones(chars, tones) {
    const t = tones.slice();
    for (let i = 0; i < t.length - 1; i++) {
      if (chars[i] === '不' && t[i] === 4 && tones[i + 1] === 4) t[i] = 2;
      if (chars[i] === '一' && tones[i] === 1) { if (tones[i + 1] === 4) t[i] = 2; else if (tones[i + 1] >= 1) t[i] = 4; }
    }
    for (let i = t.length - 2; i >= 0; i--) if (tones[i] === 3 && tones[i + 1] === 3) t[i] = 2;
    return t;
  }

  /** Whole check: samples + the card's characters and tones → per syllable { want, heard, ok, pitch } or null. */
  function checkTones(samples, rate, chars, tones, spoken) {
    const tr = pitchTrack(samples, rate);
    const spans = syllableSpans(tr, chars.length);
    const voiced = [...tr.f0].filter(v => v > 0).map(st);
    if (spans.length !== chars.length || voiced.length < 8) return { ok: false, items: chars.map(() => null), track: tr };
    const sorted = voiced.slice().sort((a, b) => a - b);
    // middle of the speaker's range: between the low and high ends of this recording
    const lo = sorted[Math.floor(sorted.length * 0.1)], hi = sorted[Math.floor(sorted.length * 0.9)];
    const ref = chars.length > 1 ? (lo + hi) / 2 + 0.5 : sorted[sorted.length >> 1];
    const want = spoken ? tones.slice() : spokenTones(chars, tones);
    const items = spans.map((sp, i) => {
      const c = []; for (let k = sp.a; k < sp.b; k++) if (tr.f0[k]) c.push(st(tr.f0[k]) - ref);
      const r = classify(c);
      const w = want[i];
      const judged = w > 0 && r.sure;
      return { want: w, heard: r.tone, ok: judged ? r.P[w] >= ACCEPT : null, p: r.P, pitch: c.map(v => +v.toFixed(1)), f: r.f };
    });
    return { ok: true, items, track: tr };
  }

  const api = { pitchTrack, syllableSpans, features, likely, classify, spokenTones, checkTones, st, MODEL, ACCEPT };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Tones = api;
})(typeof window !== 'undefined' ? window : globalThis);
