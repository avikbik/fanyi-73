// Tone check for Say it (app/tones.js): pitch tracking, syllable splitting, tone shapes and tone-change rules.
// Synthetic voices with a known pitch shape are used here; the real-voice check is in voice.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const T = createRequire(import.meta.url)('../app/tones.js');

const R = 16000;
/** A voice-like sound: harmonics with a pitch that follows hz(t) (t from 0 to 1), with a soft start and end. */
function voice(hzAt, sec) {
  const n = Math.round(sec * R), x = new Float32Array(n); let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n, f = hzAt(t); ph += 2 * Math.PI * f / R;
    const env = Math.min(1, t * 12, (1 - t) * 12);
    x[i] = env * 0.3 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.15 * Math.sin(4 * ph));
  }
  return x;
}
const gap = sec => new Float32Array(Math.round(sec * R));
const join = (...a) => { const n = a.reduce((s, x) => s + x.length, 0), o = new Float32Array(n); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
const st = s => 200 * 2 ** (s / 12); // semitones around a 200 Hz voice
const SHAPES = { 1: t => st(3), 2: t => st(-2.5 + 5.5 * t), 3: t => st(-2 - 5 * Math.sin(Math.PI * Math.min(1, t * 1.2))), 4: t => st(4 - 8 * t) };

test('pitch is tracked within a few percent, and silence has none', () => {
  const tr = T.pitchTrack(join(gap(0.2), voice(() => 180, 0.4), gap(0.2)), R);
  const v = [...tr.f0].filter(x => x > 0);
  assert.ok(v.length > 25 && v.length < 45, `${v.length} voiced frames`);
  assert.ok(v.every(x => Math.abs(x - 180) < 6), v.join(' '));
  assert.equal(tr.f0[3], 0);
  // also a higher voice, and audio at another sample rate
  const hi = [...T.pitchTrack(voice(() => 320, 0.3), R).f0].filter(x => x > 0);
  assert.ok(hi.every(x => Math.abs(x - 320) < 10));
});

test('each of the four tone shapes is recognised on its own and in words, for low and high voices', () => {
  for (const base of [1, 1.8]) {
    for (const t of [1, 2, 3, 4]) {
      // a single syllable next to a reference syllable, so the speaker's range is known
      const ref = t === 1 ? 4 : 1;
      const x = join(gap(0.1), voice(u => base * SHAPES[ref](u), 0.3), gap(0.08), voice(u => base * SHAPES[t](u), 0.32), gap(0.1));
      const r = T.checkTones(x, R, ['甲', '乙'], [ref, t], true);
      assert.ok(r.ok);
      assert.equal(r.items[1].heard, t, `tone ${t} (voice ×${base}): ${JSON.stringify(r.items[1].p)}`);
      assert.equal(r.items[1].ok, true);
    }
  }
});

test('a wrong tone is flagged with what it sounded like', () => {
  const x = join(gap(0.1), voice(SHAPES[3], 0.3), gap(0.08), voice(SHAPES[4], 0.3), gap(0.1));
  const r = T.checkTones(x, R, ['你', '好'], [3, 3]);
  assert.equal(r.items[0].want, 2, '3+3 is said 2+3');
  assert.equal(r.items[1].ok, false); assert.equal(r.items[1].heard, 4);
});

test('syllables run together are split at the quietest point', () => {
  // two syllables with no gap, but a dip in loudness between them
  const a = voice(SHAPES[4], 0.3), b = voice(SHAPES[1], 0.3);
  for (let i = 0; i < 800; i++) { a[a.length - 800 + i] *= 0.05 + 0.95 * (1 - i / 800); b[i] *= 0.05 + 0.95 * i / 800; }
  const sp = T.syllableSpans(T.pitchTrack(join(gap(0.1), a, b, gap(0.1)), R), 2);
  assert.equal(sp.length, 2);
  assert.ok(Math.abs(sp[0].b - 40) <= 4, JSON.stringify(sp));
});

test('tone changes in normal speech are expected, not marked wrong', () => {
  assert.deepEqual(T.spokenTones([...'你好'], [3, 3]), [2, 3]);
  assert.deepEqual(T.spokenTones([...'展览馆'], [3, 3, 3]), [2, 2, 3]);
  assert.deepEqual(T.spokenTones([...'不是'], [4, 4]), [2, 4]);
  assert.deepEqual(T.spokenTones([...'不好'], [4, 3]), [4, 3]);
  assert.deepEqual(T.spokenTones([...'一样'], [1, 4]), [2, 4]);
  assert.deepEqual(T.spokenTones([...'一天'], [1, 1]), [4, 1]);
  assert.deepEqual(T.spokenTones([...'第一'], [4, 1]), [4, 1]);
});

test('whisper or noise: nothing is judged', () => {
  const noise = Float32Array.from({ length: R }, () => (Math.random() - 0.5) * 0.2);
  const r = T.checkTones(noise, R, ['好'], [3]);
  assert.equal(r.ok, false); assert.deepEqual(r.items, [null]);
});
