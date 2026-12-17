// Unit tests for the live interpreter pipeline (app/voice/pipeline.js): language check, text clean-up, and
// that sentences are translated one at a time, in order, with fake workers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { language, tidy, direction, short, join, sentences, maxTokens, Interpreter } = createRequire(import.meta.url)('../app/voice/pipeline.js');

test('tells Chinese from English, including mixed sentences', () => {
  assert.equal(language('我想学习国际关系'), 'zh');
  assert.equal(language('I CAN SPEAK A LITTLE CHINESE'), 'en');
  assert.equal(language('昨天是 MONDAY'), 'zh');
  assert.equal(language('I LIKE 饺子 VERY MUCH INDEED MY FRIEND'), 'en');
});

test('turns recogniser output into normal sentences', () => {
  assert.equal(tidy('I CAN SPEAK LITTLE  OF CHINESE', 'en'), 'I can speak little of chinese.');
  assert.equal(tidy("WHERE IS THE STATION I'M LOST", 'en'), "Where is the station I'm lost.");
  assert.equal(tidy('你 好 吗', 'zh'), '你好吗。');
  assert.equal(tidy('我喜欢 iPhone 手机', 'zh'), '我喜欢 iPhone 手机。');
  assert.equal(tidy('昨天是 MONDAY', 'zh'), '昨天是 Monday。');
  assert.equal(tidy('   ', 'en'), '');
  assert.equal(tidy('S', 'en'), '');
  assert.equal(tidy('OK', 'en'), 'Ok.');
});

test('direction follows the chosen mode, or the language in auto', () => {
  assert.equal(direction('auto', '你好'), 'zh-en');
  assert.equal(direction('auto', 'HELLO'), 'en-zh');
  assert.equal(direction('zh-en', 'HELLO'), 'zh-en');
});

function fakeWorker(handle) {
  const ls = new Set(), emit = (d) => ls.forEach(f => f({ data: d }));
  return { addEventListener: (_, f) => ls.add(f), removeEventListener: (_, f) => ls.delete(f), postMessage: (m) => handle(m, emit) };
}

test('translates each sentence in order, one at a time', async () => {
  let busy = 0, maxBusy = 0;
  const mt = fakeWorker((m, emit) => {
    if (m.type === 'init') return setTimeout(() => emit({ type: 'ready', dir: m.dir, ms: 1 }), 5);
    busy++; maxBusy = Math.max(maxBusy, busy);
    setTimeout(() => { busy--; emit({ type: 'result', id: m.id, text: `[${m.dir}] ${m.text}`, ms: 20 }); }, 20);
  });
  const asr = fakeWorker((m, emit) => setTimeout(() => emit({ type: 'ready', ms: 1 }), 5));
  const events = [];
  const ip = new Interpreter({ asr, mt, on: (e) => events.push(e) });
  ip.heard('你好');
  ip.heard('THANK YOU');
  ip.heard('再见');
  await ip.queue;
  assert.equal(maxBusy, 1);
  assert.deepEqual(ip.lines.map(l => l.out), ['[zh-en] 你好。', '[en-zh] Thank you.', '[zh-en] 再见。']);
  assert.ok(ip.lines.every(l => l.state === 'done'));
  assert.ok(events.filter(e => e.type === 'line').length >= 6);
});

test('a failed translation is shown and the next one still runs', async () => {
  let n = 0;
  const mt = fakeWorker((m, emit) => setTimeout(() => m.type === 'init' ? emit({ type: 'ready', dir: m.dir }) :
    ++n === 1 ? emit({ type: 'error', id: m.id, message: 'out of memory' }) : emit({ type: 'result', id: m.id, text: 'ok', ms: 1 }), 5));
  const ip = new Interpreter({ asr: fakeWorker(() => {}), mt });
  ip.heard('一'); ip.heard('二');
  await ip.queue;
  assert.deepEqual(ip.lines.map(l => l.state), ['failed', 'done']);
  assert.equal(ip.lines[0].error, 'out of memory');
});

test('short pieces are recognised and joined into one sentence', () => {
  assert.equal(short('四十多年来'), false);
  assert.equal(short('当前'), true);
  assert.equal(short('thank you'), true);
  assert.equal(short('where is the station'), false);
  assert.equal(join('当前', '国际形势变乱交织'), '当前国际形势变乱交织');
  assert.equal(join('so', 'where is it'), 'so where is it');
});

test('a short piece waits for the next one and is translated with it', async () => {
  const mt = fakeWorker((m, emit) => setTimeout(() => m.type === 'init' ? emit({ type: 'ready', dir: m.dir }) : emit({ type: 'result', id: m.id, text: 'T:' + m.text, ms: 1 }), 5));
  const ip = new Interpreter({ asr: fakeWorker(() => {}), mt });
  ip.live = true;
  ip._asrEvent({ type: 'final', text: '当前' });
  assert.equal(ip.lines.length, 0);
  ip._asrEvent({ type: 'final', text: '国际形势变乱交织' });
  await ip.queue;
  assert.deepEqual(ip.lines.map(l => l.src), ['当前国际形势变乱交织。']);
  ip._asrEvent({ type: 'final', text: '当前' });
  await new Promise(r => setTimeout(r, 1700));
  await ip.queue;
  assert.deepEqual(ip.lines.map(l => l.src), ['当前国际形势变乱交织。', '当前。']);
});

test('translations are capped by the length of what was said', async () => {
  assert.equal(maxTokens('你好', 'zh-en'), 12);
  assert.equal(maxTokens('我想学习国际关系，也想去北京大学看看。', 'zh-en'), 2 * 17 + 8);
  assert.equal(maxTokens('Where is the station', 'en-zh'), 4 * 3 + 8);
  assert.ok(maxTokens('字'.repeat(500), 'zh-en') <= 200);
  const sent = [];
  const mt = fakeWorker((m, emit) => setTimeout(() => { if (m.type === 'init') emit({ type: 'ready', dir: m.dir }); else { sent.push(m); emit({ type: 'result', id: m.id, text: 'Hello.', ms: 1 }); } }, 2));
  const asr = fakeWorker((m, emit) => setTimeout(() => emit({ type: 'ready', ms: 1 }), 2));
  const ip = new Interpreter({ asr, mt });
  ip.heard('你好'); ip.heard('GOOD MORNING TEACHER');
  await ip.queue;
  assert.deepEqual(sent.map(m => m.max), [maxTokens('你好。', 'zh-en'), maxTokens('Good morning teacher.', 'en-zh')]);
});

test('on phones with little memory, auto mode loads the second direction only when needed', async () => {
  const inits = [];
  const mt = fakeWorker((m, emit) => setTimeout(() => { if (m.type === 'init') { inits.push(m.dir); emit({ type: 'ready', dir: m.dir }); } else emit({ type: 'result', id: m.id, text: 'x', ms: 1 }); }, 2));
  const asr = fakeWorker((m, emit) => setTimeout(() => emit({ type: 'ready', ms: 1 }), 2));
  const small = new Interpreter({ asr, mt, lazy: true });
  await small.prepare();
  assert.deepEqual(inits, ['zh-en']);
  small.heard('THANK YOU'); await small.queue;
  assert.deepEqual(inits, ['zh-en', 'en-zh']);
  inits.length = 0;
  const big = new Interpreter({ asr, mt, lazy: false });
  await big.prepare();
  assert.deepEqual(inits, ['zh-en', 'en-zh']);
});

test('a translator that crashes or goes quiet ends the wait with a clear message', async () => {
  const { request } = createRequire(import.meta.url)('../app/voice/pipeline.js');
  const quiet = fakeWorker(() => {});
  await assert.rejects(request(quiet, { type: 'translate', id: 'q' }, 'result', 30), /took too long/);
  const ls = new Map(), crashing = { addEventListener: (t, f) => ls.set(t, f), removeEventListener: (t) => ls.delete(t), postMessage: () => setTimeout(() => ls.get('error')({ preventDefault() {} }), 5) };
  await assert.rejects(request(crashing, { type: 'translate', id: 'c' }, 'result', 1000), /stopped working/);
  assert.equal(ls.size, 0, 'listeners removed');
  const ok = fakeWorker((m, emit) => emit({ type: 'result', id: m.id, text: 'hi' }));
  assert.equal((await request(ok, { type: 'translate', id: 'o' }, 'result', 1000)).text, 'hi');
});

test('punctuated Chinese speech is cut into sentences; very short ones stay with their neighbour', async () => {
  assert.deepEqual(sentences('这件衣服多少钱？太贵了，能便宜点吗？'), ['这件衣服多少钱？', '太贵了，能便宜点吗？']);
  assert.deepEqual(sentences('你好。我叫王明。'), ['你好。我叫王明。']);
  assert.deepEqual(sentences('我们下个周末去长城玩。好吗？'), ['我们下个周末去长城玩。好吗？']);
  assert.deepEqual(sentences('昨天是 Monday，明天是星期三。'), ['昨天是 Monday，明天是星期三。']);
  // The interpreter uses the punctuated words (ptext) and translates each sentence as its own line.
  const asr = fakeWorker(() => {}), sent = [];
  const mt = fakeWorker((m, emit) => setTimeout(() => { if (m.type === 'init') emit({ type: 'ready', dir: m.dir }); else { sent.push(m.text); emit({ type: 'result', id: m.id, text: 'T', ms: 1 }); } }, 2));
  const ip = new Interpreter({ asr, mt });
  ip.live = true;
  ip._asrEvent({ type: 'final', text: '这件衣服多少钱太贵了能便宜点吗', ptext: '这件衣服多少钱？太贵了，能便宜点吗？' });
  await ip.queue;
  assert.deepEqual(sent, ['这件衣服多少钱？', '太贵了，能便宜点吗？']);
  assert.equal(ip.lines.length, 2);
});

test('a short punctuated piece is joined to the next one without its full stop', async () => {
  const sent = [], mt = fakeWorker((m, emit) => setTimeout(() => { if (m.type === 'init') emit({ type: 'ready', dir: m.dir }); else { sent.push(m.text); emit({ type: 'result', id: m.id, text: 'T', ms: 1 }); } }, 2));
  const ip = new Interpreter({ asr: fakeWorker(() => {}), mt });
  ip.live = true;
  ip._asrEvent({ type: 'final', text: '近年来', ptext: '近年来。' });
  ip._asrEvent({ type: 'final', text: '中国发生了很大的变化', ptext: '中国发生了很大的变化。' });
  await ip.queue;
  assert.deepEqual(sent, ['近年来中国发生了很大的变化。']);
});

test('English from the English speech pack keeps its capitals and punctuation', () => {
  assert.equal(tidy('Hello, nice to meet you. My name is David and I come from Nepal.', 'en'), 'Hello, nice to meet you. My name is David and I come from Nepal.');
  assert.equal(tidy('Could you speak a little more slowly?', 'en'), 'Could you speak a little more slowly?');
  assert.equal(tidy('i think so', 'en'), 'I think so.');
});

test('Auto asks for the English speech model only on phones with enough memory', () => {
  const asr = fakeWorker(() => {});
  assert.equal(new Interpreter({ asr, mt: asr, mode: 'auto', lazy: false }).asrMode(), 'auto');
  assert.equal(new Interpreter({ asr, mt: asr, mode: 'auto', lazy: true }).asrMode(), 'zh-en');
  assert.equal(new Interpreter({ asr, mt: asr, mode: 'en-zh', lazy: true }).asrMode(), 'en-zh');
  // The accurate Chinese model (SenseVoice) is asked for only where there is memory for it.
  assert.deepEqual(new Interpreter({ asr, mt: asr, mode: 'auto', lazy: false, accurate: true }).modeMsg(), { type: 'mode', mode: 'auto', accurate: true });
  assert.deepEqual(new Interpreter({ asr, mt: asr, mode: 'auto', lazy: true, accurate: false }).modeMsg(), { type: 'mode', mode: 'zh-en', accurate: false });
});

// Review H4: a translator that crashes or hangs is replaced by a fresh one, and no line stays on "Translating…".
function crashyWorker(state, behave) {
  const ls = { message: new Set(), error: new Set() };
  const w = {
    dead: false, addEventListener: (t, f) => ls[t].add(f), removeEventListener: (t, f) => ls[t].delete(f),
    terminate() { w.dead = true; state.terminated++; },
    postMessage(m) {
      if (w.dead) return;
      const emit = (d) => ls.message.forEach(f => f({ data: d })), crash = () => ls.error.forEach(f => f({ preventDefault() {} }));
      setTimeout(() => behave(m, emit, crash, w), 3);
    }
  };
  state.made++;
  return w;
}

test('a translator that crashes is restarted and the line is translated by the new one', async () => {
  const st = { made: 0, terminated: 0 }, inits = [], events = [];
  const mk = () => crashyWorker(st, (m, emit, crash, w) => {
    if (m.type === 'init') { inits.push(st.made + ':' + m.dir); return emit({ type: 'ready', dir: m.dir }); }
    if (st.made === 1 && m.text === '二。') return crash(); // the first worker crashes on the second line
    emit({ type: 'result', id: m.id, text: `w${st.made}:${m.text}`, ms: 1 });
  });
  const ip = new Interpreter({ asr: fakeWorker(() => {}), mt: mk(), makeMt: mk, on: (e) => events.push(e) });
  ip.heard('一'); ip.heard('二'); ip.heard('三');
  await ip.queue;
  assert.deepEqual(ip.lines.map(l => l.state), ['done', 'done', 'done']);
  assert.deepEqual(ip.lines.map(l => l.out), ['w1:一。', 'w2:二。', 'w2:三。']);
  assert.equal(st.terminated, 1, 'the crashed worker was stopped');
  assert.deepEqual(inits, ['1:zh-en', '2:zh-en'], 'the model was loaded again in the new worker');
  assert.ok(events.some(e => e.type === 'mt-restart' && e.mt === ip.mt), 'the page is told about the new worker');
});

test('a translator that hangs is restarted after the time limit', async () => {
  const st = { made: 0, terminated: 0 };
  const mk = () => crashyWorker(st, (m, emit) => {
    if (m.type === 'init') return emit({ type: 'ready', dir: m.dir });
    if (st.made === 1) return; // the first worker never answers
    emit({ type: 'result', id: m.id, text: 'ok', ms: 1 });
  });
  const ip = new Interpreter({ asr: fakeWorker(() => {}), mt: mk(), makeMt: mk, translateMs: 60 });
  ip.heard('一'); ip.heard('二');
  await ip.queue;
  assert.deepEqual(ip.lines.map(l => [l.state, l.out]), [['done', 'ok'], ['done', 'ok']]);
  assert.equal(st.made, 2);
});

test('a translator that keeps crashing ends in "failed" lines, never stuck, and restarts are limited', async () => {
  const st = { made: 0, terminated: 0 };
  const mk = () => crashyWorker(st, (m, emit, crash) => m.type === 'init' ? emit({ type: 'ready', dir: m.dir }) : crash());
  const ip = new Interpreter({ asr: fakeWorker(() => {}), mt: mk(), makeMt: mk });
  for (const t of ['一', '二', '三', '四', '五']) ip.heard(t);
  await ip.queue;
  assert.ok(ip.lines.every(l => l.state === 'failed'), 'every line ends as failed');
  assert.ok(st.made <= 4, 'at most 3 restarts in a row: ' + st.made);
  // A plain error message from a working translator (not a crash) does not restart it.
  const st2 = { made: 0, terminated: 0 };
  const mk2 = () => crashyWorker(st2, (m, emit) => m.type === 'init' ? emit({ type: 'ready', dir: m.dir }) : emit({ type: 'error', id: m.id, message: 'bad input' }));
  const ip2 = new Interpreter({ asr: fakeWorker(() => {}), mt: mk2(), makeMt: mk2 });
  ip2.heard('一'); await ip2.queue;
  assert.equal(ip2.lines[0].state, 'failed'); assert.equal(st2.made, 1);
});

test('while a voice reply plays the microphone is muted: silence goes to speech recognition, then sound again', async () => {
  // Stand-ins for the browser's microphone and audio graph, so the real start() wiring is used.
  const sent = [], asr = fakeWorker((m, emit) => { if (m.type === 'init') setTimeout(() => emit({ type: 'ready' }), 1); else if (m.type === 'audio') sent.push(m.samples); });
  const mt = fakeWorker((m, emit) => setTimeout(() => emit({ type: 'ready', dir: m.dir }), 1));
  let node = null;
  const track = { stop() {} };
  const g = globalThis, saved = { navigator: g.navigator, AudioContext: g.AudioContext, document: g.document };
  Object.defineProperty(g, 'navigator', { value: { mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) } }, configurable: true });
  g.AudioContext = class { constructor() { this.sampleRate = 16000; this.destination = {}; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return node = { connect() {}, disconnect() {} }; } close() {} };
  g.document = { addEventListener() {}, removeEventListener() {}, visibilityState: 'hidden' };
  try {
    const events = [], ip = new Interpreter({ asr, mt, mode: 'en-zh', on: e => events.push(e) });
    await ip.start();
    const buf = (v) => ({ inputBuffer: { getChannelData: () => Float32Array.from({ length: 4 }, () => v) } });
    node.onaudioprocess(buf(0.5));
    ip.mute(true);
    node.onaudioprocess(buf(0.5));
    ip.mute(false);
    node.onaudioprocess(buf(0.5));
    assert.deepEqual(sent.map(a => Array.from(a)), [[0.5, 0.5, 0.5, 0.5], [0, 0, 0, 0], [0.5, 0.5, 0.5, 0.5]]);
    assert.deepEqual(events.filter(e => e.type === 'muted').map(e => e.on), [true, false]);
    ip._stop(); ip.live = false;
  } finally {
    Object.defineProperty(g, 'navigator', { value: saved.navigator, configurable: true });
    g.AudioContext = saved.AudioContext; g.document = saved.document;
  }
});
