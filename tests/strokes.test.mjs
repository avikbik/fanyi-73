// Stroke order on the Practice Writing pad (Cards → All cards): Free | Watch | Trace | Write.
// Stroke pack download and offline use, stroke-by-stroke drawing with numbers, a scripted wrong stroke,
// writing from memory with the missed stroke in red, English-mode cards don't give the answer away, Free pad unchanged.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';
import { strokeChars } from '../tools/build-strokes.mjs';

const SITE = resolve('_site');
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

test('the Stroke pack covers the books and the 3,500 common characters, with its licence', () => {
  const m = JSON.parse(readFileSync(join(SITE, 'models/manifest.json'), 'utf8'));
  const p = m.packs.find(x => x.id === 'strokes');
  assert.ok(p, 'strokes pack in manifest');
  assert.equal(p.license, 'Arphic Public License');
  const gz = readFileSync(join(SITE, 'models/strokes', p.files[0].name));
  assert.equal(gz.length, p.bytes);
  assert.ok(p.bytes > 2e6 && p.bytes < 10e6, 'about 4 MB: ' + p.bytes);
  const d = JSON.parse(gunzipSync(gz).toString('utf8'));
  const common = readFileSync('tools/common-3500.txt', 'utf8');
  assert.equal([...common].length, 3500);
  for (const ch of '你好谢学汉语中国的了是我们') assert.ok(d[ch] && d[ch].strokes.length === d[ch].medians.length, ch);
  assert.equal(d['你'].strokes.length, 7);
  // Every character on a card in the app's books is in the pack (those Make Me a Hanzi has)
  const html = readFileSync('app/index.html', 'utf8');
  const want = strokeChars(html), have = want.filter(c => d[c]);
  assert.ok(have.length / want.length > 0.99, `${have.length} of ${want.length}`);
  assert.ok(existsSync(join(SITE, 'models/strokes/ARPHICPL.TXT')));
  assert.ok(existsSync(join(SITE, 'vendor/hanzi-writer.min.js')));
  assert.match(readFileSync(join(SITE, 'sw.js'), 'utf8'), /["']strokes\.js["'].*["']vendor\/hanzi-writer\.min\.js["']/s);
});

// Draws one stroke with the mouse, through points given in the character's own 1024 box (as in the stroke data).
async function drawChar(page, pts) {
  const box = await page.locator('.wphw').boundingBox();
  const pad = Math.round(box.width * 0.06), s = (box.width - 2 * pad) / 1024;
  const at = ([x, y]) => [box.x + pad + x * s, box.y + pad + (900 - y) * s];
  const [x0, y0] = at(pts[0]);
  await page.mouse.move(x0, y0); await page.mouse.down();
  for (const p of pts.slice(1)) { const [x, y] = at(p); await page.mouse.move(x, y, { steps: 3 }); }
  await page.mouse.up();
  await page.waitForTimeout(120);
}
const say = page => page.textContent('.wpsay');
const medians = (page, ch) => page.evaluate(async c => (await StrokePad.loadData())[c].medians, ch);

test('Watch, Trace and Write on the writing pad, then offline', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Strokes'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  await page.click('#tab-cards');
  await page.selectOption('#decks select', 'starter');
  await page.waitForSelector('.wpcanvas');

  // Four choices, Free first: the plain pad is as before
  assert.deepEqual(await page.$$eval('.wpmodes button', b => b.map(x => x.textContent)), ['Free', 'Watch', 'Trace', 'Write']);
  assert.equal(await page.getAttribute('.wpmodes [data-sm="free"]', 'aria-pressed'), 'true');
  assert.ok(await page.isVisible('.wptools') && await page.isVisible('.wpcanvas'));
  assert.ok(!(await page.isVisible('.wpstage')));

  // The first starter card is 你好: two characters to choose from
  const zh = await page.evaluate(() => document.querySelector('#wpSlot').dataset.zh);
  assert.equal(zh, '你好');

  // Watch without the pack: asks for it, then downloads it right there
  await page.click('.wpmodes [data-sm="watch"]');
  assert.ok(!(await page.isVisible('.wptools')) && !(await page.isVisible('.wpcanvas')), 'free pad hidden');
  await page.waitForSelector('[data-sa="get"]', { timeout: 30000 });
  assert.match(await say(page), /Stroke pack/);
  assert.match(await page.textContent('[data-sa="get"]'), /Download the Stroke pack \(4\.\d MB\)/);
  assert.deepEqual(await page.$$eval('.wppick button', b => b.map(x => x.textContent)), ['你', '好']);
  await page.click('[data-sa="get"]');
  await page.waitForFunction(() => /Stroke \d+ of 7/.test(document.querySelector('.wpsay').textContent), null, { timeout: 60000 });
  assert.equal(await page.evaluate(() => VP.list.find(p => p.id === 'strokes').current), true);
  // Interpreter readiness doesn't depend on the Stroke pack
  assert.ok(await page.evaluate(() => !voicePacks().some(p => p.id === 'strokes')));
  await page.waitForFunction(() => /7 strokes/.test(document.querySelector('.wpsay').textContent), null, { timeout: 30000 });
  assert.equal(await page.$$eval('.wpnums g', g => g.length), 7, 'a number for each stroke');
  assert.deepEqual(await page.$$eval('.wpbtns button', b => b.map(x => x.textContent)), ['Replay', 'Slow']);
  // Second character
  await page.click('.wppick [data-sc="1"]');
  await page.waitForFunction(() => /6 strokes/.test(document.querySelector('.wpsay').textContent), null, { timeout: 30000 });
  assert.equal(await page.$$eval('.wpnums g', g => g.length), 6);

  // Trace 好: a wrong stroke is refused, then the right strokes complete it
  await page.click('.wpmodes [data-sm="trace"]');
  await page.waitForFunction(() => /Trace 好/.test(document.querySelector('.wpsay').textContent));
  const m = await medians(page, '好');
  await drawChar(page, [[900, 100], [600, 400], [200, 800]]);   // nothing like the first stroke
  assert.match(await say(page), /Not quite: stroke 1 of 6/);
  for (const s of m) await drawChar(page, s);
  await page.waitForFunction(() => /Traced with 1 mistake/.test(document.querySelector('.wpsay').textContent), null, { timeout: 10000 });

  // Write 你 from memory: one stroke missed first, then shown in red at the end
  await page.click('.wppick [data-sc="0"]');
  await page.click('.wpmodes [data-sm="write"]');
  await page.waitForFunction(() => /Write 你 from memory: 7 strokes/.test(document.querySelector('.wpsay').textContent));
  const n = await medians(page, '你');
  await drawChar(page, n[0]);
  await drawChar(page, [[100, 100], [900, 750]]);             // wrong second stroke
  assert.match(await say(page), /stroke 2 of 7/);
  for (const s of n.slice(1)) await drawChar(page, s);
  await page.waitForFunction(() => /Written with 1 mistake/.test(document.querySelector('.wpsay').textContent), null, { timeout: 10000 });
  await page.waitForSelector('.wpres .wpstill');
  assert.equal(await page.$$eval('.wpres path', p => p.filter(x => x.getAttribute('fill') === '#c0392b').length), 1, 'the missed stroke in red');
  // Practice never changes the card's progress
  assert.deepEqual(await page.evaluate(() => [S.boxes['0'] || 0, !!S.srs['0']]), [0, false]);

  // A new card starts again at its first character; the chosen mode is remembered
  await page.click('[data-a="next"]');
  await page.waitForFunction(() => document.querySelector('#wpSlot').dataset.zh !== '你好');
  assert.equal(await page.evaluate(() => S.ui.wmode), 'write');
  assert.equal(await page.getAttribute('.wpmodes [data-sm="write"]', 'aria-pressed'), 'true');
  const next = await page.evaluate(() => document.querySelector('#wpSlot').dataset.zh);
  assert.deepEqual(await page.evaluate(() => WP.so.chars), [...new Set([...next].filter(c => /\p{Script=Han}/u.test(c)))]);

  // English → Chinese cards: the picker doesn't show the characters, Watch waits until the card is flipped
  await page.evaluate(() => { S.ui.dir = 'en'; save(); render(); });
  if (await page.isEnabled('[data-a="prev"]')) await page.click('[data-a="prev"]');
  await page.waitForFunction(() => document.querySelector('#wpSlot')?.dataset.zh === '你好');
  assert.deepEqual(await page.$$eval('.wppick button', b => b.map(x => x.textContent)), ['1', '2']);
  await page.click('.wpmodes [data-sm="watch"]');
  assert.match(await say(page), /Watch and Trace show the answer/);
  await page.click('[data-a="flip"] >> nth=0');
  await page.waitForFunction(() => /Stroke \d+ of 7/.test(document.querySelector('.wpsay').textContent), null, { timeout: 10000 });
  assert.deepEqual(await page.$$eval('.wppick button', b => b.map(x => x.textContent)), ['你', '好']);
  await page.evaluate(() => { S.ui.dir = 'zh'; save(); render(); });

  // Free: the plain pad is back and still draws
  await page.click('.wpmodes [data-sm="free"]');
  assert.ok(await page.isVisible('.wptools') && await page.isVisible('.wpcanvas'));
  const c = await page.locator('.wpcanvas').boundingBox();
  await page.mouse.move(c.x + 40, c.y + 40); await page.mouse.down(); await page.mouse.move(c.x + 140, c.y + 60, { steps: 5 }); await page.mouse.up();
  assert.equal(await page.evaluate(() => WP.pad.strokes), 1);

  // Offline: Watch still works after reopening the app with no internet
  await page.evaluate(() => navigator.serviceWorker.ready);
  // (waitForFunction doesn't wait for async checks, so poll the cache from here)
  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(async () => { for (const n of await caches.keys()) if (await (await caches.open(n)).match('vendor/hanzi-writer.min.js')) return true; return false; })) break;
    await page.waitForTimeout(500);
  }
  await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('#view');
  await page.click('#tab-cards');
  await page.click('.wpmodes [data-sm="watch"]');
  await page.waitForFunction(() => /Stroke \d+ of \d+/.test(document.querySelector('.wpsay').textContent), null, { timeout: 30000 });
  assert.deepEqual(errors, []);
  await ctx.close();
});
