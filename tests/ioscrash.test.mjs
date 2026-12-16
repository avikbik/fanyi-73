// Interpreter on iPhone: iPhones load one translation direction at a time, and when the phone restarts the page while
// the interpreter is busy (Safari does that when a page uses too much memory), the app goes back to the Interpreter
// and says what happened instead of silently opening on Progress.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';

const require = createRequire(import.meta.url);
const P = require('../app/voice/pipeline.js');

test('iPhones and iPads count as low memory: the second translation direction waits until it is needed', () => {
  const nav = (o) => Object.defineProperty(globalThis, 'navigator', { value: o, configurable: true });
  const old = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    nav({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1', platform: 'iPhone', maxTouchPoints: 5 });
    assert.equal(P.isIOS(), true); assert.equal(P.lowMemory(), true);
    assert.equal(new P.Interpreter({ asr: {}, mt: {} }).lazy, true);
    nav({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 });
    assert.equal(P.isIOS(), true, 'iPad says it is a Mac but has touch');
    nav({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 });
    assert.equal(P.isIOS(), false); assert.equal(P.lowMemory(), false, 'a Mac without deviceMemory: normal');
    nav({ userAgent: 'Mozilla/5.0 (Linux; Android 12)', platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: 4 });
    assert.equal(P.lowMemory(), true, 'Android with 4 GB');
    nav({ userAgent: 'Mozilla/5.0 (Linux; Android 14)', platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: 8 });
    assert.equal(P.lowMemory(), false);
    // The accurate Chinese model: Android and computers reporting 4 GB or more, never iPhones.
    assert.equal(P.accurateOK(), true);
    assert.equal(new P.Interpreter({ asr: {}, mt: {} }).accurate, true);
    nav({ userAgent: 'Mozilla/5.0 (Linux; Android 10; K)', platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: 4 });
    assert.equal(P.accurateOK(), true, 'Android reporting 4 GB (Bikash\'s phone) uses it');
    assert.equal(new P.Interpreter({ asr: {}, mt: {} }).lazy, true, 'but still loads one translation direction at a time');
    nav({ userAgent: 'Mozilla/5.0 (Linux; Android 10; K)', platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: 2 });
    assert.equal(P.accurateOK(), false);
    nav({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 });
    assert.equal(P.accurateOK(), false);
  } finally { if (old) Object.defineProperty(globalThis, 'navigator', old); }
});

const SITE = resolve('_site');
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

test('After a restart while the interpreter was busy, the app reopens on the Interpreter and explains', async () => {
  const ctx = await browser.newContext(devices['iPhone 13']);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Ios'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  assert.equal(await page.getAttribute('#tab-prog', 'aria-selected'), 'true');
  // A normal reload: pagehide clears any breadcrumb, so the app opens on Progress as always
  await page.evaluate(() => localStorage.setItem('fanyi-crash-at', JSON.stringify({ t: 'Listening', at: Date.now() })));
  await page.reload(); await page.waitForSelector('#tab-prog[aria-selected="true"]');
  assert.equal(await page.$('#crashNote'), null);
  // A crash leaves the breadcrumb behind (no pagehide): simulate it by putting it back before the app starts
  await page.evaluate(() => sessionStorage.setItem('crashOnce', '1'));
  await ctx.addInitScript(() => { if (sessionStorage.getItem('crashOnce')) { sessionStorage.removeItem('crashOnce'); localStorage.setItem('fanyi-crash-at', JSON.stringify({ t: 'Loading translation Chinese → English…', at: Date.now() - 5000 })); } });
  await page.reload(); await page.waitForSelector('#crashNote');
  assert.equal(await page.getAttribute('#tab-int', 'aria-selected'), 'true');
  assert.match(await page.textContent('#crashNote'), /restarted while loading translation chinese → english\. The iPhone most likely ran out of memory/);
  await page.click('[data-a="crash-ok"]');
  assert.equal(await page.$('#crashNote'), null);
  // An old breadcrumb (more than 10 minutes) is ignored
  await page.evaluate(() => sessionStorage.setItem('crashOld', '1'));
  await ctx.addInitScript(() => { if (sessionStorage.getItem('crashOld')) { sessionStorage.removeItem('crashOld'); localStorage.setItem('fanyi-crash-at', JSON.stringify({ t: 'Listening', at: Date.now() - 11 * 60e3 })); } });
  await page.reload(); await page.waitForSelector('#tab-prog[aria-selected="true"]');
  assert.equal(await page.$('#crashNote'), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('fanyi-crash-at')), null);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('An Android phone that restarts while listening stops using the accurate Chinese model', async () => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Andr'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  assert.equal(await page.evaluate(() => lowMem()), false);
  await page.evaluate(() => sessionStorage.setItem('crashOnce', '1'));
  await ctx.addInitScript(() => { if (sessionStorage.getItem('crashOnce')) { sessionStorage.removeItem('crashOnce'); localStorage.setItem('fanyi-crash-at', JSON.stringify({ t: 'Listening', at: Date.now() - 5000 })); } });
  await page.reload(); await page.waitForSelector('#crashNote');
  assert.match(await page.textContent('#crashNote'), /accurate Chinese model is now switched off on this phone/);
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('fanyi-sv-off'), lowMem()]), ['1', true]);
  await ctx.close();
});
