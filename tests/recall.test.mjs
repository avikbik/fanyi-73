// "Test me on: English": see the English meaning, recall the Chinese. Its own boxes and review dates, kept apart
// from the usual Chinese → English cards.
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

async function setup(opts) {
  const ctx = await browser.newContext(opts), page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Recall'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  return { ctx, page, errors };
}
const front = page => page.textContent('.flipzone');

for (const [label, opts] of [['desktop Chrome', { viewport: { width: 1280, height: 900 } }], ['Android Chrome (Pixel 7)', devices['Pixel 7']]]) {
  test(`English → Chinese cards on ${label}: English front, own progress and review dates`, async () => {
    const { ctx, page, errors } = await setup(opts);
    await page.click('#tab-cards'); await page.selectOption('#deckSel', 'starter');
    assert.equal(await page.getAttribute('[data-dir="zh"]', 'aria-pressed'), 'true', 'Chinese is the default');
    assert.match(await front(page), /你好/);
    // Chinese way first: one Got it
    await page.click('[data-a="flip"] >> nth=0'); await page.click('[data-a="good"]');

    await page.click('[data-dir="en"]');
    assert.equal(await page.getAttribute('[data-dir="en"]', 'aria-pressed'), 'true');
    let f = await front(page);
    assert.match(f, /^hello/); assert.doesNotMatch(f, /[一-鿿]/, 'no Chinese on the English front');
    assert.equal(await page.$('[data-a="listen"]'), null, 'no Listen button: it would give the answer away');
    await page.click('[data-a="flip"] >> nth=0');
    assert.match(await page.textContent('.panel .mid.hz'), /你好/, 'the back is the usual card');
    await page.click('[data-a="again"]');
    let st = await page.evaluate(() => ({ b: S.boxes, b2: S.boxes2, s0: Object.keys(S.srs), s2: S.srs2.en['0'] }));
    assert.deepEqual(st.b, { 0: 1 }, 'the Chinese way keeps its own progress');
    assert.deepEqual(st.b2.en, { 0: 0 });
    assert.deepEqual(st.s0, ['0']); assert.equal(st.s2.r, 0);
    // Still learning (English way) still shows 你好, though it is learnt the Chinese way
    await page.click('[data-f="learning"]');
    assert.ok(await page.evaluate(() => viewCards('cards').some(c => c[7] === '0')));

    // Daily review, English way: only its own schedule
    await page.click('[data-f="review"]');
    assert.match(await page.textContent('#rvCount'), /1 card due today · 10 new/);
    await page.click('[data-a="rv-start"]');
    assert.match(await front(page), /^hello/);
    // Switching to Chinese leaves the English session; the Chinese review has its own list
    await page.click('[data-dir="zh"]');
    assert.match(await page.textContent('#rvCount'), /0 cards due today · 10 new/);
    await page.click('[data-dir="en"]');
    assert.match(await page.textContent('#rvLeft'), /11 cards left/, 'the English session is still there');

    // A grammar card: the English name of the point, without the Chinese term in brackets
    await page.click('[data-f="all"]'); await page.selectOption('#deckSel', 'npcr2g');
    f = await page.textContent('.flipzone .enq');
    assert.equal(f, 'Complement of state: how well an action is done'); assert.doesNotMatch(f, /[一-鿿]/);

    // Kept after closing the app, and in backups
    await page.reload(); await page.waitForSelector('#tab-prog[aria-selected=true]'); await page.click('#tab-cards'); // the app opens on Progress
    await page.waitForSelector('.flipzone');
    assert.equal(await page.getAttribute('[data-dir="en"]', 'aria-pressed'), 'true');
    const merged = await page.evaluate(async () => {
      const data = JSON.parse(JSON.stringify(S)); data.srs2.en['1'] = { d: 5, i: 30, e: 250, r: 5, l: 0 }; data.boxes2.en['1'] = 4;
      S.srs2.en = {}; S.boxes2.en = {};
      await restoreBackup(new File([JSON.stringify({ app: 'hanyu-studio', data })], 'b.json'));
      return { s: S.srs2.en['1'], b: S.boxes2.en['1'], zero: S.boxes2.en['0'] };
    });
    assert.deepEqual([merged.s.r, merged.b, merged.zero], [5, 4, 0]);
    // The Audio tab is the same in both ways and has no switch
    await page.click('[data-f="audio"]');
    assert.equal(await page.$('[data-dir]'), null);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}
