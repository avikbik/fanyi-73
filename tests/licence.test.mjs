// PC/CD product codes: the code rules (app/licence.js and hub/core.mjs agree), the hub's numbered list,
// the PC lock screen (one code works on one computer only) and Bikash's Owner tab.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chromium, devices } from 'playwright';
import { serve } from './serve.mjs';
import { handle, memoryStore, productCode } from '../hub/core.mjs';
import { startHub } from '../hub/dev-server.mjs';

const require = createRequire(import.meta.url);
const L = require('../app/licence.js');
const KEY = 'owner-test-key';

test('Codes: signed on the hub, checked in the app with the public key only, right only for their computer', async () => {
  const pub = await L.publicKeyFrom(KEY);
  assert.match(pub, /^[0-9a-f]{64}$/);
  const reqA = await L.requestId('3f2a9c1e-77aa-4b1e-9d2a-000000000001'), reqB = await L.requestId('3f2a9c1e-77aa-4b1e-9d2a-000000000002');
  assert.match(reqA, /^PC-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.notEqual(reqA, reqB);
  assert.equal(await L.requestId(' 3F2A9C1E-77AA-4B1E-9D2A-000000000001\n'), reqA, 'same computer id, same Request ID');
  const code = await productCode(KEY, 7, reqA);
  assert.match(code, /^F73(-[0-9A-HJKMNP-TV-Z]{19}){6}$/);
  assert.ok(code.startsWith('F73-0007'), 'row 1 starts with the number');
  assert.equal(await L.check(pub, code, reqA), 7);
  assert.equal(await L.check(pub, code, reqB), 0, 'another computer: refused');
  assert.equal(await L.check(pub, code.toLowerCase().replace(/-/g, ' '), reqA), 7, 'lower case and spaces are fine');
  assert.equal(await L.check(pub, code.replace(/0/g, 'O'), reqA), 7, 'O typed for 0 is fine');
  assert.equal(await L.check(pub, L.lines(code), reqA), 7, 'the emailed 6-line form works');
  assert.equal(await L.check(await L.publicKeyFrom('someone else'), code, reqA), 0, 'a code from another key: refused');
  assert.equal(await L.check(pub, 'F73-0008-AAAA-BBBB-CCCC', reqA), 0, 'old short codes: refused');
  // A typo in any one row is caught and named
  const rows = L.parse(code).rows;
  for (let i = 0; i < 6; i++) {
    const r = rows.slice(); const c = r[i][5]; r[i] = r[i].slice(0, 5) + (c === 'A' ? 'B' : 'A') + r[i].slice(6);
    assert.deepEqual(L.parse(r).bad, [i + 1], 'typo in row ' + (i + 1));
    assert.equal(await L.check(pub, r.join(''), reqA), 0);
  }
  // Someone who changes the number and fixes the check letters still can't make a working code
  const forged = rows.slice(); const r0 = '0008' + forged[0].slice(4, 18); forged[0] = r0 + L.checkChar(0, r0);
  assert.deepEqual(L.parse(forged).bad, []);
  assert.equal(await L.check(pub, forged.join(''), reqA), 0, 'changing the number: refused');
  // Older browsers without Ed25519: the bundled checker gives the same answers
  globalThis.F73Ed = await import('@noble/ed25519'); globalThis.__F73_NO_WEBCRYPTO_ED = true;
  try {
    assert.equal(await L.check(pub, code, reqA), 7, 'bundled checker: right code');
    assert.equal(await L.check(pub, code, reqB), 0, 'bundled checker: other computer');
  } finally { delete globalThis.__F73_NO_WEBCRYPTO_ED; delete globalThis.F73Ed; }
  // Pasted text or a code file: the rows are found among other words
  assert.deepEqual(L.rowsFromText(L.fileText(code, 7, reqA, 'Ram')), rows);
  assert.deepEqual(L.rowsFromText('Here it is: ' + code + ' thanks'), rows);
  assert.equal(L.rowsFromText('nothing here'), null);
  assert.equal(L.normReq('pc 7f3a 91c2'), 'PC-7F3A-91C2');
  assert.equal(L.normReq('PC-7F3A'), null);
  assert.match(L.mailto('Ram', reqA), /^mailto:avikbik@gmail\.com\?subject=.*Ram.*&body=.*PC-/);
  assert.ok(decodeURIComponent(L.replyMailto('r@x.com', 'Ram', reqA, code, 7)).includes(L.lines(code)));
});

const call = (store, method, path, body, owner) => handle(new Request('https://hub.test' + path, { method, headers: { 'Content-Type': 'application/json', ...(owner ? { 'X-Owner-Key': owner } : {}) }, body: body == null ? undefined : JSON.stringify(body) }), store, { HUB_OWNER_KEY: KEY }, 1e12);

test('Hub: numbered codes for the owner only, replacements keep the number, PCs report when online', async () => {
  const s = memoryStore();
  assert.equal((await call(s, 'POST', '/api/code', { name: 'Ram', req: 'PC-AAAA-BBBB' })).status, 401, 'owner key needed');
  assert.equal((await call(s, 'POST', '/api/code', { name: 'Ram', req: 'nope' }, KEY)).status, 400);
  const a = await (await call(s, 'POST', '/api/code', { name: 'Ram <b>', email: 'ram@example.com', req: 'pc-aaaa-bbbb' }, KEY)).json();
  assert.equal(a.n, 1); assert.equal(a.req, 'PC-AAAA-BBBB'); assert.equal(a.name, 'Ram b'); assert.equal(a.code, await productCode(KEY, 1, 'PC-AAAA-BBBB'));
  const b = await (await call(s, 'POST', '/api/code', { name: 'Sita', req: 'PC-CCCC-DDDD' }, KEY)).json();
  assert.equal(b.n, 2);
  const r = await (await call(s, 'POST', '/api/code', { req: 'PC-EEEE-FFFF', n: 1 }, KEY)).json();
  assert.equal(r.n, 1); assert.equal(r.repl, true); assert.equal(r.name, 'Ram b', 'replacement keeps the name'); assert.equal(r.email, 'ram@example.com');
  assert.equal((await call(s, 'POST', '/api/code', { req: 'PC-EEEE-FFFF', n: 9 }, KEY)).status, 400, 'no #9 to replace');
  assert.equal((await call(s, 'GET', '/api/codes')).status, 401);
  const list = (await (await call(s, 'GET', '/api/codes', null, KEY)).json()).list;
  assert.deepEqual(list.map(x => x.n), [1, 2, 1], 'newest first');
  assert.equal((await call(s, 'POST', '/api/activate', { code: b.code, req: 'PC-AAAA-BBBB' })).status, 404, 'code for another PC is not recorded');
  assert.equal((await call(s, 'POST', '/api/activate', { code: b.code, req: 'PC-CCCC-DDDD' })).status, 200);
  assert.ok((await s.get('~product-codes')).list.find(x => x.n === 2).seen);
  // The codes list never shows up as a device or learner
  const own = await (await call(s, 'GET', '/api/owner', null, KEY)).json();
  assert.equal(own.devices, 0);
  assert.equal((await (await call(s, 'GET', '/api/class')).json()).learners, 0);
});

const SITE = resolve('_site');
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

/** A browser context that looks like the PC/CD copy on a computer with this id. */
async function pcContext(machineId, k) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  await ctx.route('**/fanyi-73/edition.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.FANYI_EDITION={pc:true,pub:${JSON.stringify(k)}};` }));
  await ctx.route('**/__pcid', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: machineId }) }));
  return ctx;
}

test('PC/CD copy: asks for a code once, refuses wrong ones and codes for another PC; the website never asks', async () => {
  const k = await L.publicKeyFrom(KEY), idA = 'machine-guid-aaaa-0001', idB = 'machine-guid-bbbb-0002';
  const reqA = await L.requestId(idA), codeA = await productCode(KEY, 12, reqA), rowsA = L.parse(codeA).rows;
  const typeRows = async (pg, rows) => { for (let i = 0; i < 6; i++) await pg.fill('#pcRow' + (i + 1), rows[i]); };
  // The website: no code screen
  {
    const ctx = await browser.newContext(); const page = await ctx.newPage();
    await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
    await page.waitForSelector('#auName');
    assert.equal(await page.$('#pcLock'), null);
    await ctx.close();
  }
  const ctx = await pcContext(idA, k); const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/');
  await page.waitForSelector('#pcLock #pcRow1');
  assert.equal(await page.textContent('#pcReq'), reqA, 'shows this computer’s Request ID');
  assert.equal(await page.$('#auName'), null, 'nothing else starts');
  await page.fill('#pcName', 'Ram Sharma');
  const href = await page.getAttribute('#pcMail', 'href');
  assert.ok(href.startsWith('mailto:avikbik@gmail.com?') && decodeURIComponent(href).includes(reqA) && decodeURIComponent(href).includes('Ram Sharma'));
  assert.ok(await page.$('#pcQr svg'), 'QR code for a phone');
  await page.click('#pcUnlock');
  assert.match(await page.textContent('#pcLock [role=alert]'), /Type the 6 rows/);
  // A typo in row 3: the screen names the row
  const typo = rowsA.slice(); typo[2] = typo[2].slice(0, 7) + (typo[2][7] === 'A' ? 'B' : 'A') + typo[2].slice(8);
  await typeRows(page, typo.map(L.spaced));
  assert.match(await page.textContent('#pcMark3'), /typo/);
  assert.match(await page.textContent('#pcMark2'), /✓/);
  await page.click('#pcUnlock');
  assert.match(await page.textContent('#pcLock [role=alert]'), /Row 3 has a typo/);
  // A real code for another computer: refused
  const other = L.parse(await productCode(KEY, 12, 'PC-AAAA-BBBB')).rows;
  await typeRows(page, other);
  await page.click('#pcUnlock');
  assert.match(await page.textContent('#pcLock [role=alert]'), /isn’t right for this computer/);
  // Typing the right rows in small letters with spaces, Enter on the last row
  await typeRows(page, rowsA.map(r => L.spaced(r).toLowerCase()));
  await page.press('#pcRow6', 'Enter');
  await page.waitForSelector('#pcDone');
  assert.match(await page.textContent('#pcDone'), /#0012.*Ram Sharma/s);
  await page.click('#pcStart');
  await page.waitForSelector('#auName');
  assert.equal(await page.$('#pcLock'), null);
  // Next start: no question
  await page.reload(); await page.waitForSelector('#auName');
  assert.equal(await page.$('#pcLock'), null, 'unlocked for good on this PC');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Ram'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  await page.click('#tab-lib');
  assert.match(await page.textContent('#pcLicence'), new RegExp('product code #0012 · licensed to Ram Sharma · Request ID ' + reqA));
  assert.deepEqual(errors, []);
  await ctx.close();
  // The same files and browser data on another computer: the saved code no longer fits, so it asks again
  const ctx2 = await pcContext(idB, k); const p2 = await ctx2.newPage();
  await p2.addInitScript(s => localStorage.setItem('fanyi-pc-licence', s), JSON.stringify({ code: codeA, n: 12, req: reqA, name: 'Ram' }));
  await p2.goto(srv.url + '/fanyi-73/'); await p2.waitForSelector('#pcLock #pcRow1');
  assert.notEqual(await p2.textContent('#pcReq'), reqA);
  // The whole code pasted into row 1 spreads over the 6 rows
  await p2.fill('#pcRow1', L.lines(codeA));
  assert.equal(await p2.inputValue('#pcRow6'), L.spaced(rowsA[5]));
  await p2.click('#pcUnlock');
  assert.match(await p2.textContent('#pcLock [role=alert]'), /isn’t right for this computer/);
  await ctx2.close();
  // A code file from a USB stick: "Open code file" reads it and unlocks
  const ctx4 = await pcContext(idA, k); const p4 = await ctx4.newPage();
  await p4.goto(srv.url + '/fanyi-73/'); await p4.waitForSelector('#pcLock #pcRow1');
  await p4.setInputFiles('#pcFile', { name: 'fanyi73-code-0012.txt', mimeType: 'text/plain', buffer: Buffer.from(L.fileText(codeA, 12, reqA, 'Ram Sharma')) });
  await p4.waitForSelector('#pcDone');
  assert.match(await p4.textContent('#pcDone'), /#0012/);
  await ctx4.close();
  // Started without the starter (no computer id): it says how to start it, and can't be unlocked
  const ctx3 = await browser.newContext();
  await ctx3.route('**/fanyi-73/edition.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.FANYI_EDITION={pc:true,pub:"${k}"};` }));
  const p3 = await ctx3.newPage(); await p3.goto(srv.url + '/fanyi-73/'); await p3.waitForSelector('#pcLock');
  assert.match(await p3.textContent('#pcLock'), /Start Fanyi 73/);
  assert.ok(await p3.isDisabled('#pcUnlock'));
  await ctx3.close();
});

test('Owner tab: make a code for a Request ID, email it, see the list', async () => {
  const hub = await startHub({ key: KEY });
  const ctx = await browser.newContext(devices['Pixel 7']);
  await ctx.addInitScript(u => { window.FANYI_HUB_URLS = [u]; }, hub.url);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  try {
    await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
    await page.click('[data-a="auth-up"]').catch(() => {});
    await page.fill('#auName', 'Bikash'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
    await page.click('#authForm button[type=submit]');
    await page.waitForFunction(() => !document.body.classList.contains('authing'));
    await page.click('[data-a="hub-not"]').catch(() => {});
    await page.click('#tab-lib');
    await page.click('#hubSet .hubown summary');
    await page.fill('#hubKey', KEY); await page.click('[data-a="hub-owner-on"]');
    await page.waitForSelector('#codesPanel');
    await page.fill('#cdName', 'Ram Sharma'); await page.fill('#cdEmail', 'ram@example.com'); await page.fill('#cdReq', 'pc 7f3a 91c2');
    await page.click('[data-a="code-make"]');
    await page.waitForSelector('#cdMade');
    const code = await page.getAttribute('#cdMade', 'data-code');
    assert.match(await page.textContent('#cdMade'), /^F731: 0001/, 'shown as 6 numbered rows');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-a="code-file"]')]);
    assert.equal(dl.suggestedFilename(), 'fanyi73-code-0001.txt');
    const ftxt = await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8');
    assert.deepEqual(L.rowsFromText(ftxt), L.parse(code).rows, 'the code file holds the code');
    assert.equal(code, await productCode(KEY, 1, 'PC-7F3A-91C2'));
    const mail = decodeURIComponent(await page.getAttribute('.cdnew a.btn', 'href'));
    assert.ok(mail.startsWith('mailto:ram@example.com?') && mail.includes(L.lines(code)) && mail.includes('PC-7F3A-91C2'));
    await page.waitForFunction(() => document.querySelectorAll('.cdrow').length === 1);
    assert.match(await page.textContent('.cdrow'), /#0001.*Ram Sharma.*PC-7F3A-91C2.*not seen online/s);
    // A replacement for a new computer keeps number 1
    await page.fill('#cdReq', 'PC-AAAA-BBBB');
    await page.evaluate(() => document.querySelector('.cdrep').open = true);
    await page.fill('#cdN', '1');
    await page.click('[data-a="code-make"]');
    await page.waitForFunction(() => document.querySelectorAll('.cdrow').length === 2);
    assert.match(await page.textContent('.cdnew'), /Replacement code #0001 for Ram Sharma/);
    assert.match(await page.textContent('#codesPanel ~ .panel h2'), /Codes given \(1\)/);
    // Missing Request ID: a clear message
    await page.fill('#cdName', 'X'); await page.click('[data-a="code-make"]');
    assert.match(await page.textContent('#codesPanel'), /Type the Request ID/);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await hub.close(); }
});
