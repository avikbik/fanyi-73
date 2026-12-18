// PDF reader (pdf.js 6): Chinese PDFs that rely on the reader's own character tables (no font inside the file) are
// read offline, the reader runs on older Chrome that lacks the newest browser features, and code inside a PDF never runs.
// Run: npm run build && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

const SITE = resolve('_site');
let srv, browser;
before(async () => {
  assert.ok(existsSync(join(SITE, 'index.html')), 'run npm run build first');
  srv = await serve({ '/fanyi-73/': SITE });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); srv?.close(); });

// A small PDF whose Chinese text uses the standard Song font without carrying it (common in older textbooks' PDFs):
// the reader needs its Chinese character tables (cMaps) to know which characters the codes stand for.
// extra: more objects (for the script test).
function cjkPdf(extraCatalog = '', extraObjs = []) {
  const text = 'BT /F1 28 Tf 60 700 Td <621153EB738B5C0F660E3002> Tj ET';
  const objs = [null,
    `<< /Type /Catalog /Pages 2 0 R ${extraCatalog} >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor 7 0 R /DW 1000 >>',
    '<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>',
    ...extraObjs];
  let out = '%PDF-1.4\n';
  const off = [];
  for (let i = 1; i < objs.length; i++) { off[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const x = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return out;
}

async function start(ctxOpts = {}) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  return { ctx, page, errors };
}
// Reads a PDF (given as text) with the app's own reader: its text, and whether page 1 draws with some ink on it.
const readWithApp = (page, pdf) => page.evaluate(async src => {
  const lib = await pdfLib();
  const doc = await lib.getDocument({ ...PDF_OPTS, data: new TextEncoder().encode(src) }).promise;
  const p = await doc.getPage(1), tc = await p.getTextContent();
  const vp = p.getViewport({ scale: 1 }), c = document.createElement('canvas');
  c.width = vp.width; c.height = vp.height;
  await p.render({ canvas: c, viewport: vp }).promise;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let ink = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0 && d[i] < 128) ink++;
  return { version: lib.version, text: tc.items.map(i => i.str).join(''), ink };
}, pdf);

test('pdf.js 6 is the reader, the old 3.x files are gone, and its helper files are listed for offline use', () => {
  const pkg = JSON.parse(readFileSync('node_modules/pdfjs-dist/package.json', 'utf8'));
  assert.match(pkg.version, /^6\./);
  assert.ok(!existsSync(join(SITE, 'vendor/pdf.min.js')) && !existsSync(join(SITE, 'vendor/pdf.worker.min.js')), 'old pdf.js 3 files not shipped');
  const list = JSON.parse(readFileSync(join(SITE, 'vendor/pdfjs/list.json'), 'utf8'));
  assert.equal(list.version, pkg.version);
  for (const f of ['cmaps/UniGB-UCS2-H.bcmap', 'cmaps/Adobe-GB1-UCS2.bcmap', 'standard_fonts/FoxitSerif.pfb', 'wasm/openjpeg.wasm'])
    assert.ok(list.files.includes(f) && existsSync(join(SITE, 'vendor/pdfjs', f)), f);
  assert.ok(!list.files.some(f => /quickjs/.test(f)), 'the PDF script engine is not shipped');
  const sw = readFileSync(join(SITE, 'sw.js'), 'utf8');
  assert.match(sw, /vendor\/pdfjs\/pdf\.min\.mjs/); assert.ok(sw.includes('"fanyi-pdfjs-"') && sw.includes(JSON.stringify(pkg.version)), 'reader helper cache named after the pdf.js version');
});

test('a Chinese PDF without its own font is read and drawn, also offline after the first visit', { timeout: 180000 }, async () => {
  const { ctx, page, errors } = await start();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  // The offline worker saves the reader's helper files in their own cache once the app is open online
  await page.evaluate(() => navigator.serviceWorker.controller.postMessage({ type: 'heal' }));
  const saved = () => page.evaluate(async () => {
    const k = (await caches.keys()).find(n => n.startsWith('fanyi-pdfjs-'));
    return !!k && (await (await caches.open(k)).keys()).length;
  });
  const want = JSON.parse(readFileSync(join(SITE, 'vendor/pdfjs/list.json'), 'utf8')).files.length;
  for (let i = 0; i < 300 && (await saved()) < want; i++) await page.waitForTimeout(200);
  assert.equal(await saved(), want, 'all helper files saved for offline use');
  await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('#view');
  const r = await readWithApp(page, cjkPdf());
  assert.match(r.version, /^6\./);
  assert.equal(r.text, '我叫王小明。');
  assert.ok(r.ink > 200, 'Chinese characters drawn on the page: ' + r.ink);
  // Only the app's own caches exist
  assert.ok((await page.evaluate(() => caches.keys())).every(k => /^fanyi-(app|fonts|pdfjs)-/.test(k)));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the PDF reader works on older Chrome without the newest browser features (page and reader worker)', { timeout: 180000 }, async () => {
  const OLD = `delete Map.prototype.getOrInsert; delete Map.prototype.getOrInsertComputed; delete WeakMap.prototype.getOrInsertComputed;
    delete Math.sumPrecise; delete Uint8Array.fromBase64; delete Uint8Array.prototype.toBase64; delete Uint8Array.prototype.toHex;
    delete Promise.try; delete self.Float16Array;\n`;
  const ctx = await browser.newContext();
  await ctx.addInitScript(OLD);
  // The reader's worker runs on its own, so the same features are removed there too
  await ctx.route('**/vendor/pdfjs/pdf.worker.min.mjs', async route => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: OLD + await res.text() });
  });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/fanyi-73/'); await page.waitForSelector('#view');
  assert.equal(await page.evaluate(() => typeof Math.sumPrecise + typeof Promise.try), 'undefinedundefined');
  const r = await readWithApp(page, cjkPdf());
  assert.equal(r.text, '我叫王小明。');
  assert.ok(r.ink > 200);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('code inside a PDF never runs', { timeout: 180000 }, async () => {
  const { ctx, page, errors } = await start();
  const evil = cjkPdf('/OpenAction 8 0 R /Names << /JavaScript << /Names [(x) 8 0 R] >> >>',
    ['<< /S /JavaScript /JS (app.alert(1); this.__pdfran = 1;) >>']);
  let dialog = false; page.on('dialog', d => { dialog = true; d.dismiss(); });
  const r = await readWithApp(page, evil);
  assert.equal(r.text, '我叫王小明。');
  await page.waitForTimeout(500);
  assert.equal(dialog, false);
  assert.equal(await page.evaluate(() => window.__pdfran), undefined);
  assert.deepEqual(errors, []);
  await ctx.close();
});
