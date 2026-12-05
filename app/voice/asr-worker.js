/* Offline speech recognition worker for Fānyì 73 (sherpa-onnx streaming Zipformer, Chinese + English).
   Messages in:  {type:'init'} · {type:'audio', samples:Float32Array, rate?} · {type:'flush'} · {type:'test', url}
   Messages out: {type:'ready', ms} · {type:'partial', text} · {type:'final', text} (a pause ended the sentence)
                 · {type:'flushed', text} (the words left when listening stopped) · {type:'test', ...} · {type:'error', message} */
'use strict';
// The Emscripten glue was built for Node and asks for its "path" module; this is a small browser version of it.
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
importScripts('store.js', 'sherpa-asr-wasm.js', 'sherpa-onnx-asr.js');

const FILES = ['encoder-epoch-99-avg-1.int8.onnx', 'decoder-epoch-99-avg-1.int8.onnx', 'joiner-epoch-99-avg-1.int8.onnx', 'tokens.txt'];
let rec = null, stream = null, last = '';

async function init() {
  if (rec) return 0;
  const t0 = performance.now();
  const wasm = await VoiceStore.getFile('engine/sherpa-onnx.wasm');
  if (!wasm) throw new Error('Download the voice engine first.');
  const M = await Module({ wasmBinary: await wasm.arrayBuffer(), print: () => {}, printErr: () => {} });
  M.FS.mkdir('/asr');
  for (const f of FILES) {
    const b = await VoiceStore.getFile('asr-zh-en/' + f);
    if (!b) throw new Error('Download the speech recognition pack first.');
    M.FS.writeFile('/asr/' + f, new Uint8Array(await b.arrayBuffer()));
  }
  rec = createOnlineRecognizer(M, {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { transducer: { encoder: '/asr/' + FILES[0], decoder: '/asr/' + FILES[1], joiner: '/asr/' + FILES[2] },
      tokens: '/asr/tokens.txt', numThreads: 1, provider: 'cpu', debug: 0, modelType: 'zipformer' },
    decodingMethod: 'greedy_search', enableEndpoint: 1,
    rule1MinTrailingSilence: 2.0, rule2MinTrailingSilence: 0.8, rule3MinUtteranceLength: 15 });
  stream = rec.createStream();
  return performance.now() - t0;
}

function pump() {
  while (rec.isReady(stream)) rec.decode(stream);
  const text = rec.getResult(stream).text;
  if (text !== last) { last = text; postMessage({ type: 'partial', text }); }
  if (rec.isEndpoint(stream)) {
    if (text.trim()) postMessage({ type: 'final', text });
    rec.reset(stream); last = '';
  }
}

async function test(url) {
  const buf = await (await fetch(url)).arrayBuffer();
  const pcm = new Int16Array(buf, 44), f32 = Float32Array.from(pcm, x => x / 32768);
  const s = rec.createStream(), t0 = performance.now();
  s.acceptWaveform(16000, f32); s.acceptWaveform(16000, new Float32Array(9600)); s.inputFinished();
  while (rec.isReady(s)) rec.decode(s);
  const ms = performance.now() - t0, text = rec.getResult(s).text; s.free();
  return { seconds: f32.length / 16000, ms, text };
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') postMessage({ type: 'ready', ms: await init() });
    else if (m.type === 'audio') { stream.acceptWaveform(m.rate || 16000, m.samples); pump(); }
    else if (m.type === 'flush') {
      // Half a second of silence lets the recogniser finish the last word, without ending it as a pause would.
      stream.acceptWaveform(16000, new Float32Array(8000)); while (rec.isReady(stream)) rec.decode(stream);
      const text = rec.getResult(stream).text; rec.reset(stream); last = '';
      postMessage({ type: 'flushed', text });
    }
    else if (m.type === 'test') postMessage({ type: 'test', ...(await test(m.url)) });
  } catch (err) { postMessage({ type: 'error', message: String(err && err.message || err) }); }
};
