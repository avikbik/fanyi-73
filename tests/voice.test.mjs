// Tests for phase 3: voice packs (download, check, keep offline) and the on-device speed test.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';
import { patchSherpa } from '../tools/build-voice.mjs';

const SITE = resolve('_site');

test('sherpa glue is patched to skip Node-only file system code in the browser', () => {
  const src = readFileSync(new URL('../node_modules/sherpa-onnx/sherpa-onnx-wasm-nodejs.js', import.meta.url), 'utf8');
  const out = patchSherpa(src);
  assert.ok(out.includes('if(ENVIRONMENT_IS_NODE){var _wrapNodeError='));
  assert.ok(!out.includes('NODERAWFS is currently only supported'));
  assert.throws(() => patchSherpa('nothing here'), /glue changed/);
});

test('every voice pack file in the manifest is in the built site, sent compressed, and unpacks to the same checked file', () => {
  const m = JSON.parse(readFileSync(join(SITE, 'models/manifest.json'), 'utf8'));
  const src = JSON.parse(readFileSync('app/models/manifest.json', 'utf8'));
  // Hindi app packs (asr-hi, tr-en-hi, tr-hi-en, ocr-hi, hi-data, hi-voice) are offered only to people who switch to Hindi.
  const HI = ['asr-hi', 'tr-en-hi', 'tr-hi-en', 'ocr-hi', 'hi-data', 'hi-voice'];
  assert.deepEqual(m.packs.map(p => p.id).filter(id => !HI.includes(id) || id === 'hi-voice'), ['engine', 'asr-para', 'punct', 'asr-en', 'asr-sv', 'tr-engine', 'tr-zh-en', 'tr-en-zh', 'mt-zh-en', 'mt-en-zh', 'tts-zh', 'ocr-v5', 'strokes'].concat(m.packs.some(p => p.id === 'hi-voice') ? ['hi-voice'] : []));
  for (const id of HI.slice(0, 5)) assert.ok(m.packs.some(p => p.id === id), id);
  // The old translator is kept online only for phones that have it, and is never offered for download.
  assert.deepEqual(m.packs.filter(p => p.legacy).map(p => p.id), ['mt-zh-en', 'mt-en-zh']);
  let dl = 0, all = 0, hiDl = 0;
  for (const p of m.packs) {
    let total = 0;
    // Packs already on a phone stay valid: same revision, sizes and checksums as the plain files.
    const s0 = src.packs.find(x => x.id === p.id);
    if (s0) { assert.equal(p.revision, s0.revision, p.id); assert.deepEqual(p.files.map(f => [f.name, f.bytes, f.sha256]), s0.files.map(f => [f.name, f.bytes, f.sha256]), p.id); }
    // Old translator packs: only listed (for phones that still have them); their 500 MB of files are not published.
    if (p.legacy) { assert.ok(p.unpublished && !existsSync(join(SITE, 'models', p.id)), `${p.id} files not published`); continue; }
    for (const f of p.files) {
      const parts = f.gz ? (f.gz.parts || [f.name + '.gz']) : f.parts ? f.parts.map(x => x.name || x) : [f.name];
      const buf = Buffer.concat(parts.map(n => readFileSync(join(SITE, 'models', p.id, n))));
      for (const n of parts) assert.ok(statSync(join(SITE, 'models', p.id, n)).size < 100e6, `${n} is under GitHub's 100 MB limit`);
      if (f.gz) assert.equal(buf.length, f.gz.bytes, `${p.id}/${f.name}.gz`);
      const raw = f.gz ? gunzipSync(buf) : buf;
      assert.equal(raw.length, f.bytes, `${p.id}/${f.name}`);
      assert.equal(createHash('sha256').update(raw).digest('hex'), f.sha256, `${p.id}/${f.name} unpacks to the checked file`);
      assert.ok(!existsSync(join(SITE, 'models', p.id, f.name)) || !f.gz, `${p.id}/${f.name}: only the compressed copy is published`);
      total += f.bytes;
    }
    assert.equal(total, p.bytes, p.id);
    // The built-in Chinese voice (tts-zh) is only for the PC/CD copy, so phones never download it.
    if (!p.legacy && p.id !== 'tts-zh' && !HI.includes(p.id)) { dl += p.dl; all += p.bytes; }
    if (HI.includes(p.id)) hiDl += p.dl;
  }
  // The punctuation pack keeps only the words it needs; everything together downloads in well under 500 MB.
  assert.ok(m.packs.find(p => p.id === 'punct').bytes < 25e6, 'punctuation pack is small');
  assert.ok(dl < 500e6 && dl < all * 0.75, `download ${dl} of ${all}`);
  // Switching to Hindi adds well under 150 MB.
  assert.ok(hiDl < 150e6, `Hindi packs ${hiDl}`);
});

let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  // The sample page becomes the camera picture: draw it on a dark table in a browser and save it as a Y4M video.
  const b0 = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const p0 = await b0.newPage(); await p0.goto(srv.url + '/fanyi-73/manifest.webmanifest');
  const yuv = await p0.evaluate(async () => {
    const W = 1280, H = 960, img = await createImageBitmap(await (await fetch('voice/test-page.jpg')).blob());
    const c = new OffscreenCanvas(W, H), g = c.getContext('2d'); g.fillStyle = '#3b3530'; g.fillRect(0, 0, W, H);
    g.drawImage(img, (W - img.width * 0.9) / 2, (H - img.height * 0.9) / 2, img.width * 0.9, img.height * 0.9);
    const d = g.getImageData(0, 0, W, H).data, out = new Uint8Array(W * H * 3 / 2);
    for (let i = 0; i < W * H; i++) out[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) { const i = ((y * 2) * W + x * 2) * 4, r = d[i], gg = d[i + 1], b = d[i + 2];
      out[W * H + y * W / 2 + x] = 128 - 0.169 * r - 0.331 * gg + 0.5 * b; out[W * H * 5 / 4 + y * W / 2 + x] = 128 + 0.5 * r - 0.419 * gg - 0.081 * b; }
    return Array.from(out);
  });
  await b0.close();
  const y4m = join(tmpdir(), 'fanyi-camera.y4m');
  writeFileSync(y4m, Buffer.concat([Buffer.from('YUV4MPEG2 W1280 H960 F15:1 Ip A1:1 C420jpeg\nFRAME\n'), Buffer.from(yuv)]));
  // The test clip plays as the microphone, so the live interpreter can be tested without a person speaking.
  const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + resolve('app/voice/test-zh-en.wav'), '--use-file-for-fake-video-capture=' + y4m];
  browser = await chromium.launch({ args, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
});
after(async () => { await browser?.close(); srv?.close(); });

// Stand-in for the phone's speech voices (the test browser has none): records what Voice reply would say and
// finishes each sentence after a short time, like a phone voice does.
const VOICES = () => {
  window.__played = [];
  const voices = [{ name: 'Google 普通话（中国大陆）', lang: 'zh-CN', localService: true, default: false, voiceURI: 'zh1' },
    { name: 'English United States', lang: 'en-US', localService: true, default: true, voiceURI: 'en1' }];
  let cur = null, timer = 0;
  const finish = (u, type) => { if (cur !== u) return; cur = null; clearTimeout(timer); const f = type === 'end' ? u.onend : u.onerror; f && f({ error: 'interrupted' }); };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
    getVoices: () => voices, speaking: false, pending: false, paused: false, addEventListener() {}, removeEventListener() {}, pause() {}, resume() {},
    speak(u) { if (cur) finish(cur, 'error'); if (!u.text.trim()) return; cur = u; window.__played.push({ text: u.text, lang: u.lang, voice: u.voice && u.voice.name, rate: u.rate });
      timer = setTimeout(() => finish(u, 'end'), 300 + 80 * u.text.length / u.rate); },
    cancel() { if (cur) finish(cur, 'error'); } } });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.lang = ''; this.rate = 1; this.voice = null; this.volume = 1; } };
};

test('download all packs, run the speed test, then run it again offline', { timeout: 900000 }, async () => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  await ctx.addInitScript(VOICES);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/');
  if (!(await page.$('#auPw2'))) await page.click('[data-a="auth-up"]');
  await page.fill('#auName', 'Voice'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => ready);
  // Before the packs are downloaded, Say it on a card points to the speech pack.
  await page.click('#tab-cards'); await page.click('[data-a="flip"] >> nth=0');
  await page.click('[data-a="say-open"]'); await page.click('[data-a="say-go"]');
  await page.waitForSelector('#sayPanel [data-a="go-lib"]', { timeout: 30000 });
  assert.match(await page.textContent('#sayPanel'), /offline speech pack/);
  await page.click('#tab-lib');
  // Before the packs are downloaded, the Interpreter tab points to them.
  await page.click('#tab-int');
  await page.waitForSelector('[data-a="go-lib"]', { timeout: 30000 });
  await page.click('[data-a="go-lib"]');
  await page.waitForSelector('[data-a="vp-all"]', { timeout: 30000 });
  // The packs download by themselves (as on a learner's first open; automated browsers need this switch).
  await page.evaluate(() => { localStorage.setItem('fanyi-auto-test', '1'); autoStart(); });
  await page.waitForSelector('#autoBanner #apMeter', { timeout: 30000 });
  await page.click('#tab-cards');
  assert.ok(await page.$('#autoBanner'), 'the download banner shows on other tabs too');
  await page.click('#tab-lib');
  await page.waitForFunction(() => VP.list.filter(x => !x.legacy).length === 10 && VP.list.every(x => x.current === !x.legacy) && !VP.busy, null, { timeout: 600000 });
  await page.waitForFunction(() => !AUTO.on && !document.getElementById('autoBanner'));
  assert.equal(await page.$$eval('[data-a="vp-get"]', l => l.length), 0, 'old packs are not offered');
  assert.equal(await page.evaluate(() => VP.err), '');

  const runTest = async () => {
    await page.click('[data-a="vp-test"]');
    await page.waitForFunction(() => !VP.testing && VP.log.length > 1, null, { timeout: 600000 });
    return page.evaluate(() => VP.log.join('\n'));
  };
  let log = await runTest();
  assert.match(log, /Done/, log);
  assert.match(log, /international relations/i, log);
  assert.match(log, /国际关系/, log);
  assert.match(log, /Accurate Chinese: [\d.]+ s recognised[^\n]*\n  heard: 昨天是/, log);
  // The two speech models show as one speech pack.
  assert.equal(await page.$$eval('#voiceBox .dname', l => l.filter(d => /Speech recognition \(Chinese \+ English, with accurate Chinese\)/.test(d.textContent)).length), 1);
  assert.doesNotMatch(await page.textContent('#voiceBox'), /SenseVoice, part of/);

  // Airplane mode: everything must come from the device.
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => ready);
  await page.click('#tab-lib');
  await page.waitForFunction(() => VP.ready, null, { timeout: 30000 });
  log = await runTest();
  assert.match(log, /Done/, log);
  assert.match(log, /国际关系/, log);

  // Camera reading, offline: the sample photo is read on the device, accurately.
  await page.click('[data-a="vp-ocr"]');
  await page.waitForFunction(() => !VP.testing && VP.log.length > 1, null, { timeout: 300000 });
  log = await page.evaluate(() => VP.log.join('\n'));
  console.log(log);
  assert.match(log, /Done/, log);
  assert.match(log, /国务院总理作政府工作报告/, log);
  const wrong = [...log.matchAll(/([\d.]+)% characters wrong/g)].map(x => +x[1]);
  assert.equal(wrong.length, 2, log); assert.ok(wrong.every(x => x < 12), log);

  // Camera translator, still offline: Interpreter → Camera, photograph the page, read and translate it.
  const stored = () => page.evaluate(async () => {
    const dump = (name) => new Promise(res => { const r = indexedDB.open(name); r.onsuccess = () => { const db = r.result, out = [];
      const t = db.transaction(db.objectStoreNames, 'readonly'); for (const n of db.objectStoreNames) { const q = t.objectStore(n).getAllKeys(); q.onsuccess = () => out.push(...q.result.map(k => n + ':' + k)); }
      t.oncomplete = () => { db.close(); res(out.sort()); }; }; });
    const ls = Object.keys(localStorage).map(k => k + '=' + localStorage.getItem(k).length);
    const cached = (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => r.url)))).flat().sort();
    return { idb: [...await dump('fanyi-73'), ...await dump('fanyi-73-models')], ls, cached };
  });
  const before = await stored();
  const external = []; page.on('request', r => { if (!r.url().startsWith(srv.url) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) external.push(r.url()); });
  await page.click('#tab-int');
  await page.click('[data-a="int-sub"][data-s="cam"]');
  await page.waitForSelector('#camPanel .camready b');
  assert.match(await page.textContent('#camPanel .camready'), /Offline ready/);
  await page.click('[data-a="cam-open"]');
  await page.waitForFunction(() => { const v = document.querySelector('#camStage video'); return v && v.videoWidth > 0; }, null, { timeout: 30000 });
  assert.equal(await page.evaluate(() => Camera.state.stream.getVideoTracks()[0].readyState), 'live');
  await page.click('[data-a="cam-shot"]');
  await page.waitForSelector('#camStage canvas');
  assert.equal(await page.evaluate(() => Camera.state.stream), null, 'camera is off after capture');
  // Crop to the page (straightening it), enhance, then translate.
  await page.click('[data-a="cam-crop"]');
  await page.evaluate(() => { Camera.state.crop = [[60, 230], [1220, 230], [1220, 730], [60, 730]]; });
  await page.click('[data-a="cam-cropok"]');
  assert.deepEqual(await page.evaluate(() => [Camera.state.cv.width, Camera.state.cv.height]), [1160, 500]);
  await page.click('[data-a="cam-enh"]');
  await page.click('[data-a="cam-go"]');
  await page.waitForFunction(() => Camera.state.sents.length && !Camera.state.busy, null, { timeout: 180000 });
  const cam = await page.evaluate(() => ({ lines: Camera.state.lines.map(l => l.text), sents: Camera.state.sents.map(s => [s.dir, s.src, s.out, s.state]) }));
  console.log('camera read:', JSON.stringify(cam, null, 1));
  assert.ok(cam.lines.length >= 4, JSON.stringify(cam.lines));
  assert.ok(cam.lines.join('').includes('国务院总理作政府工作报告'), cam.lines.join('\n'));
  assert.ok(cam.sents.length >= 2 && cam.sents.every(s => s[0] === 'zh-en' && s[3] === 'done' && s[2]), JSON.stringify(cam.sents));
  assert.match(cam.sents.map(s => s[2]).join(' '), /Prime Minister|Premier|State Council|government/i);
  assert.ok(await page.$('#camPanel polygon.ln'), 'boxes drawn over the photo');
  if (process.env.CAMSHOT) { await page.setViewportSize({ width: 412, height: 2400 }); await page.screenshot({ path: process.env.CAMSHOT }); await page.setViewportSize({ width: 412, height: 839 }); }
  // Correct a line, translate again: only that sentence is translated again.
  const n0 = await page.evaluate(() => Camera.state.n);
  await page.fill('#camL0', '欢迎光临');
  await page.click('[data-a="cam-go"]');
  await page.waitForFunction(() => !Camera.state.busy && Camera.state.sents.every(s => s.state === 'done'), null, { timeout: 120000 });
  assert.equal(await page.evaluate(() => Camera.state.sents[0].src.startsWith('欢迎光临')), true);
  assert.ok(await page.evaluate(n0 => Camera.state.n - n0, n0) <= 2, 'unchanged sentences come from memory');
  // While the text is being read the screen never locks: Choose photo opens the chooser (again and again, as after
  // backing out of it), and Cancel stops the reading.
  await page.evaluate(() => { Camera.state.lines = []; });
  await page.click('[data-a="cam-go"]');
  await page.waitForSelector('[data-a="cam-cancel"]');
  for (let i = 0; i < 2; i++) await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), page.click('[data-a="cam-pick"]')]);
  assert.equal(await page.$$eval('input[type=file]', l => l.length), 1, 'one picker in the page');
  await page.click('[data-a="cam-cancel"]');
  assert.equal(await page.evaluate(() => Camera.state.busy), '');
  assert.ok(await page.$('[data-a="cam-go"]'));
  // A reader that goes quiet is stopped with a clear message instead of hanging; the next try starts a fresh one.
  await page.evaluate(() => { Camera._test.QUIET.ocr = 1; Camera.state.lines = []; });
  await page.click('[data-a="cam-go"]');
  await page.waitForFunction(() => !Camera.state.busy && Camera.state.err, null, { timeout: 10000 });
  assert.match(await page.evaluate(() => Camera.state.err), /took too long/);
  await page.evaluate(() => { Camera._test.QUIET.ocr = 60000; });
  await page.click('[data-a="cam-go"]');
  await page.waitForFunction(() => Camera.state.sents.length && !Camera.state.busy, null, { timeout: 180000 });
  assert.ok(await page.evaluate(() => Camera.state.lines.length >= 4 && !Camera.state.err));
  // A photo chosen from the phone, rotated.
  // Choose photo must really open the phone's file / gallery chooser.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), page.click('[data-a="cam-pick"]')]);
  assert.equal(chooser.isMultiple(), false);
  await chooser.setFiles(resolve('app/voice/test-page.jpg'));
  await page.waitForFunction(() => Camera.state.cv && Camera.state.cv.width === 1340);
  await page.click('[data-a="cam-rot"]');
  assert.deepEqual(await page.evaluate(() => [Camera.state.cv.width, Camera.state.cv.height]), [538, 1340]);
  // Clear, then nothing about the photo is anywhere in storage, and nothing went to the internet.
  await page.click('[data-a="cam-clear"]');
  assert.equal(await page.evaluate(() => Camera.state.cv), null);
  const after = await stored();
  assert.deepEqual(after.idb, before.idb);
  // localStorage: same keys, and none grew by more than a few bytes (the remembered Camera screen choice).
  const sizes = (l) => Object.fromEntries(l.map(x => { const i = x.lastIndexOf('='); return [x.slice(0, i), +x.slice(i + 1)]; }));
  const lb = sizes(before.ls), la = sizes(after.ls);
  assert.deepEqual(Object.keys(la).sort(), Object.keys(lb).sort());
  for (const k in la) assert.ok(la[k] - lb[k] < 100, `${k} grew by ${la[k] - lb[k]} bytes`);
  assert.deepEqual(after.cached.filter(u => !before.cached.includes(u)), []);
  assert.deepEqual(external, []);
  await page.click('[data-a="int-sub"][data-s="live"]');
  await page.click('#tab-lib');

  // Packs are stored once: nothing under models/ is copied into the app's offline cache.
  const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => r.url)))).flat());
  assert.ok(cached.length > 5 && !cached.some(u => u.includes('/models/')), cached.filter(u => u.includes('/models/')).join(' '));

  // Say it on a flashcard, still offline: the test clip plays as the microphone and starts with 昨天是礼拜二.
  await page.evaluate(() => { S.decks.sayt = { name: 'Say it test', cards: [['昨天是礼拜二', "zuótiān shì lǐbài'èr", 'Yesterday was Tuesday', '', '', '', '', 'sayt-1'], ['昨天事礼拜二', "zuótiān shì lǐbài'èr", 'same sounds', '', '', '', '', 'sayt-2'], ['明天是礼拜三', 'míngtiān shì lǐbàisān', 'Tomorrow is Wednesday', '', '', '', '', 'sayt-3']] }; save(); });
  await page.click('#tab-cards');
  await page.selectOption('#deckSel', 'sayt');
  const sayOnce = async () => {
    await page.click('[data-a="flip"] >> nth=0');
    await page.click('[data-a="say-open"]'); await page.click('[data-a="say-go"]');
    await page.waitForFunction(() => SAY.st === 'done', null, { timeout: 60000 });
    return page.evaluate(() => SAY.res);
  };
  let said = await sayOnce();
  // The clip runs on past the card, so the recogniser may add a sound (such as 嗯) after it, depending on when listening stops.
  assert.ok(said.heard.startsWith('昨天是礼拜二'), JSON.stringify(said));
  assert.deepEqual([said.right, said.total], [6, 6]);
  assert.deepEqual(said.items.map(x => x.py), ['zuó', 'tiān', 'shì', 'lǐ', 'bài', 'èr']);
  assert.match(await page.textContent('#sayPanel .sayscore'), /All 6 characters right/);
  // The test clip goes on in English after 昨天是礼拜二, so tones are not judged: the screen asks to say only the card.
  assert.equal(said.toneSkip, true);
  assert.ok(said.items.every(x => !x.tone));
  assert.match(await page.textContent('#sayPanel'), /To check tones, say only the word/);
  await page.click('[data-a="good"]');
  said = await sayOnce();
  assert.equal(said.right, 6, 'a different character with the same sound counts');
  assert.deepEqual(said.items.filter(x => x.same).map(x => [x.ch, x.got]), [['事', '是']]);
  assert.match(await page.textContent('#sayPanel'), /sounds right/);
  await page.click('[data-a="good"]');
  said = await sayOnce();
  assert.deepEqual(said.items.map(x => x.ok), [false, true, true, true, true, false], JSON.stringify(said));
  assert.match(await page.textContent('#sayPanel .sayscore'), /4 of 6 characters right/);
  assert.equal(await page.$$eval('#sayPanel .sy.no', l => l.length), 2);
  // The microphone is off after each try, and moving to another card closes Say it.
  assert.equal(await page.evaluate(() => SAYMIC), null);
  await page.click('[data-a="prev"]');
  assert.equal(await page.$('#sayPanel'), null);
  await page.evaluate(() => { delete S.decks.sayt; S.ui.deck = 'starter'; save(); render(); });

  // Live interpreter, still offline: a typed sentence each way, then the test clip as the microphone.
  // The live interpreter is in its own Interpreter tab (the Speak tab is gone), not in Library.
  assert.equal(await page.$('#tab-prac'), null);
  assert.equal(await page.$('[data-a="live-go"]'), null, 'not in Library');
  await page.click('#tab-int');
  await page.waitForSelector('[data-a="live-go"]');
  await page.fill('#livType', '我想学习国际关系');
  await page.click('[data-a="live-type"]');
  await page.fill('#livType', 'Where is the train station?');
  await page.press('#livType', 'Enter');
  await page.waitForFunction(() => LIV.lines.length === 2 && LIV.lines.every(l => l.state === 'done'), null, { timeout: 120000 });
  const typed = await page.evaluate(() => LIV.lines.map(l => [l.dir, l.out]));
  assert.equal(typed[0][0], 'zh-en'); assert.match(typed[0][1], /international relations/i);
  assert.equal(typed[1][0], 'en-zh'); assert.match(typed[1][1], /火车站|车站/);
  assert.equal(await page.evaluate(() => MTW.kind), 'tr', 'the Firefox translator is used');
  // Voice reply: the Chinese reply gets Voice reply and Slower, the English translation an English button, and the big
  // button reads the newest Chinese reply. Same phone voice and speed as the card Word button.
  assert.equal(await page.locator('#ll2 [data-a="vr-say"]').textContent(), '🔊 Voice reply');
  assert.ok(await page.$('#ll2 [data-a="vr-slow"]'));
  assert.equal(await page.locator('#ll1 [data-a="vr-say"]').textContent(), '🔊 English');
  assert.equal(await page.$('#ll1 [data-a="vr-slow"]'), null);
  assert.match(await page.textContent('#vrBar'), /Voice reply \(last sentence\)/);
  assert.equal(await page.$('#vrVoiceWarn'), null, 'an offline Chinese voice is installed');
  await page.click('#ll2 [data-a="vr-say"]');
  await page.waitForSelector('#ll2 .vrb.on');
  assert.match(await page.textContent('#ll2 .vr'), /Speaking…/);
  await page.waitForSelector('#ll2 [data-a="vr-say"]', { timeout: 15000 });
  await page.click('#ll2 [data-a="vr-slow"]');
  await page.waitForSelector('#ll2 [data-a="vr-say"]', { timeout: 15000 });
  await page.click('#ll1 [data-a="vr-say"]');
  await page.waitForSelector('#ll1 [data-a="vr-say"]', { timeout: 15000 });
  await page.click('#vrBar [data-a="vr-say"]');
  await page.click('#vrBar [data-a="vr-stop"]');
  await page.waitForSelector('#vrBar [data-a="vr-say"]');
  const played = await page.evaluate(() => __played);
  const zh = typed[1][1];
  assert.deepEqual(played.slice(0, 2).map(p => [p.lang, p.voice, p.rate]), [['zh-CN', 'Google 普通话（中国大陆）', 0.85], ['zh-CN', 'Google 普通话（中国大陆）', 0.6]]);
  assert.equal(played[0].text, zh); assert.equal(played[1].text, zh);
  assert.deepEqual([played[2].lang, played[2].voice, played[2].text], ['en-US', 'English United States', typed[0][1]]);
  assert.equal(played[3].text, zh);
  // Speak each reply automatically: a new Chinese reply is read out as soon as it is translated (and the choice is kept).
  await page.check('#vrAuto');
  await page.fill('#livType', 'Thank you, I will take a taxi.');
  await page.press('#livType', 'Enter');
  await page.waitForFunction(() => __played.length >= 5, null, { timeout: 120000 });
  assert.equal(await page.evaluate(() => [__played[4].text === LIV.lines[2].out, LIV.lines[2].dir, S.ui.vrAuto].join()), 'true,en-zh,true');
  // The microphone hears silence while a reply is spoken, so let that reply finish before the live test listens.
  await page.waitForFunction(() => !VR || !VR.muted, null, { timeout: 30000 });
  await page.uncheck('#vrAuto');
  await page.evaluate(() => { LIV.lines.splice(2); IP.lines.splice(2); render(); });
  await page.click('[data-a="live-go"]');
  await page.waitForFunction(() => LIV.on, null, { timeout: 60000 });
  await page.waitForFunction(() => LIV.lines.length >= 3 && LIV.lines.every(l => l.state !== 'translating'), null, { timeout: 120000 });
  await page.click('[data-a="live-go"]');
  await page.waitForFunction(() => !LIV.on && !LIV.busy, null, { timeout: 60000 });
  const heard = await page.evaluate(() => LIV.lines.slice(2).map(l => [l.lang, l.src, l.out, l.state]));
  assert.ok(heard.length >= 1, 'something was heard');
  assert.ok(heard.every(l => l[3] === 'done' && l[2]), JSON.stringify(heard));
  console.log('live interpreter heard:', JSON.stringify(heard));
  // With the English speech pack, English is read by Moonshine, with capitals and punctuation; Paraformer alone
  // hears "the pool" instead of "Nepal".
  const wav = readFileSync(new URL('./fixtures/hello-en.wav', import.meta.url)), pcm = Array.from(new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) >> 1), x => x / 32768);
  const hear = (mode) => page.evaluate(async ([mode, pcm]) => { ASRW.postMessage({ type: 'mode', mode }); return (await ask1(ASRW, { type: 'recognise', id: 'r' + mode, samples: Float32Array.from(pcm) }, 'recognised')).text; }, [mode, pcm]);
  assert.equal(await hear('en-zh'), 'Hello, nice to meet you. My name is David and I come from Nepal.');
  assert.equal(await hear('auto'), 'Hello, nice to meet you. My name is David and I come from Nepal.');
  assert.doesNotMatch(await hear('zh-en'), /Nepal/, 'Chinese-only reading uses Paraformer');
  // With the punctuation pack, Chinese speech gets ，。？ (the words heard stay as they were, for Say it).
  assert.ok(heard.some(l => l[0] === 'zh' && /[，。？]/.test(l[1])), JSON.stringify(heard));
  assert.equal(await page.evaluate(() => ask1(ASRW, { type: 'punctuate', id: 'p1', text: '这件衣服多少钱太贵了能便宜点吗' }, 'punctuated').then(d => d.text)), '这件衣服多少钱？太贵了，能便宜点吗？');
  // The speech pack includes SenseVoice: on a phone with enough memory the interpreter reads each finished sentence
  // with it (its own punctuation); Paraformer still gives the words while speaking, and Say it never uses SenseVoice.
  assert.deepEqual(await page.evaluate(() => IP.modeMsg()), { type: 'mode', mode: 'auto', accurate: true });
  const sv = await page.evaluate(async () => { const m = await ask1(ASRW, { type: 'mode', mode: 'zh-en', accurate: true }, 'moded');
    const t = await ask1(ASRW, { type: 'test', url: new URL('voice/test-zh-en.wav', location.href).href, whole: true }, 'test'); return { m, t }; });
  assert.equal(sv.m.accurate, true); assert.equal(sv.t.accurate, true);
  assert.match(sv.t.text, /^昨天是.*。/, sv.t.text);
  console.log('SenseVoice heard:', sv.t.text, Math.round(sv.t.ms), 'ms for', sv.t.seconds, 's');
  const para = await page.evaluate(async () => { await ask1(ASRW, { type: 'mode', mode: 'zh-en' }, 'moded');
    return ask1(ASRW, { type: 'test', url: new URL('voice/test-zh-en.wav', location.href).href, whole: true }, 'test'); });
  assert.equal(para.accurate, false, 'Say it and the plain mode use Paraformer');
  // Noise: SenseVoice left to guess the language writes Korean ("그."). In 中文 → EN it is told to expect Chinese, and
  // Korean or Japanese letters are never passed on (Paraformer's words are used instead).
  const noisy = await page.evaluate(async () => {
    let x = 12345; const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
    const a = new Float32Array(32000); for (let i = 0; i < a.length; i++) a[i] = (rnd() * 2 - 1) * 0.034;
    const out = {};
    for (const mode of ['zh-en', 'auto']) { await ask1(ASRW, { type: 'mode', mode, accurate: true }, 'moded'); out[mode] = (await ask1(ASRW, { type: 'recognise', id: 'n' + mode, samples: a, whole: true }, 'recognised')).text; }
    await ask1(ASRW, { type: 'mode', mode: 'zh-en' }, 'moded');
    return out;
  });
  for (const t of Object.values(noisy)) assert.doesNotMatch(t, /[\u3040-\u30ff\uac00-\ud7af]/, JSON.stringify(noisy));
  // If the microphone is taken away while listening, the screen says so and the Start button comes back
  await page.click('[data-a="live-go"]');
  await page.waitForFunction(() => LIV.on, null, { timeout: 60000 });
  // While a reply is spoken the microphone is muted (silence goes to speech recognition), then listening carries on.
  await page.evaluate(() => { window.__mute = []; const m = IP.mute.bind(IP); IP.mute = on => { __mute.push(on); m(on); }; });
  await page.click('#ll2 [data-a="vr-say"]');
  assert.equal(await page.evaluate(() => IP.muted), true);
  assert.match(await page.textContent('#livStatus'), /paused while the reply is spoken/);
  await page.waitForFunction(() => IP.muted === false && __mute.join() === 'true,false', null, { timeout: 15000 });
  assert.equal(await page.textContent('#livStatus'), 'Listening');
  await page.evaluate(() => IP._track.dispatchEvent(new Event('ended')));
  await page.waitForFunction(() => !LIV.on && /microphone was turned off/.test(document.getElementById('livStatus').textContent), null, { timeout: 30000 });
  if (process.env.SHOT) await page.locator('#livePanel').screenshot({ path: process.env.SHOT });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a phone with the old translator keeps it until the new one is downloaded and checked, then frees the space', { timeout: 600000 }, async () => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(srv.url + '/fanyi-73/');
  if (!(await page.$('#auPw2'))) await page.click('[data-a="auth-up"]');
  await page.fill('#auName', 'Old'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => ready);
  await page.click('#tab-lib');
  await page.waitForFunction(() => VP.ready, null, { timeout: 30000 });
  await page.evaluate(() => voiceGet(['engine', 'asr-para']));
  await page.waitForFunction(() => vpCur('engine') && vpCur('asr-para') && !VP.busy, null, { timeout: 300000 });
  // As if the old translator packs had been downloaded before this update (their files are not needed for this test).
  await page.evaluate(async () => { for (const p of VP.list.filter(p => p.legacy)) await VoiceStore.putPack(p.id, { id: p.id, revision: p.revision, bytes: p.bytes, at: Date.now() }); await voiceRefresh(); });
  assert.equal(await page.evaluate(() => oldReady() && !trReady() && intReady()), true);
  assert.deepEqual(await page.$$eval('[data-a="vp-get"]', l => l.map(b => b.dataset.p)), ['asr-sv', 'punct', 'asr-en', 'tr-engine', 'tr-zh-en', 'tr-en-zh', 'ocr-v5', 'strokes'], 'old packs are never offered; the speech pack offers only its missing part');
  assert.match(await page.textContent('#voiceBox'), /In use until the new translator is downloaded/);
  // The Interpreter still works with the old translator, and offers the new one.
  await page.click('#tab-int');
  await page.waitForSelector('#trOffer [data-a="vp-tr"]');
  assert.equal(await page.evaluate(() => worker('mt').kind), 'old');
  assert.ok(await page.$('[data-a="live-go"]'));
  await page.click('[data-a="vp-tr"]');
  await page.waitForFunction(() => trReady() && !VP.busy && !VP.list.some(p => p.legacy && p.installed), null, { timeout: 300000 });
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('fanyi-tr-bad'), VP.err, MTW]), [null, '', null], 'old worker dropped, no error');
  await page.waitForSelector('[data-a="live-go"]');
  assert.equal(await page.$('#trOffer'), null);
  await page.fill('#livType', '你好，很高兴认识你。');
  await page.click('[data-a="live-type"]');
  await page.waitForFunction(() => LIV.lines.length === 1 && LIV.lines[0].state === 'done', null, { timeout: 120000 });
  assert.match(await page.evaluate(() => LIV.lines[0].out), /nice|pleas|glad/i);
  assert.equal(await page.evaluate(() => MTW.kind), 'tr');
  await page.click('#tab-lib');
  assert.doesNotMatch(await page.textContent('#voiceBox'), /Old translator/);
  await ctx.close();
});

test('on mobile data the automatic download asks first; iPhones skip the accurate Chinese model', { timeout: 120000 }, async () => {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
  // A phone on mobile data (Chrome on Android reports this; here it is set by hand).
  await ctx.addInitScript(() => {
    localStorage.setItem('fanyi-auto-test', '1');
    Object.defineProperty(navigator, 'connection', { value: { type: 'cellular', saveData: false, addEventListener() {} } });
  });
  const page = await ctx.newPage();
  await page.goto(srv.url + '/fanyi-73/');
  if (!(await page.$('#auPw2'))) await page.click('[data-a="auth-up"]');
  await page.fill('#auName', 'Data'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => ready);
  await page.waitForSelector('#autoAsk', { timeout: 30000 });
  assert.equal(await page.evaluate(() => VP.busy), null, 'nothing downloads before the learner says so');
  const ids = await page.evaluate(() => autoIds());
  assert.ok(ids.includes('asr-para') && ids.includes('tr-zh-en') && !ids.includes('asr-sv'), ids.join());
  assert.deepEqual(ids.slice(0, 2), ['engine', 'asr-para'], 'the interpreter packs come first');
  await page.click('[data-a="auto-wait"]');
  assert.equal(await page.$('#autoAsk'), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('fanyi-auto-data')), 'wait');
  // Asked only once: opening the app again on mobile data doesn't ask again or start.
  await page.reload();
  await page.waitForFunction(() => ready);
  await page.waitForTimeout(4500);
  assert.equal(await page.$('#autoAsk'), null);
  assert.equal(await page.evaluate(() => AUTO.on || !!VP.busy), false);
  await ctx.close();
});
