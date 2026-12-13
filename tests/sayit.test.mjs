// Say it: comparing what the offline speech recogniser heard with the card (app/sayit.js).
// The full Say it run with the microphone is in voice.test.mjs, where the speech pack is downloaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const S = createRequire(import.meta.url)('../app/sayit.js');

const DICT = { 他: ['tā'], 她: ['tā'], 是: ['shì'], 事: ['shì'], 号: ['háo', 'hào'], 好: ['hǎo', 'hào'], 你: ['nǐ'], 们: ['men'], 嗯: ['ēn'], 吗: ['ma'], 里: ['lǐ'], 礼: ['lǐ'], 拜: ['bài'], 派: ['pài'] };
const rd = ch => DICT[ch] || [];

test('pinyin helpers: tone marks off, tones, syllables', () => {
  assert.equal(S.toneless('Nǚ'), 'nv'); assert.equal(S.toneless('lǜ'), 'lv'); assert.equal(S.toneless('hǎo'), 'hao');
  assert.deepEqual(['mā', 'má', 'mǎ', 'mà', 'ma'].map(S.toneOf), [1, 2, 3, 4, 0]);
  assert.deepEqual(S.syllables('Nǐ hǎo! Nǐ shēntǐ hǎo ma?'), ['Nǐ', 'hǎo', 'Nǐ', 'shēn', 'tǐ', 'hǎo', 'ma']);
  assert.deepEqual(S.targetItems('你好！', 'nǐ hǎo'), [{ ch: '你', py: 'nǐ' }, { ch: '好', py: 'hǎo' }]);
  assert.deepEqual(S.targetItems('你好吗', 'nǐ hǎo'), [{ ch: '你', py: '' }, { ch: '好', py: '' }, { ch: '吗', py: '' }], 'counts differ: no pinyin guessed');
});

test('exact match, same-sounding character, wrong and missed characters', () => {
  let r = S.check('你好', 'nǐ hǎo', '你好。', rd);
  assert.deepEqual([r.right, r.total, r.heard], [2, 2, '你好']);
  r = S.check('你好', 'nǐ hǎo', '你号', rd);
  assert.deepEqual(r.items.map(x => [x.ok, x.same, x.got]), [[true, false, '你'], [true, true, '号']], '号 hào sounds like 好 hǎo apart from the tone');
  r = S.check('她是', 'tā shì', '他事', rd);
  assert.equal(r.right, 2);
  r = S.check('礼拜', 'lǐbài', '礼派', rd);
  assert.deepEqual(r.items.map(x => [x.ok, x.got]), [[true, '礼'], [false, '派']]);
  r = S.check('你们好', 'nǐmen hǎo', '你好', rd);
  assert.deepEqual(r.items.map(x => [x.ch, x.ok, x.got]), [['你', true, '你'], ['们', false, ''], ['好', true, '好']]);
  r = S.check('你好', 'nǐ hǎo', '', rd);
  assert.deepEqual([r.right, r.heard], [0, '']);
  r = S.check('你好', 'nǐ hǎo', 'hello', rd);
  assert.equal(r.heard, '', 'English is ignored');
});

test('extra words before or after the card are ignored', () => {
  const r = S.check('礼拜', 'lǐbài', '嗯礼拜吗', rd);
  assert.deepEqual(r.items.map(x => [x.ok, x.got]), [[true, '礼'], [true, '拜']]);
  const r2 = S.check('里', '', '礼', rd);
  assert.equal(r2.right, 1, 'no pinyin on the card: the dictionary decides');
});

test('listening stops by itself once most of the text was heard', () => {
  assert.equal(S.enough('你好', '你'), false);
  assert.equal(S.enough('你好', '你号'), true);
  assert.equal(S.enough('昨天是礼拜二', '昨天是礼'), false);
  assert.equal(S.enough('昨天是礼拜二', '昨天是礼拜'), true);
});

/* ---------- how a result with tones is shown (the microphone run is in voice.test.mjs) ---------- */
import { before, after } from 'node:test';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(resolve('_site'), 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': resolve('_site') });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

test('Say it shows each syllable’s tone: right, sounded like another tone, and the pitch line', async () => {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 900 } }), page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Tones'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  await page.click('#tab-cards');
  await page.evaluate(() => { S.decks.tt = { name: 'T', cards: [['你好', 'nǐ hǎo', 'hello', '', '', '', '', 'tt-1']] }; S.ui.deck = 'tt'; save(); render(); });
  await page.click('[data-a="flip"] >> nth=0');
  await page.evaluate(() => {
    const res = SayIt.check('你好', 'nǐ hǎo', '你好', () => []);
    res.items[0].tone = { want: 2, heard: 4, ok: false, pitch: [3, 2, 1, 0, -1, -2, -3] };
    res.items[1].tone = { want: 3, heard: 3, ok: true, pitch: [-1, -3, -4, -3, -2] };
    SAY = { id: 'tt-1', mode: 'word', st: 'done', heard: '你好', res, msg: '' }; render();
  });
  assert.deepEqual(await page.$$eval('#sayPanel .sy', l => l.map(e => e.className)), ['sy tn', 'sy ok']);
  assert.deepEqual(await page.$$eval('#sayPanel .sy small', l => l.map(e => e.textContent)), ['sounded like 4th tone', 'tone ✓']);
  assert.equal(await page.$$eval('#sayPanel .sy svg.pl', l => l.length), 2);
  assert.match(await page.textContent('#sayPanel .sayscore'), /All 2 characters right · tones 1 of 2\. Listen, then try again\./);
  assert.match(await page.textContent('#sayPanel'), /Tone checking is a guide/);
  if (process.env.SHOT) await page.locator('#sayPanel').screenshot({ path: process.env.SHOT });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('typed pinyin: numbers, marks, v for ü, light tone; marked per syllable', () => {
  assert.deepEqual(S.parseTyped('ni3hao3'), [{ s: 'ni', t: 3 }, { s: 'hao', t: 3 }]);
  assert.deepEqual(S.parseTyped('Nǐ hǎo ma'), [{ s: 'ni', t: 3 }, { s: 'hao', t: 3 }, { s: 'ma', t: null }]);
  assert.deepEqual(S.parseTyped('lv4 xie5'), [{ s: 'lv', t: 4 }, { s: 'xie', t: 0 }]);
  let r = S.checkTyped('nǐ hǎo', 'ni3 hao4');
  assert.deepEqual(r.items.map(x => x.res), ['ok', 'tone']); assert.equal(r.right, 1);
  r = S.checkTyped('xiè xie', 'xie4xie'); assert.equal(r.right, 2, 'no tone typed for the light tone is right');
  r = S.checkTyped('lǜsè', 'lü4 se4'); assert.equal(r.right, 2);
  r = S.checkTyped('shēntǐ', 'ti3');
  assert.deepEqual(r.items.map(x => [x.res, x.typed]), [['wrong', ''], ['ok', 'ti3']], 'a missing syllable does not shift the rest');
  r = S.checkTyped('nǐ hǎo', 'ni hao'); assert.deepEqual(r.items.map(x => x.res), ['tone', 'tone'], 'tones missing');
  r = S.checkTyped('nǐ hǎo', 'li3 hao3'); assert.deepEqual(r.items.map(x => x.res), ['wrong', 'ok']);
});
