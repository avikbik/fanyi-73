// Library tab: add your own book PDFs, read them in the app page by page with zoom and go-to-page, reopen at the
// last page, remove a book, and read offline. Also checks that Account now lives inside Settings.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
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

// A small, valid PDF with one line of text on each page.
function pdf(pages, title) {
  const objs = [];
  const kids = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  for (let i = 0; i < pages; i++) {
    const pid = 4 + i * 2, cid = pid + 1;
    kids.push(`${pid} 0 R`);
    const text = `BT /F1 28 Tf 60 700 Td (${title} page ${i + 1}) Tj ET`;
    objs[pid] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${cid} 0 R >>`;
    objs[cid] = `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  }
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`;
  let out = '%PDF-1.4\n';
  const off = [];
  for (let i = 1; i < objs.length; i++) { off[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const x = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return out;
}

for (const [label, opts] of [['Android Chrome (Pixel 7)', devices['Pixel 7']], ['desktop Chrome', { viewport: { width: 1280, height: 900 } }]]) {
  test(`Library: add, read and remove books on ${label}, also offline`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fy-books-'));
    const f1 = join(dir, 'NPCR 1.pdf'), f2 = join(dir, 'BMC.pdf'), f3 = join(dir, 'notes.txt');
    writeFileSync(f1, pdf(6, 'NPCR one')); writeFileSync(f2, pdf(3, 'BMC')); writeFileSync(f3, 'not a book');
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
    await page.click('[data-a="auth-up"]').catch(() => {});
    await page.fill('#auName', 'Reader'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
    await page.click('#authForm button[type=submit]');
    await page.waitForFunction(() => !document.body.classList.contains('authing'));

    // Tabs: Library before Settings, no Account tab
    assert.deepEqual(await page.$$eval('.tabs [role=tab]', bs => bs.map(b => b.textContent.trim())), ['Progress', 'Cards', 'Interpreter', 'Words', 'Library', 'Settings']);
    await page.click('#tab-books');
    await page.waitForSelector('#bkIn', { state: 'attached' });
    assert.match(await page.textContent('#view'), /No books yet/);

    // Add two PDFs and one file that is not a PDF
    await page.setInputFiles('#bkIn', [f1, f2, f3]);
    await page.waitForSelector('.bklist li:nth-child(2)');
    assert.deepEqual(await page.$$eval('.bklist .bkopen b', l => l.map(x => x.textContent)), ['BMC', 'NPCR 1']);
    assert.match(await page.textContent('#view'), /Not added: notes\.txt/);
    // The same file again is kept once
    await page.setInputFiles('#bkIn', [f1]);
    await page.waitForFunction(() => /already in the Library/.test(document.querySelector('#view').textContent));
    assert.equal(await page.$$eval('.bklist li', l => l.length), 2);

    // Read NPCR 1: pages are drawn, go to a page, zoom
    await page.click('.bklist li:nth-child(2) .bkopen');
    await page.waitForSelector('#bkView .bkpage.done canvas');
    assert.equal(await page.textContent('#bkTotal'), '6');
    assert.equal(await page.$$eval('#bkView .bkpage', l => l.length), 6);
    await page.fill('#bkGo', '5'); await page.press('#bkGo', 'Enter');
    await page.waitForSelector('#bkView .bkpage[data-p="5"].done canvas');
    await page.waitForFunction(() => BK.reader.page === 5);
    const w1 = await page.$eval('#bkView .bkpage', d => d.getBoundingClientRect().width);
    await page.click('[data-a="bk-zoom"][data-z="1"]');
    const w2 = await page.$eval('#bkView .bkpage', d => d.getBoundingClientRect().width);
    assert.ok(w2 > w1 * 1.2, `zoomed in: ${w1} -> ${w2}`);
    assert.equal(await page.evaluate(() => BK.reader.page), 5, 'zoom keeps the page');
    await page.click('[data-a="bk-prev"]');
    await page.waitForFunction(() => BK.reader.page === 4);
    // A background redraw keeps the open book and its pages
    await page.evaluate(() => render());
    assert.ok(await page.$('#bkView .bkpage.done canvas'));
    await page.waitForTimeout(600); // the page is saved shortly after you stop
    await page.click('[data-a="bk-close"]');
    await page.waitForFunction(() => { const l = document.querySelector('.bklist'); return l && /reading page 4/.test(l.textContent); });

    // Offline: the app opens, and the book reopens at the same page
    await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller);
    await ctx.setOffline(true);
    await page.reload(); await page.waitForFunction(() => typeof ready !== 'undefined' && ready);
    await page.click('#tab-books');
    await page.waitForSelector('.bklist li');
    await page.click('.bklist li:nth-child(2) .bkopen');
    await page.waitForSelector('#bkView .bkpage[data-p="4"].done canvas');
    assert.equal(await page.inputValue('#bkGo'), '4');
    await page.click('[data-a="bk-close"]');

    // Remove asks for a second tap
    await page.click('.bklist li:nth-child(1) [data-a="bk-del"]');
    assert.match(await page.textContent('.bklist li:nth-child(1)'), /Tap again to remove/);
    await page.click('.bklist li:nth-child(1) [data-a="bk-del"]');
    await page.waitForFunction(() => document.querySelectorAll('.bklist li').length === 1);
    assert.deepEqual(await page.$$eval('.bklist .bkopen b', l => l.map(x => x.textContent)), ['NPCR 1']);

    // Account is inside Settings
    await page.click('#tab-lib');
    await page.click('[data-a="acct-sub"][data-s="acct"]');
    assert.match(await page.textContent('#view'), /Signed in as/);
    assert.equal(await page.getAttribute('#tab-lib', 'aria-selected'), 'true');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}
