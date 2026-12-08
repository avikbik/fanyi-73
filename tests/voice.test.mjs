// Tests for phase 3: voice packs (download, check, keep offline) and the on-device speed test.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';
import { patchSherpa } from '../tools/build-voice.mjs';

const SITE = resolve('_site');

test('sherpa glue is patched to skip Node-only file system code in the browser', () => {
  const src = readFileSync(new URL('../node_modules/sherpa-onnx/sherpa-onnx-wasm-nodejs.js', import.meta.url), 'utf8');
  const out = patchSherpa(src);
  assert.ok(out.includes('if(ENVIRONMENT_IS_NODE){var _wrapNodeError='));
  assert.ok(!out.includes('NODERAWFS is currently only supported'));
  assert.throws(() => patchSherpa('nothing here'), /glue changed/);
});

test('every voice pack file in the manifest is in the built site with the right size', () => {
  const m = JSON.parse(readFileSync(join(SITE, 'models/manifest.json'), 'utf8'));
  assert.deepEqual(m.packs.map(p => p.id), ['engine', 'asr-para', 'mt-zh-en', 'mt-en-zh', 'ocr-v5']);
  for (const p of m.packs) {
    let total = 0;
    for (const f of p.files) {
      const parts = f.parts ? f.parts.map(x => x.name || x) : [f.name];
      const size = parts.reduce((s, n) => s + statSync(join(SITE, 'models', p.id, n)).size, 0);
      assert.equal(size, f.bytes, `${p.id}/${f.name}`);
      for (const n of parts) assert.ok(statSync(join(SITE, 'models', p.id, n)).size < 100e6, `${n} is under GitHub's 100 MB limit`);
      total += f.bytes;
    }
    assert.equal(total, p.bytes, p.id);
  }
});

let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  // The test clip plays as the microphone, so the live interpreter can be tested without a person speaking.
  const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + resolve('app/voice/test-zh-en.wav')];
  browser = await chromium.launch({ args, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
});
after(async () => { await browser?.close(); srv?.close(); });

test('download all packs, run the speed test, then run it again offline', { timeout: 900000 }, async () => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/');
  if (!(await page.$('#auPw2'))) await page.click('[data-a="auth-up"]');
  await page.fill('#auName', 'Voice'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => ready);
  await page.click('#tab-lib');
  // Before the packs are downloaded, the Interpreter tab points to them.
  await page.click('#tab-int');
  await page.waitForSelector('[data-a="go-lib"]', { timeout: 30000 });
  await page.click('[data-a="go-lib"]');
  await page.waitForSelector('[data-a="vp-all"]', { timeout: 30000 });
  await page.click('[data-a="vp-all"]');
  await page.waitForFunction(() => VP.list.length === 5 && VP.list.every(x => x.current) && !VP.busy, null, { timeout: 600000 });
  assert.equal(await page.evaluate(() => VP.err), '');

  const runTest = async () => {
    await page.click('[data-a="vp-test"]');
    await page.waitForFunction(() => !VP.testing && VP.log.length > 1, null, { timeout: 600000 });
    return page.evaluate(() => VP.log.join('\n'));
  };
  let log = await runTest();
  assert.match(log, /Done/, log);
  assert.match(log, /international relations/i, log);
  assert.match(log, /国际关系/, log);

  // Airplane mode: everything must come from the device.
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => ready);
  await page.click('#tab-lib');
  await page.waitForFunction(() => VP.ready, null, { timeout: 30000 });
  log = await runTest();
  assert.match(log, /Done/, log);
  assert.match(log, /国际关系/, log);

  // Camera reading, offline: the sample photo is read on the device, accurately.
  await page.click('[data-a="vp-ocr"]');
  await page.waitForFunction(() => !VP.testing && VP.log.length > 1, null, { timeout: 300000 });
  log = await page.evaluate(() => VP.log.join('\n'));
  console.log(log);
  assert.match(log, /Done/, log);
  assert.match(log, /国务院总理作政府工作报告/, log);
  const wrong = [...log.matchAll(/([\d.]+)% characters wrong/g)].map(x => +x[1]);
  assert.equal(wrong.length, 2, log); assert.ok(wrong.every(x => x < 12), log);

  // Packs are stored once: nothing under models/ is copied into the app's offline cache.
  const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => r.url)))).flat());
  assert.ok(cached.length > 5 && !cached.some(u => u.includes('/models/')), cached.filter(u => u.includes('/models/')).join(' '));

  // Live interpreter, still offline: a typed sentence each way, then the test clip as the microphone.
  // The live interpreter is in its own Interpreter tab (the Speak tab is gone), not in Library.
  assert.equal(await page.$('#tab-prac'), null);
  assert.equal(await page.$('[data-a="live-go"]'), null, 'not in Library');
  await page.click('#tab-int');
  await page.waitForSelector('[data-a="live-go"]');
  await page.fill('#livType', '我想学习国际关系');
  await page.click('[data-a="live-type"]');
  await page.fill('#livType', 'Where is the train station?');
  await page.press('#livType', 'Enter');
  await page.waitForFunction(() => LIV.lines.length === 2 && LIV.lines.every(l => l.state === 'done'), null, { timeout: 120000 });
  const typed = await page.evaluate(() => LIV.lines.map(l => [l.dir, l.out]));
  assert.equal(typed[0][0], 'zh-en'); assert.match(typed[0][1], /international relations/i);
  assert.equal(typed[1][0], 'en-zh'); assert.match(typed[1][1], /火车站|车站/);
  await page.click('[data-a="live-go"]');
  await page.waitForFunction(() => LIV.on, null, { timeout: 60000 });
  await page.waitForFunction(() => LIV.lines.length >= 3 && LIV.lines.every(l => l.state !== 'translating'), null, { timeout: 120000 });
  await page.click('[data-a="live-go"]');
  await page.waitForFunction(() => !LIV.on && !LIV.busy, null, { timeout: 60000 });
  const heard = await page.evaluate(() => LIV.lines.slice(2).map(l => [l.lang, l.src, l.out, l.state]));
  assert.ok(heard.length >= 1, 'something was heard');
  assert.ok(heard.every(l => l[3] === 'done' && l[2]), JSON.stringify(heard));
  console.log('live interpreter heard:', JSON.stringify(heard));
  if (process.env.SHOT) await page.locator('#livePanel').screenshot({ path: process.env.SHOT });
  assert.deepEqual(errors, []);
  await ctx.close();
});
