// Test me on: Grammar. Drill sentences for the NPCR grammar books, the three kinds of question
// (fill the gap, put it in order, which one means), answers right and wrong, the round summary, and offline use.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';
import { readDrills } from '../tools/build-drills.mjs';
import '../app/drills.js';

const D = globalThis.Drills;
const SITE = resolve('_site');
const html = readFileSync('app/index.html', 'utf8');
const deck = (n) => { const i = html.indexOf('const ' + n + '='), s = html.indexOf('[', i), e = html.indexOf('\n', s); return JSON.parse(html.slice(s, e).replace(/;\s*$/, '')); };

test('every NPCR and GNP grammar point has 3 well-formed practice sentences', () => {
  const data = readDrills();
  const cards = ['NPCR1G', 'NPCR2G', 'NPCR3G', 'GNPG'].flatMap(deck);
  assert.equal(cards.length, 282);
  for (const c of cards) {
    const list = data[c[7]];
    assert.ok(list && list.length === 3, `${c[7]} has ${list ? list.length : 0}`);
    for (const s of list) {
      const p = D.parse(s), where = `${c[7]}: ${p.zh}`;
      assert.ok(p.gaps.length >= 1, 'gap ' + where);
      assert.ok(p.pieces.length >= 3, 'pieces ' + where);
      assert.match(p.zh, /\p{Script=Han}/u, where);
      assert.match(p.py, /[a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]/i, 'pinyin ' + where);
      assert.match(p.en, /[A-Za-z]/, 'English ' + where);
      assert.equal(p.wrong.length, 3, 'wrong choices ' + where);
      assert.ok(!p.wrong.includes(p.answer), 'answer among wrong ' + where);
      assert.equal(new Set(p.wrong).size, 3, 'wrong choices differ ' + where);
      for (const w of p.wrong) {
        assert.equal(w.split('…').length, p.gaps.length, 'gap parts ' + where);
        assert.notEqual(D.fill(p.raw, w), p.zh, 'wrong sentence differs ' + where);
      }
    }
  }
  // Only the four grammar books (not Sentence patterns)
  assert.deepEqual(Object.keys(data).filter(id => !/^(npcr[123]g|gnpg)-/.test(id)), []);
  assert.equal(Object.keys(data).length, 282);
});

test('the three kinds of question take turns and use every sentence', () => {
  const list = readDrills()['npcr2g-16-2'];
  const seen = new Set();
  for (let seq = 0; seq < 9; seq++) { const q = D.question(list, seq); seen.add(q.si + q.type); }
  assert.equal(seen.size, 9, 'each sentence in each kind within 9 questions');
  const g = D.question(list, 0);
  assert.equal(g.type, 'gap'); assert.equal(g.right, '把'); assert.equal(g.options.length, 4); assert.ok(g.options.includes('把'));
  const o = D.question(list, 1);
  assert.equal(o.type, 'order');
  assert.notDeepEqual(o.tiles.map(t => t.p), o.s.pieces, 'pieces are mixed up');
  const wrong = o.tiles.findIndex(t => t.p !== o.s.pieces[0]);
  assert.equal(D.tap(o, wrong), 'no'); assert.equal(o.mistakes, 1);
  let r; for (const p of o.s.pieces) r = D.tap(o, o.tiles.findIndex((t, i) => t.p === p && !o.placed.includes(i)));
  assert.equal(r, 'done');
  const m = D.question(list, 2);
  assert.equal(m.type, 'means'); assert.equal(m.options.length, 4); assert.ok(m.options.includes(m.s.zh));
  // Two-part gaps: 是…的
  const two = D.parse(['我 / [是] / 去年 / 来中国 / [的] / 。', 'py', 'en', ['是…了', '在…的', '有…的']]);
  assert.equal(two.answer, '是…的');
  assert.equal(D.fill(two.raw, '是…了'), '我是去年来中国了。');
  assert.deepEqual(D.segments(two.raw).map(x => x.gap || x.t), ['我', '是', '去年来中国', '的', '。']);
});

let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'drills-data.js')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

const kind = page => page.textContent('.gdtype');
async function answer(page, right) {
  const k = await kind(page);
  if (k === 'Put it in order') {
    const q = await page.evaluate(() => ({ pieces: GD.q.s.pieces, tiles: GD.q.tiles.map(t => t.p) }));
    const used = new Set();
    if (!right) { const w = q.tiles.findIndex(t => t !== q.pieces[0]); await page.click(`[data-a="gd-tile"][data-i="${w}"]`); }
    for (const p of q.pieces) { const i = q.tiles.findIndex((t, j) => t === p && !used.has(j)); used.add(i); await page.click(`[data-a="gd-tile"][data-i="${i}"]`); }
  } else {
    const i = await page.evaluate(ok => GD.q.options.findIndex(o => (o === GD.q.right) === ok), right);
    await page.click(`[data-a="gd-opt"][data-i="${i}"]`);
  }
  await page.waitForSelector('.gdres');
}

test('Test me on: Grammar in the app', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(() => {
    window.__said = [];
    const fake = { speak: u => { window.__said.push(u.text); setTimeout(() => u.onend && u.onend(), 10); }, cancel() {}, getVoices: () => [{ lang: 'zh-CN', name: 'zh' }], addEventListener() {} };
    Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
    window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.lang = ''; this.rate = 1; this.voice = null; } };
  });
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Drills'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  await page.click('#tab-cards');

  // The Grammar choice comes after Listening
  assert.deepEqual(await page.$$eval('.dirseg button', b => b.map(x => x.textContent)), ['Chinese', 'English', 'Listening', 'Grammar']);
  await page.click('.dirseg [data-dir="gr"]');
  // Not a grammar book: offers the four grammar books
  await page.waitForSelector('.gdbox [data-a="study"]');
  assert.deepEqual(await page.$$eval('.gdbox [data-a="study"]', b => b.map(x => x.dataset.d)), ['npcr1g', 'npcr2g', 'npcr3g', 'gnpg']);
  await page.click('.gdbox [data-a="study"][data-d="npcr2g"]');
  await page.waitForSelector('.gdtype');
  assert.equal(await page.evaluate(() => S.ui.dir), 'gr');

  // First question of a point is Fill the gap; a wrong pick shows the right sentence, pinyin and English
  assert.equal(await kind(page), 'Fill the gap');
  assert.equal(await page.$$eval('.gdopt', b => b.length), 4);
  await page.keyboard.press(String(await page.evaluate(() => GD.q.options.findIndex(o => o !== GD.q.right) + 1)));
  await page.waitForSelector('.gdres.bad');
  assert.match(await page.textContent('.gdres'), /You picked/);
  assert.ok(await page.isVisible('.gdres .gdhl'), 'the gap words are marked in the sentence');
  assert.ok(await page.isVisible('.notes'), 'the grammar notes are on the back');
  await page.click('[data-a="gd-say"]');
  assert.equal((await page.evaluate(() => window.__said)).length, 1);
  // Again keeps it in Still learning for Grammar only
  await page.click('[data-a="again"]');
  assert.deepEqual(await page.evaluate(() => [Object.keys(S.boxes2.gr || {}).length, Object.keys(S.boxes).length]), [1, 0]);

  // Answer right on the next cards, covering each kind
  const kinds = new Set();
  for (let i = 0; i < 9; i++) {
    kinds.add(await kind(page));
    await answer(page, i !== 3);
    assert.equal(await page.isVisible('.gdres.ok'), i !== 3);
    await page.click('[data-a="good"]');
    if (i < 8) await page.waitForSelector('.gdtype');
  }
  // Every card starts on Fill the gap; come back to a card and it's the next kind
  assert.ok(kinds.has('Fill the gap'));
  // After 10 answers: the round summary
  await page.waitForSelector('.gdsum');
  assert.match(await page.textContent('.gdsum'), /8 of 10 right/);
  assert.equal(await page.$$eval('.gdsum .gdres .hz', x => x.length), 2, 'the two missed points');
  await page.click('[data-a="gd-more"]');
  await page.waitForSelector('.gdtype');

  // Each kind appears when a point is practised again
  await page.evaluate(() => { const c = curCard(); S.gdn[c[7]] = 1; GD.q = null; render(); });
  assert.equal(await kind(page), 'Put it in order');
  await answer(page, false);
  assert.match(await page.textContent('.gdres'), /wrong tap/);
  await page.click('[data-a="good"]');
  await page.evaluate(() => { const c = curCard(); S.gdn[c[7]] = 2; GD.q = null; render(); });
  assert.equal(await kind(page), 'Which one means…');
  assert.equal(await page.$$eval('.gdopt.gdsent', b => b.length), 4);
  // "I don't know" shows the answer and counts as a miss
  await page.click('.gdbox [data-a="flip"]');
  await page.waitForSelector('.gdres.bad');
  assert.match(await page.textContent('.gdres'), /Here is the answer/);

  // Daily review: grammar points from the grammar books, one practice question each
  await page.click('[data-a="good"]');
  await page.evaluate(() => { S.ui.review = true; render(); });
  await page.waitForSelector('#rvCount');
  assert.match(await page.textContent('#rvCount'), /grammar points? due today/);
  assert.deepEqual(await page.$$eval('[data-rvb]', x => x.map(i => i.dataset.rvb)), ['npcr1g', 'npcr2g', 'npcr3g', 'gnpg'], 'only grammar books to choose');
  assert.deepEqual(await page.evaluate(() => rvKeys()), ['npcr2g'], 'the grammar book already started');
  await page.click('[data-a="rv-start"]');
  await page.waitForSelector('.gdtype');
  assert.equal(await page.$$eval('.gdbar', x => x.length), 0, 'no 10-question bar in Daily review');
  assert.match(await page.textContent('#rvLeft'), /grammar points? left/);
  const left0 = await page.evaluate(() => S.rv.q.ids.length - S.rv.q.pos);
  const rid = await page.evaluate(() => curCard()[7]);
  await answer(page, true);
  assert.ok(await page.isVisible('.gdres.ok'));
  await page.click('[data-a="rv-good"]');
  const after = await page.evaluate(id => ({ left: S.rv.q ? S.rv.q.ids.length - S.rv.q.pos : 0, d: S.srs2.gr[id].d, today: Review.dayNum(), zh: !!S.srs[id] }), rid);
  assert.equal(after.left, left0 - 1);
  assert.ok(after.d > after.today, 'a right answer moves the point to a later day');
  assert.equal(after.zh, false, 'the Chinese-way schedule is untouched');
  // "I don't know" in Daily review shows the answer, then Again keeps it for today
  if (after.left) {
    await page.waitForSelector('.gdtype');
    const rid2 = await page.evaluate(() => curCard()[7]);
    await page.click('.gdbox [data-a="flip"]');
    await page.waitForSelector('.gdres.bad');
    await page.click('[data-a="rv-again"]');
    assert.equal(await page.evaluate(id => S.srs2.gr[id].d === Review.dayNum() && S.rv.q.ids.at(-1) === id, rid2), true);
  }
  await page.click('[data-a="rv-end"]');
  await page.evaluate(() => { S.ui.review = false; S.ui.filter = 'all'; render(); });
  await page.waitForSelector('.gdtype');

  // GNP Grammer: its drills work too, and the newspaper example stays on the back
  await page.evaluate(() => { S.ui.deck = 'gnpg'; S.ui.cat = 'All'; S.ui.filter = 'all'; flipped = false; GD.q = null; render(); });
  await page.waitForSelector('.gdtype');
  const gid = await page.evaluate(() => curCard()[7]);
  assert.match(gid, /^gnpg-/);
  assert.equal(await kind(page), 'Fill the gap');
  await answer(page, true);
  assert.ok(await page.isVisible('.gdres.ok'));
  await page.click('[data-a="good"]');
  await page.waitForSelector('.gdtype');
  assert.equal(await page.evaluate(id => S.gdn[id], gid), 1);

  // Offline: the drills still work after reopening with no internet
  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(async () => { for (const n of await caches.keys()) if (await (await caches.open(n)).match('drills-data.js')) return true; return false; })) break;
    await page.waitForTimeout(500);
  }
  await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('#view');
  await page.click('#tab-cards');
  await page.waitForSelector('.gdtype', { timeout: 15000 });
  assert.deepEqual(errors, []);
  await ctx.close();
});
