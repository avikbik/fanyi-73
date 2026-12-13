// Practice Writing pad under the flashcard buttons in Cards → All cards.
// Finger (Android phone), stylus (tablet), mouse (desktop); pen, eraser, size, undo, redo, clear;
// blank pad on Previous / Next / Shuffle / slider; writing kept when the card is turned and on rotation; offline.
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

const strokes = page => page.evaluate(() => WP.pad.strokes);
const inked = page => page.evaluate(() => {           // how many canvas pixels have ink
  const c = document.querySelector('.wpcanvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n;
});

// Draws one stroke with real input: touch (CDP), pen (CDP pointer type pen) or mouse
async function draw(page, ctx, kind, pts) {
  await page.locator('.wpcanvas').scrollIntoViewIfNeeded();
  const box = await page.locator('.wpcanvas').boundingBox();
  const at = ([x, y]) => ({ x: box.x + box.width * x, y: box.y + box.height * y });
  if (kind === 'mouse') {
    await page.mouse.move(at(pts[0]).x, at(pts[0]).y); await page.mouse.down();
    for (const p of pts.slice(1)) await page.mouse.move(at(p).x, at(p).y, { steps: 4 });
    await page.mouse.up(); return;
  }
  const cdp = await ctx.newCDPSession(page);
  if (kind === 'touch') {
    const t = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ ...at(p), radiusX: 4, radiusY: 4 }] : [] });
    await t('touchStart', pts[0]);
    for (const p of pts.slice(1)) await t('touchMove', p);
    await t('touchEnd'); return;
  }
  // stylus
  const m = (type, p, buttons) => cdp.send('Input.dispatchMouseEvent', { type, ...at(p), button: 'left', buttons, clickCount: 1, pointerType: 'pen', force: 0.5 });
  await m('mousePressed', pts[0], 1);
  for (const p of pts.slice(1)) await m('mouseMoved', p, 1);
  await m('mouseReleased', pts[pts.length - 1], 0);
}
const H = [[0.1, 0.3], [0.2, 0.32], [0.3, 0.3], [0.4, 0.31]];        // a horizontal stroke 一
const V = [[0.25, 0.1], [0.26, 0.4], [0.25, 0.7], [0.26, 0.9]];      // a vertical stroke 丨

for (const [label, opts, kind] of [
  ['Android phone, finger', devices['Pixel 7'], 'touch'],
  ['tablet, stylus', devices['Galaxy Tab S4'], 'pen'],
  ['desktop, mouse', { viewport: { width: 1280, height: 900 } }, 'mouse']]) {
  test(`Practice Writing pad works on ${label}`, async () => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
    await page.click('[data-a="auth-up"]').catch(() => {});
    await page.fill('#auName', 'Writer'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
    await page.click('#authForm button[type=submit]');
    await page.waitForFunction(() => !document.body.classList.contains('authing'));
    await page.click('#tab-cards');
    await page.selectOption('#decks select', 'gnp');

    // Placed right after the Previous / Shuffle / Next row, with the heading and all 6 tools
    await page.waitForSelector('.wpcanvas');
    assert.equal(await page.evaluate(() => document.querySelector('#wpSlot').previousElementSibling.previousElementSibling.className), 'ctrl');
    assert.equal(await page.textContent('.wphead'), 'Practice Writing (汉字练习)');
    assert.deepEqual(await page.$$eval('.wptools button', b => b.map(x => x.dataset.w)), ['pen', 'eraser', 'size', 'undo', 'redo', 'clear']);
    for (const b of await page.$$eval('.wptools button', b => b.map(x => { const r = x.getBoundingClientRect(); return [r.width, r.height]; })))
      assert.ok(b[0] >= 44 && b[1] >= 44, 'touch target ' + b);
    const ctrl = await page.$$eval('.ctrl button', b => b.map(x => x.textContent));
    assert.deepEqual(ctrl, ['‹ Previous', 'Shuffle', 'Next ›']);
    // Sharp on high-DPI screens
    const dims = await page.evaluate(() => { const c = document.querySelector('.wpcanvas'); return [c.width, c.clientWidth, devicePixelRatio]; });
    assert.equal(dims[0], Math.round(dims[1] * dims[2]));

    // Write two strokes; the page must not scroll while writing
    await page.locator('.wpcanvas').scrollIntoViewIfNeeded();
    const y0 = await page.evaluate(() => scrollY);
    await draw(page, ctx, kind, H);
    await draw(page, ctx, kind, V);
    assert.equal(await strokes(page), 2, 'two strokes, no duplicates');
    assert.equal(await page.evaluate(() => scrollY), y0, 'page did not scroll while writing');
    assert.ok(await inked(page) > 200, 'ink on the pad');

    // Undo, redo
    await page.click('[data-w="undo"]'); assert.equal(await strokes(page), 1);
    await page.click('[data-w="redo"]'); assert.equal(await strokes(page), 2);
    // Eraser removes only the stroke it touches
    await page.click('[data-w="eraser"]');
    await draw(page, ctx, kind, [[0.34, 0.25], [0.34, 0.35]]);
    assert.equal(await strokes(page), 1, 'eraser removed the 一 stroke');
    await page.click('[data-w="undo"]'); assert.equal(await strokes(page), 2, 'erasing can be undone');
    // Pen size: thicker stroke uses more ink
    await page.click('[data-w="pen"]');
    await page.click('[data-w="clear"]'); assert.equal(await strokes(page), 0);
    await draw(page, ctx, kind, H); const thin = await inked(page);
    await page.click('[data-w="undo"]');
    await page.click('[data-w="size"]'); await page.click('[data-w="size"]');
    assert.equal(await page.getAttribute('[data-w="size"]', 'aria-label'), 'Pen size: Extra thick');
    await draw(page, ctx, kind, H); assert.ok(await inked(page) > thin * 1.5, 'thicker pen');

    // Turning the card keeps the writing
    await page.click('.flipzone');
    await page.waitForSelector('[data-a="good"]');
    assert.equal(await strokes(page), 1, 'kept after Show answer');
    // Rotation / resize keeps the writing
    const vp = page.viewportSize();
    await page.setViewportSize({ width: vp.height > 700 ? 700 : vp.height, height: vp.width });
    await page.waitForTimeout(200);
    assert.equal(await strokes(page), 1, 'kept after rotation');
    assert.ok(await inked(page) > 100, 'redrawn after rotation');
    await page.setViewportSize(vp); await page.waitForTimeout(200);

    // Next / Previous / Shuffle / slider each give a blank pad with no history
    for (const act of ['next', 'prev', 'shuffle']) {
      await draw(page, ctx, kind, V);
      assert.ok(await strokes(page) >= 1);
      await page.click(`.ctrl [data-a="${act}"]`);
      await page.waitForFunction(() => WP.pad.strokes === 0);
      assert.deepEqual(await page.evaluate(() => WP.pad.history), { undo: 0, redo: 0 }, act + ' resets history');
      assert.equal(await inked(page), 0, act + ' leaves a blank pad');
    }
    await draw(page, ctx, kind, V);
    await page.evaluate(() => { const s = document.getElementById('scrubIn'); s.value = 5; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForFunction(() => WP.pad.strokes === 0);
    // Got it moves on and also clears
    await draw(page, ctx, kind, V);
    await page.click('.flipzone'); await page.click('[data-a="good"]');
    await page.waitForFunction(() => WP.pad.strokes === 0);

    // Not in Still learning, not in Audio
    await page.click('[data-f="learning"]');
    assert.equal(await page.$('.wpcanvas'), null, 'no pad in Still learning');
    await page.click('[data-f="all"]');
    assert.ok(await page.$('.wpcanvas'));

    // Offline: reload without a network, the pad still loads and writes
    await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller);
    await ctx.setOffline(true);
    await page.reload(); await page.waitForFunction(() => typeof ready !== 'undefined' && ready); await page.click('#tab-cards'); // the app opens on Progress
    await page.waitForSelector('.wpcanvas');
    await draw(page, ctx, kind, H);
    assert.equal(await strokes(page), 1, 'writes offline');
    await ctx.setOffline(false);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}
