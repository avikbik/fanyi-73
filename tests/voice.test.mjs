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
  assert.deepEqual(m.packs.map(p => p.id), ['engine', 'asr-zh-en', 'mt-zh-en', 'mt-en-zh']);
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
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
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
  await page.waitForSelector('[data-a="vp-all"]', { timeout: 30000 });
  await page.click('[data-a="vp-all"]');
  await page.waitForFunction(() => VP.list.length === 4 && VP.list.every(x => x.current) && !VP.busy, null, { timeout: 600000 });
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
  assert.deepEqual(errors, []);
  await ctx.close();
});
