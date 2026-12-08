/* Offline translation worker for Fānyì 73 (OPUS-MT zh→en and en→zh through Transformers.js).
   Model files and the runtime come from the voice packs on the device, never from the internet.
   Messages in:  {type:'init', dir:'zh-en'|'en-zh'} · {type:'translate', id, dir, text, max?}
   Messages out: {type:'ready', dir, ms} · {type:'result', id, text, ms} · {type:'error', id?, message} */
import './store.js';
import { env, AutoTokenizer, AutoModelForSeq2SeqLM } from './transformers.min.js';

const S = self.VoiceStore;
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/fanyi-models/';
env.useBrowserCache = false;
env.useFSCache = false;
env.useCustomCache = true;
env.customCache = {
  // Every model file is answered from the device; nothing is fetched.
  async match(req) {
    const url = typeof req === 'string' ? req : req.url;
    const i = url.indexOf('/fanyi-models/');
    if (i < 0) return undefined;
    const blob = await S.getFile(decodeURIComponent(url.slice(i + '/fanyi-models/'.length)));
    return blob ? new Response(blob) : undefined;
  },
  async put() {},
};
env.backends.onnx.wasm.numThreads = 1;

const loaded = {};
async function load(dir) {
  if (loaded[dir]) return loaded[dir];
  return loaded[dir] = (async () => {
    const t0 = performance.now();
    if (!env.backends.onnx.wasm.wasmBinary) {
      // The runtime's small loader comes with the app; its large .wasm comes from the engine pack on the device.
      const w = await S.getFile('engine/ort.wasm');
      if (!w) throw new Error('Download the voice engine first.');
      env.backends.onnx.wasm.wasmPaths = new URL('./', import.meta.url).href;
      env.backends.onnx.wasm.wasmBinary = await w.arrayBuffer();
    }
    const id = 'mt-' + dir;
    if (!(await S.getPack(id))) throw new Error(`Download the ${dir === 'zh-en' ? 'Chinese → English' : 'English → Chinese'} pack first.`);
    const tok = await AutoTokenizer.from_pretrained(id);
    const model = await AutoModelForSeq2SeqLM.from_pretrained(id, { dtype: 'q8', device: 'wasm' });
    return { tok, model, ms: performance.now() - t0 };
  })().catch(e => { delete loaded[dir]; throw e; });
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') { const r = await load(m.dir); postMessage({ type: 'ready', dir: m.dir, ms: r.ms }); }
    else if (m.type === 'translate') {
      const { tok, model } = await load(m.dir), t0 = performance.now();
      const ids = await model.generate({ ...tok(m.text), max_new_tokens: Math.min(200, m.max || 200) });
      postMessage({ type: 'result', id: m.id, text: tok.batch_decode(ids, { skip_special_tokens: true })[0], ms: performance.now() - t0 });
    }
  } catch (err) { postMessage({ type: 'error', id: m.id, message: String(err && err.message || err) }); }
};
