// Library: copying text from a book. A PDF with text: the Text panel shows each page's text and copies it, and the
// text can be selected on the page itself. A scanned PDF (pictures only): the camera reader reads the words offline.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';

const SITE = resolve('_site');
let srv, browser, dir;
const launch = () => chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await launch();
  // Two real PDFs printed by the browser: one with Chinese and English text, one that is only a photo of a page.
  dir = mkdtempSync(join(tmpdir(), 'fy-bktext-'));
  const p = await browser.newPage();
  await p.setContent(`<html lang="zh-CN"><body style="font-family:'Noto Sans CJK SC','Noto Serif CJK SC',sans-serif;font-size:22px">
    <h1>第一课 你好</h1><p>我叫王小明。我是学生。</p><p>Lesson 1: Hello. My name is Wang Xiaoming.</p>
    <div style="page-break-before:always"></div><h1>第二课</h1><p>你是哪国人？我是中国人。</p></body></html>`);
  writeFileSync(join(dir, 'Text book.pdf'), await p.pdf({ format: 'A5' }));
  const jpg = readFileSync(resolve('app/voice/test-page.jpg')).toString('base64');
  await p.setContent(`<html><body style="margin:0"><img src="data:image/jpeg;base64,${jpg}" style="width:100%"></body></html>`);
  writeFileSync(join(dir, 'Scanned book.pdf'), await p.pdf({ format: 'A5', printBackground: true }));
  await p.close();
});
after(async () => { await browser?.close(); srv?.close(); });

async function start(opts) {
  const ctx = await browser.newContext({ ...opts, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Copier'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  await page.click('#tab-books');
  await page.waitForSelector('#bkIn', { state: 'attached' });
  await page.setInputFiles('#bkIn', [join(dir, 'Text book.pdf'), join(dir, 'Scanned book.pdf')]);
  await page.waitForSelector('.bklist li:nth-child(2)');
  return { ctx, page, errors };
}
const open = async (page, name) => { await page.click(`.bklist .bkopen:has-text("${name}")`); await page.waitForSelector('#bkView .bkpage.done canvas'); };

for (const [label, opts] of [['Android Chrome (Pixel 7)', devices['Pixel 7']], ['desktop Chrome', { viewport: { width: 1280, height: 900 } }]]) {
  test(`Library: copy a page's text, and select text on the page, on ${label}, also offline`, async () => {
    const { ctx, page, errors } = await start(opts);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await ctx.setOffline(true);
    await open(page, 'Text book');
    // The page carries selectable text over its picture
    await page.waitForSelector('#bkView .bkpage[data-p="1"] .textLayer span');
    const onPage = await page.$$eval('#bkView .bkpage[data-p="1"] .textLayer span', s => s.map(x => x.textContent).join(''));
    assert.match(onPage, /我叫王小明/);
    const picked = await page.evaluate(() => { const sp = [...document.querySelectorAll('#bkView .bkpage[data-p="1"] .textLayer span')].find(s => /我叫/.test(s.textContent));
      const r = document.createRange(); r.selectNodeContents(sp); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); return sel.toString(); });
    assert.match(picked, /我叫王小明/);
    // Text panel: whole page, in reading order, and Copy page
    await page.click('[data-a="bk-text"]');
    await page.waitForSelector('#bkTxtBox');
    const text = await page.inputValue('#bkTxtBox');
    assert.match(text, /第一课 ?你好\n我叫王小明。我是学生。\nLesson 1: Hello\. My name is Wang Xiaoming\./);
    await page.click('[data-a="bk-copy"]');
    await page.waitForFunction(() => /Page text copied/.test(document.getElementById('bkTxt').textContent));
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
    // Going to the next page shows that page's text
    await page.click('[data-a="bk-next"]');
    await page.waitForFunction(() => /你是哪国人/.test((document.getElementById('bkTxtBox') || {}).value || ''));
    assert.match(await page.textContent('#bkTxt h2'), /page 2/);
    // Only the selected words when part of the box is selected
    await page.evaluate(() => { const b = document.getElementById('bkTxtBox'); b.focus(); b.setSelectionRange(b.value.indexOf('中国人'), b.value.indexOf('中国人') + 3); });
    await page.click('[data-a="bk-copy"]');
    await page.waitForFunction(() => /Selected text copied/.test(document.getElementById('bkTxt').textContent));
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '中国人');
    await page.click('[data-a="bk-text"]');
    assert.equal(await page.$('#bkTxtBox'), null, 'Text closes');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('Library: a scanned page is read with the camera reader, offline, and can be copied', { timeout: 600000 }, async () => {
  const { ctx, page, errors } = await start(devices['Pixel 7']);
  // Without the camera reading pack, it says what to download
  await open(page, 'Scanned book');
  await page.click('[data-a="bk-text"]');
  await page.waitForSelector('[data-a="bk-ocr"]');
  assert.match(await page.textContent('#bkTxt'), /scanned picture/);
  await page.click('[data-a="bk-ocr"]');
  await page.waitForFunction(() => /Camera reading pack|voice engine/.test(document.getElementById('bkTxt').textContent), null, { timeout: 60000 });
  // Download the engine and camera reading packs (done once in Settings), then read offline
  await page.evaluate(async () => { await loadScript(['voice/store.js']); await loadScript(['voice/packs.js']); await VoicePacks.download('engine'); await VoicePacks.download('ocr-v5'); dropWorker('ocr'); });
  await ctx.setOffline(true);
  await page.click('[data-a="bk-ocr"]');
  await page.waitForSelector('#bkTxtBox', { timeout: 240000 });
  const text = await page.inputValue('#bkTxtBox');
  assert.ok((text.match(/[一-鿿]/g) || []).length > 30, 'Chinese words read from the picture: ' + text.slice(0, 80));
  assert.match(await page.textContent('#bkTxt'), /Read from the picture/);
  await page.click('[data-a="bk-copy"]');
  await page.waitForFunction(() => /copied/.test(document.getElementById('bkTxt').textContent));
  assert.deepEqual(errors, []);
  await ctx.close();
});
