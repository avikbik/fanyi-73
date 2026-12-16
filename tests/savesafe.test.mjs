// Keeping saved progress safe (senior review 2026-12-16, H5 and H6).
// H5: when the browser database answers slowly at start, the app must not keep an older copy and lose the real one.
// H6: the installed app and a browser tab open at the same time must not overwrite each other's progress.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

const { mergeState, newerCard } = createRequire(import.meta.url)('../app/state-merge.js');

test('joining two copies keeps every studied card, deck, sentence and day from both', () => {
  const a = { v: 2, t: 10, ui: { tab: 'cards' }, decks: { d1: { name: 'Mine', added: 1, cards: [['一', 'yī', 'one', '', '', '', 'c', 'd1-0']] } },
    sent: { x: ['a', 'b', 'c'] }, best: { gnp1word: 50 }, nav: {}, boxes: { gnp1: 2, old1: 1 }, srs: { gnp1: { d: 5, i: 1, e: 250, r: 1, l: 0, w: 100 } },
    srs2: { en: { gnp9: { d: 3, i: 1, e: 250, r: 1, l: 0, w: 90 } }, ls: {} }, boxes2: { en: { gnp9: 1 }, ls: {} },
    log: { 20000: { zh: [3, 1] } }, rv: { last: 20000, streak: 4, newDay: 20000, newN: 2, nm: { zh: 2 } }, pending: [] };
  const b = { v: 2, t: 20, ui: { tab: 'int' }, decks: { d1: { name: 'Mine', added: 1, cards: [['一', 'yī', 'one', '', '', '', 'c', 'd1-0'], ['二', 'èr', 'two', '', '', '', 'c', 'd1-1']] }, d2: { name: 'Other', added: 2, cards: [] } },
    sent: { y: ['d', 'e', 'f'] }, best: { gnp1word: 80 }, nav: {}, boxes: { gnp1: 0, gnp2: 1, old1: 3 },
    srs: { gnp1: { d: 4, i: 0, e: 230, r: 0, l: 1, w: 200 }, gnp2: { d: 6, i: 1, e: 250, r: 1, l: 0, w: 150 } },
    srs2: { en: { gnp9: { d: 1, i: 0, e: 230, r: 0, l: 0, w: 50 } }, gr: { 'npcr1g-1-1': { d: 9, i: 3, e: 250, r: 2, l: 0, w: 60 } } }, boxes2: { en: { gnp9: 0 } },
    log: { 20000: { zh: [1, 2], en: [4, 0] }, 20001: { zh: [5, 0] } }, rv: { last: 20001, streak: 5, newDay: 20001, newN: 1, nm: { zh: 1 } }, gdn: { 'npcr1g-1-1': 2 }, pending: ['d2'] };
  const m = mergeState(JSON.parse(JSON.stringify(a)), b);
  assert.equal(m.ui.tab, 'cards', 'this window keeps its own screen');
  assert.deepEqual(Object.keys(m.decks).sort(), ['d1', 'd2']);
  assert.equal(m.decks.d1.cards.length, 2, 'a card added to a deck in the other window is kept');
  assert.deepEqual(Object.keys(m.sent).sort(), ['x', 'y']);
  assert.equal(m.best.gnp1word, 80);
  assert.deepEqual([m.srs.gnp1.w, m.boxes.gnp1], [200, 0], 'the latest answer (Again in the other window) wins, box too');
  assert.ok(m.srs.gnp2 && m.boxes.gnp2 === 1, 'a card studied only in the other window is kept');
  assert.equal(m.boxes.old1, 3, 'old boxes without a schedule keep the higher box');
  assert.deepEqual([m.srs2.en.gnp9.w, m.boxes2.en.gnp9], [90, 1], 'this window answered gnp9 later, so it keeps its answer');
  assert.ok(m.srs2.gr['npcr1g-1-1']);
  assert.deepEqual(m.log[20000], { zh: [3, 2], en: [4, 0] });
  assert.deepEqual(m.log[20001], { zh: [5, 0] });
  assert.deepEqual([m.rv.last, m.rv.streak, m.rv.newDay, m.rv.newN], [20001, 5, 20001, 1]);
  assert.equal(m.gdn['npcr1g-1-1'], 2);
  assert.deepEqual(m.pending, ['d2']);
});

test('a deck deleted in one window stays deleted', () => {
  const a = { v: 2, decks: {}, gone: { d1: 500 }, srs: {}, boxes: {} };
  const b = { v: 2, decks: { d1: { name: 'Old', added: 100, cards: [] }, d3: { name: 'New', added: 900, cards: [] } }, srs: {}, boxes: {}, pending: ['d1', 'pat'] };
  const m = mergeState(a, b);
  assert.deepEqual(Object.keys(m.decks), ['d3']);
  assert.deepEqual(m.pending, ['pat']);
  assert.deepEqual(Object.keys(mergeState({ v: 2, decks: { d1: { added: 100, cards: [] } } }, { v: 2, gone: { d1: 500 } }).decks), []);
});

test('cards answered before this update are judged by how many reviews they have had', () => {
  assert.equal(newerCard({ d: 3, r: 2 }, { d: 9, r: 1 }), 'a');
  assert.equal(newerCard({ d: 3, r: 2 }, { d: 9, r: 2 }), 'b');
  assert.equal(newerCard({ d: 3, r: 5 }, { d: 1, r: 0, w: 5 }), 'b', 'an answer with a time is newer than one without');
  assert.equal(newerCard(undefined, { d: 1 }), 'b');
  assert.equal(newerCard({ d: 1 }, null), 'a');
});

const SITE = resolve('_site');
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

async function signUp(page) {
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Learner'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing') && ready);
  await page.evaluate(() => localStorage.setItem('fanyi-session', UID)); // "keep me signed in", so other windows open signed in
}
const grade = (page, id) => page.evaluate((id) => { Review.grade(S.srs, id, 'good', Review.dayNum()); S.boxes[id] = 1; save(); }, id);
const has = (page, ids) => page.evaluate((ids) => ids.filter(id => !S.srs[id]), ids);
// What is saved in each place, read straight from storage.
const stored = (page) => page.evaluate(async () => {
  const ls = JSON.parse(localStorage.getItem(LSK()) || 'null');
  const db = await new Promise(r => { const q = indexedDB.open('fanyi-73', 1); q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').get('state' + SUF()); g.onsuccess = () => r(g.result); }; });
  return { ls: ls && { t: ls.t, ids: Object.keys(ls.srs || {}) }, db: db && { t: db.t, ids: Object.keys(db.srs || {}) } };
});
// Makes the browser database answer slowly once (5 s), like a busy phone when the app opens.
const SLOW_DB = () => {
  const og = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function (k) {
    const r = og.call(this, k);
    if (String(k).startsWith('state') && !window.__slowed) {
      window.__slowed = true; let h = null;
      Object.defineProperty(r, 'onsuccess', { set(f) { h = f; }, get() { return h; } });
      r.addEventListener('success', (e) => setTimeout(() => h && h.call(r, e), 5000));
    }
    return r;
  };
};

test('H5: a slow browser database at start does not lose the progress it holds', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await signUp(page);
  await grade(page, 'gnp1'); await page.evaluate(() => flush());
  // The real, newest copy is in the database (gnp1 + gnp2); local storage holds an older one (gnp1 only),
  // as when local storage was full and couldn't take the last save.
  await page.evaluate(async () => {
    const old = JSON.parse(localStorage.getItem(LSK()));
    const real = JSON.parse(JSON.stringify(old)); real.srs.gnp2 = { d: 1, i: 1, e: 250, r: 1, l: 0, w: 1 }; real.t = old.t + 1000;
    await idbSet(real);
  });
  const p2 = await ctx.newPage(); p2.on('pageerror', e => errors.push(String(e)));
  await p2.addInitScript(SLOW_DB);
  await page.close();
  await p2.goto(srv.url + '/fanyi-73/'); await p2.waitForFunction(() => ready);
  assert.ok(await p2.evaluate(() => IDBLATE), 'the app opened before the database answered');
  // Study while waiting: this must not overwrite the database's copy.
  await grade(p2, 'gnp3'); await p2.evaluate(() => flush());
  assert.ok(!(await stored(p2)).db.ids.includes('gnp3'), 'the database is not written until it has been read');
  await p2.waitForFunction(() => !IDBLATE, null, { timeout: 15000 });
  await p2.waitForFunction(() => !DIRTY, null, { timeout: 5000 });
  assert.deepEqual(await has(p2, ['gnp1', 'gnp2', 'gnp3']), [], 'progress from both copies and the new answer are all kept');
  const st = await stored(p2);
  for (const where of ['ls', 'db']) for (const id of ['gnp1', 'gnp2', 'gnp3']) assert.ok(st[where].ids.includes(id), `${id} saved in ${where}`);
  assert.equal(st.ls.t, st.db.t, 'both places hold the same copy');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('H5: copies left out of step by the old version are joined when the app opens', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const page = await ctx.newPage();
  await signUp(page);
  await grade(page, 'gnp1'); await page.evaluate(() => flush());
  // Old bug: local storage got a newer time but older content; the database holds the real progress (gnp5).
  await page.evaluate(async () => {
    const cur = JSON.parse(localStorage.getItem(LSK()));
    const real = JSON.parse(JSON.stringify(cur)); real.srs.gnp5 = { d: 1, i: 1, e: 250, r: 1, l: 0 }; real.t = cur.t;
    await idbSet(real);
    cur.t += 60000; localStorage.setItem(LSK(), JSON.stringify(cur));
  });
  await page.reload(); await page.waitForFunction(() => ready);
  await page.waitForFunction(() => !DIRTY, null, { timeout: 5000 });
  assert.deepEqual(await has(page, ['gnp1', 'gnp5']), []);
  const st = await stored(page);
  assert.ok(st.ls.ids.includes('gnp5') && st.db.ids.includes('gnp5'));
  await ctx.close();
});

test('H6: the installed app and a browser tab open together keep each other\'s progress', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const a = await ctx.newPage();
  const errors = []; a.on('pageerror', e => errors.push(String(e)));
  await signUp(a);
  await a.evaluate(() => flush());
  const b = await ctx.newPage(); b.on('pageerror', e => errors.push(String(e)));
  await b.goto(srv.url + '/fanyi-73/'); await b.waitForFunction(() => ready);
  // One after the other: each window sees the other's answers straight away.
  await grade(a, 'gnp1'); await a.evaluate(() => flush());
  await b.waitForFunction(() => !!S.srs.gnp1, null, { timeout: 5000 });
  await grade(b, 'gnp2'); await b.evaluate(() => flush());
  await a.waitForFunction(() => !!S.srs.gnp2, null, { timeout: 5000 });
  // At the same moment, before either has seen the other's save.
  await Promise.all([grade(a, 'gnp3'), grade(b, 'gnp4')]);
  await Promise.all([a.evaluate(() => flush()), b.evaluate(() => flush())]);
  await a.waitForTimeout(800);
  // A window that was in the background and is closed last must not take anything back either.
  await b.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); return flush(); });
  await a.close(); await b.close();
  const c = await ctx.newPage();
  await c.goto(srv.url + '/fanyi-73/'); await c.waitForFunction(() => ready);
  assert.deepEqual(await has(c, ['gnp1', 'gnp2', 'gnp3', 'gnp4']), [], 'nothing studied in either window was lost');
  assert.deepEqual(errors, []);
  await ctx.close();
});
