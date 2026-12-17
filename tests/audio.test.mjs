// Audio tab inside Cards: lists the open lesson's words, speaks Chinese then English with the phone's voices (Chinese
// exactly as the Word button on a card does), highlights the word being spoken, and every control works offline.
// The test browser has no voices, so a stand-in speechSynthesis records what would be spoken and finishes each
// utterance after a short time, like a phone voice does.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';

const SITE = resolve('_site');
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--autoplay-policy=no-user-gesture-required'] });
});
after(async () => { await browser?.close(); srv?.close(); });

test('English meanings are tidied before they are read aloud', () => {
  const require = createRequire(import.meta.url);
  require('../app/audio.js');
  const { cleanEn } = globalThis.CardAudio;
  assert.equal(cleanEn('good; well; fine; O.K. · lessons 1, 5'), 'good; well; fine');
  assert.equal(cleanEn('(interrogative particle for questions expecting a yes-no answer) (traditional: 嗎) · lessons 1, 2'), 'interrogative particle for questions expecting a yes-no answer');
  assert.equal(cleanEn('stir-fried shredded pork (肉丝 ròusī: shredded pork) · supplementary word'), 'stir-fried shredded pork');
  assert.equal(cleanEn(''), '');
});

const SPY = () => {
  window.__played = [];
  const zhLocal = !localStorage.getItem('test-zh-online');
  const voices = [
    { name: 'Google 普通话（中国大陆）', lang: 'zh-CN', localService: zhLocal, default: false, voiceURI: 'zh1' },
    { name: 'Chinese Taiwan', lang: 'zh-TW', localService: zhLocal, default: false, voiceURI: 'zh2' },
    { name: 'English United States', lang: 'en-US', localService: true, default: true, voiceURI: 'en1' },
  ];
  let cur = null, timer = 0;
  const finish = (u, type) => { if (cur !== u) return; cur = null; clearTimeout(timer); const f = type === 'end' ? u.onend : u.onerror; f && f({ error: 'interrupted' }); };
  const fake = {
    getVoices: () => voices, speaking: false, pending: false, paused: false,
    speak(u) { if (cur) finish(cur, 'error'); cur = u; window.__played.push({ t: Date.now(), text: u.text, lang: u.lang, voice: u.voice && u.voice.name, rate: u.rate });
      timer = setTimeout(() => finish(u, 'end'), 250 + 60 * u.text.length / u.rate); },
    cancel() { if (cur) finish(cur, 'error'); }, pause() {}, resume() {},
    addEventListener() {}, removeEventListener() {},
  };
  Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.lang = ''; this.rate = 1; this.voice = null; } };
};

async function setup(opts) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(SPY);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/');
  await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Listener'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  return { ctx, page, errors };
}
const state = page => page.evaluate(() => ({ ...AUD.state }));
const onRow = page => page.evaluate(() => { const li = document.querySelector('#audList li.on'); return li ? +li.dataset.i : -1; });

for (const [label, opts] of [['desktop Chrome', { viewport: { width: 1280, height: 900 } }], ['Android Chrome (Pixel 7)', devices['Pixel 7']]]) {
  test(`Audio tab plays a lesson on ${label}, and works offline`, async () => {
    const { ctx, page, errors } = await setup(opts);
    await page.click('#tab-cards');
    // Flashcard progress before, to prove the Audio tab leaves it alone
    await page.selectOption('#deckSel', 'npcr');
    await page.selectOption('#catSel', 'Lesson 1');
    await page.click('[data-a="next"]'); await page.click('[data-a="next"]');
    const before = await page.evaluate(() => JSON.stringify({ lesson1: S.nav['cards|npcr|Lesson 1|all'], boxes: S.boxes, decks: Object.keys(S.decks) }));

    // Last button, after Still learning and Review
    assert.deepEqual((await page.$$eval('#decks .seg:not(.dirseg) button', bs => bs.map(b => b.textContent.trim()))), ['All cards', 'Still learning', 'Review', 'Audio']);
    await page.click('[data-f="audio"]');
    const lesson = await page.evaluate(() => BUILTIN.npcr.cards.filter(c => c[6] === 'Lesson 1').map(c => c[0]));
    assert.deepEqual(await page.$$eval('#audList li .w', l => l.map(x => x.textContent)), lesson, 'all Lesson 1 words, in deck order');
    assert.match(await page.textContent('.audhead h2'), /NPCR.*Lesson 1/);
    assert.match(await page.textContent('#audPos'), new RegExp(`Word 1 of ${lesson.length}`));

    assert.match(await page.textContent('#view'), /same voice as the Word and Sentence buttons/);

    // Internet off from here on
    await ctx.setOffline(true);
    await page.reload(); await page.waitForFunction(() => typeof ready !== 'undefined' && ready);
    await page.click('#tab-cards');
    assert.equal(await page.getAttribute('[data-f="audio"]', 'aria-pressed'), 'true', 'Audio stays open after reopening');

    // Shorter pauses so the test runs quickly
    await page.evaluate(() => { audSave({ gap1: 0.2, gap2: 0.5 }); render(); });
    await page.click('#audPlay');
    await page.waitForFunction(() => AUD.state.phase === 'zh' && AUD.state.i === 0);
    assert.equal(await onRow(page), 0);
    assert.ok(await page.$('#audList li.on.ph-zh'), 'Chinese word highlighted while spoken');
    await page.waitForFunction(() => AUD.state.phase === 'en' && AUD.state.i === 0, null, { timeout: 15000 });
    assert.ok(await page.$('#audList li.on.ph-en'), 'meaning highlighted while spoken');
    await page.waitForFunction(() => AUD.state.i === 1, null, { timeout: 20000 });
    assert.equal(await onRow(page), 1);
    assert.match(await page.textContent('#audPos'), new RegExp(`Word 2 of ${lesson.length}`));
    const played = await page.evaluate(() => window.__played.slice(0, 2));
    assert.equal(played[0].text, lesson[0]); assert.equal(played[0].lang, 'zh-CN');
    assert.equal(played[1].lang, 'en-US'); assert.equal(played[1].voice, 'English United States');

    // Pause and Resume
    await page.click('#audPause');
    assert.equal((await state(page)).state, 'pause');
    const at = await state(page);
    await page.waitForTimeout(1500);
    const still = await state(page);
    assert.equal(still.i, at.i); assert.equal(still.phase, at.phase);
    assert.equal(await page.isDisabled('#audPause'), true);
    await page.click('#audResume');
    assert.equal((await state(page)).state, 'play');

    // Next, Previous, Replay
    const i0 = (await state(page)).i;
    await page.click('#audNext');
    await page.waitForFunction(i => AUD.state.i === i + 1 && AUD.state.phase === 'zh', i0);
    await page.click('#audPrev');
    await page.waitForFunction(i => AUD.state.i === i && AUD.state.phase === 'zh', i0);
    await page.click('#audReplay');
    await page.waitForFunction(i => AUD.state.i === i && AUD.state.phase === 'zh', i0);

    // Stop
    await page.click('#audStop');
    assert.equal((await state(page)).state, 'stop');
    assert.equal(await page.isDisabled('#audStop'), true);

    // Speed: Chinese at 0.85 like the Word button, times the chosen speed
    await page.click('[data-a="aud-speed"][data-v="1.5"]');
    await page.evaluate(() => { window.__played = []; });
    await page.click('#audReplay');
    await page.waitForFunction(() => window.__played.length > 0);
    assert.equal(+(await page.evaluate(() => window.__played[0].rate)).toFixed(3), 1.275);
    await page.waitForFunction(() => AUD.state.state === 'stop', null, { timeout: 15000 }); // Replay when stopped plays one word

    // Repeat word: stays on the same word
    await page.click('[data-a="aud-speed"][data-v="1"]');
    await page.click('[data-a="aud-rep"][data-v="word"]');
    await page.click('#audList li[data-i="3"]');
    await page.waitForFunction(() => AUD.state.i === 3 && AUD.state.phase === 'gap', null, { timeout: 15000 });
    await page.waitForFunction(() => AUD.state.i === 3 && AUD.state.phase === 'zh', null, { timeout: 15000 });

    // Play once to the end: the last word, then stop
    await page.click('[data-a="aud-rep"][data-v="once"]');
    await page.click(`#audList li[data-i="${lesson.length - 1}"]`);
    await page.waitForFunction(() => AUD.state.phase === 'done' && AUD.state.state === 'stop', null, { timeout: 20000 });
    assert.match(await page.textContent('#audNote'), /Finished/);

    // Repeat this list: wraps from the last word back to the first
    await page.click('[data-a="aud-rep"][data-v="lesson"]');
    await page.click(`#audList li[data-i="${lesson.length - 1}"]`);
    await page.waitForFunction(() => AUD.state.i === 0 && AUD.state.state === 'play', null, { timeout: 20000 });

    // Another lesson: only that lesson's words, and playback stops
    await page.selectOption('#catSel', 'Lesson 2');
    assert.equal((await state(page)).state, 'stop');
    const lesson2 = await page.evaluate(() => BUILTIN.npcr.cards.filter(c => c[6] === 'Lesson 2').map(c => c[0]));
    assert.deepEqual(await page.$$eval('#audList li .w', l => l.map(x => x.textContent)), lesson2);

    // Same Chinese voice and speed as the Word button on a card
    await page.click('[data-a="aud-speed"][data-v="1"]');
    await page.evaluate(() => { window.__played = []; });
    await page.click('#audReplay');
    await page.waitForFunction(() => window.__played.length > 0);
    const audioZh = await page.evaluate(() => window.__played[0]);
    await page.click('#audStop');
    await page.click('[data-f="all"]');
    await page.evaluate(() => { window.__played = []; });
    await page.click('[data-a="listen"]');
    const wordBtn = await page.evaluate(() => window.__played[0]);
    assert.deepEqual([audioZh.voice, audioZh.lang, audioZh.rate], [wordBtn.voice, wordBtn.lang, wordBtn.rate]);
    await page.click('[data-f="audio"]');

    // Leaving the Audio tab stops it; flashcards and progress are unchanged
    await page.click('#audPlay');
    await page.waitForFunction(() => AUD.state.state === 'play');
    await page.click('[data-f="all"]');
    assert.equal((await state(page)).state, 'stop');
    assert.ok(await page.$('[data-a="flip"]'), 'flashcards are back');
    await page.selectOption('#catSel', 'Lesson 1');
    const after = await page.evaluate(() => JSON.stringify({ lesson1: S.nav['cards|npcr|Lesson 1|all'], boxes: S.boxes, decks: Object.keys(S.decks) }));
    assert.equal(after, before);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('with no voices at all, the lesson still moves on', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Quiet'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  await page.click('#tab-cards');
  await page.click('[data-f="audio"]');
  await page.evaluate(() => { audSave({ gap1: 0.2, gap2: 0.5 }); render(); });
  await page.click('#audPlay');
  await page.waitForFunction(() => AUD.state.i >= 2, null, { timeout: 20000 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Audio tab says how to install an offline Chinese voice when the phone has none', async () => {
  const { ctx, page, errors } = await setup(devices['Pixel 7']);
  await page.click('#tab-cards'); await page.click('[data-f="audio"]');
  assert.equal(await page.$('#audVoiceWarn'), null, 'no warning when an offline Chinese voice exists');
  await page.evaluate(() => localStorage.setItem('test-zh-online', '1'));
  await page.reload(); await page.waitForFunction(() => typeof ready !== 'undefined' && ready);
  await page.click('#tab-cards');
  await page.waitForSelector('#audVoiceWarn');
  assert.match(await page.textContent('#audVoiceWarn'), /Install voice data → Chinese/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Windows PC: the Audio tab gives the Windows steps, and with no internet an installed Chinese voice is used', async () => {
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
  const { ctx, page, errors } = await setup({ viewport: { width: 1000, height: 800 }, userAgent: UA });
  await page.evaluate(() => localStorage.setItem('test-zh-online', '1'));
  await page.reload(); await page.waitForFunction(() => typeof ready !== 'undefined' && ready);
  await page.click('#tab-cards'); await page.click('[data-f="audio"]');
  await page.waitForSelector('#audVoiceWarn');
  const t = await page.textContent('#audVoiceWarn');
  assert.match(t, /Windows Settings → Time & language → Speech → Add voices/);
  assert.doesNotMatch(t, /Android/);
  // An online-only voice listed first and an installed one after it: online the first is kept (same as before);
  // offline the installed one is used by the Word button, Audio and Voice reply alike.
  const list = [{ name: 'Microsoft Xiaoxiao Online (Natural)', lang: 'zh-CN', localService: false }, { name: 'Microsoft Huihui', lang: 'zh-CN', localService: true }, { name: 'English', lang: 'en-US', localService: true }];
  assert.equal(await page.evaluate(l => CardAudio.zhDefault(l).name, list), 'Microsoft Xiaoxiao Online (Natural)');
  await ctx.setOffline(true);
  assert.equal(await page.evaluate(l => CardAudio.zhDefault(l).name, list), 'Microsoft Huihui');
  assert.equal(await page.evaluate(l => CardAudio.zhDefault(l.slice(0, 1)).name, list), 'Microsoft Xiaoxiao Online (Natural)', 'no installed voice: still the only one');
  await ctx.setOffline(false);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('NPCR Lessons 15–26 include their supplementary words in All cards, Still learning and Audio', async () => {
  const { ctx, page, errors } = await setup({ viewport: { width: 1000, height: 900 } });
  await page.click('#tab-cards');
  await page.selectOption('#deckSel', 'npcr');
  const counts = await page.evaluate(() => { const o = {}; for (const c of BUILTIN.npcr.cards) if (c[7].startsWith('np2s-')) o[c[6]] = (o[c[6]] || 0) + 1; return o; });
  assert.deepEqual(counts, { 'Lesson 15': 12, 'Lesson 16': 16, 'Lesson 17': 14, 'Lesson 18': 11, 'Lesson 19': 17, 'Lesson 20': 13, 'Lesson 21': 16, 'Lesson 22': 18, 'Lesson 23': 15, 'Lesson 24': 17, 'Lesson 25': 14, 'Lesson 26': 13 });
  // Same card shape as every other card, ids unique, each with an example sentence
  assert.ok(await page.evaluate(() => { const ids = new Set(); return BUILTIN.npcr.cards.every(c => c.length === 8 && c.every(x => typeof x === 'string') && !ids.has(c[7]) && ids.add(c[7])); }));
  assert.ok(await page.evaluate(() => BUILTIN.npcr.cards.filter(c => c[7].startsWith('np2s-')).every(c => c[0] && c[1] && c[2].endsWith(' · supplementary word') && c[3] && c[4] && c[5])));
  await page.selectOption('#catSel', 'Lesson 17');
  const ids = await page.evaluate(() => nav('cards').order);
  assert.equal(ids.length, 28 + 14);
  assert.deepEqual(ids.slice(-14), Array.from({ length: 14 }, (_, i) => 'np2s-17-' + (i + 1)), 'supplementary words come after the lesson words');
  // All cards: jump to the first supplementary word and flip it
  await page.evaluate(() => { nav('cards').pos = 28; render(); });
  assert.equal((await page.textContent('.big.hz')).trim(), '双');
  await page.click('[data-a="flip"]');
  assert.match(await page.textContent('#view'), /pair/);
  assert.match(await page.textContent('#view'), /我买了一双鞋。/);
  // Still learning shows them too
  await page.click('[data-f="learning"]');
  assert.ok((await page.evaluate(() => nav('cards').order)).includes('np2s-17-1'));
  // Audio lists them, in order, after the lesson words
  await page.click('[data-f="audio"]');
  const words = await page.$$eval('#audList li .w', l => l.map(x => x.textContent));
  assert.equal(words.length, 42);
  assert.deepEqual(words.slice(28, 31), ['双', '鞋(子)', '头发']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Advance Chinese book: 462 words in 12 lessons, each with pinyin, meaning and an example sentence', async () => {
  const { ctx, page, errors } = await setup({ viewport: { width: 1000, height: 900 } });
  await page.click('#tab-cards');
  const opts = await page.$$eval('#deckSel option', o => o.map(x => [x.value, x.textContent]));
  assert.deepEqual(opts.find(o => o[0] === 'asc'), ['asc', 'Advance Chinese (462)']);
  // Older books are still there, unchanged
  assert.deepEqual(opts.map(o => o[0]).slice(0, 6), ['starter', 'pat', 'tw', 'npcr', 'bmc', 'gnp']);
  await page.selectOption('#deckSel', 'asc');
  const r = await page.evaluate(() => {
    const c = BUILTIN.asc.cards, per = {}, all = Object.values(BUILTIN).flatMap(d => d.cards.map(x => x[7]));
    for (const x of c) { const n = +x[6].split(' ')[1]; per[n] = (per[n] || 0) + 1; }
    return { per, shape: c.every(x => x.length === 8 && x.every(v => typeof v === 'string' && v)),
      ids: c.every((x, i) => /^asc-\d+-\d+$/.test(x[7])), dup: all.length - new Set(all).size,
      sentHasWord: c.filter(x => !x[0].split('/').some(w => x[3].includes(w.replace(/\(.*?\)/g, '')))).map(x => x[7]) };
  });
  assert.deepEqual(r.per, { 1: 36, 2: 38, 3: 41, 4: 37, 5: 37, 6: 36, 7: 43, 8: 40, 9: 38, 10: 40, 11: 36, 12: 40 });
  assert.ok(r.shape && r.ids); assert.equal(r.dup, 0, 'no id is used twice across all books');
  // Every example uses its word (three use a split verb form, e.g. 输了两天液)
  assert.deepEqual(r.sentHasWord.sort(), ['asc-3-13', 'asc-6-8', 'asc-8-17']);
  // Lessons are listed in order, and a lesson opens on its first word
  const cats = await page.$$eval('#catSel option', o => o.map(x => x.value));
  assert.equal(cats.filter(c => c.startsWith('Lesson ')).length, 12);
  assert.match(cats.find(c => c.startsWith('Lesson 1 ')), /^Lesson 1 · 意思意思就行了/);
  await page.selectOption('#catSel', cats.find(c => c.startsWith('Lesson 12 ')));
  assert.deepEqual((await page.evaluate(() => nav('cards').order)).slice(0, 2), ['asc-12-1', 'asc-12-2']);
  assert.equal((await page.textContent('.big.hz')).trim(), '团圆');
  await page.click('[data-a="flip"]');
  assert.match(await page.textContent('#view'), /to reunite/);
  assert.match(await page.textContent('#view'), /春节是家人团圆的日子。/);
  // Audio plays the lesson in order
  await page.click('[data-f="audio"]');
  const words = await page.$$eval('#audList li .w', l => l.map(x => x.textContent));
  assert.equal(words.length, 40);
  assert.deepEqual(words.slice(0, 3), ['团圆', '上座', '入座']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('GNP Grammer book: 165 sentence patterns in 16 lessons, each with pinyin, meaning, an easy sentence and the newspaper example', async () => {
  const { ctx, page, errors } = await setup({ viewport: { width: 1000, height: 900 } });
  await page.click('#tab-cards');
  const opts = await page.$$eval('#deckSel option', o => o.map(x => [x.value, x.textContent]));
  assert.deepEqual(opts.find(o => o[0] === 'gnpg'), ['gnpg', 'GNP Grammer (165)']);
  // Older books are still there, unchanged and in the same order
  assert.deepEqual(opts.map(o => o[0]).slice(0, 7), ['starter', 'pat', 'tw', 'npcr', 'bmc', 'gnp', 'asc']);
  await page.selectOption('#deckSel', 'gnpg');
  const r = await page.evaluate(() => {
    const c = BUILTIN.gnpg.cards, per = {}, all = Object.values(BUILTIN).flatMap(d => d.cards.map(x => x[7]));
    for (const x of c) { const n = +x[6].split(' ')[1]; per[n] = (per[n] || 0) + 1; }
    return { per, shape: c.every(x => x.length === 9 && x.slice(0, 8).every(v => typeof v === 'string' && v) && x[8].length === 3 && x[8].every(v => typeof v === 'string' && v)),
      ids: c.every(x => /^gnpg-\d+-\d+$/.test(x[7])), dup: all.length - new Set(all).size,
      sameCats: c.every(x => BUILTIN.gnp.cards.some(g => g[6] === x[6])),
      noStar: c.every(x => !/★/.test(x.join(''))), pyTones: c.every(x => /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(x[1] + x[4])) };
  });
  assert.deepEqual(r.per, { 1: 9, 2: 8, 3: 8, 4: 13, 5: 11, 6: 10, 7: 10, 8: 10, 9: 11, 10: 11, 11: 11, 12: 10, 13: 11, 14: 10, 15: 11, 16: 11 });
  assert.ok(r.shape && r.ids && r.sameCats && r.noStar && r.pyTones); assert.equal(r.dup, 0, 'no id is used twice across all books');
  // Lessons are listed in book order and use the same lesson names as the GNP vocabulary book
  const cats = await page.$$eval('#catSel option', o => o.map(x => x.value));
  assert.deepEqual(cats.filter(c => c.startsWith('Lesson ')).map(c => +c.split(' ')[1]), [...Array(16)].map((_, i) => i + 1));
  await page.selectOption('#catSel', cats.find(c => c.startsWith('Lesson 2 ')));
  assert.deepEqual((await page.evaluate(() => nav('cards').order)).slice(0, 2), ['gnpg-2-1', 'gnpg-2-2']);
  await page.selectOption('#catSel', cats.find(c => c.startsWith('Lesson 1 ')));
  assert.equal((await page.textContent('.big.hz')).trim(), '应……邀请，……对……进行……访问');
  await page.click('[data-a="flip"]');
  const v = await page.textContent('#view');
  assert.match(v, /yìng… yāoqǐng/);
  assert.match(v, /at the invitation of A, B pays a/);
  assert.match(v, /应朋友的邀请，我对北京进行了友好访问。/);
  assert.match(v, /From the book \(newspaper\)/);
  assert.match(v, /将于11月18日对中国进行国事访问/);
  assert.match(v, /At the invitation of President Jiang Zemin/);
  // The newspaper example can be played; the dots are read as a short pause
  await page.evaluate(() => { window.__said = []; speechSynthesis.speak = u => window.__said.push(u.text); });
  await page.click('[data-a="listen-b"]');
  await page.click('[data-a="listen"]');
  const said = await page.evaluate(() => window.__said);
  assert.ok(said.some(t => t.startsWith('应国家主席江泽民的邀请')), JSON.stringify(said));
  assert.ok(said.some(t => t === '应，邀请，，对，进行，访问'), JSON.stringify(said));
  // Audio plays the lesson's patterns in order
  await page.click('[data-f="audio"]');
  const words = await page.$$eval('#audList li .w', l => l.map(x => x.textContent));
  assert.equal(words.length, 9);
  assert.deepEqual(words.slice(0, 2), ['应……邀请，……对……进行……访问', '邀请……访问，……接受了邀请']);
  // Still learning shows the same cards
  await page.click('[data-f="learning"]');
  assert.equal((await page.textContent('.big.hz')).trim(), '应……邀请，……对……进行……访问');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('NPCR2 Grammar book: 37 grammar points in Lessons 15–26; front shows only the pattern, flip opens the detailed notes', async () => {
  const { ctx, page, errors } = await setup({ viewport: { width: 1000, height: 900 } });
  await page.click('#tab-cards');
  const opts = await page.$$eval('#deckSel option', o => o.map(x => [x.value, x.textContent]));
  assert.deepEqual(opts.find(o => o[0] === 'npcr2g'), ['npcr2g', 'NPCR2 Grammar (37)']);
  // Older books are still there, unchanged and in the same order
  assert.deepEqual(opts.map(o => o[0]).slice(0, 8), ['starter', 'pat', 'tw', 'npcr', 'bmc', 'gnp', 'asc', 'gnpg']);
  await page.selectOption('#deckSel', 'npcr2g');
  const r = await page.evaluate(() => {
    const c = BUILTIN.npcr2g.cards, per = {}, all = Object.values(BUILTIN).flatMap(d => d.cards.map(x => x[7]));
    for (const x of c) { const n = +x[6].split(' ')[1]; per[n] = (per[n] || 0) + 1; }
    return { per, shape: c.every(x => x.length === 10 && x.slice(0, 8).every(v => typeof v === 'string' && v) && x[8] === null && /^<(p|table)>/.test(x[9])),
      safe: c.every(x => !/<(script|img|iframe|a)\b|on\w+=/i.test(x[9])),
      ids: c.every(x => /^npcr2g-\d+-\d+$/.test(x[7])), dup: all.length - new Set(all).size,
      other: Object.entries(BUILTIN).filter(([k]) => !['npcr1g', 'npcr2g', 'npcr3g'].includes(k)).every(([, d]) => d.cards.every(x => x.length <= 9)) };
  });
  assert.deepEqual(r.per, { 15: 4, 16: 3, 17: 3, 18: 3, 19: 3, 20: 2, 21: 3, 22: 3, 23: 3, 24: 3, 25: 4, 26: 3 });
  assert.ok(r.shape && r.safe && r.ids && r.other); assert.equal(r.dup, 0, 'no id is used twice across all books');
  const cats = await page.$$eval('#catSel option', o => o.map(x => x.value));
  assert.deepEqual(cats.filter(c => c.startsWith('Lesson ')).map(c => +c.split(' ')[1]), [...Array(12)].map((_, i) => i + 15));
  await page.selectOption('#catSel', cats.find(c => c.startsWith('Lesson 15 ')));
  // Front: only the main grammar, no notes
  assert.equal((await page.textContent('.big.hz')).trim(), 'V + 得 + 很 + Adj');
  assert.equal(await page.$('.notes'), null);
  // Back: name, key example and the detailed notes, already open
  await page.click('[data-a="flip"]');
  const v = await page.textContent('#view');
  assert.match(v, /Complement of state/);
  assert.match(v, /他汉语说得很流利。/);
  assert.ok(await page.$eval('details.notes', d => d.open));
  assert.match(await page.textContent('details.notes'), /What it does\..*Pattern A.*Teaching notes/s);
  assert.ok(await page.$('details.notes .tw table'), 'pattern tables are shown');
  // Other books show no notes
  await page.selectOption('#deckSel', 'gnpg');
  await page.click('[data-a="flip"]');
  assert.equal(await page.$('.notes'), null);
  // Still learning and Audio list the points
  await page.selectOption('#deckSel', 'npcr2g');
  await page.selectOption('#catSel', cats.find(c => c.startsWith('Lesson 25 ')));
  await page.click('[data-f="learning"]');
  assert.equal((await page.textContent('.big.hz')).trim(), 'V + 着');
  await page.click('[data-f="audio"]');
  const words = await page.$$eval('#audList li .w', l => l.map(x => x.textContent));
  assert.equal(words.length, 4);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('NPCR1 Grammar book: 33 grammar points in Lessons 1–14, listed before NPCR2 Grammar; flip opens the detailed notes', async () => {
  const { ctx, page, errors } = await setup({ viewport: { width: 1000, height: 900 } });
  await page.click('#tab-cards');
  const opts = await page.$$eval('#deckSel option', o => o.map(x => [x.value, x.textContent]));
  assert.deepEqual(opts.find(o => o[0] === 'npcr1g'), ['npcr1g', 'NPCR1 Grammar (33)']);
  const keys = opts.map(o => o[0]);
  assert.equal(keys.indexOf('npcr1g') + 1, keys.indexOf('npcr2g'));
  await page.selectOption('#deckSel', 'npcr1g');
  const r = await page.evaluate(() => {
    const c = BUILTIN.npcr1g.cards, per = {}, all = Object.values(BUILTIN).flatMap(d => d.cards.map(x => x[7]));
    for (const x of c) { const n = +x[6].split(' ')[1]; per[n] = (per[n] || 0) + 1; }
    return { per, shape: c.every(x => x.length === 10 && x.slice(0, 8).every(v => typeof v === 'string' && v) && x[8] === null && /^<(p|table|ul)>/.test(x[9])),
      safe: c.every(x => !/<(script|img|iframe|a)\b|on\w+=/i.test(x[9])), ids: c.every(x => /^npcr1g-\d+-\d+$/.test(x[7])), dup: all.length - new Set(all).size };
  });
  assert.deepEqual(r.per, { 1: 1, 2: 2, 4: 1, 5: 1, 6: 1, 7: 4, 8: 4, 9: 4, 10: 3, 11: 4, 12: 3, 13: 3, 14: 2 });
  assert.ok(r.shape && r.safe && r.ids); assert.equal(r.dup, 0, 'no id is used twice across all books');
  const cats = await page.$$eval('#catSel option', o => o.map(x => x.value));
  assert.deepEqual(cats.filter(c => c.startsWith('Lesson ')).map(c => +c.split(' ')[1]), [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  await page.selectOption('#catSel', cats.find(c => c.startsWith('Lesson 7 ')));
  assert.equal((await page.textContent('.big.hz')).trim(), '…的 + noun');
  assert.equal(await page.$('.notes'), null);
  await page.click('[data-a="flip"]');
  assert.match(await page.textContent('#view'), /Attributives expressing possession/);
  assert.ok(await page.$eval('details.notes', d => d.open));
  for (let i = 0; i < 3; i++) await page.click('[data-a="next"]');
  assert.equal((await page.textContent('.big.hz')).trim(), 'S + 也 + 都 + V');
  await page.click('[data-a="flip"]');
  // 7.4: the table that crosses a page in the guide is one table here
  assert.match(await page.textContent('details.notes'), /Rule 1.*Rule 2.*Rule 3.*Teaching notes/s);
  assert.match(await page.textContent('details.notes'), /丁力波.*林娜.*我们也都很/s);
  await page.click('[data-f="audio"]');
  assert.equal((await page.$$('#audList li')).length, 4);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('NPCR3 Grammer book: 47 grammar points in Lessons 27–38, listed after NPCR2 Grammar; flip opens the detailed notes', async () => {
  const { ctx, page, errors } = await setup({ viewport: { width: 1000, height: 900 } });
  await page.click('#tab-cards');
  const opts = await page.$$eval('#deckSel option', o => o.map(x => [x.value, x.textContent]));
  assert.deepEqual(opts.find(o => o[0] === 'npcr3g'), ['npcr3g', 'NPCR3 Grammer (47)']);
  const keys = opts.map(o => o[0]);
  assert.deepEqual(keys.slice(keys.indexOf('npcr1g'), keys.indexOf('npcr1g') + 3), ['npcr1g', 'npcr2g', 'npcr3g']);
  await page.selectOption('#deckSel', 'npcr3g');
  const r = await page.evaluate(() => {
    const c = BUILTIN.npcr3g.cards, per = {}, all = Object.values(BUILTIN).flatMap(d => d.cards.map(x => x[7]));
    for (const x of c) { const n = +x[6].split(' ')[1]; per[n] = (per[n] || 0) + 1; }
    return { per, shape: c.every(x => x.length === 10 && x.slice(0, 8).every(v => typeof v === 'string' && v) && x[8] === null && /^<(p|table|ul)>/.test(x[9])),
      safe: c.every(x => !/<(script|img|iframe|a)\b|on\w+=/i.test(x[9])), ids: c.every(x => /^npcr3g-\d+-\d+$/.test(x[7])), dup: all.length - new Set(all).size };
  });
  assert.deepEqual(r.per, { 27: 4, 28: 4, 29: 4, 30: 4, 31: 4, 32: 3, 33: 4, 34: 5, 35: 4, 36: 4, 37: 4, 38: 3 });
  assert.ok(r.shape && r.safe && r.ids); assert.equal(r.dup, 0, 'no id is used twice across all books');
  const cats = await page.$$eval('#catSel option', o => o.map(x => x.value));
  assert.deepEqual(cats.filter(c => c.startsWith('Lesson ')).map(c => +c.split(' ')[1]), [...Array(12)].map((_, i) => i + 27));
  await page.selectOption('#catSel', cats.find(c => c.startsWith('Lesson 37 ')));
  assert.equal((await page.textContent('.big.hz')).trim(), 'V + 下去 (keep on)');
  assert.equal(await page.$('.notes'), null);
  await page.click('[data-a="flip"]');
  assert.match(await page.textContent('#view'), /有意思，请说下去。/);
  assert.ok(await page.$eval('details.notes', d => d.open));
  assert.match(await page.textContent('details.notes'), /Teaching notes/);
  await page.click('[data-f="audio"]');
  assert.equal((await page.$$('#audList li')).length, 4);
  assert.deepEqual(errors, []);
  await ctx.close();
});
