// Progress tab: the counting in app/progress.js, and the tab itself (first page on every open, daily log, books, lessons).
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';

const require = createRequire(import.meta.url);
const P = require('../app/progress.js');

test('Daily log: answers add up per day and way, old days are dropped, restore keeps the larger counts', () => {
  const log = {};
  P.logAnswer(log, 100, 'zh', true); P.logAnswer(log, 100, 'zh', false); P.logAnswer(log, 100, 'gr', true); P.logAnswer(log, 100, 'odd', true);
  assert.deepEqual(log[100], { zh: [2, 1], gr: [1, 0] }, 'unknown way counts as zh');
  P.logAnswer(log, 600, 'ls', true);
  assert.equal(log[100], undefined, 'days older than 400 are dropped');
  const into = { 5: { zh: [3, 1] } };
  P.mergeLog(into, { 5: { zh: [1, 4], en: [2, 0] }, 6: { ls: [1, 1] }, bad: 7 });
  assert.deepEqual(into, { 5: { zh: [3, 4], en: [2, 0] }, 6: { ls: [1, 1] } });
});

test('Charts, accuracy and streak come from the log', () => {
  const log = { 98: { zh: [4, 1] }, 99: { zh: [3, 0], gr: [1, 1] }, 100: { en: [2, 2] }, 90: { zh: [9, 9] } };
  const d = P.days(log, 100, 3);
  assert.deepEqual(d.map(x => [x.day, x.got, x.again]), [[98, 4, 1], [99, 4, 1], [100, 2, 2]]);
  assert.deepEqual(P.days(log, 100, 3, 'gr').map(x => x.got), [0, 1, 0]);
  assert.equal(P.rightPct(log, 100), Math.round(10 * 100 / 14), 'last 7 days only (day 90 not counted)');
  assert.equal(P.rightPct(log, 100, 'ls'), null);
  assert.equal(P.streak(log, 100), 3);
  assert.equal(P.streak(log, 101), 3, 'today not studied yet: streak still counts until tomorrow');
  assert.equal(P.streak(log, 102), 0);
});

test('Books and lessons: known, learning and new; furthest and weakest lesson; reviews coming up', () => {
  const cards = [];
  for (let l = 1; l <= 3; l++) for (let i = 0; i < 6; i++) cards.push(['字', 'zì', 'x', '', '', '', 'Lesson ' + l + ' · 第' + l + '课', `b-${l}-${i}`]);
  const boxes = { 'b-1-0': 3, 'b-1-1': 4, 'b-1-2': 1, 'b-2-0': 3, 'b-2-1': 3, 'b-2-2': 3, 'b-2-3': 3 };
  const srs = { 'b-1-3': { d: 10 }, 'b-2-0': { d: 9 }, 'b-2-1': { d: 12 }, 'b-2-2': { d: 30 } };
  assert.deepEqual(P.bookCounts(cards, boxes, srs), { known: 6, learning: 2, fresh: 10, total: 18 });
  const rows = P.lessons(cards, boxes, srs);
  assert.deepEqual(rows.map(r => [r.cat.split(' · ')[0], r.known, r.learning]), [['Lesson 1', 2, 2], ['Lesson 2', 4, 0], ['Lesson 3', 0, 0]]);
  const info = P.lessonInfo(rows);
  assert.equal(info.upTo.cat.split(' · ')[0], 'Lesson 2');
  assert.equal(info.weak.cat.split(' · ')[0], 'Lesson 1');
  assert.deepEqual(P.upcoming({ b: { cards } }, ['b'], srs, 10, 3), [2, 0, 1], 'overdue counts for today');
  assert.equal(P.dayLetter(0), 'T', '1 Jan 1970 was a Thursday');
  assert.equal(P.dayName(3), 'Sun');
});

/* ---------- the tab ---------- */
const SITE = resolve('_site');
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

for (const [label, opts] of [['Android Chrome (Pixel 7)', devices['Pixel 7']], ['desktop Chrome', { viewport: { width: 1280, height: 900 } }]]) {
  test(`Progress tab on ${label}: first page on every open, answers fill the log, books open lessons in Cards`, async () => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(srv.url + '/fanyi-73/');
    await page.waitForSelector('#view');
    await page.click('[data-a="auth-up"]').catch(() => {});
    await page.fill('#auName', 'Prog'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
    await page.click('#authForm button[type=submit]');
    await page.waitForFunction(() => !document.body.classList.contains('authing'));
    // Opens on Progress, first in the tab row
    assert.deepEqual(await page.$$eval('.tabs [role=tab]', bs => bs.map(b => b.textContent.trim())), ['Progress', 'Cards', 'Interpreter', 'Words', 'Library', 'Settings']);
    assert.equal(await page.getAttribute('#tab-prog', 'aria-selected'), 'true');
    assert.match(await page.textContent('.pghi'), /你好, Prog/);
    assert.match(await page.textContent('#view'), /Study a few cards and your books show up here/);
    assert.equal(await page.textContent('#decks'), '', 'no book picker on Progress');
    // Answer cards: Got it, Got it, Again
    await page.click('#tab-cards');
    await page.selectOption('#deckSel', 'starter');
    for (const a of ['good', 'good', 'again']) { await page.click('[data-a="flip"] >> nth=0'); await page.click(`[data-a="${a}"]`); }
    const td = await page.evaluate(() => Review.dayNum());
    assert.deepEqual(await page.evaluate(td => S.log[td], td), { zh: [2, 1] });
    // Back on Progress: the chart, accuracy, streak and the book show
    await page.click('#tab-prog');
    const txt = await page.textContent('#view');
    assert.match(txt, /67%/, '2 of 3 right');
    assert.match(txt, /1\s*day in a row/);
    assert.ok(await page.$('.pgch'), '2-week chart drawn');
    assert.ok(await page.$('[data-a="pg-book"][data-d="starter"]'), 'the started book is listed');
    // A book shows its lessons; a lesson opens in Cards
    await page.click('[data-a="pg-book"][data-d="starter"]');
    assert.match(await page.textContent('#view'), /All books/);
    const cat = await page.getAttribute('[data-a="pg-lesson"] >> nth=0', 'data-c');
    await page.click('[data-a="pg-lesson"] >> nth=0');
    assert.equal(await page.getAttribute('#tab-cards', 'aria-selected'), 'true');
    assert.deepEqual(await page.evaluate(() => [S.ui.deck, S.ui.cat, S.ui.review]), ['starter', cat, false]);
    // Start today's review opens Cards → Review
    await page.click('#tab-prog');
    await page.click('[data-a="pg-review"]');
    assert.equal(await page.evaluate(() => S.ui.review), true);
    // The log is kept in the backup and comes back on restore
    const dir = mkdtempSync(join(tmpdir(), 'pg-'));
    const f = join(dir, 'b.json');
    const data = await page.evaluate(() => JSON.parse(JSON.stringify(S)));
    data.log = { [td - 1]: { gr: [5, 0] } };
    writeFileSync(f, JSON.stringify({ app: 'fanyi-73', data }));
    await page.click('#tab-lib'); await page.click('[data-a="save-sub"]');
    await page.setInputFiles('#restoreIn', f);
    await page.waitForFunction(td => S.log[td - 1] && S.log[td - 1].gr, td);
    assert.deepEqual(await page.evaluate(td => [S.log[td], S.log[td - 1]], td), [{ zh: [2, 1] }, { gr: [5, 0] }]);
    // Reopening the app lands on Progress again
    await page.click('#tab-cards');
    await page.evaluate(() => flush());
    await page.reload(); await page.waitForSelector('.pghi');
    assert.equal(await page.getAttribute('#tab-prog', 'aria-selected'), 'true');
    assert.match(await page.textContent('#view'), /2\s*days in a row/, 'yesterday (restored) + today');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}
