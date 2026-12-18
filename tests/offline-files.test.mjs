// Offline files: the dictionary is saved up front, PDF and Word readers ship with the app, and voice pack downloads
// continue after a stop, check free space first, and only replace a pack once every file is in.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';

const SITE = resolve('_site');
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

// waitForFunction doesn't wait for promises, so async checks are polled here.
async function until(page, fn, ms = 60000) {
  for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200)) if (await page.evaluate(fn)) return;
  throw new Error('timed out: ' + fn);
}
async function start(name) {
  const ctx = await browser.newContext(devices['Pixel 7']);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.fill('#auName', name); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  return { ctx, page, errors };
}

test('the dictionary is saved soon after opening online, so Words works when first opened offline', async () => {
  const { ctx, page, errors } = await start('Dict');
  await until(page, async () => !!(await dictGet()), 30000);
  await ctx.setOffline(true);
  await page.click('#tab-ana');
  await page.fill('#anaText', '我想喝茶');
  await page.click('[data-a="ana-go"]');
  await page.waitForFunction(() => CED.state === 'ready', null, { timeout: 30000 });
  assert.match(await page.textContent('#view'), /entries, saved for offline use/);
  await page.click('.tok >> text=茶').catch(() => {});
  assert.ok(await page.evaluate(() => /tea/.test(JSON.stringify(ANA.res))), 'meanings found offline');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('PDF and Word readers load from the app itself, with no internet', async () => {
  const { ctx, page } = await start('Reader');
  await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('#tab-cards');
  const r = await page.evaluate(async () => {
    const lib = await pdfLib(); await loadScript(['vendor/mammoth.browser.min.js']);
    // A one-page PDF made on the spot, read back with the app's own reader
    const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 50 Td (hello offline) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
    const text = await readPdf(new TextEncoder().encode(pdf).buffer);
    return { pdf: typeof lib.getDocument === 'function' && /^6\./.test(lib.version), mammoth: !!window.mammoth, text };
  });
  assert.ok(r.pdf && r.mammoth);
  assert.match(r.text, /hello offline/);
  await ctx.close();
});

test('voice pack download: checks free space, continues after Stop, and swaps the pack in only when complete', async () => {
  const { ctx, page, errors } = await start('Packs');
  await page.click('#tab-lib');
  await page.waitForSelector('[data-a="vp-all"]', { timeout: 30000 });
  // Too little space: a clear message, nothing downloaded
  await page.evaluate(() => { VoicePacks.storage = async () => ({ used: 0, quota: 10 * 1048576 }); });
  await page.click('[data-a="vp-get"][data-p="engine"]');
  await page.waitForFunction(() => /Not enough free space/.test(document.body.textContent));
  await page.evaluate(() => { delete VoicePacks.storage; VoicePacks.storage = async () => { try { const e = await navigator.storage.estimate(); return { used: e.usage || 0, quota: e.quota || 0 }; } catch (e) { return null; } }; });
  // Stop after the first file of the engine pack is in (the second one is held back so Stop lands during it)
  const { ctx: c } = { ctx };
  await c.route('**/models/engine/ort.wasm.gz', async r => { await new Promise(x => setTimeout(x, 4000)); r.continue().catch(() => {}); });
  await page.click('[data-a="vp-get"][data-p="engine"]');
  await until(page, async () => (await VoiceStore.listKeys('~staging/engine/')).length > 0);
  await page.$eval('[data-a="vp-stop"]', b => b.click());
  await page.waitForFunction(() => /tap Continue/.test(document.body.textContent));
  assert.equal(await page.evaluate(() => VoiceStore.getPack('engine')), undefined, 'not installed while incomplete');
  await page.waitForSelector('[data-a="vp-get"][data-p="engine"]');
  assert.equal((await page.textContent('[data-a="vp-get"][data-p="engine"]')).trim(), 'Continue');
  const before = await page.evaluate(() => VoicePacks.staged('engine'));
  assert.ok(before > 0);
  await c.unroute('**/models/engine/ort.wasm.gz');
  // Continue: only the rest is fetched
  const got = [];
  page.on('request', r => { if (r.url().includes('/models/engine/')) got.push(r.url().split('/').pop()); });
  await page.click('[data-a="vp-get"][data-p="engine"]');
  await until(page, async () => (await VoicePacks.status()).find(p => p.id === 'engine').current);
  assert.deepEqual(got, ['ort.wasm.gz'], 'only the missing file (sent compressed)');
  const left = await page.evaluate(() => VoiceStore.listKeys('~staging/'));
  assert.deepEqual(left, []);
  const files = await page.evaluate(async () => (await VoiceStore.listKeys('engine/')).sort());
  assert.deepEqual(files, ['engine/ort.wasm', 'engine/sherpa-onnx.wasm']);
  assert.deepEqual(errors, []);
  await ctx.close();
});
