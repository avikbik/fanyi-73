/* Offline speech recognition worker for Fānyì 73: a voice detector (Silero VAD) cuts speech at pauses and
   Paraformer (small, Chinese + English) recognises each piece. Both run in sherpa-onnx WebAssembly.
   While someone is still speaking, the words so far are recognised about every 1.5 s and sent as 'partial'.
   Messages in:  {type:'init'} · {type:'audio', samples:Float32Array, rate?} · {type:'flush'} · {type:'test', url}
   Messages out: {type:'ready', ms} · {type:'partial', text} · {type:'final', text, samples} (a pause ended the sentence)
                 · {type:'flushed', text, segs:[{text, samples}]} (the words left when listening stopped) · {type:'test', ...} · {type:'error', message}
   With the punctuation pack on the phone, Chinese sentences also come with ptext: the same words with ，。？！ added
   (text stays exactly as heard, for Say it). {type:'punct'} loads the pack after it has been downloaded.
   With the English speech pack (Moonshine), {type:'mode', mode} sets how speech is read: 'en-zh' reads it all as
   English with Moonshine; 'auto' reads with Paraformer first and reads again with Moonshine when it heard English;
   anything else (the default, also for Say it) uses Paraformer only. {type:'english'} loads the pack after download.
   With the accurate Chinese model (SenseVoice, downloaded with the speech pack), {type:'mode', mode, accurate:true} makes
   the interpreter read each finished sentence again with SenseVoice (with its own punctuation); the words shown while
   someone is still speaking stay with fast Paraformer. Phones short of memory never send accurate, and if SenseVoice
   turns out too slow on a phone (two sentences in a row taking over 0.8 s per second of speech) the worker goes back
   to Paraformer and says so with {type:'slow'}. Say it never uses it.
   Hindi app: mode 'hi' reads speech as Hindi with the Hindi speech pack (Indic-Lekhan, a streaming Zipformer, CC-BY-4.0);
   each piece the voice detector cuts is fed through it in one go. Chinese speech in the Hindi app uses mode 'zh-en'. */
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
importScripts('store.js', 'sherpa-asr-wasm.js', 'sherpa-onnx-asr.js', 'sherpa-onnx-vad.js', 'sherpa-onnx-punctuation.js');

const PACK = 'asr-para', FILES = ['model.int8.onnx', 'tokens.txt', 'silero_vad.onnx'];
const RATE = 16000, WIN = 512, PARTIAL_EVERY = 1.5 * RATE, MAX_PARTIAL = 10 * RATE;
const HAN = /[\u3400-\u9fff]/g;
let M = null, rec = null, vad = null, flushed = [], punc = null, recEn = null, mode = 'zh-en';
let recSv = null, accurate = false, slowRuns = 0, tooSlow = false, usedSv = false;
let rest = new Float32Array(0);       // samples waiting to fill one VAD window
let speech = [], speechLen = 0, sinceInterim = 0, wasSpeaking = false;

async function init() {
  if (rec) return 0;
  const t0 = performance.now();
  const wasm = await VoiceStore.getFile('engine/sherpa-onnx.wasm');
  if (!wasm) throw new Error('Download the voice engine first.');
  M = await Module({ wasmBinary: await wasm.arrayBuffer(), print: () => {}, printErr: () => {} });
  M.FS.mkdir('/asr');
  for (const f of FILES) {
    const b = await VoiceStore.getFile(PACK + '/' + f);
    if (!b) throw new Error('Download the speech recognition pack first.');
    M.FS.writeFile('/asr/' + f, new Uint8Array(await b.arrayBuffer()));
  }
  rec = new OfflineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: { paraformer: { model: '/asr/model.int8.onnx' }, tokens: '/asr/tokens.txt', numThreads: 1, provider: 'cpu', debug: 0 } }, M);
  vad = newVad();
  await loadPunct().catch(() => {});
  if (mode === 'en-zh' || mode === 'auto') await loadEnglish().catch(() => {});
  if (accurate) await loadSense().catch(() => {});
  return performance.now() - t0;
}
// English speech (Moonshine tiny), from its own pack if it is on the phone. Loaded only when the interpreter can hear
// English, so Say it and 中文 → EN don't use the extra memory.
const EN = ['preprocess.onnx', 'encode.int8.onnx', 'uncached_decode.int8.onnx', 'cached_decode.int8.onnx', 'tokens.txt'];
async function loadEnglish() {
  if (recEn || !M) return !!recEn;
  if (!(await VoiceStore.getPack('asr-en'))) return false;
  M.FS.mkdir('/en');
  try {
    for (const f of EN) {
      const b = await VoiceStore.getFile('asr-en/' + f);
      if (!b) return false;
      M.FS.writeFile('/en/' + f, new Uint8Array(await b.arrayBuffer()));
    }
    recEn = new OfflineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { moonshine: { preprocessor: '/en/preprocess.onnx',
      encoder: '/en/encode.int8.onnx', uncachedDecoder: '/en/uncached_decode.int8.onnx', cachedDecoder: '/en/cached_decode.int8.onnx' },
      tokens: '/en/tokens.txt', numThreads: 1, provider: 'cpu', debug: 0 } }, M);
  } finally {
    // The models are inside the engine now; the file copies are not needed.
    for (const f of EN) { try { M.FS.unlink('/en/' + f); } catch (e) {} }
    try { M.FS.rmdir('/en'); } catch (e) {}
  }
  return true;
}
// Accurate Chinese (SenseVoice small), from its pack if it is on the phone. Loaded only for the interpreter on phones
// with enough memory.
const SV = ['model.int8.onnx', 'tokens.txt'];
async function loadSense() {
  if (recSv || !M || tooSlow) return !!recSv;
  if (!(await VoiceStore.getPack('asr-sv'))) return false;
  try { M.FS.mkdir('/sv'); } catch (e) {}
  try {
    for (const f of SV) {
      const b = await VoiceStore.getFile('asr-sv/' + f);
      if (!b) return false;
      M.FS.writeFile('/sv/' + f, new Uint8Array(await b.arrayBuffer()));
    }
    svLang = svLangFor(mode);
    recSv = new OfflineRecognizer(svConfig(svLang), M);
  } finally {
    for (const f of SV) { try { M.FS.unlink('/sv/' + f); } catch (e) {} }
    try { M.FS.rmdir('/sv'); } catch (e) {}
  }
  return true;
}
// SenseVoice is told which language to expect: in 中文 → EN it is Chinese, so noise or unclear speech isn't written
// as Korean, Japanese or English words. Auto lets it decide.
let svLang = 'auto';
// Hindi speech (Indic-Lekhan), from its own pack. Loaded only when the Hindi interpreter listens for Hindi.
const HI = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner-hi.int8.onnx', 'tokens.txt'];
let recHi = null;
async function loadHindi() {
  if (recHi || !M) return !!recHi;
  if (!(await VoiceStore.getPack('asr-hi'))) return false;
  try { M.FS.mkdir('/hi'); } catch (e) {}
  for (const f of HI) {
    const b = await VoiceStore.getFile('asr-hi/640ms/' + f) || await VoiceStore.getFile('asr-hi/' + f);
    if (!b) throw new Error('The Hindi speech pack is incomplete. Delete it and download it again.');
    M.FS.writeFile('/hi/' + f, new Uint8Array(await b.arrayBuffer()));
  }
  recHi = new OnlineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: { transducer: { encoder: '/hi/encoder.int8.onnx', decoder: '/hi/decoder.int8.onnx', joiner: '/hi/joiner-hi.int8.onnx' },
      tokens: '/hi/tokens.txt', numThreads: 1, provider: 'cpu', debug: 0 }, decodingMethod: 'greedy_search', enableEndpoint: 0 }, M);
  for (const f of HI) { try { M.FS.unlink('/hi/' + f); } catch (e) {} }
  return true;
}
/** One piece of Hindi speech, read in one go. The model starts its answer with a language tag ("hi>"), dropped here. */
function readHindi(samples) {
  const st = recHi.createStream();
  st.acceptWaveform(RATE, samples);
  st.acceptWaveform(RATE, new Float32Array(Math.round(RATE * 0.66)));   // a little silence so the last word comes out
  st.inputFinished();
  while (recHi.isReady(st)) recHi.decode(st);
  const t = recHi.getResult(st).text || '';
  st.free();
  return t.replace(/^\s*hi>\s*/i, '').replace(/\s+/g, ' ').trim();
}
const svLangFor = (m) => m === 'zh-en' ? 'zh' : m === 'en-zh' ? 'en' : 'auto';
const svConfig = (language) => ({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { senseVoice: { model: '/sv/model.int8.onnx',
  language, useInverseTextNormalization: 1 }, tokens: '/sv/tokens.txt', numThreads: 1, provider: 'cpu', debug: 0 } });
function svSetLang() { const l = svLangFor(mode); if (recSv && l !== svLang) { try { recSv.setConfig(svConfig(l)); svLang = l; } catch (e) {} } }
const OTHER = /[\u3040-\u30ff\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;   // Japanese kana, Korean hangul
/** SenseVoice's sentence, unless it looks wrong next to Paraformer's: Korean/Japanese letters (noise), or English
    words in 中文 → EN where Paraformer heard only Chinese. Then Paraformer's words are used (punctuated later). */
function senseChecked(samples) {
  const t = sense(samples);
  const bad = !/[\u3400-\u9fffA-Za-z0-9]/.test(t) || OTHER.test(t);
  if (!bad && !(mode === 'zh-en' && /[A-Za-z]{2}/.test(t))) return t;
  const p = read(rec, samples);
  if (bad || !/[A-Za-z]/.test(p)) return null;
  return t;
}
function dropSense() { if (recSv) { try { recSv.free(); } catch (e) {} recSv = null; } }
/** A finished sentence read by SenseVoice, timed: if the phone is too slow for it, go back to Paraformer. */
function sense(samples) {
  const t0 = performance.now(), t = read(recSv, samples), ms = performance.now() - t0;
  if (samples.length >= RATE && ms > 0.8 * samples.length / RATE * 1000) { if (++slowRuns >= 2) { tooSlow = true; dropSense(); postMessage({ type: 'slow' }); } }
  else slowRuns = 0;
  return t;
}
const LAT = /[A-Za-z]/g;
/** Mostly English? (Same rule as the interpreter: a Chinese character counts as about a word.) */
function english(t) { const han = (t.match(HAN) || []).length, lat = (t.match(LAT) || []).length; return !(han * 2 >= lat / 4 && han); }
// Punctuation (CT-Transformer, Chinese + English), from its own pack if it is on the phone. Optional: without it the
// interpreter works as before.
async function loadPunct() {
  if (punc || !M) return !!punc;
  const b = await VoiceStore.getFile('punct/model.int8.onnx');
  if (!b) return false;
  M.FS.writeFile('/asr/punct.onnx', new Uint8Array(await b.arrayBuffer()));
  punc = new OfflinePunctuation({ model: { ctTransformer: '/asr/punct.onnx', numThreads: 1, provider: 'cpu', debug: 0 } }, M);
  try { M.FS.unlink('/asr/punct.onnx'); } catch (e) {}
  return true;
}
/** Chinese (two or more characters): add punctuation. English waits for the English speech pack. */
function punctuate(text) {
  if (!punc || (text.match(HAN) || []).length < 2) return undefined;
  try { return punc.addPunct(text); } catch (e) { return undefined; }
}
// A pause of 0.8 s ends a sentence; a sentence is cut at 12 s at the latest.
const newVad = () => createVad(M, { sileroVad: { model: '/asr/silero_vad.onnx', threshold: 0.5, minSilenceDuration: 0.8,
  minSpeechDuration: 0.25, maxSpeechDuration: 12, windowSize: WIN }, sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0, bufferSizeInSeconds: 30 });

function read(r, samples) {
  const s = r.createStream(); s.acceptWaveform(RATE, samples); r.decode(s);
  const t = r.getResult(s).text; s.free(); return t.trim();
}
/** Reads speech. whole = a finished sentence (not the words so far), which the accurate model may read. */
function recognise(samples, whole) {
  if (mode === 'hi') { usedSv = true; return recHi ? readHindi(samples) : ''; }   // usedSv: no Chinese punctuation
  if (recEn && mode === 'en-zh') return read(recEn, samples);
  let t = null;
  if (whole && recSv && accurate) t = senseChecked(samples);
  usedSv = t !== null;
  if (t === null) t = read(rec, samples);
  // Auto: Paraformer heard English, so read the same words again with the English model.
  if (recEn && mode === 'auto' && t && english(t)) { usedSv = false; return read(recEn, samples) || t; }
  return t;
}
function resample(x, from) {
  if (from === RATE) return x;
  const n = Math.floor(x.length * RATE / from), y = new Float32Array(n), k = from / RATE;
  for (let i = 0; i < n; i++) { const p = i * k, j = Math.floor(p), f = p - j; y[i] = x[j] * (1 - f) + (x[j + 1] ?? x[j]) * f; }
  return y;
}
function joined() { const a = new Float32Array(speechLen); let o = 0; for (const c of speech) { a.set(c, o); o += c.length; } return a; }
function finals() {
  while (!vad.isEmpty()) {
    const seg = vad.front(); vad.pop();
    const text = recognise(seg.samples, true);
    if (text) postMessage({ type: 'final', text, ptext: usedSv ? undefined : punctuate(text), samples: Float32Array.from(seg.samples) });
    speech = []; speechLen = 0; sinceInterim = 0;
  }
}
function feed(samples) {
  const x = new Float32Array(rest.length + samples.length); x.set(rest); x.set(samples, rest.length);
  let i = 0;
  for (; i + WIN <= x.length; i += WIN) {
    const w = x.subarray(i, i + WIN); vad.acceptWaveform(w);
    const on = vad.isDetected();
    if (on) { speech.push(w.slice()); speechLen += WIN; sinceInterim += WIN; }
    if (on !== wasSpeaking) { wasSpeaking = on; if (!on) sinceInterim = 0; }
    finals();
  }
  rest = x.slice(i);
  // Words so far, while the sentence is still going on.
  if (wasSpeaking && sinceInterim >= PARTIAL_EVERY && speechLen <= MAX_PARTIAL) {
    sinceInterim = 0; const t = recognise(joined()); if (t) postMessage({ type: 'partial', text: t });
  }
}
let flushSv = false;
function flush() {
  vad.flush(); let text = ''; const segs = []; flushSv = false;
  while (!vad.isEmpty()) { const seg = vad.front(); vad.pop(); const t = recognise(seg.samples, true); if (t) { flushSv = flushSv || usedSv; text += (text ? ' ' : '') + t; segs.push({ text: t, samples: Float32Array.from(seg.samples) }); } }
  vad.free(); vad = newVad(); rest = new Float32Array(0); speech = []; speechLen = 0; sinceInterim = 0; wasSpeaking = false;
  flushed = segs;
  return text;
}

async function test(url, whole) {
  const buf = await (await fetch(url)).arrayBuffer();
  const pcm = new Int16Array(buf, 44), f32 = Float32Array.from(pcm, x => x / 32768);
  const t0 = performance.now(), out = [];
  const v = newVad();
  for (let i = 0; i + WIN <= f32.length; i += WIN) { v.acceptWaveform(f32.subarray(i, i + WIN)); while (!v.isEmpty()) { const g = v.front(); v.pop(); out.push(recognise(g.samples, whole)); } }
  v.flush(); while (!v.isEmpty()) { const g = v.front(); v.pop(); out.push(recognise(g.samples, whole)); }
  v.free();
  return { seconds: f32.length / RATE, ms: performance.now() - t0, text: out.filter(Boolean).join(' / ') };
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') postMessage({ type: 'ready', ms: await init() });
    else if (m.type === 'audio') feed(resample(m.samples, m.rate || RATE));
    else if (m.type === 'flush') { const text = flush(); postMessage({ type: 'flushed', text, ptext: flushSv ? undefined : punctuate(text), segs: flushed }); flushed = []; }
    else if (m.type === 'punct') postMessage({ type: 'punct', ok: await loadPunct() });
    else if (m.type === 'mode') {
      mode = m.mode || 'zh-en'; accurate = !!m.accurate; svSetLang();
      if (mode === 'hi') { if (rec && !(await loadHindi())) throw new Error('Download the Hindi speech pack first.'); }
      else if (mode !== 'zh-en' && rec) await loadEnglish().catch(() => {});
      if (accurate && rec && mode !== 'hi') await loadSense().catch(() => {});
      postMessage({ type: 'moded', mode, english: !!recEn, hindi: !!recHi, accurate: !!(recSv && accurate && mode !== 'hi') });
    }
    else if (m.type === 'english') postMessage({ type: 'english', ok: await loadEnglish() });
    else if (m.type === 'recognise') postMessage({ type: 'recognised', id: m.id, text: recognise(m.samples, m.whole), ptext: undefined });
    else if (m.type === 'punctuate') postMessage({ type: 'punctuated', id: m.id, text: punctuate(m.text) || m.text });
    else if (m.type === 'test') postMessage({ type: 'test', ...(await test(m.url, m.whole)), accurate: !!(m.whole && recSv && accurate) });
  } catch (err) { postMessage({ type: 'error', message: String(err && err.message || err) }); }
};
