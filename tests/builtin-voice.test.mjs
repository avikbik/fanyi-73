// Built-in Chinese voice for the PC/CD copy (app/builtin-voice.js + voice/tts-worker.js, 'tts-zh' pack).
// The PC copy uses it only when the PC has no Chinese voice of its own; the website never offers or uses it.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';
import { productCode } from '../hub/core.mjs';

const require = createRequire(import.meta.url);
const L = require('../app/licence.js');
const SITE = resolve('_site'), KEY = 'owner-test-key', MACHINE = 'builtin-voice-test-pc';
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--autoplay-policy=no-user-gesture-required'] });
});
after(async () => { await browser?.close(); srv?.close(); });

async function signUp(page) {
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'PC user'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
}

test('the worker has the same files as the pack in tools/models.json', () => {
  const pack = JSON.parse(readFileSync('tools/models.json', 'utf8')).packs.find(p => p.id === 'tts-zh');
  const src = readFileSync('app/voice/tts-worker.js', 'utf8');
  const files = JSON.parse(src.match(/const FILES = (\[.*\]);/)[1]);
  assert.deepEqual(files.sort(), pack.files.concat(Object.keys(pack.urls)).sort());
});

test('website: no built-in voice offered or used', async () => {
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  assert.equal(await page.evaluate(() => BuiltinVoice.active), false);
  assert.equal(await page.evaluate(() => speechSynthesis.getVoices().some(v => v.builtin)), false);
  assert.equal(await page.evaluate(() => pcPackOk({ id: 'tts-zh' })), false, 'not in the website pack list');
  await ctx.close();
});

test('PC copy with no Chinese voice: the built-in voice speaks the Word button, offline', async () => {
  const pub = await L.publicKeyFrom(KEY), req = await L.requestId(MACHINE), code = await productCode(KEY, 5, req);
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  await ctx.route('**/fanyi-73/edition.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.FANYI_EDITION={pc:true,pub:${JSON.stringify(pub)}};` }));
  await ctx.route('**/__pcid', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: MACHINE }) }));
  // No Chinese voice on this PC (only an English one).
  await ctx.addInitScript(([c, rq]) => {
    localStorage.setItem('fanyi-pc-licence', JSON.stringify({ code: c, n: 5, req: rq, name: 'Test' }));
    const en = Object.getPrototypeOf(speechSynthesis);
    const keep = en.getVoices;
    speechSynthesis.getVoices = function () { return keep.call(this).filter(v => !/^zh/i.test(v.lang)); };
  }, [code, req]);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  await signUp(page);
  assert.equal(await page.evaluate(() => BuiltinVoice.active), true);
  assert.equal(await page.evaluate(() => pcPackOk({ id: 'tts-zh' })), true, 'offered on the PC copy');
  // Set up only the packs this test needs (the real first start sets up all of them by itself).
  await page.evaluate(async () => { await voiceInit(); await voiceGet(['engine', 'tts-zh']); });
  assert.equal(await page.evaluate(() => VP.err || ''), '');
  await page.evaluate(() => BuiltinVoice.refresh());
  await page.waitForFunction(() => BuiltinVoice.have, null, { timeout: 30000 });
  // Offline from here on: the voice comes from the PC alone.
  await ctx.setOffline(true);
  const v = await page.evaluate(() => { const v = CardAudio.zhDefault(); return v && v.name; });
  assert.equal(v, 'Fānyì 73 built-in Chinese voice', 'Word button, Audio and Voice reply share this voice');
  await page.evaluate(() => browserSpeak('你好'));
  await page.waitForFunction(() => BuiltinVoice.last && BuiltinVoice.last.text === '你好', null, { timeout: 60000 });
  const last = await page.evaluate(() => BuiltinVoice.last);
  assert.ok(last.seconds > 0.3 && last.seconds < 3, 'about half a second of speech: ' + last.seconds);
  // A whole utterance plays to the end and says so (the Audio tab and Voice reply wait for this)
  const ended = await page.evaluate(() => new Promise(res => { const u = new SpeechSynthesisUtterance('谢谢'); u.lang = 'zh-CN'; u.voice = CardAudio.zhDefault(); u.rate = 0.85; u.onend = () => res('end'); u.onerror = e => res('error ' + e.error); speechSynthesis.speak(u); setTimeout(() => res('timeout'), 60000); }));
  assert.equal(ended, 'end');
  // Stop works
  const stopped = await page.evaluate(() => new Promise(res => { const u = new SpeechSynthesisUtterance('我们应该和家人共享快乐的时光。'); u.lang = 'zh-CN'; u.onerror = e => res(e.error); u.onend = () => res('end'); speechSynthesis.speak(u); setTimeout(() => speechSynthesis.cancel(), 50); }));
  assert.equal(stopped, 'interrupted');
  // The Audio tab no longer says the PC needs a Chinese voice
  await page.click('#tab-cards'); await page.click('[data-f="audio"]');
  assert.equal(await page.$('#audVoiceWarn'), null);
  await ctx.setOffline(false);
  assert.deepEqual(errors, []);
  await ctx.close();
});
