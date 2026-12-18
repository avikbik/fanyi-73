// Library: "Translate page" turns a book page's Chinese into English (or Hindi in the Hindi app) on the phone,
// sentence by sentence; words selected in the text box first are translated on their own ("Translate selection").
// A translated page is kept on the device and opens at once next time, also offline.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';

const SITE = resolve('_site');
let srv, browser, dir;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  dir = mkdtempSync(join(tmpdir(), 'fy-bktr-'));
  const p = await browser.newPage();
  await p.setContent(`<html lang="zh-CN"><body style="font-family:'Noto Sans CJK SC','Noto Serif CJK SC',sans-serif;font-size:22px">
    <p>我想学习国际关系。我明天去图书馆。</p><p>你是哪国人？</p></body></html>`);
  writeFileSync(join(dir, 'Lesson.pdf'), await p.pdf({ format: 'A5' }));
  await p.close();
});
after(async () => { await browser?.close(); srv?.close(); });

async function start(lang) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  if (lang) await ctx.addInitScript(l => { try { localStorage.setItem('fanyi-lang', l); } catch (e) {} }, lang);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  if (!(await page.$('#auPw2'))) await page.click('[data-a="auth-up"]');
  await page.fill('#auName', 'Translator'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  await page.evaluate(() => voiceInit());
  await page.waitForFunction(() => VP.ready, null, { timeout: 30000 });
  return { ctx, page, errors };
}
async function openText(page) {
  await page.click('#tab-books'); await page.waitForSelector('#bkIn', { state: 'attached' });
  if (!(await page.$('.bklist li'))) { await page.setInputFiles('#bkIn', [join(dir, 'Lesson.pdf')]); await page.waitForSelector('.bklist li'); }
  await page.click('.bklist .bkopen'); await page.waitForSelector('#bkView .bkpage.done canvas');
  await page.click('.btn[data-a="bk-text"]'); await page.waitForSelector('#bkTxtBox');
}
const rows = page => page.$$eval('.bktr .camsent', r => r.map(x => [x.querySelector('.hz').textContent, x.querySelector('.lout').textContent]));
const done = page => page.waitForFunction(() => !BKT.busy && BKT.rows.length && BKT.rows.every(r => r.out != null), null, { timeout: 240000 });
// Selects the given words in the page's text box, as a finger would.
const select = (page, words) => page.evaluate(w => { const b = document.getElementById('bkTxtBox'), i = b.value.indexOf(w); b.focus(); b.setSelectionRange(i, i + w.length); b.dispatchEvent(new Event('select', { bubbles: true })); }, words);

test('Library (English app): translate a page into English, then only a selected passage; kept for next time, offline', { timeout: 600000 }, async () => {
  const { ctx, page, errors } = await start();
  await page.evaluate(() => voiceGet(['tr-engine', 'tr-zh-en', 'tr-en-zh']));
  await page.waitForFunction(() => trReady(), null, { timeout: 240000 });
  await openText(page);
  assert.equal(await page.textContent('#bkTrBtn'), 'Translate page');
  await page.click('#bkTrBtn');
  await done(page);
  let r = await rows(page);
  for (const z of ['我想学习国际关系。', '我明天去图书馆。', '你是哪国人？']) assert.ok(r.some(x => x[0] === z), z + ' in ' + r.map(x => x[0]));
  const tr = Object.fromEntries(r);
  assert.match(tr['我想学习国际关系。'], /international relations/i);
  assert.match(tr['我明天去图书馆。'], /library/i);
  assert.match(tr['你是哪国人？'], /countr|where|from|nationality/i);
  assert.match(await page.textContent('.bktr'), /Machine translation, made on this phone/);
  // A second tap hides the translation
  await page.click('#bkTrBtn');
  assert.equal(await page.$('.bktr'), null);

  // Only a passage: select it first, the button says so, and only that is translated
  await select(page, '我明天去图书馆。');
  await page.waitForFunction(() => document.getElementById('bkTrBtn').textContent === 'Translate selection');
  await page.click('#bkTrBtn');
  await done(page);
  r = await rows(page);
  assert.equal(r.length, 1); assert.equal(r[0][0], '我明天去图书馆。'); assert.match(r[0][1], /library/i);
  assert.match(await page.textContent('.bktr'), /Selected words only/);
  assert.equal(await page.textContent('#bkTrBtn'), 'Translate page', 'selection cleared after translating');

  // Offline, after closing and reopening the book: the page translation is shown at once from the device
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  await page.click('[data-a="bk-close"]').catch(() => page.evaluate(() => { BK.open = null; render(); }));
  await openText(page);
  const t0 = Date.now();
  await page.click('#bkTrBtn');
  await done(page);
  assert.ok(Date.now() - t0 < 3000, 'saved translation shown at once');
  assert.match(Object.fromEntries(await rows(page))['我明天去图书馆。'], /library/i);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Library (English app): without the translator on the device, it says where to get it', async () => {
  const { ctx, page, errors } = await start();
  assert.equal(await page.evaluate(() => trReady() || oldReady()), false, 'a new phone has no translator yet');
  await openText(page);
  await page.click('#bkTrBtn');
  await page.waitForSelector('.bktr .err');
  assert.match(await page.textContent('.bktr .err'), /Settings → Voice packs/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Library (Hindi app): the button and "translate selection" work in Hindi too', { timeout: 600000 }, async () => {
  const { ctx, page, errors } = await start('hi');
  await page.evaluate(() => voiceGet(['tr-engine', 'tr-zh-en', 'tr-en-zh', 'tr-en-hi', 'tr-hi-en']));
  await page.waitForFunction(() => trReady() && VP.list.filter(p => ['tr-en-hi', 'tr-hi-en'].includes(p.id)).every(p => p.current), null, { timeout: 240000 });
  await openText(page);
  assert.equal(await page.textContent('#bkTrBtn'), 'इस पेज का अनुवाद');
  await select(page, '我明天去图书馆。');
  await page.waitForFunction(() => document.getElementById('bkTrBtn').textContent === 'चुने हुए का अनुवाद');
  await page.click('#bkTrBtn');
  await done(page);
  const r = await rows(page);
  assert.equal(r.length, 1); assert.match(r[0][1], /पुस्तकालय|लाइब्रेरी/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
