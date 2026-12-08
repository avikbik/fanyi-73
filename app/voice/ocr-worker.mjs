/* Offline camera-reading worker for Fānyì 73: finds and reads printed Chinese and English text in a photo.
   Uses PaddleOCR PP-OCRv5 mobile models from the "ocr-v5" pack and the runtime from the "engine" pack, both kept
   on the device; nothing is fetched from the internet. Photos are only held in memory while being read.
   Messages in:  {type:'init'} · {type:'read', id, image:{data,width,height}} · {type:'test', url}
   Messages out: {type:'ready', ms, backend} · {type:'progress', id, done, total} · {type:'result', id, lines, angle, ms}
                 · {type:'test', ...result, backend, width, height} · {type:'error', id?, message} */
import './store.js';
import * as ort from './ort.webgpu.min.mjs';
import { createOcr } from './ocr-core.mjs';

const S = self.VoiceStore;
let ready = null;

async function load() {
  const t0 = performance.now();
  const files = await Promise.all(['engine/ort.wasm', 'ocr-v5/det.ort', 'ocr-v5/rec.onnx', 'ocr-v5/dict.txt'].map(k => S.getFile(k)));
  if (!files[0]) throw new Error('Download the voice engine first (Settings → Voice packs).');
  if (files.slice(1).some(f => !f)) throw new Error('Download the Camera reading pack first (Settings → Voice packs).');
  // The small runtime loader comes with the app; its large .wasm comes from the engine pack on the device.
  ort.env.wasm.wasmPaths = new URL('./', import.meta.url).href;
  ort.env.wasm.wasmBinary = await files[0].arrayBuffer();
  ort.env.wasm.numThreads = 1;
  const [det, rec, dict] = [new Uint8Array(await files[1].arrayBuffer()), new Uint8Array(await files[2].arrayBuffer()), await files[3].text()];
  // Use the graphics chip (WebGPU) where the browser has it; otherwise WebAssembly on the processor.
  let ocr = null, backend = 'wasm';
  if (self.navigator && navigator.gpu) {
    try {
      ocr = await createOcr({ ort, det, rec, dict, options: { executionProviders: ['webgpu'] } });
      await ocr.read({ data: new Uint8ClampedArray(64 * 32 * 4).fill(255), width: 64, height: 32 }); // proves it runs
      backend = 'webgpu';
    } catch (e) { ocr = null; }
  }
  if (!ocr) ocr = await createOcr({ ort, det, rec, dict, options: { executionProviders: ['wasm'] } });
  return { ocr, backend, det, rec, dict, ms: performance.now() - t0 };
}
const get = () => ready || (ready = load().catch(e => { ready = null; throw e; }));

// If the graphics chip fails part-way, switch to WebAssembly for good and read again.
async function readWith(img, opts) {
  const r = await get();
  try { return await r.ocr.read(img, opts); }
  catch (e) {
    if (r.backend !== 'webgpu') throw e;
    r.ocr.release(); r.ocr = await createOcr({ ort, det: r.det, rec: r.rec, dict: r.dict, options: { executionProviders: ['wasm'] } }); r.backend = 'wasm';
    return r.ocr.read(img, opts);
  }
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
    if (m.type === 'init') { const r = await get(); postMessage({ type: 'ready', ms: r.ms, backend: r.backend }); }
    else if (m.type === 'read') {
      const r = await readWith(m.image, { onProgress: (done, total) => postMessage({ type: 'progress', id: m.id, done, total }) });
      postMessage({ type: 'result', id: m.id, ...r });
    } else if (m.type === 'test') {
      const img = await decode(m.url), r = await readWith(img);
      postMessage({ type: 'test', ...r, backend: (await get()).backend, width: img.width, height: img.height });
    }
  } catch (err) { postMessage({ type: 'error', id: m.id, message: String(err && err.message || err) }); }
};
