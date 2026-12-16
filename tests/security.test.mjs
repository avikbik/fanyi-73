// Security: the published app is compressed and carries the copyright notice, and its content security policy lets only
// the app's own scripts run. Every browser test also fails if the policy blocks anything (see tests/serve.mjs).
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

const SITE = resolve('_site');
const blocked = [];
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE }, { onCsp: b => blocked.push(b) });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

test('Published files: licence, copyright notice, compressed code and a content security policy', () => {
  assert.match(readFileSync('LICENSE', 'utf8'), /Copyright \(c\) 2026 Bikash Thapa\. All rights reserved\./);
  const html = readFileSync(join(SITE, 'index.html'), 'utf8');
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1];
  assert.ok(csp, 'policy present');
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval' 'sha256-/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-(inline|eval)'/, 'no inline or eval scripts allowed');
  assert.match(csp, /object-src 'none'/);
  assert.match(html, /Fanyi 73 \(c\) Bikash Thapa\. All rights reserved\./);
  assert.ok(!html.includes('/* ---------- built-in decks ---------- */'), 'main script is compressed');
  const js = [...readdirSync(SITE).filter(f => f.endsWith('.js')).map(f => join(SITE, f)),
    ...readdirSync(join(SITE, 'voice')).filter(f => /\.m?js$/.test(f)).map(f => join(SITE, 'voice', f))];
  assert.ok(js.length > 15);
  // Firefox's translation engine loader (MPL-2.0) is published unchanged under its own licence.
  const glue = join(SITE, 'voice', 'bergamot-glue.js');
  assert.equal(readFileSync(glue, 'utf8'), readFileSync('node_modules/@browsermt/bergamot-translator/worker/bergamot-translator-worker.js', 'utf8'));
  for (const f of js.filter(f => f !== glue)) assert.ok(readFileSync(f, 'utf8').startsWith('/*! Fanyi 73 (c) Bikash Thapa. All rights reserved.'), f);
  assert.ok(readFileSync(join(SITE, 'hub.js'), 'utf8').split('\n').length < 5, 'hub.js is compressed');
});

test('Content security policy: every tab opens with nothing blocked, and a foreign script is refused', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/');
  await page.waitForSelector('#view');
  await page.click('[data-a="auth-up"]').catch(() => {});
  await page.fill('#auName', 'Safe'); await page.fill('#auPw', 'pass1234'); await page.fill('#auPw2', 'pass1234');
  await page.click('#authForm button[type=submit]');
  await page.waitForFunction(() => !document.body.classList.contains('authing'));
  for (const t of ['cards', 'int', 'ana', 'books', 'lib', 'prog']) { await page.click('#tab-' + t); await page.waitForTimeout(300); }
  await page.click('#tab-lib');
  for (const s of ['acct-sub', 'save-sub', 'set-sub']) { const b = page.locator(`[data-a="${s}"]`).first(); if (await b.count()) { await b.click(); await page.waitForTimeout(200); } }
  assert.match(await page.textContent('#view'), /© Bikash Thapa\. All rights reserved\./);
  await page.click('[data-a="acct-sub"][data-s="get"]').catch(() => {});
  await page.waitForTimeout(800);
  assert.deepEqual(blocked, [], 'nothing of the app was blocked');
  assert.deepEqual(errors, []);
  // Someone slips a script into the page: the browser refuses to run it.
  const ran = await page.evaluate(async () => {
    window.__evil = 0;
    const s = document.createElement('script'); s.textContent = 'window.__evil=1'; document.body.appendChild(s);
    const r = document.createElement('script'); r.src = 'https://example.com/evil.js'; document.body.appendChild(r);
    window.__ev = 0; try { setTimeout('window.__ev=2', 0); } catch (_) {}
    await new Promise(r => setTimeout(r, 500));
    return { inline: window.__evil, eval: window.__ev };
  });
  assert.deepEqual(ran, { inline: 0, eval: 0 });
  await page.waitForTimeout(500);
  assert.ok(blocked.some(b => /^script-src/.test(b)), 'the blocks were reported: ' + blocked.join(' | '));
  await ctx.close();
});
