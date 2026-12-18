// Daily review (spaced repetition): the schedule maths in app/review.js, and the Cards → Review screen.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';

const require = createRequire(import.meta.url);
const R = require('../app/review.js');

test('Got it pushes the next review further out (FSRS); Again brings it back today', () => {
  const srs = {}, t = 1000;
  let s = R.grade(srs, 'a', 'good', t);
  assert.deepEqual([s.d, s.i, s.r], [t + 2, 2, 1], 'first Got it: 2 days');
  const gaps = [2];
  for (let k = 0; k < 3; k++) { s = R.grade(srs, 'a', 'good', s.d); gaps.push(s.i); }
  assert.deepEqual(gaps, [2, 11, 46, 163], 'each Got it on time waits much longer');
  const before = s.s;
  s = R.grade(srs, 'a', 'again', s.d);
  assert.deepEqual([s.d, s.i, s.r, s.l], [t + 222, 0, 0, 1], 'Again: due today, counted as a lapse');
  assert.ok(s.s < before / 10 && s.f > 5, 'forgotten: memory much weaker, card now harder');
  s = R.grade(srs, 'a', 'good', s.d);
  assert.ok(s.i >= 1 && s.i < 14, `relearnt: a short gap (${s.i})`);
  // Gaps never pass a year
  const big = { b: { d: t, i: 300, e: 300, r: 9, l: 0 } };
  assert.equal(R.grade(big, 'b', 'good', t).i, 365);
});

test('Hard and Easy give shorter and longer gaps than Got it; a higher memory target means shorter gaps', () => {
  const s = { d: 0, i: 10, e: 250, r: 3, l: 0 };
  const p = R.preview(s, 0);
  assert.ok(p.hard < p.good && p.good < p.easy, JSON.stringify(p));
  assert.equal(p.again, 0);
  const fresh = R.preview(undefined, 0);
  assert.deepEqual([fresh.again, fresh.hard, fresh.good, fresh.easy], [0, 1, 2, 8]);
  const lo = R.preview(s, 0, 0.85), hi = R.preview(s, 0, 0.95);
  assert.ok(hi.good < p.good && p.good < lo.good, `95%: ${hi.good}, 90%: ${p.good}, 85%: ${lo.good}`);
  assert.deepEqual(['today', 'tomorrow', '3 days', '2 weeks', '1 month', '4 months', '1 year'], [0, 1, 3, 14, 30, 120, 365].map(R.gapText));
});

test('Progress from before FSRS carries over: dates stay, the first answer starts from the old gap and ease', () => {
  const t = 500;
  // An SM-2 card: last gap 20 days, due today, ease 250.
  const srs = { a: { d: t, i: 20, e: 250, r: 4, l: 0, w: 1 }, b: { d: t + 30, i: 40, e: 180, r: 5, l: 2 } };
  const keep = JSON.stringify(srs.b);
  assert.deepEqual(R.memory(srs.a, t), { s: 20, f: 5, t: 20 }, 'gap = memory strength, ease 250 = middle difficulty');
  assert.ok(R.memory(srs.b, t).f > 7, 'a low ease reads as a hard card');
  assert.equal(R.recall(20, 20), 0.9, 'on its day an old card is at 90%, as FSRS aims for');
  const a = R.grade(srs, 'a', 'good', t);
  assert.ok(a.i > 20 && a.i < 80, `next gap grows from the old one (${a.i})`);
  assert.equal(a.r, 5, 'review count carries on');
  assert.equal(JSON.stringify(srs.b), keep, 'cards not answered are not touched');
  assert.deepEqual(Object.keys(a).sort(), ['d', 'e', 'f', 'i', 'l', 'lr', 'r', 's', 'w'], 'old fields kept for backups and older copies of the app');
  // A card that was answered Again under SM-2 (r 0, gap 0) and never got right starts as new.
  assert.equal(R.memory({ d: t, i: 0, e: 230, r: 0, l: 1 }, t), null);
  // Seeded from boxes: box 0 = new, box 4 = a 14-day memory.
  assert.equal(R.memory({ d: t, i: 0, e: 250, r: 0, l: 0 }, t), null);
  assert.equal(R.memory({ d: t + 3, i: 14, e: 250, r: 4, l: 0 }, t).s, 14);
});

test('The FSRS maths matches ts-fsrs 6 (the reference) over thousands of random answers', async () => {
  const { fsrs, generatorParameters, createEmptyCard, Rating, default_w } = await import('ts-fsrs');
  assert.deepEqual([...default_w], R.W, 'same default parameters');
  const f = fsrs(generatorParameters({ enable_fuzz: false, enable_short_term: true, learning_steps: [], relearning_steps: [], maximum_interval: 365, request_retention: 0.9 }));
  const day = n => new Date(Date.UTC(2026, 0, 1) + n * 864e5 + 12 * 36e5);
  const RG = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy };
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let n = 0;
  for (let k = 0; k < 300; k++) {
    let card = createEmptyCard(day(0)); const srs = {}; let t = 0;
    for (let j = 0; j < 12; j++) {
      const ans = ['again', 'hard', 'good', 'good', 'easy'][Math.floor(rnd() * 5)];
      const today = Math.max(t, (srs.a ? srs.a.d : 0) + (rnd() < 0.3 ? Math.floor(rnd() * 10) : 0));
      card = f.next(card, day(today), RG[ans]).card;
      const mine = R.grade(srs, 'a', ans, today, 0);
      assert.ok(Math.abs(mine.s - card.stability) <= 1e-3 * Math.max(1, card.stability) && Math.abs(mine.f - card.difficulty) <= 1e-2, `${k}/${j} ${ans}: ${mine.s}/${mine.f} vs ${card.stability}/${card.difficulty}`);
      if (ans !== 'again') assert.equal(mine.i, Math.round((card.due - day(today)) / 864e5), `${k}/${j} ${ans} gap`);
      t = today; n++;
    }
  }
  assert.equal(n, 3600);
});

test('Existing progress (boxes) becomes a schedule without flooding the first day, and is never overwritten', () => {
  const t = 2000, srs = { keep: { d: t + 50, i: 40, e: 260, r: 6, l: 0 } };
  const boxes = { keep: 4, b0: 0, b1: 1 };
  for (let i = 0; i < 200; i++) boxes['k' + i] = 4;
  assert.equal(R.seed(srs, boxes, t), 202);
  assert.equal(srs.keep.d, t + 50, 'existing schedule untouched');
  assert.equal(srs.b0.d, t, 'box 0: due now');
  assert.equal(srs.b1.d, t, 'box 1: gap 1, due today');
  const firstDay = Object.keys(boxes).filter(k => /^k\d/.test(k) && srs[k].d === t).length;
  assert.ok(firstDay < 40, `known cards spread over two weeks, only ${firstDay} of 200 due on day one`);
  assert.ok(Object.keys(boxes).filter(k => /^k\d/.test(k)).every(k => srs[k].d >= t && srs[k].d < t + 14 && srs[k].i === 14));
  assert.equal(R.seed(srs, boxes, t + 5), 0, 'running again adds nothing');
});

test("Today's list: overdue first, then new cards up to the daily limit, from the chosen books only", () => {
  const decks = {
    a: { cards: [['一', '', '', '', '', '', '', 'a1'], ['二', '', '', '', '', '', '', 'a2'], ['三', '', '', '', '', '', '', 'a3'], ['四', '', '', '', '', '', '', 'a4']] },
    b: { cards: [['五', '', '', '', '', '', '', 'b1'], ['六', '', '', '', '', '', '', 'b2']] },
    c: { cards: [['七', '', '', '', '', '', '', 'c1']] },
  };
  const t = 100, srs = { a2: { d: t, i: 1, e: 250, r: 1 }, b1: { d: t - 5, i: 3, e: 250, r: 2 }, a3: { d: t + 2, i: 3, e: 250, r: 2 }, c1: { d: t - 9, i: 1, e: 250, r: 1 } };
  assert.deepEqual(R.startedBooks(decks, srs), ['a', 'b', 'c']);
  const q = R.buildQueue(decks, ['a', 'b'], srs, t, 2);
  assert.deepEqual(q.due, ['b1', 'a2'], 'c is not chosen; most overdue first');
  assert.deepEqual(q.fresh, ['a1', 'a4']);
  assert.deepEqual(R.buildQueue(decks, ['a', 'b'], srs, t, 0).fresh, []);
  assert.equal(R.dueCount(decks, ['a', 'b'], srs, t), 2);
  assert.equal(R.dueCount(decks, ['a', 'b'], srs, t + 2), 3);
});

test('Streak counts days in a row and resets after a missed day', () => {
  const rv = { last: 0, streak: 0 };
  R.markDay(rv, 10); R.markDay(rv, 10); assert.equal(rv.streak, 1);
  R.markDay(rv, 11); assert.equal(rv.streak, 2);
  assert.equal(R.streakNow(rv, 12), 2, 'still alive the next day until you miss it');
  assert.equal(R.streakNow(rv, 13), 0);
  R.markDay(rv, 14); assert.equal(rv.streak, 1);
});

test('Restoring a backup keeps the schedule that has seen more reviews', () => {
  const into = { x: { d: 5, i: 3, e: 250, r: 2 }, y: { d: 9, i: 8, e: 250, r: 3 } };
  R.merge(into, { x: { d: 20, i: 8, e: 250, r: 3 }, y: { d: 1, i: 1, e: 250, r: 1 }, z: { d: 7, i: 1, e: 250, r: 1 }, bad: {} });
  assert.equal(into.x.r, 3); assert.equal(into.y.r, 3); assert.equal(into.z.d, 7); assert.equal(into.bad, undefined);
  R.merge(into, undefined);
});

/* ---------- the screen ---------- */
const SITE = resolve('_site');
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

async function setup(opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/');
  await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Reviewer'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  return { ctx, page, errors };
}
const today = page => page.evaluate(() => Review.dayNum());
const answer = async (page, a) => { await page.click('[data-a="flip"] >> nth=0'); await page.click(`[data-a="${a}"]`); };

for (const [label, opts] of [['desktop Chrome', { viewport: { width: 1280, height: 900 } }], ['Android Chrome (Pixel 7)', devices['Pixel 7']]]) {
  test(`Daily review on ${label}: answers in All cards count, a session clears the day, streak and settings work`, async () => {
    const { ctx, page, errors } = await setup(opts);
    await page.click('#tab-cards');
    await page.selectOption('#deckSel', 'starter');
    const td = await today(page);
    await page.evaluate(() => { S.rv.wx = 0; save(); }); // word exercises off here: they have their own test below

    // Answering in All cards schedules the cards, as before boxes still move
    await answer(page, 'good'); await answer(page, 'good'); await answer(page, 'again');
    let st = await page.evaluate(() => ({ srs: S.srs, boxes: S.boxes }));
    assert.deepEqual([st.srs['0'].d, st.srs['1'].d, st.srs['2'].d], [td + 2, td + 2, td], 'new cards: Got it = 2 days, Again = today');
    assert.deepEqual(st.boxes, { 0: 1, 1: 1, 2: 0 });
    assert.equal(await page.textContent('[data-f="review"]'), 'Review1', 'badge shows 1 due');

    // Review screen: 1 due + 10 new from the started book (Starter)
    await page.click('[data-f="review"]');
    assert.equal(await page.$('#deckSel'), null, 'deck picker hidden: review covers several books');
    assert.match(await page.textContent('#rvCount'), /1 card due today · 10 new/);
    assert.match(await page.textContent('.rvhome'), /Review today to start a streak/);
    assert.match(await page.textContent('.rvhome'), /From: Starter \(books you have started\)/);
    await page.click('[data-a="rv-start"]');
    assert.match(await page.textContent('#rvLeft'), /11 cards left/);
    assert.equal(await page.textContent('.big.hz'), await page.evaluate(() => BUILTIN.starter.cards[2][0]), 'the due card comes first');
    await page.click('[data-a="flip"] >> nth=0');
    assert.deepEqual(await page.$$eval('.rvans button', bs => bs.map(b => b.textContent)), ['Againtoday', 'Got it2 days']);
    await page.click('[data-a="rv-again"]');
    assert.match(await page.textContent('#rvLeft'), /11 cards left/, 'Again: the card comes back later in this session');
    // The rest with the keyboard
    for (let i = 0; i < 11; i++) { await page.keyboard.press(' '); await page.keyboard.press('2'); }
    assert.match(await page.textContent('#rvCount'), /Done for today\. Next review in 2 days: 13 cards\./);
    assert.match(await page.textContent('.rvstreak'), /1 day in a row/);
    st = await page.evaluate(() => ({ srs: S.srs, rv: S.rv, boxes: S.boxes }));
    assert.equal(st.rv.newN, 10); assert.equal(st.rv.last, td);
    assert.equal(Object.keys(st.srs).length, 13);
    assert.ok(Object.values(st.srs).every(s => s.d === td + 2), 'FSRS: every card here comes back in 2 days');
    assert.equal(st.boxes['2'], 1, 'boxes follow the review answers');
    assert.equal(await page.textContent('[data-f="review"]'), 'Review');

    // Survives closing the app
    await page.reload(); await page.waitForSelector('#tab-prog[aria-selected=true]'); await page.click('#tab-cards'); // the app opens on Progress
    await page.waitForSelector('#rvCount');
    assert.match(await page.textContent('#rvCount'), /Done for today/);

    // Next day (move the streak one day back and every card's date two, so all 13 are due): the last 5 new Starter cards, streak grows after one answer
    await page.evaluate(() => { for (const k in S.srs) { S.srs[k].d -= 2; S.srs[k].lr -= 2; } S.rv.last--; S.rv.newDay--; save(); render(); });
    assert.match(await page.textContent('#rvCount'), /13 cards due today · 5 new/);
    await page.click('[data-a="rv-start"]');
    await answer(page, 'rv-good');
    await page.click('[data-a="rv-end"]');
    assert.match(await page.textContent('#rvCount'), /12 cards due today · 5 new/);
    assert.match(await page.textContent('.rvstreak'), /2 days in a row/);

    // Settings: new cards a day, Hard/Easy buttons, choosing books
    await page.click('#rvSet summary');
    await page.selectOption('#rvNew', '0');
    assert.match(await page.textContent('#rvCount'), /12 cards due today · 0 new/);
    assert.equal(await page.evaluate(() => document.getElementById('rvSet').open), true, 'settings stay open while changing them');
    await page.check('#rvHE');
    assert.equal(await page.isDisabled('[data-rvb="npcr"]'), true);
    await page.uncheck('#rvAuto');
    await page.check('[data-rvb="npcr"]');
    await page.selectOption('#rvNew', '5');
    assert.deepEqual(await page.evaluate(() => S.rv.books), ['starter', 'npcr']);
    assert.match(await page.textContent('.rvhome'), /From: Starter, NPCR vocabulary/);
    assert.match(await page.textContent('#rvCount'), /12 cards due today · 5 new/, 'no new cards used yet today');
    // How much to remember (FSRS target): 90% by default, 95% gives shorter gaps
    await page.selectOption('#rvRet', '0.95');
    assert.equal(await page.evaluate(() => S.rv.ret), 0.95);
    assert.equal(await page.evaluate(() => document.getElementById('rvRet').value), '0.95');
    // A copy of the schedule as it was before FSRS is kept once on the device
    const copy = await page.evaluate(async () => { const db = await idb(); return new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('sm2' + SUF()); q.onsuccess = () => r(q.result); }); });
    assert.ok(copy && copy.t && copy.srs, 'SM-2 copy kept');
    assert.equal(typeof (await page.evaluate(() => S.rv.fsrs)), 'number');
    await page.click('[data-a="rv-start"]');
    await page.click('[data-a="flip"] >> nth=0');
    assert.deepEqual(await page.$$eval('.rvans button', bs => bs.map(b => b.textContent.replace(/\d+ days?|today|tomorrow|\d+ weeks?/, ''))), ['Again', 'Hard', 'Got it', 'Easy']);

    // Practice Writing pad is under the review card too, blank again for the next card
    assert.ok(await page.$('#wpSlot .wpad'), 'writing pad under the review card');
    assert.equal(await page.textContent('.wphead'), 'Practice Writing (汉字练习)');
    const k1 = await page.evaluate(() => document.querySelector('#wpSlot').dataset.k);
    await page.click('[data-a="rv-good"]');
    await page.waitForFunction(k => document.querySelector('#wpSlot')?.dataset.k !== k, k1);
    assert.ok(await page.$('#wpSlot .wpad'), 'pad still there on the next card');

    // Other Cards views are unchanged
    await page.click('[data-f="all"]');
    assert.ok(await page.$('#deckSel'));
    assert.ok(await page.$('#wpSlot'), 'writing pad still under All cards');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

const WX = require('../app/wordex.js');
test('Word exercises: fill the gap uses the card\'s own sentence and 3 other words; put in order cuts it into words', () => {
  const words = new Set(['我', '每天', '早上', '锻炼', '身体', '你', '想', '吃', '西药', '还是', '中药']);
  assert.deepEqual(WX.segment('我每天早上锻炼身体。', w => words.has(w)), ['我', '每天', '早上', '锻炼', '身体。'], 'punctuation stays with the word before it');
  const q = WX.gapQ('西药', '你想吃西药还是中药？', [['嗓子', '中药', '西药', '衣服'], ['医院', '苹果', '香蕉']], WX.rng('a'), []);
  assert.equal(q.before + '_' + q.after, '你想吃_还是中药？');
  assert.equal(q.options.length, 4); assert.ok(q.options.includes('西药'));
  assert.ok(!q.options.includes('中药'), 'a word already in the sentence is never a wrong choice');
  const wrongs = q.options.filter(o => o !== '西药');
  assert.ok(wrongs.includes('嗓子') && wrongs.includes('衣服') && ['医院', '苹果', '香蕉'].some(x => wrongs.includes(x)), 'same lesson first, then the same book: ' + wrongs);
  const q2 = WX.gapQ('西药', '你想吃西药还是中药？', [['嗓子', '衣服', '医院', '香蕉']], WX.rng('a'), ['嗓子']);
  assert.ok(!q2.options.includes('嗓子'), 'a choice the learner said also fits is never offered again');
  assert.equal(WX.gapQ('由……组成', '我们班由十个人组成。', [['a', 'b', 'c']], WX.rng('a')), null, 'split words are not gapped');
  assert.equal(WX.gapQ('西药', '你想吃中药？', [['嗓子', '衣服', '医院']], WX.rng('a')), null, 'word not in its sentence: no gap');
  const o = WX.orderQ('我每天早上锻炼身体。', w => words.has(w), WX.rng('b'));
  assert.notDeepEqual(o.tiles.map(t => t.p), o.pieces, 'mixed up');
  const right = o.pieces.map(p => o.tiles.findIndex((t, i) => t.p === p && !o.placed.includes(i)));
  assert.equal(WX.tap(o, right[1]), 'no'); assert.equal(o.mistakes, 1);
  right.forEach((i, n) => assert.equal(WX.tap(o, i), n === right.length - 1 ? 'done' : 'ok'));
  assert.ok(WX.orderOK(o), 'one wrong tap is forgiven');
  // Off / Some / Most
  const count = lv => { let n = 0; for (let i = 0; i < 3000; i++) if (WX.kind('k' + i, lv)) n++; return n; };
  assert.equal(count(0), 0); assert.ok(Math.abs(count(1) - 1000) < 120, String(count(1))); assert.ok(Math.abs(count(2) - 2000) < 120, String(count(2)));
  assert.equal(WX.kind('k1', 2, { gap: true, order: false }) || 'gap', 'gap');
});

test('Word exercises in the Daily review screen: right = Got it, wrong = Again, "My answer also fits", setting, Hindi strings', async () => {
  const { ctx, page, errors } = await setup({ viewport: { width: 412, height: 900 } });
  await page.click('#tab-cards');
  // NPCR Lesson 12: every card answered right once and due today; exercises on "Most"
  const ids = await page.evaluate(() => { const td = Review.dayNum(), ids = BUILTIN.npcr.cards.filter(c => c[6] === 'Lesson 12').map(c => c[7]);
    for (const id of ids) S.srs[id] = { d: td, i: 2, e: 250, r: 1, l: 0, s: 2, f: 5, lr: td - 2 };
    S.rv.books = ['npcr']; S.rv.perDay = 0; S.rv.wx = 2; save(); return ids; });
  await page.click('[data-f="review"]');
  await page.click('#rvSet summary');
  assert.equal(await page.evaluate(() => document.getElementById('rvWX').value), '2');
  await page.click('[data-a="rv-start"]');
  let seen = { gap: 0, order: 0, card: 0 }, fits = false, wrong = false;
  for (let n = 0; n < ids.length + 6 && await page.$('#rvLeft'); n++) {
    const q = await page.evaluate(() => WX.q && !flipped ? { type: WX.q.type, right: WX.q.right, options: WX.q.options, pieces: WX.q.pieces, tiles: WX.q.tiles && WX.q.tiles.map(t => t.p), id: rvCard()[7] } : null);
    if (!q) { seen.card++; await page.click('[data-a="flip"] >> nth=0'); await page.click('[data-a="rv-good"]'); continue; }
    seen[q.type]++;
    if (q.type === 'gap') {
      assert.equal(await page.textContent('.gdtype'), 'Fill the gap');
      const sent = await page.evaluate(() => sentOf(rvCard())[0]);
      assert.equal(await page.evaluate(() => document.querySelector('#wxBox .gdq').textContent.replace(/\u00a0/g, '')), sent.replace(q.right, ''), 'the card\'s own sentence with its word taken out');
      if (!fits) { // pick a wrong one, then say it also fits
        const bad = q.options.findIndex(o => o !== q.right);
        await page.click(`[data-a="wx-opt"][data-i="${bad}"]`);
        assert.match(await page.textContent('#wxRes'), /You picked/);
        await page.click('[data-a="wx-fits"]');
        assert.deepEqual(await page.evaluate(id => S.wxDrop[id], q.id), [q.options[bad]]);
        assert.ok(await page.evaluate(id => S.srs[id].d > Review.dayNum(), q.id), 'also fits = Got it');
        fits = true; continue;
      }
      if (!wrong) {
        await page.click(`[data-a="wx-opt"][data-i="${q.options.findIndex(o => o !== q.right)}"]`);
        assert.match(await page.textContent('#wxNext'), /comes back today/);
        await page.click('[data-a="wx-next"]');
        assert.ok(await page.evaluate(id => S.srs[id].d === Review.dayNum() && S.rv.q.ids.slice(S.rv.q.pos).includes(id), q.id), 'wrong = Again: back later today');
        wrong = true; continue;
      }
      await page.keyboard.press(String(q.options.indexOf(q.right) + 1));
    } else {
      assert.equal(await page.textContent('.gdtype'), 'Put in order');
      const used = [];
      for (const p of q.pieces) { const i = q.tiles.findIndex((t, k) => t === p && !used.includes(k)); used.push(i); await page.click(`[data-a="wx-tile"][data-i="${i}"]`); }
    }
    assert.match(await page.textContent('#wxRes'), /✓ Right/);
    await page.keyboard.press('Enter');
    assert.ok(await page.evaluate(id => S.srs[id].d > Review.dayNum(), q.id), 'right = Got it');
  }
  assert.ok(seen.gap >= 2 && seen.order >= 1 && seen.card >= 1, JSON.stringify(seen));
  assert.match(await page.textContent('#rvCount'), /Done for today/);
  // Setting: Off means plain cards again
  if (!(await page.evaluate(() => document.getElementById('rvSet').open))) await page.click('#rvSet summary');
  await page.selectOption('#rvWX', '0');
  assert.equal(await page.evaluate(() => S.rv.wx), 0);
  assert.equal(await page.isDisabled('#rvWXg'), true);
  // Every new English line on these screens has its Hindi
  const missing = await page.evaluate(async () => { await new Promise(r => { const s = document.createElement('script'); s.src = 'hindi-ui.js'; s.onload = r; document.head.appendChild(s); });
    const m = new Map(HI_UI); return ['Fill the gap', 'Put in order', 'Pick the word that fits.', 'Tap the words in order.', 'My answer also fits', 'Word exercises in review', 'Some (about 1 in 3 cards)', 'Most (about 2 in 3 cards)'].filter(x => !m.has(x)); });
  assert.deepEqual(missing, []);
  assert.deepEqual(errors, []);
  await ctx.close();
});
