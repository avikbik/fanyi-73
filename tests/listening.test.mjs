// "Test me on: Listening": the word is played with the phone's Chinese voice; pick it from four cards of the same
// lesson or type its pinyin. Own progress and review dates, apart from the Chinese and English ways.
// The test browser has no voices, so a stand-in speechSynthesis records what would be spoken.
// Run: npm run build && npm test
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

const SPY = () => {
  window.__played = [];
  const voices = localStorage.getItem('test-no-zh') ? [{ name: 'English', lang: 'en-US', localService: true, default: true, voiceURI: 'en1' }]
    : [{ name: 'Chinese', lang: 'zh-CN', localService: true, default: false, voiceURI: 'zh1' }, { name: 'English', lang: 'en-US', localService: true, default: true, voiceURI: 'en1' }];
  const fake = { getVoices: () => voices, speaking: false, pending: false, paused: false,
    speak(u) { window.__played.push({ text: u.text, lang: u.lang, voice: u.voice && u.voice.name, rate: u.rate }); setTimeout(() => u.onend && u.onend({}), 50); },
    cancel() {}, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.lang = ''; this.rate = 1; this.voice = null; } };
};
async function setup(opts) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(SPY);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Listen'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  return { ctx, page, errors };
}
const played = page => page.evaluate(() => window.__played.map(p => [p.text, p.lang, p.voice, p.rate]));

for (const [label, opts] of [['desktop Chrome', { viewport: { width: 1280, height: 900 } }], ['Android Chrome (Pixel 7)', devices['Pixel 7']]]) {
  test(`Listening on ${label}: plays the word, pick from 4 or type pinyin, own progress`, async () => {
    const { ctx, page, errors } = await setup(opts);
    await page.click('#tab-cards'); await page.selectOption('#deckSel', 'npcr'); await page.selectOption('#catSel', 'Lesson 1');
    await page.evaluate(() => { window.__played = []; });
    await page.click('[data-dir="ls"]');
    const card = await page.evaluate(() => curCard());
    assert.deepEqual((await played(page)).pop(), [card[0], 'zh-CN', 'Chinese', 0.85], 'the word plays at once, with the Word button’s voice');
    // four choices from Lesson 1, the right one among them, all different
    const opts4 = await page.$$eval('.lsopt', bs => bs.map(b => b.dataset.id));
    assert.equal(opts4.length, 4); assert.ok(opts4.includes(card[7])); assert.equal(new Set(opts4).size, 4);
    assert.ok(await page.evaluate(ids => ids.every(id => BUILTIN.npcr.cards.find(c => c[7] === id)[6] === 'Lesson 1'), opts4));
    assert.equal(await page.$('.flipzone'), null, 'the word is not shown before answering');
    await page.click('[data-a="ls-play"]'); await page.click('[data-a="ls-slow"]');
    const p = await played(page);
    assert.deepEqual(p.slice(-2).map(x => [x[0], x[3]]), [[card[0], 0.85], [card[0], 0.55]]);
    // a wrong pick: shown at once, then the card; progress only from Again / Got it
    const wrong = opts4.find(id => id !== card[7]);
    await page.click(`.lsopt[data-id="${wrong}"]`);
    assert.match(await page.textContent('.lsres'), /✗ You picked/);
    assert.match(await page.textContent('.panel .mid.hz'), new RegExp(card[0]));
    assert.deepEqual(await page.evaluate(() => S.boxes2.ls), {});
    await page.click('[data-a="again"]');
    assert.deepEqual(await page.evaluate(id => [S.boxes2.ls[id], S.srs2.ls[id].d === Review.dayNum(), Object.keys(S.boxes).length], card[7]), [0, true, 0], 'Listening has its own progress');
    // the next card plays by itself; pick the right one with the keyboard
    const c2 = await page.evaluate(() => curCard());
    assert.equal((await played(page)).pop()[0], c2[0]);
    const k = await page.evaluate(() => LS.opts.indexOf(curCard()[7]) + 1);
    await page.keyboard.press(String(k));
    assert.match(await page.textContent('.lsres'), /✓ Right/);
    await page.click('[data-a="good"]');
    // Type pinyin
    await page.click('[data-a="ls-style"][data-s="type"]');
    const c3 = await page.evaluate(() => curCard());
    const syl = await page.evaluate(py => SayIt.syllables(py).map(s => SayIt.toneless(s) + (SayIt.toneOf(s) % 4 + 1)), c3[1]);
    await page.fill('#lsIn', syl.join(' '));
    await page.press('#lsIn', 'Enter');
    assert.match(await page.textContent('.lsres'), new RegExp(`0 of ${syl.length} syllables right`));
    assert.equal(await page.$$eval('.lssyl .tone', l => l.length), syl.length, 'right sounds, wrong tones');
    await page.click('[data-a="good"]');
    assert.equal(await page.getAttribute('[data-a="ls-style"][data-s="type"]', 'aria-pressed'), 'true', 'answer style is remembered');
    // Daily review follows the Listening schedule
    await page.click('[data-f="review"]');
    assert.match(await page.textContent('#rvCount'), /1 card due today · 10 new/);
    // A grammar card plays its example sentence
    await page.click('[data-f="all"]'); await page.selectOption('#deckSel', 'npcr2g');
    assert.equal((await played(page)).pop()[0], '他汉语说得很流利。');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('Listening says so when the phone has no Chinese voice', async () => {
  const { ctx, page } = await setup({ viewport: { width: 412, height: 900 } });
  await page.evaluate(() => { localStorage.setItem('test-no-zh', '1'); });
  await page.reload(); await page.waitForSelector('#view');
  await page.click('#tab-cards'); await page.click('[data-dir="ls"]');
  assert.match(await page.textContent('.lsfront'), /no Chinese voice/);
  await ctx.close();
});
