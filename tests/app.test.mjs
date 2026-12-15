// Browser tests for Fānyì 73: the copied Hànyǔ 73 features, storage kept apart from
// Hànyǔ 73 on the shared github.io address, and copying accounts over from Hànyǔ 73.
// Run: npm run build && npm test   (set HANYU_SITE to a built Hànyǔ 73 _site folder for the side-by-side tests)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';

const SITE = resolve('_site');
const HANYU = process.env.HANYU_SITE && existsSync(join(process.env.HANYU_SITE, 'index.html')) ? resolve(process.env.HANYU_SITE) : null;
const roots = { '/fanyi-73/': SITE };
if (HANYU) roots['/hanyu-studio/'] = HANYU;

let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve(roots);
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

const FANYI = () => srv.url + '/fanyi-73/';
const HANYU_URL = () => srv.url + '/hanyu-studio/';

async function open(ctx, url) {
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(url);
  await page.waitForSelector('#view');
  return { page, errors };
}
async function signUp(page, name, pw) {
  if (!(await page.$('#auPw2'))) await page.click('[data-a="auth-up"]');
  await page.fill('#auName', name); await page.fill('#auPw', pw); await page.fill('#auPw2', pw);
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
}
async function signIn(page, name, pw) {
  await page.fill('#auName', name); await page.fill('#auPw', pw);
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
}
function backupFile(deckName) {
  const dir = mkdtempSync(join(tmpdir(), 'fy-'));
  const f = join(dir, 'backup.json');
  writeFileSync(f, JSON.stringify({ app: 'hanyu-studio', data: { v: 2, t: 1, decks: { dtest: { name: deckName, added: 1, cards: [['你好', 'nǐ hǎo', 'hello', '', '', '', 'Test', 'dtest-0'], ['翻译', 'fānyì', 'to translate', '', '', '', 'Test', 'dtest-1']] } }, sent: {}, boxes: { 'dtest-0': 3 }, best: {}, nav: {} } }));
  return f;
}
async function openSave(page) {
  // Hànyǔ 73 still has its own Save tab; in Fānyì 73 it is Settings → Save & backup.
  if (await page.$('#tab-save')) { await page.click('#tab-save'); await page.waitForSelector('#restoreIn', { state: 'attached' }); return; }
  await page.click('#tab-lib');
  await page.click('[data-a="save-sub"]');
  await page.waitForSelector('#restoreIn', { state: 'attached' });
}
async function restore(page, file) {
  await openSave(page);
  await page.setInputFiles('#restoreIn', file);
  await page.waitForFunction(() => Object.keys(S.decks).length > 0);
  await page.evaluate(() => flush());
}
async function snapshotHanyu(page) {
  return page.evaluate(async () => {
    const ls = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('hanyu')) ls[k] = localStorage.getItem(k); }
    const names = (await indexedDB.databases()).map(d => d.name);
    let idb = null;
    if (names.includes('hanyu-studio')) {
      idb = await new Promise(res => { const r = indexedDB.open('hanyu-studio'); r.onsuccess = () => {
        const db = r.result, out = {}, t = db.transaction('kv'), s = t.objectStore('kv'), c = s.openCursor();
        c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = JSON.stringify(cur.value); cur.continue(); } else { db.close(); res(out); } };
      }; });
    }
    return { ls, idb, names };
  });
}

for (const [label, opts] of [['desktop Chrome', { viewport: { width: 1280, height: 800 } }], ['Android Chrome (Pixel 7)', devices['Pixel 7']]]) {
  test(`copied features work on ${label}`, async () => {
    const ctx = await browser.newContext(opts);
    const { page, errors } = await open(ctx, FANYI());
    assert.equal(await page.title(), 'Fānyì 73');
    await signUp(page, 'Tester', 'pass1234');
    assert.match(await page.textContent('header h1'), /Fānyì 73/);
    // Cards: flip and rate
    await page.click('#tab-cards');
    await page.click('[data-a="flip"]');
    await page.click('[data-a="good"]');
    // Every tab opens
    for (const t of ['int', 'ana', 'books', 'lib', 'cards']) { await page.click('#tab-' + t); await page.waitForTimeout(100); assert.equal((await page.textContent('footer.credit')).trim(), 'Created by Bikash Thapa CH73'); }
    assert.equal((await page.textContent('#tab-lib')).trim(), 'Settings');
    assert.deepEqual(await page.$$eval('.tabs [role=tab]', bs => bs.map(b => b.textContent.trim())), ['Progress', 'Cards', 'Interpreter', 'Words', 'Library', 'Settings']);
    // Save now lives inside Settings, as "Save & backup"
    await page.click('#tab-lib');
    assert.deepEqual(await page.$$eval('#view .seg [role=tab]', bs => bs.map(b => b.textContent.trim())), ['Settings', 'Account', 'Save & backup', 'Get the app']);
    await page.click('[data-a="save-sub"]');
    assert.equal(await page.getAttribute('#tab-lib', 'aria-selected'), 'true', 'Save & backup is inside Settings');
    assert.match(await page.textContent('#view'), /Save for offline[\s\S]*Backup file/);
    // Restore a Hànyǔ-format backup, then download a backup that Hànyǔ 73 can read
    await restore(page, backupFile('Backup deck'));
    assert.ok(Object.values(await page.evaluate(() => S.decks)).some(d => d.name === 'Backup deck'));
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-a="export"]')]);
    assert.match(dl.suggestedFilename(), /^fanyi-73-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const saved = JSON.parse(readFileSync(await dl.path(), 'utf8'));
    assert.equal(saved.app, 'hanyu-studio');
    assert.equal(saved.data.v, 2);
    // Data survives a reload, under Fānyì's own storage names only
    await page.reload();
    await page.waitForFunction(() => typeof ready !== 'undefined' && ready); // same tab keeps the session
    assert.ok(Object.values(await page.evaluate(() => S.decks)).some(d => d.name === 'Backup deck'));
    const keys = await page.evaluate(async () => ({ ls: Object.keys(localStorage), dbs: (await indexedDB.databases()).map(d => d.name) }));
    assert.ok(keys.ls.every(k => !k.startsWith('hanyu')), 'no hanyu-* localStorage keys: ' + keys.ls);
    assert.ok(keys.dbs.length > 0 && keys.dbs.every(n => n.startsWith('fanyi-73')), 'only fanyi-73* databases: ' + keys.dbs);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('offline worker uses its own cache names and leaves other caches alone', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(FANYI());
  await page.evaluate(async () => { await caches.open('hanyu-other'); await caches.open('fanyi-app-old'); });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  for (let i = 0; i < 100 && !(await page.evaluate(async () => (await caches.keys()).some(k => k.startsWith('fanyi-app-') && k !== 'fanyi-app-old'))); i++) await page.waitForTimeout(200);
  // A new worker removes only its own older app caches
  const names = await page.evaluate(() => caches.keys());
  assert.ok(names.includes('hanyu-other'), 'other app caches kept: ' + names);
  assert.ok(names.every(k => k === 'hanyu-other' || k.startsWith('fanyi-app-') || k.startsWith('fanyi-fonts-')), names.join());
  // Works offline after the first visit
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('#auName');
  await ctx.close();
});

test('copying from Hànyǔ 73 does not create its database when it has none', async () => {
  const ctx = await browser.newContext();
  const { page } = await open(ctx, FANYI());
  await page.evaluate(() => localStorage.setItem('hanyu-users', JSON.stringify([{ id: 'u1', name: 'Ghost', salt: 'AAAAAAAAAAAAAAAAAAAAAA==', hash: 'x' }])));
  await page.reload(); await page.waitForSelector('[data-a="hanyu-import"]');
  await page.click('[data-a="hanyu-import"]');
  await page.waitForSelector('[role=status]');
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).map(d => d.name));
  assert.ok(!dbs.includes('hanyu-studio'), dbs.join());
  await ctx.close();
});

test('Hànyǔ 73 and Fānyì 73 side by side: copy accounts, Hànyǔ 73 unchanged', { skip: !HANYU && 'set HANYU_SITE to a built Hànyǔ 73 site' }, async () => {
  const ctx = await browser.newContext(devices['Pixel 7']);
  // 1. Use Hànyǔ 73 as today: an account with its own deck and progress
  const h = await open(ctx, HANYU_URL());
  await signUp(h.page, 'Asha', 'pass1234');
  await restore(h.page, backupFile('Asha deck'));
  await h.page.click('#tab-cards'); await h.page.click('[data-a="flip"]'); await h.page.click('[data-a="good"]');
  await h.page.evaluate(() => flush());
  await h.page.close(); // Hànyǔ 73 saves once more as it closes
  // 2. Open Fānyì 73 on the same address and copy the account over
  const f = await open(ctx, FANYI());
  const before = await snapshotHanyu(f.page);
  assert.ok(before.idb && Object.keys(before.idb).length);
  await f.page.waitForSelector('[data-a="hanyu-import"]');
  assert.match(await f.page.textContent('#view'), /Asha/);
  await f.page.click('[data-a="hanyu-import"]');
  await f.page.waitForFunction(() => /Copied 1 account/.test(document.body.textContent));
  await signIn(f.page, 'Asha', 'pass1234');
  const fy = await f.page.evaluate(() => ({ decks: Object.values(S.decks).map(d => d.name), boxes: S.boxes }));
  assert.ok(fy.decks.includes('Asha deck'));
  assert.equal(fy.boxes['dtest-0'], 3);
  // 3. Change things in Fānyì 73: Hànyǔ 73's data must not move
  await restore(f.page, backupFile('Fanyi only deck'));
  await f.page.click('#tab-cards'); await f.page.click('[data-a="flip"]'); await f.page.click('[data-a="good"]');
  await f.page.evaluate(() => flush());
  const afterSnap = await snapshotHanyu(f.page);
  assert.deepEqual(afterSnap.ls, before.ls);
  assert.deepEqual(afterSnap.idb, before.idb);
  // The import offer goes away once copied
  await f.page.evaluate(() => logout());
  assert.equal(await f.page.$('[data-a="hanyu-import"]'), null);
  await f.page.close();
  // 4. Hànyǔ 73 still opens with its own data, without Fānyì's deck
  const h2 = await open(ctx, HANYU_URL());
  await signIn(h2.page, 'Asha', 'pass1234');
  const hy = await h2.page.evaluate(() => Object.values(S.decks).map(d => d.name));
  assert.deepEqual(hy, ['Asha deck']);
  assert.deepEqual(h2.errors, []);
  await ctx.close();
});

test('Pleco: import a Pleco file, export it again, and look up words', async () => {
  const ctx = await browser.newContext(devices['Pixel 7']);
  const { page, errors } = await open(ctx, FANYI());
  await signUp(page, 'Pleco', 'pass1234');
  // Import a Pleco export (with traditional characters and a category)
  const dir = mkdtempSync(join(tmpdir(), 'fy-'));
  const f = join(dir, 'My Pleco cards.txt');
  writeFileSync(f, '//HSK/Greetings\n你好\tni3hao3\thello\n我们[我們]\two3men5\twe\n//HSK/Colours\n绿色\tlu:4se4\tgreen\n');
  await page.click('#tab-lib');
  await page.setInputFiles('#fileIn', f);
  await page.click('[data-a="import"]');
  await page.waitForSelector('[data-a="save-deck"]');
  assert.match(await page.textContent('#view'), /3 entries found/);
  await page.click('[data-a="save-deck"]');
  const deck = await page.evaluate(() => Object.entries(S.decks).find(([, d]) => d.name === 'My Pleco cards'));
  assert.ok(deck, 'deck saved');
  const [id, d] = deck;
  assert.deepEqual(d.cards.map(c => [c[0], c[1], c[2], c[6]]), [
    ['你好', 'nǐhǎo', 'hello', 'Greetings'],
    ['我们', 'wǒmen', 'we (traditional: 我們)', 'Greetings'],
    ['绿色', 'lǜsè', 'green', 'Colours'],
  ]);
  // Export the deck back to a Pleco file
  await page.click('#tab-lib');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(`[data-a="pleco-out"][data-d="${id}"]`)]);
  assert.equal(dl.suggestedFilename(), 'My Pleco cards (Pleco).txt');
  assert.equal(readFileSync(await dl.path(), 'utf8'),
    '//My Pleco cards/Greetings\n你好\tni3hao3\thello\n我们\two3men\twe (traditional: 我們)\n//My Pleco cards/Colours\n绿色\tlu:4se4\tgreen\n');
  // A built-in deck exports too
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('[data-a="pleco-out"][data-d="npcr"]')]);
  const npcr = readFileSync(await dl2.path(), 'utf8').split('\n');
  assert.ok(npcr.length > 1300);
  assert.equal(npcr[0], '//NPCR vocabulary (Lessons 1–38)/Lesson 1');
  // Study the new deck: the flipped card offers Pleco and the online dictionary
  await page.click(`[data-a="study"][data-d="${id}"]`);
  await page.click('[data-a="flip"]');
  const href = await page.getAttribute('[data-a="lookup-pleco"]', 'href');
  assert.match(href, /^intent:\/\/x-callback-url\/s\?q=%E.*#Intent;scheme=plecoapi;package=com\.pleco\.chinesesystem;launchFlags=0x10000000;end$/);
  assert.equal(await page.$('[data-a="lookup-web"]'), null, 'no Dictionary button');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Analyse: pinyin, known/learning/new from your decks, add words, works offline', async () => {
  const ctx = await browser.newContext(devices['Pixel 7']);
  const { page, errors } = await open(ctx, FANYI());
  await signUp(page, 'Reader', 'pass1234');
  // Mark 国际关系 (moved from International relations into GNP Lesson 16) as known
  await page.evaluate(() => { const c = BUILTIN.gnp.cards.find(c => c[0] === '国际关系'); S.boxes[c[7]] = 3; save(); });
  await page.click('#tab-ana');
  await page.waitForFunction(() => CED.state === 'ready', null, { timeout: 60000 });
  assert.match(await page.textContent('#view'), /CC-CEDICT 1\.3\.\d+, [\d,]+ entries/);
  await page.fill('#anaText', '我想学习国际关系。我很喜欢冰淇淋！');
  await page.click('[data-a="ana-go"]');
  const toks = await page.evaluate(() => ANA.res.tokens.filter(t => t.han).map(t => [t.w, t.status, t.p]));
  const byWord = Object.fromEntries(toks.map(t => [t[0], t]));
  assert.equal(byWord['国际关系'][1], 'known');
  assert.equal(byWord['学习'][1], 'learning');   // in the Starter or NPCR deck, not yet known
  assert.equal(byWord['冰淇淋'][1], 'new');
  assert.equal(byWord['冰淇淋'][2], 'bīngqílín');
  // Pinyin is shown over the words
  assert.equal(await page.textContent('.tok.known rt'), byWord['国际关系'][2]);
  // Tap the new word: meaning from the dictionary, Pleco link, add to a new deck
  const i = await page.evaluate(() => ANA.res.tokens.findIndex(t => t.w === '冰淇淋'));
  await page.click(`[data-a="ana-tok"][data-i="${i}"]`);
  assert.match(await page.textContent('#anaDetail'), /ice cream/);
  assert.match(await page.getAttribute('#anaDetail [data-a="lookup-pleco"]', 'href'), /^intent:\/\//);
  await page.click('[data-a="ana-add"]');
  const deck = await page.evaluate(() => Object.values(S.decks).find(d => d.name === 'Words from Analyse'));
  assert.deepEqual(deck.cards.map(c => [c[0], c[1], c[6]]), [['冰淇淋', 'bīng qí lín', 'From Analyse']]);
  assert.equal(await page.evaluate(() => ANA.res.tokens.find(t => t.w === '冰淇淋').status), 'learning');
  // Add all remaining new words to the same deck
  const newLeft = await page.evaluate(() => ANA.res.counts.new);
  if (newLeft) { await page.click('[data-a="ana-addall"]'); assert.equal(await page.evaluate(() => ANA.res.counts.new), 0); }
  await page.evaluate(() => flush());
  // Offline: the dictionary comes from the device
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready);
  await page.click('#tab-ana');
  await page.waitForFunction(() => CED.state === 'ready' || CED.state === 'error', null, { timeout: 30000 });
  assert.equal(await page.evaluate(() => CED.state), 'ready');
  await page.fill('#anaText', '关系');
  await page.click('[data-a="ana-go"]');
  assert.match(await page.textContent('.anaout'), /guān/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// Cards: the progress line is a slider. Dragging it jumps to any card; Next/Previous still work.
for (const [label, opts] of [['desktop Chrome', { viewport: { width: 1280, height: 800 } }], ['Android Chrome (Pixel 7)', { ...devices['Pixel 7'] }]]) {
  test(`card slider jumps to any card on ${label}`, async () => {
    const ctx = await browser.newContext(opts);
    const { page, errors } = await open(ctx, FANYI());
    await signUp(page, 'Slider', 'pass1234');
    await page.click('#tab-cards');
    await page.selectOption('#decks select', 'gnp');
    const len = await page.evaluate(() => nav('cards').order.length);
    assert.ok(len > 20, 'sample deck has many cards');
    const box = await page.locator('#scrubIn').boundingBox();
    assert.ok(box.height >= 28, 'slider is easy to touch');
    const y = box.y + box.height / 2, x0 = box.x + 11, x1 = box.x + box.width - 11;
    const target = Math.round(len * 0.6), tx = x0 + (x1 - x0) * (target - 1) / (len - 1);
    if (opts.hasTouch) {
      // Real touch drag through the Chrome DevTools protocol, as a finger would do it
      const cdp = await ctx.newCDPSession(page);
      const t = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      await t('touchStart', x0);
      for (let i = 1; i <= 10; i++) await t('touchMove', x0 + (tx - x0) * i / 10);
      assert.equal(await page.isVisible('#scrubTip'), true, 'card number shows while dragging');
      assert.match(await page.textContent('#scrubTip'), new RegExp(`Card ${target} of ${len}`));
      await t('touchEnd');
    } else {
      await page.mouse.move(x0, y); await page.mouse.down();
      await page.mouse.move(tx, y, { steps: 10 });
      assert.equal(await page.isVisible('#scrubTip'), true, 'card number shows while dragging');
      const tip = await page.textContent('#scrubTip');
      assert.match(tip, new RegExp(`Card ${target} of ${len}`));
      // A background redraw during the drag must not interrupt it
      await page.evaluate(() => render());
      await page.mouse.up();
    }
    await page.waitForFunction(t => nav('cards').pos === t - 1, target);
    const word = await page.evaluate(() => cmap().get(nav('cards').order[nav('cards').pos])[0]);
    assert.equal((await page.textContent('.big.hz')).trim(), word);
    assert.match(await page.textContent('.note:last-of-type'), new RegExp(`Card ${target} of ${len}`));
    assert.equal(await page.isVisible('#scrubTip'), false);
    // Next and Previous still step one card
    await page.click('[data-a="next"]');
    assert.equal(await page.evaluate(() => nav('cards').pos), target);
    await page.click('[data-a="prev"]'); await page.click('[data-a="prev"]');
    assert.equal(await page.evaluate(() => nav('cards').pos), target - 2);
    // Keyboard on the slider (desktop): arrow keys move it one card
    if (!opts.hasTouch) {
      await page.focus('#scrubIn'); await page.keyboard.press('ArrowRight');
      await page.waitForFunction(t => nav('cards').pos === t - 1, target);
    }
    // Position is saved like before
    await page.reload(); await page.waitForFunction(() => typeof ready !== 'undefined' && ready);
    await page.click('#tab-cards');
    assert.equal(await page.evaluate(() => nav('cards').pos), opts.hasTouch ? target - 2 : target - 1);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('opens at once from the saved copy, even on a very slow connection', async () => {
  const ctx = await browser.newContext(devices['Pixel 7']);
  const { page } = await open(ctx, FANYI());
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.reload(); await page.waitForSelector('#auName');
  // Every request now takes 20 s: the app must not wait for them
  await ctx.route('**/*', async r => { await new Promise(x => setTimeout(x, 20000)); r.continue().catch(() => {}); });
  const t = Date.now();
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('#auName');
  assert.ok(Date.now() - t < 6000, `opened in ${Date.now() - t} ms`);
  await ctx.unroute('**/*');
  await ctx.close();
});

test('a new version waits for "Reload", then switches as a whole set', async () => {
  const sw = join(SITE, 'sw.js'), orig = readFileSync(sw, 'utf8');
  const ctx = await browser.newContext(devices['Pixel 7']);
  try {
    const { page, errors } = await open(ctx, FANYI());
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await signUp(page, 'Updater', 'pass1234');
    const old = await page.evaluate(async () => (await caches.keys()).find(k => k.startsWith('fanyi-app-')));
    writeFileSync(sw, orig.replace(/V=P\+(['"])[^'"]+\1/, "V=P+'testnext'"));
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.waitForSelector('#updBanner', { timeout: 30000 });
    // Still the old version until asked
    assert.ok((await page.evaluate(() => caches.keys())).includes(old));
    await Promise.all([page.waitForNavigation(), page.click('[data-a="upd-go"]')]);
    for (let i = 0; i < 100 && !(await page.evaluate(async () => (await caches.keys()).includes('fanyi-app-testnext') && !document.getElementById('updBanner'))); i++) await page.waitForTimeout(200);
    assert.ok(!(await page.evaluate(() => caches.keys())).includes(old));
    // The new version works offline straight away
    await ctx.setOffline(true);
    await page.reload(); await page.waitForSelector('#tab-cards');
    assert.deepEqual(errors, []);
  } finally { writeFileSync(sw, orig); await ctx.close(); }
});

test('backup reminder: shows when due, Later hides it, a backup resets it; Save shows the date and storage state', async () => {
  const ctx = await browser.newContext(devices['Pixel 7']);
  const { page, errors } = await open(ctx, FANYI());
  await signUp(page, 'Saver', 'pass1234');
  await page.click('#tab-cards');
  await page.click('[data-a="flip"]'); await page.click('[data-a="good"]');
  assert.equal(await page.$('#bkBanner'), null, 'no reminder on the first day');
  // Pretend the first progress was three days ago
  await page.evaluate(() => { const k = Object.keys(localStorage).find(k => k.startsWith('fanyi-backup-first')); localStorage.setItem(k, String(Date.now() - 3 * 864e5)); render(); });
  await page.waitForSelector('#bkBanner');
  await page.click('[data-a="bk-later"]');
  assert.equal(await page.$('#bkBanner'), null);
  await page.evaluate(() => { const k = Object.keys(localStorage).find(k => k.startsWith('fanyi-backup-later')); localStorage.setItem(k, '1'); render(); });
  await page.waitForSelector('#bkBanner');
  await Promise.all([page.waitForEvent('download'), page.click('[data-a="bk-now"]')]);
  await page.waitForFunction(() => !document.getElementById('bkBanner'));
  await openSave(page);
  assert.match(await page.textContent('#bkLast'), /today/);
  assert.match(await page.textContent('#view'), /Storage (not )?protected/);
  // Only Fānyì's own storage names
  assert.ok((await page.evaluate(() => Object.keys(localStorage))).every(k => !k.startsWith('hanyu')));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('opening Hànyǔ 73 never removes Fānyì 73\'s offline copy', { skip: !HANYU && 'set HANYU_SITE to a built Hànyǔ 73 site' }, async () => {
  const ctx = await browser.newContext(devices['Pixel 7']);
  const { page } = await open(ctx, FANYI());
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const h = await ctx.newPage(); await h.goto(HANYU_URL());
  await h.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 });
  await h.close();
  const names = await page.evaluate(() => caches.keys());
  assert.ok(names.some(k => k.startsWith('fanyi-app-')), 'Fānyì cache kept: ' + names);
  await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('#auName');
  await ctx.close();
});

test('Forgot password: download the account\'s backup, erase it, create it again and restore everything', async () => {
  const ctx = await browser.newContext(devices['Pixel 7']);
  const { page, errors } = await open(ctx, FANYI());
  await signUp(page, 'Mira', 'pass1234');
  await restore(page, backupFile('Mira deck'));
  await page.evaluate(() => logout());
  await page.click('[data-a="auth-forgot"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-a="auth-backup"][data-n="Mira"]')]);
  assert.match(dl.suggestedFilename(), /^fanyi-73-backup-Mira-\d{4}-\d{2}-\d{2}\.json$/);
  const file = await dl.path();
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).data.decks.dtest, 'backup holds the deck');
  await page.click('[data-a="auth-erase"][data-n="Mira"]'); await page.click('[data-a="auth-erase"][data-n="Mira"]');
  await signUp(page, 'Mira', 'newpass1');
  assert.deepEqual(await page.evaluate(() => Object.keys(S.decks)), [], 'erased');
  await openSave(page); await page.setInputFiles('#restoreIn', file);
  await page.waitForFunction(() => Object.values(S.decks).some(d => d.name === 'Mira deck'));
  assert.equal(await page.evaluate(() => S.boxes['dtest-0']), 3);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('no outside websites: the Chinese font comes from the app and is kept for offline use', async () => {
  const ctx = await browser.newContext(devices['Pixel 7']);
  const outside = [];
  ctx.on('request', r => { if (!r.url().startsWith(srv.url)) outside.push(r.url()); });
  const { page, errors } = await open(ctx, FANYI());
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await signUp(page, 'Fonty', 'pass1234');
  // All pieces of the font end up saved on the device
  const want = JSON.parse(readFileSync(join(SITE, 'fonts/list.json'), 'utf8')).files.length;
  let have = 0;
  for (let i = 0; i < 150 && have < want; i++) {
    have = await page.evaluate(async () => { const k = (await caches.keys()).find(k => k.startsWith('fanyi-fonts-')); return k ? (await (await caches.open(k)).keys()).length : 0; });
    if (have < want) await page.waitForTimeout(200);
  }
  assert.equal(have, want, 'every font piece saved');
  assert.deepEqual(outside, [], 'no requests to other websites');
  // Offline, a character the page never showed before still uses the app's font
  await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('#tab-cards');
  const ok = await page.evaluate(async () => { await document.fonts.load('500 40px "Noto Serif SC"', '鬱'); return document.fonts.check('500 40px "Noto Serif SC"', '鬱'); });
  assert.ok(ok, 'font piece for a new character loads offline');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Chinese is marked as Chinese, new translations are announced, and Settings shows the version', async () => {
  const ctx = await browser.newContext(devices['Pixel 7']);
  const { page, errors } = await open(ctx, FANYI());
  await signUp(page, 'Reader', 'pass1234');
  await page.click('#tab-cards');
  const unmarked = await page.evaluate(() => [...document.querySelectorAll('.hz')].filter(e => !e.closest('[lang^="zh"]')).length);
  assert.equal(unmarked, 0, 'every Chinese element has lang=zh');
  assert.equal(await page.getAttribute('.big.hz, .hz', 'lang'), 'zh-CN');
  // The interpreter's list of translations (shown once voice packs are in) is read out as lines are added
  assert.match(readFileSync(join(SITE, 'index.html'), 'utf8'), /id="livLines" aria-live="polite"/);
  await page.click('#tab-lib');
  assert.match(await page.textContent('#appVersion'), /version \d{4}-\d{2}-\d{2} \([0-9a-z]+\)/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Settings → Account and Get the app: install on this device, the PC/CD version, and share the link', async () => {
  for (const opts of [devices['Pixel 7'], { viewport: { width: 1280, height: 800 } }]) {
    const ctx = await browser.newContext(opts);
    const { page, errors } = await open(ctx, FANYI());
    await signUp(page, 'Getter', 'pass1234');
    await page.click('#tab-lib');
    assert.deepEqual(await page.$$eval('#view [role=tab][data-s]', bs => bs.map(b => b.textContent.trim())), ['Settings', 'Account', 'Save & backup', 'Get the app']);
    await page.click('[data-a="acct-sub"][data-s="acct"]');
    assert.equal(await page.getAttribute('#tab-lib', 'aria-selected'), 'true', 'Account is inside Settings');
    assert.match(await page.textContent('#view'), /Signed in as/);
    await page.click('[data-a="acct-sub"][data-s="get"]');
    const text = await page.textContent('#view');
    if (process.env.SHOTS && opts.isMobile) await page.screenshot({ path: process.env.SHOTS + '/get-the-app.png', fullPage: true });
    assert.match(text, /App icon on your home screen/);
    assert.match(text, /On a computer, with no internet/);
    assert.equal(await page.getAttribute('#getPC a.btn.primary', 'href'), 'https://github.com/avikbik/fanyi-73/releases/download/offline-pc/Fanyi73-Offline.zip');
    assert.match(text, /avikbik\.github\.io\/fanyi-73/);
    // The choice is remembered, and works offline
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await ctx.setOffline(true);
    await page.reload(); await page.waitForFunction(() => typeof ready !== 'undefined' && ready);
    await page.click('#tab-lib');
    await page.click('[data-a="acct-sub"][data-s="get"]');
    assert.match(await page.textContent('#view'), /Downloading it needs an internet connection/);
    await page.click('[data-a="acct-sub"][data-s="acct"]');
    assert.match(await page.textContent('#view'), /Signed in as/);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});
