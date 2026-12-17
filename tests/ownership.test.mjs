// Ownership fingerprints and the address check: signed stamps in every published file, the "not the official
// Fānyì 73" lock on copies, the hub refusing other websites and listing copies for the owner, and the copy checker.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, mkdtempSync, cpSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';
import { startHub } from '../hub/dev-server.mjs';
import { handle, memoryStore, originOk } from '../hub/core.mjs';
import { makeStamp, readStamp, publicKey, findStamps, toZeroWidth } from '../tools/stamp.mjs';
import { check } from '../tools/check-copy.mjs';

const require = createRequire(import.meta.url);
const Guard = require('../app/guard.js');
const SITE = resolve('_site');
const KEY = 'owner-test-key';
let srv, browser, hub;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  hub = await startHub({ key: KEY });
  browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--host-resolver-rules=MAP copy.example 127.0.0.1'] });
});
after(async () => { await browser?.close(); srv?.close(); await hub?.close(); });

test('Stamp: signed by the owner key, tamper-proof, also readable from hidden characters', () => {
  const t = makeStamp({ ownerKey: 'k1', build: 'abc12345', commit: 'abc12345ff', date: '2026-12-17T00:00:00Z' });
  const pub = publicKey('k1').pub.toString('hex');
  const r = readStamp(t, pub);
  assert.ok(r.ok && r.owner);
  assert.equal(r.note.o, 'Bikash Thapa');
  assert.equal(r.note.b, 'abc12345');
  // Someone puts their own name in: the signature no longer matches.
  const [p0, n, s, k] = t.split('.');
  const fake = Buffer.from(Buffer.from(n, 'base64url').toString().replace('Bikash Thapa', 'Someone Else')).toString('base64url');
  assert.equal(readStamp([p0, fake, s, k].join('.'), pub).ok, false);
  // Someone signs with their own key: it checks out, but it isn't the owner's key.
  const other = readStamp(makeStamp({ ownerKey: 'k2', build: 'x', date: 'd' }), pub);
  assert.ok(other.ok && !other.owner);
  assert.equal(readStamp(makeStamp({ build: 'x', date: 'd' }), pub).unsigned, true);
  assert.deepEqual(findStamps('hello ' + toZeroWidth(t) + ' world'), [t]);
});

test('Address check: only the official addresses count', () => {
  const L = u => { const x = new URL(u); return { hostname: x.hostname, pathname: x.pathname, protocol: x.protocol }; };
  for (const u of ['https://avikbik.github.io/fanyi-73/', 'https://avikbik.github.io/fanyi-73/index.html', 'https://avikbik.github.io/fanyi-73', 'http://localhost:7373/fanyi-73/', 'http://127.0.0.1:5000/fanyi-73/', 'https://abc.claudeusercontent.com/x'])
    assert.equal(Guard.official(L(u)), true, u);
  for (const u of ['https://copy.example/fanyi-73/', 'https://someone.github.io/fanyi-73/', 'https://avikbik.github.io/hanyu-studio/', 'https://avikbik.github.io/fanyi-73-copy/', 'http://avikbik.github.io/fanyi-73/', 'https://avikbik.github.io.evil.com/fanyi-73/', 'https://claude.ai.evil.com/', 'file:///C:/x/index.html'])
    assert.equal(Guard.official(L(u)), false, u);
  assert.equal(Guard.home, 'https://avikbik.github.io/fanyi-73/');
  assert.ok(originOk(null) && originOk('https://avikbik.github.io') && originOk('http://localhost:7373') && originOk('http://127.0.0.1:9'));
  assert.ok(!originOk('https://copy.example') && !originOk('null') && !originOk('http://avikbik.github.io') && !originOk('https://avikbik.github.io.evil.com'));
});

test('Hub refuses other websites, and lists copies for the owner only', async () => {
  const s = memoryStore(), now = 1e12;
  const call = (method, path, body, headers = {}, t = now) => handle(new Request('https://hub.test' + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body == null ? undefined : JSON.stringify(body) }), s, { HUB_OWNER_KEY: KEY }, t);
  const sum = { v: 1, id: 'device-copy0000', app: 'x', dev: 'android', share: { cls: false, own: false } };
  assert.equal((await call('POST', '/api/sync', sum, { Origin: 'https://copy.example' })).status, 403, 'a copy cannot sync');
  assert.equal((await call('GET', '/api/class', null, { Origin: 'https://copy.example' })).status, 403, 'a copy cannot see learners');
  assert.equal((await call('POST', '/api/activate', { req: 'PC-1234-5678', code: 'x' }, { Origin: 'https://copy.example' })).status, 403);
  assert.equal((await call('POST', '/api/sync', sum, { Origin: 'https://avikbik.github.io' })).status, 200, 'the official app still syncs');
  assert.equal((await call('POST', '/api/sync', { ...sum, id: 'device-pc000000' }, { Origin: 'http://localhost:7373' }, now + 1)).status, 200, 'the PC version still syncs');
  // The copy reports where it was opened.
  assert.equal((await call('POST', '/api/seen', { path: '/fanyi-73/', ref: 'https://search.example/' }, { Origin: 'https://copy.example' }, now)).status, 200);
  await call('POST', '/api/seen', { path: '/fanyi-73/' }, { Origin: 'https://copy.example' }, now + 1000);
  await call('POST', '/api/seen', { path: '/fanyi-73/' }, { Origin: 'https://avikbik.github.io' }, now);
  assert.equal((await call('GET', '/api/copies', null, { Origin: 'https://copy.example', 'X-Owner-Key': KEY })).status, 403);
  assert.equal((await call('GET', '/api/copies')).status, 401, 'owner key needed');
  const l = (await (await call('GET', '/api/copies', null, { 'X-Owner-Key': KEY })).json()).list;
  assert.equal(l.length, 1, 'the official address is never listed');
  assert.equal(l[0].host, 'copy.example');
  assert.equal(l[0].ref, 'https://search.example/');
  assert.equal(l[0].first, now);
  const o = await (await call('GET', '/api/owner', null, { 'X-Owner-Key': KEY })).json();
  assert.equal(o.devices, 2, 'the copies list is not counted as a device');
});

test('Published files carry the ownership stamp', () => {
  const html = readFileSync(join(SITE, 'index.html'), 'utf8');
  const stamps = findStamps(html);
  assert.ok(stamps.length >= 1, 'page has the stamp');
  const r = readStamp(stamps[0]);
  assert.equal(r.note.o, 'Bikash Thapa');
  for (const f of readdirSync(SITE).filter(f => f.endsWith('.js'))) assert.ok(findStamps(readFileSync(join(SITE, f), 'utf8')).includes(stamps[0]), f);
  assert.ok(findStamps(readFileSync(join(SITE, 'voice', 'pipeline.js'), 'utf8')).length, 'voice files too');
});

test('In the browser: the official address works, a copy elsewhere shows only the notice and reports itself', async () => {
  const port = new URL(srv.url).port;
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  await ctx.addInitScript(u => { window.FANYI_HUB_URLS = [u]; }, hub.url);
  const page = await ctx.newPage();
  // Official (test computer address): the app starts, and the copyright line hides the stamp.
  await page.goto(srv.url + '/fanyi-73/');
  await page.waitForSelector('#view');
  assert.equal(await page.locator('#f73lock').count(), 0);
  const zw = await page.evaluate(() => F73ZW());
  assert.deepEqual(findStamps(zw), [await page.evaluate(() => window.__f73s)]);
  // A copy at another address.
  await page.goto(`http://copy.example:${port}/fanyi-73/`);
  await page.waitForSelector('#f73lock');
  assert.match(await page.textContent('#f73lock'), /This is not the official Fānyì 73/);
  assert.equal(await page.getAttribute('#f73home', 'href'), 'https://avikbik.github.io/fanyi-73/');
  assert.equal(await page.locator('#view').count(), 0, 'the app is not shown');
  await page.waitForTimeout(500);
  const l = (await (await fetch(hub.url + '/api/copies', { headers: { 'X-Owner-Key': KEY } })).json()).list;
  assert.equal(l[0].host, `copy.example:${port}`);
  // Removing guard.js doesn't help: the app won't start without it.
  await page.route('**/guard.js', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  await page.goto(srv.url + '/fanyi-73/');
  await page.waitForFunction(() => /not the official Fānyì 73/.test(document.body.textContent));
  await ctx.close();
});

test('Copy checker finds the stamps and checks them against the official key', async () => {
  // A signed build: the stamps in the copy match the "official" site's key.
  const dir = mkdtempSync(join(tmpdir(), 'f73copy-'));
  const t = makeStamp({ ownerKey: 'k1', build: 'b1', date: 'd' }), t2 = makeStamp({ ownerKey: 'k2', build: 'b2', date: 'd' });
  writeFileSync(dir + '/index.html', `<html><script src="hub.js"></script></html>`);
  writeFileSync(dir + '/hub.js', `globalThis.__f73s=${JSON.stringify(t)};`);
  const dir2 = mkdtempSync(join(tmpdir(), 'f73copy2-'));
  writeFileSync(dir2 + '/other.html', `<p>${toZeroWidth(t2)}</p>`);
  const s2 = await serve({ '/off/': dir, '/copy/': dir, '/copy2/': dir2 });
  try {
    const r = await check(s2.url + '/copy/index.html', s2.url + '/off/index.html');
    assert.equal(r.officialKey, publicKey('k1').pub.toString('hex'));
    assert.equal(r.proven, true);
    const r2 = await check(s2.url + '/copy2/other.html', s2.url + '/off/index.html');
    assert.equal(r2.proven, false, 'a different key does not prove it');
    assert.equal(r2.rows[0].ok, true);
  } finally { s2.close(); }
});
