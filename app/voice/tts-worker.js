/* Built-in Chinese voice for the PC/CD version of Fānyì 73 (app/builtin-voice.js starts it).
   Matcha-TTS zh-baker with the Vocos vocoder, run by sherpa-onnx WebAssembly from the 'tts-zh' pack.
   Messages in:  {type:'probe'} · {type:'say', id, text, speed}
   Messages out: {type:'probe', have} · {type:'audio', id, samples:Float32Array, rate, ms} · {type:'error', id, message} */
'use strict';
const pathShim = (() => {
  const normalize = (p) => { const abs = p.startsWith('/'), out = [];
    for (const seg of p.split('/')) { if (!seg || seg === '.') continue; if (seg === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); } else out.push(seg); }
    return (abs ? '/' : '') + out.join('/') || (abs ? '/' : '.'); };
  return { isAbsolute: p => p.startsWith('/'), normalize,
    dirname: p => { const n = normalize(p), i = n.lastIndexOf('/'); return i < 0 ? '.' : i === 0 ? '/' : n.slice(0, i); },
    basename: p => p.replace(/\/+$/, '').split('/').pop(), join: (...a) => normalize(a.filter(Boolean).join('/')),
    posix: { resolve: (...a) => { let r = ''; for (let i = a.length - 1; i >= 0 && !r.startsWith('/'); i--) if (a[i]) r = a[i] + (r ? '/' + r : ''); return normalize('/' + r); },
      relative: (from, to) => { const f = normalize(from).split('/').filter(Boolean), t = normalize(to).split('/').filter(Boolean); let i = 0; while (i < f.length && i < t.length && f[i] === t[i]) i++; return [...Array(f.length - i).fill('..'), ...t.slice(i)].join('/'); } } };
})();
self.require = (n) => { if (n === 'path') return pathShim; throw new Error('require(' + n + ') is not available here'); };
importScripts('store.js');

const PACK = 'tts-zh';
// The pack's files (as in tools/models.json; tests check they match).
const FILES = ["model-steps-3.onnx", "lexicon.txt", "tokens.txt", "date.fst", "number.fst", "phone.fst", "dict/hmm_model.utf8", "dict/idf.utf8", "dict/jieba.dict.utf8", "dict/stop_words.utf8", "dict/user.dict.utf8", "dict/pos_dict/char_state_tab.utf8", "dict/pos_dict/prob_emit.utf8", "dict/pos_dict/prob_start.utf8", "dict/pos_dict/prob_trans.utf8", "vocos-22khz-univ.onnx"];
let tts = null, loading = null;

async function have() { try { return !!(await VoiceStore.getPack(PACK)); } catch (e) { return false; } }

function load() {
  return loading || (loading = (async () => {
    importScripts('sherpa-asr-wasm.js', 'sherpa-onnx-tts.js');
    const info = await VoiceStore.getPack(PACK);
    if (!info) throw new Error('The built-in voice is not on this PC yet.');
    const wasm = await VoiceStore.getFile('engine/sherpa-onnx.wasm');
    if (!wasm) throw new Error('The voice engine is not on this PC yet.');
    const M = await Module({ wasmBinary: await wasm.arrayBuffer(), print: () => {}, printErr: () => {} });
    for (const f of FILES) {
      const b = await VoiceStore.getFile(PACK + '/' + f);
      if (!b) throw new Error('The built-in voice is incomplete. Download it again in Settings → Voice packs.');
      const dest = '/tts/' + f, dir = dest.slice(0, dest.lastIndexOf('/'));
      let p = ''; for (const seg of dir.split('/').filter(Boolean)) { p += '/' + seg; try { M.FS.mkdir(p); } catch (e) { /* already there */ } }
      M.FS.writeFile(dest, new Uint8Array(await b.arrayBuffer()));
    }
    const d = '/tts/';
    tts = createOfflineTts(M, {
      offlineTtsModelConfig: {
        offlineTtsMatchaModelConfig: { acousticModel: d + 'model-steps-3.onnx', vocoder: d + 'vocos-22khz-univ.onnx', lexicon: d + 'lexicon.txt', tokens: d + 'tokens.txt', dataDir: '', dictDir: d + 'dict', noiseScale: 0.667, lengthScale: 1.0 },
        numThreads: 1, debug: 0, provider: 'cpu' },
      ruleFsts: [d + 'date.fst', d + 'phone.fst', d + 'number.fst'].join(','), ruleFars: '', maxNumSentences: 1 });
  })().catch(e => { loading = null; throw e; }));
}

self.onmessage = async (ev) => {
  // Only the page that started this worker can talk to it; an origin is only set for cross-origin messages.
  if (ev.origin && ev.origin !== self.location.origin) return;
  const m = ev.data || {};
  if (m.type === 'probe') { postMessage({ type: 'probe', have: await have() }); return; }
  if (m.type !== 'say') return;
  try {
    await load();
    const t0 = performance.now();
    const a = tts.generate({ text: String(m.text || ''), sid: 0, speed: m.speed || 1 });
    const samples = new Float32Array(a.samples);
    postMessage({ type: 'audio', id: m.id, samples, rate: a.sampleRate, ms: performance.now() - t0 }, [samples.buffer]);
  } catch (e) { postMessage({ type: 'error', id: m.id, message: String(e && e.message || e) }); }
};
