// Voice reply in the Interpreter (CardAudio.createReply in app/audio.js): reads a translation aloud with the phone's
// own voice, sentence by sentence, at the card speed, and mutes the interpreter's microphone while it speaks.
// The test uses a stand-in for the phone's speech engine that records what would be spoken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

createRequire(import.meta.url)('../app/audio.js');
const { splitSpeech, createReply } = globalThis.CardAudio;

function fakeSynth({ ms = 20, fail = null } = {}) {
  const played = []; let cur = null, t = 0;
  const end = (u, type, error) => { if (cur !== u) return; cur = null; clearTimeout(t); const f = type === 'end' ? u.onend : u.onerror; f && f({ error }); };
  return {
    played,
    synth: {
      speak(u) { if (cur) end(cur, 'error', 'interrupted'); cur = u; played.push({ text: u.text, lang: u.lang, rate: u.rate, voice: u.voice && u.voice.name });
        t = setTimeout(() => fail ? end(u, 'error', fail) : end(u, 'end'), ms); },
      cancel() { if (cur) end(cur, 'error', 'canceled'); },
    },
    Utterance: class { constructor(t) { this.text = t; this.lang = ''; this.rate = 1; this.voice = null; } },
  };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('replies are split into sentences so the voice pauses naturally', () => {
  assert.deepEqual(splitSpeech('谢谢，我坐出租车去。请问多少钱？太贵了！'), ['谢谢，我坐出租车去。', '请问多少钱？', '太贵了！']);
  assert.deepEqual(splitSpeech('最近的火车站在哪里？'), ['最近的火车站在哪里？']);
  assert.deepEqual(splitSpeech('它涨了3.5%。很好'), ['它涨了3.5%。', '很好']);
  assert.deepEqual(splitSpeech('Hello. I paid 3.5 dollars! OK?'), ['Hello.', 'I paid 3.5 dollars!', 'OK?']);
  assert.deepEqual(splitSpeech('“你好！”他说。'), ['“你好！”', '他说。']);
  assert.deepEqual(splitSpeech('好的。嗯。走吧！'), ['好的。嗯。', '走吧！'], 'a one-character piece joins the one before');
  assert.deepEqual(splitSpeech('…'), []);
  assert.deepEqual(splitSpeech(''), []);
});

test('Chinese is read with the Chinese voice at the card speed (0.85), Slower at 0.6, English at 0.95', async () => {
  const f = fakeSynth(), mutes = [];
  const r = createReply({ synth: f.synth, Utterance: f.Utterance, voice: l => ({ name: l === 'zh' ? 'Google 普通话' : 'English US' }), mute: on => mutes.push(on), graceMs: 10 });
  assert.equal(await r.speak('a', '谢谢，我坐出租车去。请问多少钱？', 'zh'), true);
  assert.deepEqual(f.played, [
    { text: '谢谢，我坐出租车去。', lang: 'zh-CN', rate: 0.85, voice: 'Google 普通话' },
    { text: '请问多少钱？', lang: 'zh-CN', rate: 0.85, voice: 'Google 普通话' }]);
  await r.speak('a', '最近的火车站在哪里？', 'zh', true);
  assert.equal(f.played[2].rate, 0.6);
  await r.speak('b', 'Where is the station?', 'en');
  assert.deepEqual(f.played[3], { text: 'Where is the station?', lang: 'en-US', rate: 0.95, voice: 'English US' });
  await sleep(30);
  // Muted while each reply plays, unmuted once after it ends.
  assert.equal(mutes[0], true); assert.equal(mutes[mutes.length - 1], false); assert.equal(r.muted, false);
});

test('the microphone stays muted while speaking and for a short moment after, then listening carries on', async () => {
  const f = fakeSynth({ ms: 40 }), mutes = [];
  const r = createReply({ synth: f.synth, Utterance: f.Utterance, mute: on => mutes.push([on, Date.now()]), graceMs: 50 });
  const t0 = Date.now(), p = r.speak('a', '你好。很高兴认识你。', 'zh');
  assert.equal(r.key, 'a'); assert.equal(r.muted, true);
  await p;
  assert.equal(r.key, null); assert.equal(r.muted, true, 'still muted just after the voice ends (echo)');
  await sleep(80);
  assert.equal(r.muted, false);
  assert.deepEqual(mutes.map(m => m[0]), [true, false], 'muted once, unmuted once');
  assert.ok(mutes[1][1] - t0 >= 120, 'unmuted only after both sentences and the pause');
});

test('Stop ends the reply at once; a new reply replaces the one playing without unmuting between them', async () => {
  const f = fakeSynth({ ms: 200 }), mutes = [], changes = [];
  const r = createReply({ synth: f.synth, Utterance: f.Utterance, mute: on => mutes.push(on), onChange: () => changes.push(r.key), graceMs: 10 });
  const p1 = r.speak('a', '第一句。第二句。', 'zh');
  await sleep(20);
  const p2 = r.speak('b', '另一句。', 'zh');
  assert.equal(await p1, false, 'the first reply stopped');
  assert.equal(r.key, 'b');
  await sleep(20);
  r.stop();
  assert.equal(await p2, false);
  assert.equal(r.key, null);
  await sleep(30);
  assert.deepEqual(mutes, [true, false]);
  assert.deepEqual(f.played.map(x => x.text), ['第一句。', '另一句。'], 'the second sentence of the first reply was never spoken');
  assert.equal(changes[changes.length - 1], null, 'buttons are redrawn when it stops');
});

test('a phone without a working voice gets a message, and the microphone is not left muted', async () => {
  const f = fakeSynth({ fail: 'synthesis-failed' }), errs = [], mutes = [];
  const r = createReply({ synth: f.synth, Utterance: f.Utterance, mute: on => mutes.push(on), onError: e => errs.push(e), graceMs: 5 });
  assert.equal(await r.speak('a', '你好。再见。', 'zh'), false);
  assert.deepEqual(errs, ['synthesis-failed']);
  assert.equal(f.played.length, 1, 'gives up after the first failure');
  await sleep(20);
  assert.equal(r.muted, false);
  const none = [], r2 = createReply({ synth: null, Utterance: null, onError: e => none.push(e) });
  // In Node there is no speech engine at all.
  assert.equal(await r2.speak('a', '你好', 'zh'), false);
  assert.deepEqual(none, ['none']);
});

test('a phone that never says it finished does not leave the reply stuck', async () => {
  const played = [];
  const synth = { speak(u) { played.push(u.text); }, cancel() {} };
  const U = class { constructor(t) { this.text = t; } };
  const real = global.setTimeout;
  // Speed up the safety timer.
  global.setTimeout = (fn, ms) => real(fn, Math.min(ms, 30));
  try {
    const r = createReply({ synth, Utterance: U, graceMs: 5 });
    assert.equal(await r.speak('a', '你好。再见。', 'zh'), true);
    assert.deepEqual(played, ['你好。', '再见。']);
    assert.equal(r.key, null);
  } finally { global.setTimeout = real; }
});
