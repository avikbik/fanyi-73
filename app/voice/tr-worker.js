/* Offline translation worker for Fānyì 73 with Firefox's translation engine (Bergamot, MPL-2.0) and Mozilla's
   Firefox Translations models for Chinese ↔ English, and English ↔ Hindi for the Hindi app. There is no direct
   Chinese ↔ Hindi model, so those go through English (中文 → English → हिन्दी and back). Everything comes from the packs on the device, never from the
   internet. Same messages as the old translator (mt-worker.mjs), so the interpreter and camera work with either:
   in:  {type:'init', dir:'zh-en'|'en-zh'|'en-hi'|'hi-en'|'zh-hi'|'hi-zh'} · {type:'translate', id, dir, text, max?} · {type:'free', dir}
   out: {type:'ready', dir, ms} · {type:'result', id, text, mid? (the English in the middle, 中文 ↔ हिन्दी only), ms} · {type:'error', id?, message} */
importScripts('store.js', 'tr-text.js');
const S = self.VoiceStore;
const PACK = { 'zh-en': 'tr-zh-en', 'en-zh': 'tr-en-zh', 'en-hi': 'tr-en-hi', 'hi-en': 'tr-hi-en' };
const ROUTE = { 'zh-hi': ['zh-en', 'en-hi'], 'hi-zh': ['hi-en', 'en-zh'] };
const NAME = { zh: 'Chinese', en: 'English', hi: 'Hindi' }, dirName = d => d.split('-').map(x => NAME[x]).join(' → ');
// The engine's own matrix maths, under the names the engine looks for (as in bergamot-translator's worker).
const GEMM = {
  int8_prepare_a: 'int8PrepareAFallback', int8_prepare_b: 'int8PrepareBFallback',
  int8_prepare_b_from_transposed: 'int8PrepareBFromTransposedFallback',
  int8_prepare_b_from_quantized_transposed: 'int8PrepareBFromQuantizedTransposedFallback',
  int8_prepare_bias: 'int8PrepareBiasFallback', int8_multiply_and_add_bias: 'int8MultiplyAndAddBiasFallback',
  int8_select_columns_of_b: 'int8SelectColumnsOfBFallback',
};
// Settings from Firefox: fastest search (one guess per word), and an answer at most about twice as long as the
// sentence, so the translator can't run on and on.
const CONFIG = ['beam-size: 1', 'normalize: 1.0', 'word-penalty: 0', 'cpu-threads: 0', 'gemm-precision: int8shiftAlphaAll',
  'skip-cost: true', 'alignment: soft', 'quiet: true', 'quiet-translation: true', 'max-length-break: 128',
  'mini-batch-words: 1024', 'workspace: 128', 'max-length-factor: 2.0'];

let engine = null, service = null;
const models = {};

function loadEngine() {
  return engine || (engine = (async () => {
    const w = await S.getFile('tr-engine/bergamot.wasm');
    if (!w) throw new Error('Download the translation engine pack first.');
    const bytes = await w.arrayBuffer();
    const M = await new Promise((resolve, reject) => {
      const Module = self.Module = {
        instantiateWasm(info, accept) {
          const gemm = Object.fromEntries(Object.entries(GEMM).map(([k, n]) => [k, (...a) => Module.asm[n](...a)]));
          WebAssembly.instantiate(bytes, { ...info, wasm_gemm: gemm }).then(r => accept(r.instance), reject);
          return {};
        },
        onRuntimeInitialized: () => resolve(Module),
        onAbort: (e) => reject(new Error('The translation engine stopped: ' + e)),
        print() {}, printErr() {},
      };
      try { importScripts('bergamot-glue.js'); } catch (e) { reject(e); }
    });
    service = new M.BlockingService({ cacheSize: 0 });
    return M;
  })().catch(e => { engine = null; throw e; }));
}

async function bytes(key) {
  const b = await S.getFile(key);
  if (!b) return null;
  return new Int8Array(await b.arrayBuffer());
}

function aligned(M, arr, align) {
  const mem = new M.AlignedMemory(arr.byteLength, align);
  mem.getByteArrayView().set(arr);
  return mem;
}

function load(dir) {
  if (ROUTE[dir]) return Promise.all(ROUTE[dir].map(load)).then(r => ({ ms: r.reduce((a, x) => a + x.ms, 0) }));
  if (models[dir]) return models[dir];
  return models[dir] = (async () => {
    const t0 = performance.now(), id = PACK[dir];
    if (!id) throw new Error('Unknown direction ' + dir);
    const M = await loadEngine();
    if (!(await S.getPack(id))) throw new Error(`Download the ${dirName(dir)} translation pack first.`);
    const [model, lex, vocab, src, trg] = await Promise.all(['model.bin', 'lex.bin', 'vocab.spm', 'srcvocab.spm', 'trgvocab.spm'].map(f => bytes(id + '/' + f)));
    const vocabs = new M.AlignedMemoryList();
    for (const v of vocab ? [vocab] : [src, trg]) {
      if (!v) throw new Error('The translation pack is incomplete. Delete it and download it again.');
      vocabs.push_back(aligned(M, v, 64));
    }
    if (!model || !lex) throw new Error('The translation pack is incomplete. Delete it and download it again.');
    const tm = new M.TranslationModel(CONFIG.join('\n') + '\n', aligned(M, model, 256), aligned(M, lex, 64), vocabs, null);
    return { tm, ms: performance.now() - t0 };
  })().catch(e => { delete models[dir]; throw e; });
}

async function translate(dir, text) {
  if (ROUTE[dir]) { let t = text; for (const d of ROUTE[dir]) t = await translate(d, t); return self.TrText.fix(t, dir); }
  const { tm } = await load(dir), M = await loadEngine();
  const input = new M.VectorString(), opts = new M.VectorResponseOptions();
  input.push_back(String(text));
  opts.push_back({ qualityScores: false, alignment: false, html: false });
  const res = service.translate(tm, input, opts);
  const out = res.get(0).getTranslatedText();
  input.delete(); opts.delete(); res.delete();
  return self.TrText.fix(out, dir);
}

// One message at a time, in order.
let chain = Promise.resolve();
onmessage = (e) => {
  const m = e.data;
  chain = chain.then(async () => {
    try {
      if (m.type === 'init') { const r = await load(m.dir); postMessage({ type: 'ready', dir: m.dir, ms: r.ms }); }
      else if (m.type === 'translate') {
        const t0 = performance.now();
        // 中文 ↔ हिन्दी goes through English: send that English too, so the learner can see where the meaning changed.
        let text, mid;
        if (ROUTE[m.dir]) { mid = await translate(ROUTE[m.dir][0], m.text); text = self.TrText.fix(await translate(ROUTE[m.dir][1], mid), m.dir); }
        else text = await translate(m.dir, m.text);
        postMessage({ type: 'result', id: m.id, text, mid, ms: performance.now() - t0 });
      } else if (m.type === 'free') {
        for (const d of ROUTE[m.dir] || [m.dir]) if (models[d]) { const r = await models[d]; delete models[d]; r.tm.delete(); }
        postMessage({ type: 'freed', dir: m.dir });
      }
    } catch (err) { postMessage({ type: 'error', id: m.id, message: String(err && err.message || err) }); }
  });
};
