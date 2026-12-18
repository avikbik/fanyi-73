// Tests for the Hindi app (EN | हिन्दी switch): nothing changes for English users; in Hindi the menus, cards,
// dictionary, translator (中文 ↔ हिन्दी through English), Hindi speech and Hindi page reading work.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';
import { machineOk, uiPairs } from '../tools/build-hindi.mjs';
import { sayHi } from '../tools/hindi/voice-text.mjs';
import { fixMatra, spaced } from '../app/voice/ocr-core.mjs';

const require = createRequire(import.meta.url);
const SITE = resolve('_site');
const TrText = require('../app/voice/tr-text.js');
const P = require('../app/voice/pipeline.js');

/* ---------- pure parts ---------- */
const BookMemory = require('../app/voice/book-memory.js');

test('book memory: book sentences and words translate as in the book, even when heard slightly wrong, but never a "not" difference', () => {
  const m = BookMemory.build([
    { zh: '人口工作要立足基层，服务群众。', hi: 'जनसंख्या संबंधी कार्य जमीनी स्तर पर आधारित होना चाहिए और जनता की सेवा करनी चाहिए।', kind: 's' },
    { zh: '立足', hi: 'आधार बनाना; अपनी जड़ें जमाना; पर आधारित होना', kind: 'w' },
    { zh: '基础', hi: 'आधार बनाना', kind: 'w' },
  ]);
  const hi = 'जनसंख्या संबंधी कार्य जमीनी स्तर पर आधारित होना चाहिए और जनता की सेवा करनी चाहिए।';
  assert.equal(m.find(hi, 'hi-zh').text, '人口工作要立足基层，服务群众。');
  assert.equal(m.find('जनसंख्या संबंधी कार्य ज़मीनी स्तर पर आधारित होना चाहिए और जनता की सेवा करना चाहिए', 'hi-zh').text, '人口工作要立足基层，服务群众。');
  assert.equal(m.find('जनसंख्या संबंधी कार्य जमीनी स्तर पर आधारित नहीं होना चाहिए और जनता की सेवा करनी चाहिए।', 'hi-zh'), null);
  assert.equal(m.find('人口工作要立足基层 服务群众', 'zh-hi').text, hi);
  assert.equal(m.find('人口工作不要立足基层，服务群众。', 'zh-hi'), null);
  assert.equal(m.find('立足', 'zh-hi').text, 'आधार बनाना; अपनी जड़ें जमाना; पर आधारित होना');
  assert.equal(m.find('अपनी जड़ें जमाना', 'hi-zh').text, '立足');
  assert.equal(m.find('आधार बनाना', 'hi-zh').text, '立足；基础');
  assert.equal(m.find('मैं घर जाऊँगा', 'hi-zh'), null);
  assert.equal(m.find(hi, 'zh-en'), null);
});

test('book memory on all the books: no two different book sentences are close enough to be mixed up', () => {
  const tsv = readFileSync(new URL('../tools/hindi/cards-hi.tsv', import.meta.url), 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split('\t'));
  const sents = [...new Set(tsv.map(r => r[5]).filter(Boolean))];
  const m = BookMemory.build(sents.map((hi, i) => ({ zh: 'S' + i, hi, kind: 's' })));
  let wrong = 0;
  for (const [i, hi] of sents.entries()) { const r = m.find(hi, 'hi-zh'); if (!r || !r.text.split('；').includes('S' + i)) wrong++; }
  assert.equal(wrong, 0);
});

test('Hindi translations are tidied: no space before the danda, a full stop after Hindi becomes ।', () => {
  assert.equal(TrText.fixHi('मैं कल पुस्तकालय जाऊँगा .'), 'मैं कल पुस्तकालय जाऊँगा।');
  assert.equal(TrText.fixHi('यह  3.5 किलो है ।'), 'यह 3.5 किलो है।');
  assert.equal(TrText.fix('我明天去图书馆.', 'hi-zh'), '我明天去图书馆。');
  assert.equal(TrText.fix('नमस्ते .', 'zh-hi'), 'नमस्ते।');
  assert.equal(TrText.fix('hello', 'zh-en'), 'Hello');
});

test('the interpreter understands Hindi: language, clean-up, directions and length caps', () => {
  assert.equal(P.language('मैं कल पुस्तकालय जाऊँगा'), 'hi');
  assert.equal(P.language('我明天去图书馆'), 'zh');
  assert.equal(P.language('I will go'), 'en');
  assert.equal(P.tidy('hi> मेरा नाम शियाओ मिंग है', 'hi'), 'मेरा नाम शियाओ मिंग है।');
  assert.equal(P.tidy('क्या आप ठीक हैं?', 'hi'), 'क्या आप ठीक हैं?');
  assert.equal(P.tidy('क', 'hi'), '');
  assert.equal(P.direction('zh-hi', 'hello'), 'zh-hi');
  assert.equal(P.direction('hi-zh', '你好'), 'hi-zh');
  assert.equal(P.short('मेरा नाम शियाओ मिंग है'), false);
  assert.ok(P.maxTokens('我想学习国际关系', 'zh-hi') >= 16);
});

test('Hindi page reading: the ि sign goes after its letter, and spaces go back at the gaps between words', () => {
  assert.equal(fixMatra('\u093fशयाओ'), 'शियाओ');
  assert.equal(fixMatra('नामि शयाओ'), 'नाम शियाओ');
  assert.equal(fixMatra('\u093fक्षक'), 'क्षिक', 'after a joined letter (क्ष), not inside it');
  // A line 48 px high, ink at x 0-39 and 60-99 (a 20 px gap); letters read at time steps 1, 3 (first word) and 7, 9.
  const W = 100, H = 48, data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 10; y < 38; y++) for (const [a, b] of [[0, 40], [60, 100]]) for (let x = a; x < b; x++) data.set([0, 0, 0, 255], (y * W + x) * 4);
  const r = { text: 'कखगघ', pos: [[1, 1], [2, 3], [3, 7], [4, 9]], T: 10 };
  assert.equal(spaced(r, { data, width: W, height: H }), 'कख गघ');
});

test('menu Hindi: hand-written lines win, machine lines that look like code or would match any text are left out', () => {
  const pairs = uiPairs(), keys = pairs.map(p => p[0]);
  assert.equal(new Set(keys).size, keys.length, 'one Hindi per English');
  assert.deepEqual(pairs.find(p => p[0] === 'Cards'), ['Cards', 'कार्ड']);
  assert.deepEqual(pairs.find(p => p[0] === 'Pleco'), ['Pleco', 'शब्दकोश']);
  assert.equal(machineOk("').replace(/", "')।रिप्लेस(/"), false);
  assert.equal(machineOk('{1} of {2}', '{1} का {2}'), false);
  assert.equal(machineOk('1 year', '1 वर्ष'), true);
  assert.equal(machineOk('{1} due', '{1} कारण'), false);
});

test('the recorded voice and the app read a meaning the same way', () => {
  const ctx = { self: {}, localStorage: { getItem: () => null } };
  vm.runInNewContext(readFileSync('app/hindi.js', 'utf8'), ctx);
  for (const m of ['नमस्ते', 'पढ़ना, पढ़ाई करना', 'कितना (पैसा); कितने पैसे; दाम; मूल्य', 'गुरुजी · पूरक शब्द'])
    assert.equal(ctx.self.Hindi.sayText(m), sayHi(m), m);
});

/* ---------- in the browser ---------- */
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); srv?.close(); });

async function open(init) {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/');
  await page.waitForSelector('#view');
  if (!(await page.$('#auPw2'))) await page.click('[data-a="auth-up"]');
  await page.fill('#auName', 'Hindi'); await page.fill('#auPw', 'pw123456'); await page.fill('#auPw2', 'pw123456');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  return { ctx, page, errors };
}
const tabs = page => page.$$eval('.tabs [role=tab]', b => b.map(x => x.textContent.trim()));

test('English stays exactly as it was: English menus, no Hindi word list and no Hindi packs', async () => {
  const { ctx, page, errors } = await open();
  assert.deepEqual(await tabs(page), ['Progress', 'Cards', 'Interpreter', 'Words', 'Library', 'Settings']);
  assert.equal(await page.getAttribute('html', 'lang'), 'en');
  assert.equal(await page.getAttribute('[data-lang="en"]', 'aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => !!window.HI_UI), false, 'the Hindi word list is not downloaded');
  await page.evaluate(() => voiceInit());
  await page.waitForFunction(() => VP.ready, null, { timeout: 30000 });
  const ids = await page.evaluate(() => VP.list.map(p => p.id));
  for (const id of ['hi-data', 'tr-en-hi', 'tr-hi-en', 'ocr-hi', 'asr-hi']) assert.ok(!ids.includes(id), id + ' not offered to English users');
  assert.ok(ids.includes('tr-zh-en'));
  // The card back is the English one, with the Pleco button.
  await page.click('#tab-cards'); await page.click('[data-a="flip"]');
  assert.ok(await page.$('[data-a="lookup-pleco"]'));
  assert.equal(await page.$('.hi-m'), null);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the switch turns the whole app Hindi and back, and is remembered', async () => {
  const { ctx, page, errors } = await open();
  await page.click('[data-lang="hi"]');
  await page.waitForFunction(() => document.querySelector('#tab-cards').textContent.trim() === 'कार्ड');
  assert.deepEqual(await tabs(page), ['प्रगति', 'कार्ड', 'दुभाषिया', 'शब्द', 'लाइब्रेरी', 'सेटिंग्स']);
  assert.equal(await page.getAttribute('html', 'lang'), 'hi');
  // Chinese stays Chinese.
  assert.equal(await page.textContent('h1 .hz'), '翻译');
  await page.reload(); await page.waitForSelector('#view');
  await page.waitForFunction(() => document.querySelector('#tab-cards').textContent.trim() === 'कार्ड');
  await page.click('[data-lang="en"]');
  assert.deepEqual(await tabs(page), ['Progress', 'Cards', 'Interpreter', 'Words', 'Library', 'Settings']);
  assert.equal(await page.getAttribute('html', 'lang'), 'en');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Hindi app: cards show Hindi with an EN peek, शब्दकोश finds words, and Chinese ↔ Hindi translates', { timeout: 600000 }, async () => {
  const { ctx, page, errors } = await open(() => { try { localStorage.setItem('fanyi-lang', 'hi'); } catch (e) {} });
  await page.waitForFunction(() => VP.ready, null, { timeout: 30000 });
  assert.ok(await page.evaluate(() => VP.list.some(p => p.id === 'hi-data') && VP.list.some(p => p.id === 'asr-hi')), 'Hindi packs offered in Hindi');
  await page.evaluate(() => voiceGet(['hi-data', 'hi-voice', 'tr-engine', 'tr-zh-en', 'tr-en-zh', 'tr-en-hi', 'tr-hi-en', 'engine', 'asr-para', 'asr-hi', 'ocr-v5', 'ocr-hi']));
  await page.evaluate(() => hiData());
  await page.waitForFunction(() => Hindi.loaded(), null, { timeout: 30000 });
  // The recorded Hindi voice has the card's meaning, and it plays.
  const clip = await page.evaluate(async () => {
    const url = await Hindi.clip(Hindi.sayText('नमस्ते')); if (!url) return null;
    const a = new Audio(url); await new Promise((res, rej) => { a.onloadedmetadata = res; a.onerror = rej; });
    return a.duration;
  });
  assert.ok(clip > 0.3 && clip < 5, 'recorded नमस्ते plays: ' + clip);
  assert.equal(await page.evaluate(() => Hindi.clip('यह पाठ रिकॉर्ड नहीं है')), null);
  // The Audio tab lists the lesson in Hindi.
  await page.click('#tab-cards'); await page.click('[data-f="audio"]');
  await page.waitForSelector('#audList');
  assert.equal(await page.textContent('#audList li .e'), 'नमस्ते');
  await page.evaluate(() => { S.ui.audio = false; render(); });
  // Card back: Hindi meaning and sentence; EN shows the English; शब्दकोश replaces Pleco.
  await page.click('#tab-cards'); await page.click('[data-a="flip"]');
  assert.equal((await page.textContent('.hi-m')).replace('EN', '').replace('मशीन', '').trim(), 'नमस्ते');
  assert.equal(await page.textContent('.hi-s'), 'नमस्ते, मेरा नाम शियाओ मिंग है।');
  assert.equal(await page.$('[data-a="lookup-pleco"]'), null);
  await page.click('[data-a="enpeek"]');
  assert.equal(await page.textContent('.card p.en, #view p.en'), 'hello');
  // Hindi test way: the front shows the Hindi meaning.
  await page.click('[data-dir="en"]');
  assert.equal(await page.textContent('.enq'), 'नमस्ते');
  await page.click('[data-dir="zh"]');
  // शब्दकोश from the card, and back to the card.
  await page.click('[data-a="flip"]'); await page.click('[data-a="hi-dict"]');
  await page.waitForSelector('.dict-entry');
  assert.equal(await page.textContent('.dict-entry .big'), '你好');
  await page.click('[data-a="hd-back"]');
  assert.ok(await page.$('.hi-m'), 'back on the card');
  // Search by Chinese, pinyin, Hindi and English.
  await page.click('#tab-ana');
  for (const q of ['学习', 'xuexi', 'xué xí', 'पढ़ना', 'study']) {
    await page.fill('#hdQ', q); await page.press('#hdQ', 'Enter');
    await page.waitForSelector('.hdrow');
    const rows = await page.$$eval('.hdrow .hz', r => r.map(x => x.textContent));
    assert.ok(rows.slice(0, q === 'study' ? 8 : 3).includes('学习'), `${q}: ${rows.slice(0, 8)}`);
  }
  // Interpreter: typed Chinese → Hindi and Hindi → Chinese.
  await page.click('#tab-int');
  await page.waitForSelector('#livType');
  assert.deepEqual(await page.$$eval('[data-a="live-mode"]', b => b.map(x => x.dataset.m)), ['zh-hi', 'hi-zh']);
  await page.fill('#livType', '我想学习国际关系。'); await page.click('[data-a="live-type"]');
  await page.click('[data-a="live-mode"][data-m="hi-zh"]');
  await page.fill('#livType', 'मैं कल पुस्तकालय जाऊँगा।'); await page.click('[data-a="live-type"]');
  await page.waitForFunction(() => LIV.lines.length === 2 && LIV.lines.every(l => l.state !== 'translating'), null, { timeout: 120000 });
  const lines = await page.evaluate(() => LIV.lines.map(l => [l.dir, l.state, l.out]));
  assert.equal(lines[0][0], 'zh-hi'); assert.equal(lines[0][1], 'done'); assert.match(lines[0][2], /अंतरराष्ट्रीय|अंतर्राष्ट्रीय/);
  assert.equal(lines[1][0], 'hi-zh'); assert.equal(lines[1][1], 'done'); assert.match(lines[1][2], /图书馆/);
  // Machine translations show the English they went through; book sentences use the book's own translation.
  assert.match(await page.evaluate(() => LIV.lines[1].mid || ''), /library/i);
  assert.match(await page.textContent('#ll2 .lmid'), /अंग्रेज़ी के रास्ते: .*library/i);
  await page.fill('#livType', 'जनसंख्या संबंधी कार्य जमीनी स्तर पर आधारित होना चाहिए और जनता की सेवा करनी चाहिए।'); await page.click('[data-a="live-type"]');
  await page.click('[data-a="live-mode"][data-m="zh-hi"]');
  await page.fill('#livType', '人口工作要立足基层，服务群众。'); await page.click('[data-a="live-type"]');
  await page.waitForFunction(() => LIV.lines.length === 4 && LIV.lines.every(l => l.state !== 'translating'), null, { timeout: 120000 });
  const book = await page.evaluate(() => LIV.lines.slice(2).map(l => [l.out, l.book || '', l.mid || '']));
  assert.deepEqual(book[0], ['人口工作要立足基层，服务群众。', 's', '']);
  assert.deepEqual(book[1], ['जनसंख्या संबंधी कार्य जमीनी स्तर पर आधारित होना चाहिए और जनता की सेवा करनी चाहिए।', 's', '']);
  assert.match(await page.textContent('#ll3 .dmeta'), /आपकी किताब से/);
  // Hindi speech: two Hindi sentences read by the Hindi speech pack.
  const wav = readFileSync(new URL('./fixtures/hi-test.wav', import.meta.url));
  const pcm = Array.from(new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) >> 1), x => x / 32768);
  const heard = await page.evaluate(async (pcm) => {
    const w = worker('asr'); await ask1(w, { type: 'init' }, 'ready');
    const m = await ask1(w, { type: 'mode', mode: 'hi' }, 'moded');
    const r = await ask1(w, { type: 'recognise', samples: Float32Array.from(pcm), whole: true }, 'recognised');
    return { hindi: m.hindi, text: r.text };
  }, pcm);
  assert.equal(heard.hindi, true);
  assert.match(heard.text, /मेरा नाम/); assert.match(heard.text, /खाना बहुत तीखा/);
  // Hindi page reading (Camera / Library): a printed Hindi page.
  const png = 'data:image/png;base64,' + readFileSync(new URL('./fixtures/hi-page.png', import.meta.url)).toString('base64');
  const read = await page.evaluate(async (png) => {
    const bm = await createImageBitmap(await (await fetch(png)).blob()), c = new OffscreenCanvas(bm.width, bm.height), g = c.getContext('2d');
    g.drawImage(bm, 0, 0); const im = g.getImageData(0, 0, c.width, c.height);
    const w = worker('ocr'); const r = await ask1(w, { type: 'read', id: 'hi1', lang: 'hi', image: { data: im.data, width: im.width, height: im.height } }, 'result');
    return r.lines.map(l => l.text);
  }, png);
  assert.equal(read[0], 'मेरा नाम शियाओ मिंग है', read.join(' / '));
  assert.match(read[1], /^यह खाना बहुत तीखा/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
