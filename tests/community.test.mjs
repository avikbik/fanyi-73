// Learners and the hub, in the real app: the question, sharing, the switch to the backup hub,
// "Learners this week", the Owner view, Delete my shared data, and the app with no hub at all.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';
import { startHub } from '../hub/dev-server.mjs';

const SITE = resolve('_site');
const KEY = 'owner-test-key';
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

async function open(opts, hubs, name) {
  const ctx = await browser.newContext(opts);
  if (hubs) await ctx.addInitScript(u => { window.FANYI_HUB_URLS = u; }, hubs.map(h => h.url));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/');
  await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', name); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  return { ctx, page, errors };
}
const answer = async (page, n) => {
  await page.click('#tab-cards');
  for (let i = 0; i < n; i++) { await page.click('[data-a="flip"] >> nth=0'); await page.click('[data-a="good"]'); }
};
const until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };

test('No hub set up: no question, no card, nothing sent, the app works as before', async () => {
  const { ctx, page, errors } = await open(devices['Pixel 7'], null, 'Solo');
  assert.equal(await page.$('.hubask'), null);
  assert.equal(await page.$('#hubLearners'), null);
  await page.click('#tab-lib');
  assert.equal(await page.$('#hubSet'), null);
  assert.deepEqual(errors, []);
  await ctx.close();
});

for (const [label, opts] of [['Android Chrome (Pixel 7)', devices['Pixel 7']], ['desktop Chrome', { viewport: { width: 1280, height: 900 } }]]) {
  test(`Learners and Owner view on ${label}: consent, sync, backup hub, learners card, owner, delete`, async () => {
    const main = await startHub({ key: KEY }), backup = await startHub({ key: KEY });
    try {
      // Anita: shares with learners. Nothing at all is sent before she has answered the question.
      const A = await open(opts, [main, backup], 'Anita');
      await A.page.waitForSelector('.hubask');
      await A.page.waitForTimeout(3500);
      assert.equal(main.store.map.size + backup.store.map.size, 0, 'nothing sent before the question is answered');
      assert.equal(await A.page.isChecked('#hubCls'), false, 'nothing ticked by default');
      assert.equal(await A.page.isChecked('#hubOwn'), false);
      await A.page.check('#hubCls');
      await A.page.click('[data-a="hub-save"]');
      assert.equal(await A.page.$('.hubask'), null);
      assert.ok(await until(() => main.store.map.size === 1), 'her choice is sent straight away');
      await answer(A.page, 3);
      // Sync now (the app waits 2 minutes after answers; here we ask for it directly), then wait past the hub's 20 s guard
      await A.page.evaluate(() => { HUBS.last = 0; });
      await new Promise(r => setTimeout(r, 100));
      for (const r of main.store.map.values()) r.last -= 60e3;
      await A.page.evaluate(() => hubSync(true));
      assert.ok(await until(() => [...main.store.map.values()].some(r => r.name === 'Anita' && r.p && r.p.days.at(-1)[0] === 3)), 'Anita’s summary reached the main hub');
      const rec = [...main.store.map.values()].find(r => r.name === 'Anita');
      assert.deepEqual(rec.share, { cls: true, own: false });
      assert.equal(rec.p.book, 'Starter');
      // The main hub goes down: the next summary goes to the backup
      main.setDown(true);
      await A.page.evaluate(() => { HUBS.last = 0; });
      await answer(A.page, 1);
      await A.page.evaluate(() => hubSync(true));
      assert.ok(await until(() => [...backup.store.map.values()].some(r => r.name === 'Anita' && r.p.days.at(-1)[0] === 4)), 'went to the backup hub');
      assert.ok(await A.page.evaluate(() => Number(localStorage.getItem('fanyi-hub-skip-main')) > Date.now()), 'main hub skipped for an hour');
      main.setDown(false);
      // Ravi: shares with Bikash only, so he isn't in Learners this week; he sees Anita there
      const R = await open(opts, [main, backup], 'Ravi');
      await R.page.check('#hubOwn');
      await R.page.click('[data-a="hub-save"]');
      await R.page.evaluate(() => { HUBS.clsAt = 0; hubClass(true); });
      await R.page.waitForSelector('#hubLearners .cmrow');
      const card = await R.page.textContent('#hubLearners');
      assert.match(card, /Anita/);
      assert.match(card, /4 this week/, 'the newest summary (from the backup hub) wins');
      assert.match(card, /You aren’t shown/);
      assert.doesNotMatch(card, /Ravi/);
      assert.equal(await R.page.$$eval('#hubLearners .cmrow', r => r.length), 1, 'the same learner from both hubs is listed once');
      // Owner view: a wrong key is refused, the right one opens it
      await R.page.click('#tab-lib');
      await R.page.click('#hubSet summary');
      await R.page.fill('#hubKey', 'wrong');
      await R.page.click('[data-a="hub-owner-on"]');
      await R.page.waitForSelector('text=That key didn’t work.');
      await R.page.fill('#hubKey', KEY);
      await R.page.click('[data-a="hub-owner-on"]');
      await R.page.waitForSelector('.ow .tiles');
      assert.equal(await R.page.getAttribute('#tab-lib', 'aria-selected'), 'true');
      const ow = await R.page.textContent('#view');
      assert.match(ow, /Owner/);
      assert.match(ow, /2\s*devices that opened the app/);
      assert.match(ow, /Anita/);
      assert.match(ow, /Ravi/);
      await R.page.click('.owr >> nth=0');
      // Anita deletes her shared data: gone from both hubs, and sharing is off
      await A.page.click('#tab-lib');
      await A.page.click('[data-a="hub-forget"]');
      await A.page.waitForSelector('text=Your shared data was deleted');
      assert.ok(![...main.store.map.values(), ...backup.store.map.values()].some(r => r.name === 'Anita'));
      assert.deepEqual(await A.page.evaluate(() => [S.hub.cls, S.hub.own]), [false, false]);
      // Both hubs down: studying still works and nothing breaks
      main.setDown(true); backup.setDown(true);
      await A.page.evaluate(() => { HUBS.last = 0; hubSync(true); });
      await answer(A.page, 1);
      await A.page.click('#tab-prog');
      assert.ok(await A.page.$('.pghi'));
      assert.deepEqual(A.errors, []); assert.deepEqual(R.errors, []);
      await A.ctx.close(); await R.ctx.close();
    } finally { await main.close(); await backup.close(); }
  });
}
