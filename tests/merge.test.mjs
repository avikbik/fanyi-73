// Cards: "International relations" and "Newspaper: literary workers (1996)" merged into GNP Lessons 16 and 11.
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

const L11 = 'Lesson 11 · 教育、科技、文化 Education, Science and Technology, Culture';
const L16 = 'Lesson 16 · 国际 International Affairs';

for (const [label, opts] of [['desktop Chrome', { viewport: { width: 1280, height: 800 } }], ['Android Chrome (Pixel 7)', { ...devices['Pixel 7'] }]]) {
  test(`old decks merged into GNP lessons on ${label}, progress kept`, async () => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
    await page.click('[data-a="auth-up"]').catch(() => {});
    await page.fill('#auName', 'Learner'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
    await page.click('#authForm button[type=submit]');
    await page.waitForFunction(() => !document.body.classList.contains('authing'));
    const r = await page.evaluate(([l11, l16]) => {
      const g = BUILTIN.gnp.cards, n = c => g.filter(x => x[6] === c);
      const ids = new Set(g.map(c => c[7]));
      return { decks: Object.keys(BUILTIN), l11: n(l11).length, l16: n(l16).length, total: g.length,
        dupIds: g.length - ids.size, nw: g.filter(c => c[7].startsWith('nw')).length, ir: g.filter(c => c[7].startsWith('ir')).length,
        lastL11: n(l11).filter(c => !c[7].startsWith('gnpp')).at(-1)[7], gnpp: g.filter(c => c[7].startsWith('gnpp-')).length, gnppLast: ['Lesson 10 ', 'Lesson 11 ', 'Lesson 14 ', 'Lesson 15 '].map(l => { const c = g.filter(x => x[6].startsWith(l)); const k = c.findIndex(x => x[7].startsWith('gnpp')); return k > 0 && c.slice(k).every(x => x[7].startsWith('gnpp')) && new Set(c.map(x => x[0])).size === c.length; }), firstNw: n(l11)[39][7], dupWords: [l11, l16].map(c => n(c).length - new Set(n(c).map(x => x[0])).size) };
    }, [L11, L16]);
    assert.ok(!r.decks.includes('ir') && !r.decks.includes('nw'), 'old decks gone: ' + r.decks);
    assert.equal(r.l11, 128 + 43); assert.equal(r.l16, 158); assert.equal(r.total, 925 + 184);
    assert.equal(r.gnpp, 184, 'new words from Bikash\'s Pleco file (Lessons 10, 11, 14, 15)');
    assert.deepEqual(r.gnppLast, [true, true, true, true], 'Pleco words come at the end of each lesson, no word twice');
    assert.equal(r.nw, 89); assert.equal(r.ir, 126); assert.equal(r.dupIds, 0);
    assert.deepEqual(r.dupWords, [0, 0], 'no word twice in the same lesson');
    assert.ok(r.firstNw.startsWith('nw') && r.lastL11.startsWith('nw'), 'moved words come after the lesson words');

    // A user who had the old deck open, with progress on a moved word
    await page.evaluate(() => { S.ui.deck = 'ir'; S.ui.cat = 'Diplomacy'; S.ui.tab = 'cards'; S.boxes['ir0'] = 3; save(); });
    await page.reload(); await page.waitForFunction(() => typeof ready !== 'undefined' && ready); await page.click('#tab-cards'); // the app opens on Progress
    assert.deepEqual(await page.evaluate(() => [S.ui.deck, S.ui.cat]), ['gnp', L16]);
    await page.evaluate(() => { S.ui.deck = 'nw'; fixUI(); render(); });
    assert.deepEqual(await page.evaluate(() => [S.ui.deck, S.ui.cat]), ['gnp', L11]);
    const sel = await page.$$eval('#decks select option', o => o.map(x => x.textContent));
    assert.ok(!sel.some(t => /International relations|literary workers/.test(t)), 'deck list: ' + sel);
    // Progress on 国际 (ir0) survives the reload and the move
    assert.equal(await page.evaluate(() => BUILTIN.gnp.cards.some(c => c[7] === 'ir0') && S.boxes['ir0']), 3);
    assert.match(await page.textContent('#view'), /Card \d+ of 171/);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}
