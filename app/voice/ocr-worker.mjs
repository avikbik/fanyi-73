/* Offline camera-reading worker for Fānyì 73: finds and reads printed Chinese and English text in a photo.
   Uses PaddleOCR PP-OCRv5 mobile models from the "ocr-v5" pack and the runtime from the "engine" pack, both kept
   on the device; nothing is fetched from the internet. Photos are only held in memory while being read.
   Speed: finding the lines is one step, but reading them is most of the work, so on phones with several processor
   cores the lines are shared out between this worker and up to three helper copies of it ("readers"), which each
   keep only the small line-reading model. Helpers close themselves after a few idle minutes to give memory back.
   Messages in:  {type:'init'} · {type:'read', id, image:{data,width,height}} · {type:'test', url}
   Messages out: {type:'ready', ms, backend, readers} · {type:'progress', id, stage:'load'|'find'|'read', done, total}
                 · {type:'result', id, lines, angle, ms, readers} · {type:'test', ...result, backend, width, height}
                 · {type:'error', id?, message}
   Helper messages (worker to helper only): {type:'helper'} → {type:'ready'} · {type:'line', id, crop} → {type:'line', id, text, conf} */
import './store.js';
import * as ort from './ort.webgpu.min.mjs';
import { createOcr, spaced, fixMatra } from './ocr-core.mjs';

const S = self.VoiceStore, IS_HELPER = self.name === 'ocr-helper', IDLE_MS = 3 * 60 * 1000, LINE_TIMEOUT = 45000;
let ready = null;

async function load(helper) {
  const t0 = performance.now();
  const keys = helper ? ['engine/ort.wasm', 'ocr-v5/rec.onnx', 'ocr-v5/dict.txt'] : ['engine/ort.wasm', 'ocr-v5/det.ort', 'ocr-v5/rec.onnx', 'ocr-v5/dict.txt'];
  const files = await Promise.all(keys.map(k => S.getFile(k)));
  if (!files[0]) throw new Error('Download the voice engine first (Settings → Voice packs).');
  if (files.slice(1).some(f => !f)) throw new Error('Download the Camera reading pack first (Settings → Voice packs).');
  // The small runtime loader comes with the app; its large .wasm comes from the engine pack on the device.
  ort.env.wasm.wasmPaths = new URL('./', import.meta.url).href;
  ort.env.wasm.wasmBinary = await files[0].arrayBuffer();
  ort.env.wasm.numThreads = 1;
  const bytes = async (f) => new Uint8Array(await f.arrayBuffer());
  const det = helper ? null : await bytes(files[1]), rec = await bytes(files[helper ? 1 : 2]), dict = await files[helper ? 2 : 3].text();
  // The processor (WebAssembly), not the graphics chip: every line has its own width, and phone graphics chips
  // (WebGPU) rebuild their programs for each new size, which made reading slow and sometimes never finish.
  const ocr = await createOcr({ ort, det, rec, dict, options: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' } });
  return { ocr, backend: 'wasm', ms: performance.now() - t0 };
}
const get = () => ready || (ready = load(IS_HELPER).catch(e => { ready = null; throw e; }));
// Hindi pages (the Hindi app): the same text finder, then the Devanagari reading model from the "ocr-hi" pack
// (PP-OCRv3), on this worker only (it is small and quick). Its labels start one place later than its dictionary file
// says (checked on printed Hindi), hence the empty first line. It writes no spaces, so they are put back where the photo has gaps between words.
let readyHi = null;
async function loadHi() {
  const r = await get();
  const [rec, dict] = await Promise.all(['ocr-hi/languages/hindi/rec.onnx', 'ocr-hi/languages/hindi/dict.txt'].map(k => S.getFile(k)));
  if (!rec || !dict) throw new Error('Download the Hindi page reading pack first (Settings → Voice packs).');
  const hi = await createOcr({ ort, det: null, rec: new Uint8Array(await rec.arrayBuffer()), dict: '\n' + await dict.text(), options: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' } });
  return { r, hi };
}
const getHi = () => readyHi || (readyHi = loadHi().catch(e => { readyHi = null; throw e; }));
async function readHindi(img, progress) {
  if (!readyHi) progress && progress({ stage: 'load' });
  const { r, hi } = await getHi(), t0 = performance.now();
  progress && progress({ stage: 'find' });
  const boxes = await r.ocr.find(img), t1 = performance.now(), texts = [];
  for (let i = 0; i < boxes.length; i++) {
    const c = hi.cut(img, boxes[i]), r = await hi.readLine(c);
    texts.push({ text: fixMatra(spaced(r, c)), conf: r.conf, vertical: c.vertical });
    progress && progress({ stage: 'read', done: i + 1, total: boxes.length });
  }
  return { ...hi.finish(boxes, texts), ms: { detect: Math.round(t1 - t0), read: Math.round(performance.now() - t1) }, readers: 1 };
}

// ---- helpers ------------------------------------------------------------------------------------------------
// How many extra readers: none on small phones, otherwise about half the cores minus this one, at most three.
function helperCount() {
  const cores = navigator.hardwareConcurrency || 2, mem = navigator.deviceMemory || 4;
  return mem < 4 ? 0 : Math.max(0, Math.min(3, Math.floor(cores / 2) - 1));
}
let helpers = [], idle = 0, seq = 0;
function startHelpers() {
  clearTimeout(idle);
  idle = setTimeout(stopHelpers, IDLE_MS);
  while (helpers.length < helperCount()) {
    const w = new Worker(import.meta.url, { type: 'module', name: 'ocr-helper' }), h = { w, ok: null, jobs: new Map() };
    h.ok = new Promise((res, rej) => {
      w.onmessage = (e) => {
        const d = e.data;
        if (d.type === 'ready') res();
        else if (d.type === 'error' && !d.id) rej(new Error(d.message));
        else { const j = h.jobs.get(d.id); if (j) { h.jobs.delete(d.id); clearTimeout(j.t); d.type === 'error' ? j.rej(new Error(d.message)) : j.res(d); } }
      };
      w.onerror = (e) => { e.preventDefault?.(); dropHelper(h, new Error('A reader stopped')); rej(new Error('A reader stopped')); };
    });
    h.ok.catch(() => dropHelper(h));
    w.postMessage({ type: 'helper' });
    helpers.push(h);
  }
}
function dropHelper(h, err) {
  helpers = helpers.filter(x => x !== h);
  try { h.w.terminate(); } catch (e) {}
  for (const j of h.jobs.values()) { clearTimeout(j.t); j.rej(err || new Error('A reader stopped')); }
  h.jobs.clear();
}
function stopHelpers() { for (const h of [...helpers]) dropHelper(h); }
function helperRead(h, crop) {
  return new Promise((res, rej) => {
    const id = ++seq, t = setTimeout(() => dropHelper(h, new Error('A reader took too long')), LINE_TIMEOUT);
    h.jobs.set(id, { res, rej, t });
    h.w.postMessage({ type: 'line', id, crop }, [crop.data.buffer]);
  });
}

// ---- reading a photo ----------------------------------------------------------------------------------------
const breathe = () => new Promise(r => setTimeout(r, 0));
async function readAll(img, progress) {
  const fresh = !ready;
  if (fresh) progress && progress({ stage: 'load' });
  startHelpers();
  const r = await get(), t0 = performance.now();
  progress && progress({ stage: 'find' });
  const boxes = await r.ocr.find(img), t1 = performance.now();
  const texts = new Array(boxes.length), crops = boxes.map(b => r.ocr.cut(img, b));
  let next = 0, done = 0;
  const tick = () => { done++; progress && progress({ stage: 'read', done, total: boxes.length }); };
  // Each reader takes the next line until none are left. This worker always reads too, so a helper that is still
  // starting up, or fails, only means fewer readers, never a lost line.
  const mine = async () => {
    while (next < crops.length) {
      const i = next++, c = crops[i];
      texts[i] = { ...(await r.ocr.readLine(c)), vertical: c.vertical }; tick();
      await breathe(); // lets the helpers' answers in between this worker's own lines
    }
  };
  const theirs = async (h) => {
    try { await h.ok; } catch (e) { return; }
    while (next < crops.length && helpers.includes(h)) {
      const i = next++, c = crops[i], vertical = c.vertical, copy = { data: c.data.slice(), width: c.width, height: c.height };
      try { const d = await helperRead(h, copy); texts[i] = { text: d.text, conf: d.conf, vertical }; tick(); }
      catch (e) { texts[i] = { ...(await r.ocr.readLine(c)), vertical }; tick(); return; } // this worker reads it instead
    }
  };
  const used = helpers.length + 1;
  await Promise.all([mine(), ...helpers.map(theirs)]);
  return { ...r.ocr.finish(boxes, texts), ms: { detect: Math.round(t1 - t0), read: Math.round(performance.now() - t1) }, readers: used };
}

async function decode(url) {
  const blob = await (await fetch(url)).blob(), bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
  g.drawImage(bmp, 0, 0); bmp.close();
  return g.getImageData(0, 0, c.width, c.height);
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (IS_HELPER) {
      if (m.type === 'helper') { await get(); postMessage({ type: 'ready' }); }
      else if (m.type === 'line') { const r = await get(), t = await r.ocr.readLine(m.crop); postMessage({ type: 'line', id: m.id, text: t.text, conf: t.conf }); }
      return;
    }
    if (m.type === 'init') { startHelpers(); const r = await get(); postMessage({ type: 'ready', ms: r.ms, backend: r.backend, readers: helpers.length + 1 }); }
    else if (m.type === 'read') {
      const r = await (m.lang === 'hi' ? readHindi : readAll)(m.image, (p) => postMessage({ type: 'progress', id: m.id, ...p }));
      postMessage({ type: 'result', id: m.id, ...r });
    } else if (m.type === 'test') {
      const img = await decode(m.url), r = await (m.lang === 'hi' ? readHindi : readAll)(img);
      postMessage({ type: 'test', ...r, backend: 'wasm', width: img.width, height: img.height });
    }
  } catch (err) { postMessage({ type: 'error', id: m.id, message: String(err && err.message || err) }); }
};
