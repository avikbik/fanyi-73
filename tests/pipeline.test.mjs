// Unit tests for the live interpreter pipeline (app/voice/pipeline.js): language check, text clean-up, and
// that sentences are translated one at a time, in order, with fake workers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { language, tidy, direction, short, join, Interpreter } = createRequire(import.meta.url)('../app/voice/pipeline.js');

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
