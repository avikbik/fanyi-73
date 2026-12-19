// Invite-only website (app/access.js + hub /api/join, /api/enter, /api/requests …): a new device must ask Bikash and
// type his 4-digit code; devices that used the app before are not touched; Bikash sees requests live and can remove access.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';
import { startHub } from '../hub/dev-server.mjs';
import { handle, memoryStore, ownerView, fourDigits } from '../hub/core.mjs';

const SITE = resolve('_site');
const KEY = 'owner-test-key';
const DEV = 'abcdef0123456789abcd';

// ---------- the hub's rules ----------
const call = async (store, path, body, { key, now } = {}) => {
  const headers = { 'Content-Type': 'application/json' }; if (key) headers['X-Owner-Key'] = key;
  const r = await handle(new Request('http://hub' + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }), store, { HUB_OWNER_KEY: KEY }, now);
  return { status: r.status, j: await r.json() };
};

test('Hub: ask, approve, wrong tries, right code once, expiry, remove, owner key needed', async () => {
  const s = memoryStore(); let now = 1_800_000_000_000;
  assert.equal((await call(s, '/api/join', { dev: DEV, name: '', contact: '' }, { now })).status, 400, 'name and contact needed');
  assert.equal((await call(s, '/api/join', { dev: 'x', name: 'A', contact: '1' }, { now })).status, 400, 'bad device id');
  let r = await call(s, '/api/join', { dev: DEV, name: 'Asha <b>', contact: '98765 43210', dt: 'android', lang: 'hi' }, { now });
  assert.deepEqual(r.j, { ok: true, status: 'waiting' });
  assert.equal((await call(s, '/api/access?dev=' + DEV, null, { now })).j.status, 'waiting');
  assert.equal((await call(s, '/api/enter', { dev: DEV, code: '1234' }, { now })).j.error, 'waiting', 'no code before approval');

  // Owner only
  assert.equal((await call(s, '/api/requests', null, { now })).status, 401);
  assert.equal((await call(s, '/api/approve', { dev: DEV }, { key: 'wrong', now })).status, 401);
  r = await call(s, '/api/requests', null, { key: KEY, now });
  assert.equal(r.j.list.length, 1);
  assert.equal(r.j.list[0].name, 'Asha b', 'tags removed');
  assert.equal(r.j.list[0].lang, 'hi');
  const last = r.j.last;
  assert.deepEqual((await call(s, '/api/requests?after=' + last, null, { key: KEY, now: now + 5 })).j.same, true, 'nothing new = tiny answer');

  // Approve: 4 digits, 24 hours, 5 tries
  r = await call(s, '/api/approve', { dev: DEV }, { key: KEY, now });
  const code = r.j.code;
  assert.match(code, /^\d{4}$/);
  assert.equal(r.j.status, 'approved');
  const bad = code === '0000' ? '1111' : '0000';
  for (let i = 1; i <= 5; i++) {
    r = await call(s, '/api/enter', { dev: DEV, code: bad }, { now });
    assert.equal(r.status, 403); assert.equal(r.j.error, 'wrong'); assert.equal(r.j.left, 5 - i);
  }
  r = await call(s, '/api/enter', { dev: DEV, code }, { now });
  assert.equal(r.j.error, 'tries', 'right code refused after 5 wrong tries');
  // New code resets the tries; the code only works on the device that asked
  const code2 = (await call(s, '/api/approve', { dev: DEV }, { key: KEY, now })).j.code;
  assert.equal((await call(s, '/api/enter', { dev: 'ffffffffffffffffffff', code: code2 }, { now })).status, 404, 'other device');
  // Expired after 24 hours
  assert.equal((await call(s, '/api/enter', { dev: DEV, code: code2 }, { now: now + 864e5 + 1 })).j.error, 'expired');
  assert.equal((await call(s, '/api/access?dev=' + DEV, null, { now: now + 864e5 + 1 })).j.status, 'waiting');
  const code3 = (await call(s, '/api/approve', { dev: DEV }, { key: KEY, now })).j.code;
  r = await call(s, '/api/enter', { dev: DEV, code: ' ' + code3.slice(0, 2) + '-' + code3.slice(2) }, { now });
  assert.deepEqual(r.j, { ok: true, status: 'in' }, 'spaces and dashes are fine');
  assert.equal((await call(s, '/api/access?dev=' + DEV, null, { now })).j.status, 'in');
  const rec = await s.get('~acc-' + DEV);
  assert.equal(rec.code, null, 'the code is used up');
  // Asking again from a device that is in changes nothing
  assert.equal((await call(s, '/api/join', { dev: DEV, name: 'X', contact: 'y' }, { now })).j.status, 'in');
  // Remove
  await call(s, '/api/remove', { dev: DEV }, { key: KEY, now });
  assert.equal((await call(s, '/api/access?dev=' + DEV, null, { now })).j.status, 'removed');
  // Requests never show up as learners/devices in the Owner view
  assert.equal(ownerView((await s.all()).filter(r => r && !r.acc && !r.push && !r.codes && !r.copies), now).devices, 0);
  r = await call(s, '/api/owner', null, { key: KEY, now });
  assert.equal(r.j.devices, 0, 'owner view ignores access records');
  // fourDigits covers 0000-9999
  const seen = new Set(); for (let i = 0; i < 3000; i++) { const d = fourDigits(); assert.match(d, /^\d{4}$/); seen.add(d[0]); }
  assert.equal(seen.size, 10);
});

test('Hub: a new request wakes the owner\'s alert addresses (Web Push, signed, no data)', async () => {
  const got = [];
  const push = createServer((q, s) => { got.push({ url: q.url, auth: q.headers.authorization, ttl: q.headers.ttl }); s.writeHead(q.url === '/gone' ? 410 : 201); s.end(); });
  await new Promise(r => push.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${push.address().port}`;
  try {
    const s = memoryStore(); const now = Date.now();
    const key = (await call(s, '/api/push-key', null, { now })).j.key;
    assert.match(key, /^[A-Za-z0-9_-]{86,88}$/, 'public key (65 bytes, base64url)');
    assert.equal((await call(s, '/api/push-sub', { sub: { endpoint: base + '/ok' } }, { now })).status, 401, 'owner only');
    assert.equal((await call(s, '/api/push-sub', { sub: { endpoint: 'ftp://x' } }, { key: KEY, now })).status, 400);
    await call(s, '/api/push-sub', { sub: { endpoint: base + '/ok' }, name: 'Android' }, { key: KEY, now });
    await call(s, '/api/push-sub', { sub: { endpoint: base + '/gone' } }, { key: KEY, now });
    await call(s, '/api/join', { dev: DEV, name: 'Ravi', contact: 'ravi@example.com' }, { now });
    assert.equal(got.length, 2);
    const a = got.find(g => g.url === '/ok');
    assert.equal(a.ttl, '86400');
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(a.auth);
    assert.ok(m, 'VAPID header');
    assert.equal(m[4], key);
    const claims = JSON.parse(Buffer.from(m[2], 'base64url').toString());
    assert.equal(claims.aud, base);
    assert.ok(claims.exp > now / 1000 && claims.exp < now / 1000 + 86400);
    const pub = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(m[3], 'base64url'), new TextEncoder().encode(m[1] + '.' + m[2])), 'signed by the hub');
    // The dead address (410) was dropped; asking again within a minute doesn't alert twice
    assert.equal((await s.get('~push')).subs.length, 1);
    await call(s, '/api/join', { dev: DEV, name: 'Ravi', contact: 'ravi@example.com' }, { now: now + 1000 });
    assert.equal(got.length, 2);
    assert.equal((await call(s, '/api/push-test', {}, { key: KEY, now })).j.sent, 1);
  } finally { push.close(); }
});

// ---------- in the real app ----------
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

async function ctxFor(opts, hub, extra) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(([u, x]) => { window.FANYI_HUB_URLS = [u]; window.FANYI_INVITE = true; if (x) for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v); }, [hub.url, extra || null]);
  return ctx;
}
const until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
async function makeAccount(page, name) {
  await page.waitForSelector('#authForm');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', name); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
}
const typeCode = async (page, code) => { for (let i = 0; i < 4; i++) await page.fill('#acD' + i, code[i]); };

for (const [label, opts] of [['Android Chrome (Pixel 7)', devices['Pixel 7']], ['desktop Chrome', { viewport: { width: 1280, height: 900 } }]]) {
  test(`New device on ${label}: locked, asks, wrong code, Bikash's code lets it in, then the usual first start`, async () => {
    const hub = await startHub({ key: KEY });
    const ctx = await ctxFor(opts, hub);
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(srv.url + '/fanyi-73/');
      await page.waitForSelector('#accessLock');
      assert.equal(await page.$('#authForm'), null, 'nothing of the app before access');
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('fanyi-access')).s), 'new');
      // Hindi switch
      await page.click('#acLang'); assert.equal(await page.textContent('#acSub'), 'केवल आमंत्रण से');
      await page.click('#acLang'); assert.equal(await page.textContent('#acSub'), 'By invitation only');
      // Needs name + contact
      await page.click('#acAsk'); assert.match(await page.textContent('#acMsg'), /name and your WhatsApp/);
      await page.fill('#acName', 'Meera'); await page.fill('#acContact', '9876543210');
      await page.click('#acAsk');
      await page.waitForSelector('#acSent');
      const reqs = (await call(hub.store, '/api/requests', null, { key: KEY })).j.list;
      assert.equal(reqs.length, 1); assert.equal(reqs[0].name, 'Meera'); assert.equal(reqs[0].status, 'waiting');
      // Code before approval
      await typeCode(page, '1234');
      await until(async () => /hasn’t approved/.test(await page.textContent('#acMsg').catch(() => '')));
      // Bikash approves; the screen notices by itself
      const code = (await call(hub.store, '/api/approve', { dev: reqs[0].dev }, { key: KEY })).j.code;
      await page.evaluate(() => Access.refresh());
      const bad = code === '0000' ? '1111' : '0000';
      await typeCode(page, bad);
      await until(async () => /4 tries left/.test(await page.textContent('#acMsg').catch(() => '')));
      await typeCode(page, code);
      await page.waitForSelector('#acDone');
      await page.click('#acStart');
      await makeAccount(page, 'Meera');
      assert.equal(await page.$('#accessLock'), null);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('fanyi-access')).s), 'in');
      // Opening again: straight in, also offline
      await ctx.setOffline(true);
      await page.reload(); await page.waitForSelector('#view');
      await page.waitForTimeout(800);
      assert.equal(await page.$('#accessLock'), null, 'works offline once let in');
      await ctx.setOffline(false);
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); await hub.close(); }
  });
}

test('Current users are not touched: a browser that used Fānyì 73 before opens as always, with no code', async () => {
  const hub = await startHub({ key: KEY });
  // Before the update: the app is used (no lock in that version), so it never wrote "fanyi-access".
  const ctx = await browser.newContext(devices['Pixel 7']);
  await ctx.addInitScript(u => { window.FANYI_HUB_URLS = [u]; window.FANYI_INVITE = sessionStorage.getItem('upd') === '1'; }, hub.url);
  const page = await ctx.newPage();
  try {
    await page.goto(srv.url + '/fanyi-73/');
    await makeAccount(page, 'Old friend');
    await page.evaluate(() => { localStorage.removeItem('fanyi-access'); sessionStorage.setItem('upd', '1'); });
    // The update arrives (lock switched on): still straight into the app, same account, nothing sent to the hub.
    const before = hub.hits.length;
    await page.reload(); await page.waitForSelector('#view');
    await page.waitForTimeout(1500);
    assert.equal(await page.$('#accessLock'), null);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('fanyi-access')).s), 'old');
    assert.equal(hub.hits.slice(before).filter(h => /\/api\/(join|enter|access)/.test(h)).length, 0, 'never asks the hub about access');
    assert.equal(await page.evaluate(() => Access.needed()), false);
  } finally { await ctx.close(); await hub.close(); }
});

test('PC/CD copies and test browsers never show the invitation screen', async () => {
  const hub = await startHub({ key: KEY });
  const ctx = await browser.newContext();
  await ctx.addInitScript(u => { window.FANYI_HUB_URLS = [u]; window.FANYI_INVITE = true; window.FANYI_EDITION = { pc: true }; }, hub.url);
  const page = await ctx.newPage();
  try {
    await page.goto(srv.url + '/fanyi-73/');
    await page.waitForFunction(() => window.Access);
    assert.equal(await page.evaluate(() => Access.on()), false);
  } finally { await ctx.close(); }
  const ctx2 = await browser.newContext();
  await ctx2.addInitScript(u => { window.FANYI_HUB_URLS = [u]; }, hub.url);
  const p2 = await ctx2.newPage();
  try {
    await p2.goto(srv.url + '/fanyi-73/');
    await p2.waitForSelector('#authForm');
    assert.equal(await p2.evaluate(() => window.FANYI_INVITE), false, 'automated browsers: off unless a test turns it on');
    assert.equal(await p2.$('#accessLock'), null);
  } finally { await ctx2.close(); await hub.close(); }
});

test('Owner: live Requests list with red dot, Approve gives a 4-digit code + WhatsApp link, Remove locks that device', async () => {
  const hub = await startHub({ key: KEY });
  // Bikash's phone: an existing user with the owner key
  const octx = await ctxFor(devices['Pixel 7'], hub, { 'fanyi-hub-owner': KEY, 'fanyi-old-data': '1' });
  const owner = await octx.newPage(); const errors = []; owner.on('pageerror', e => errors.push(String(e)));
  // A new learner's phone
  const lctx = await ctxFor(devices['Pixel 7'], hub);
  const learner = await lctx.newPage();
  try {
    await owner.goto(srv.url + '/fanyi-73/');
    await makeAccount(owner, 'Bikash');
    await learner.goto(srv.url + '/fanyi-73/');
    await learner.waitForSelector('#accessLock');
    await learner.fill('#acName', 'Ravi Kumar'); await learner.fill('#acContact', '98765 43210');
    await learner.click('#acAsk'); await learner.waitForSelector('#acSent');
    // Red dot on Settings within a few seconds, without touching anything
    assert.ok(await until(() => owner.evaluate(() => document.getElementById('tab-lib').classList.contains('reqdot')), 15000), 'red dot');
    if (await owner.$('.hubask')) await owner.click('.hubask [data-a="hub-not"]'); // the sharing question
    await owner.click('#tab-lib'); await owner.click('[data-a="owner-sub"]');
    await owner.waitForSelector('#reqPanel .reqrow');
    assert.match(await owner.textContent('#reqPanel'), /Ravi Kumar/);
    await owner.click('[data-a="hub-req-approve"]');
    await owner.waitForSelector('.reqcode');
    const code = (await owner.textContent('.reqcode')).trim();
    assert.match(code, /^\d{4}$/);
    const wa = await owner.getAttribute('#reqPanel a.btn.primary', 'href');
    assert.ok(wa.startsWith('https://wa.me/919876543210?text='), wa);
    assert.ok(decodeURIComponent(wa).includes(code));
    // The learner types it and is in
    await typeCode(learner, code);
    await learner.waitForSelector('#acDone'); await learner.click('#acStart');
    await makeAccount(learner, 'Ravi');
    await owner.click('[data-a="hub-req-refresh"]');
    await owner.waitForSelector('[data-a="hub-req-remove"]');
    assert.equal(await owner.evaluate(() => document.getElementById('tab-lib').classList.contains('reqdot')), false, 'dot gone');
    // Remove access: the learner's app locks at its next check
    owner.once('dialog', d => d.accept());
    await owner.click('[data-a="hub-req-remove"]');
    const ldev = await learner.evaluate(() => Hub.deviceId());
    assert.ok(await until(async () => (await call(hub.store, '/api/access?dev=' + ldev)).j.status === 'removed'), 'removed on the hub');
    await learner.evaluate(() => Access.watch(true));
    await learner.waitForSelector('#acRemoved');
    await learner.reload(); await learner.waitForSelector('#accessLock');
    assert.deepEqual(errors, []);
  } finally { await octx.close(); await lctx.close(); await hub.close(); }
});
