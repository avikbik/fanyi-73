// Built-in Chinese voice for the PC/CD version of Fānyì 73 (approved 2026-12-17).
// A standalone PC often has no Chinese voice, and Windows needs the internet to add one. The PC/CD copy therefore
// brings its own (the 'tts-zh' pack, voice/tts-worker.js). It is used ONLY in the PC/CD copy (edition.js pc:true),
// ONLY once the pack is on the PC, and ONLY when the PC has no Chinese voice of its own that works now
// (an installed one, or an online one while there is internet). The website and phones never use it.
//
// It joins the browser's own speech: speechSynthesis.getVoices() lists it as one more Chinese voice, and speak(),
// cancel(), pause() and resume() handle it, so the Word button, the Audio tab and Voice reply need no changes and
// keep using the same voice as each other.
(function (root) {
  'use strict';
  const ed = root.FANYI_EDITION;
  const synth = root.speechSynthesis, NativeU = root.SpeechSynthesisUtterance;
  const api = { active: false, have: false, last: null };
  root.BuiltinVoice = api;
  if (!ed || !ed.pc || !synth || !NativeU || !root.Worker) return;
  api.active = true;

  const VOICE = { name: 'Fānyì 73 built-in Chinese voice', lang: 'zh-CN', localService: true, default: false, voiceURI: 'fanyi73-builtin-zh', builtin: true };
  api.voice = VOICE;
  const nat = {
    speak: synth.speak.bind(synth), cancel: synth.cancel.bind(synth), pause: synth.pause.bind(synth),
    resume: synth.resume.bind(synth), getVoices: synth.getVoices.bind(synth),
  };
  const isZh = l => /^(zh|cmn)/i.test(l || '') && !/(HK|yue|MO)/i.test(l || '');
  /** Does the PC have its own Chinese voice that can speak right now? */
  const ownWorks = () => nat.getVoices().some(v => isZh(v.lang) && (v.localService || navigator.onLine !== false));

  // Utterances accept the built-in voice too (the browser's own utterance only takes its own voices).
  class Utterance extends NativeU {
    set voice(v) { this.__v = v; if (v && v.builtin) { try { super.voice = null; } catch (e) { /* ignore */ } } else super.voice = v; }
    get voice() { return this.__v !== undefined ? this.__v : super.voice; }
  }
  root.SpeechSynthesisUtterance = Utterance;

  let worker = null, seq = 0;
  const waiting = new Map();
  function w() {
    if (worker) return worker;
    worker = new Worker('voice/tts-worker.js');
    worker.onmessage = ev => {
      const m = ev.data || {};
      if (m.type === 'probe') { const had = api.have; api.have = !!m.have; if (api.have && !had) synth.dispatchEvent(new Event('voiceschanged')); return; }
      const job = waiting.get(m.id); if (!job) return; waiting.delete(m.id);
      if (m.type === 'audio') job.ok(m); else job.no(new Error(m.message || 'voice failed'));
    };
    worker.onerror = () => { for (const j of waiting.values()) j.no(new Error('voice failed')); waiting.clear(); worker = null; };
    return worker;
  }
  // Is the pack on this PC? Asked now and again for a while, because the packs are set up on the first start.
  let probes = 0;
  function probe() { if (api.have || probes++ > 60) return; w().postMessage({ type: 'probe' }); setTimeout(probe, 15000); }
  probe();
  api.refresh = () => { probes = 0; probe(); };

  const cache = new Map();
  function make(text, speed) {
    const key = speed.toFixed(2) + '|' + text;
    if (cache.has(key)) return cache.get(key);
    const id = ++seq;
    const p = new Promise((ok, no) => { waiting.set(id, { ok, no }); w().postMessage({ type: 'say', id, text, speed }); });
    cache.set(key, p); p.catch(() => cache.delete(key));
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return p;
  }

  let ctx = null, cur = null;
  const queue = [];
  const fire = (u, type, error) => {
    try { u.dispatchEvent(error ? new SpeechSynthesisErrorEvent('error', { utterance: u, error }) : new SpeechSynthesisEvent(type, { utterance: u })); }
    catch (e) { const f = u['on' + type]; if (f) f.call(u, { type, error, utterance: u }); }
  };
  function next() {
    if (cur || !queue.length) return;
    const u = queue.shift(), me = cur = { u, src: null, done: false };
    // The app's normal Chinese speed is 0.85 (the Word button); that is the voice's natural speed here.
    const speed = Math.max(0.5, Math.min(2, (u.rate || 1) / 0.85));
    const text = String(u.text || '').trim();
    if (!text) { cur = null; fire(u, 'end'); next(); return; }
    make(text, speed).then(a => {
      if (cur !== me || me.done) return;
      ctx = ctx || new AudioContext();
      if (ctx.state === 'suspended' && !paused) ctx.resume().catch(() => {});
      const buf = ctx.createBuffer(1, a.samples.length, a.rate);
      buf.copyToChannel(a.samples, 0);
      const src = me.src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain(); g.gain.value = u.volume == null ? 1 : u.volume;
      src.connect(g); g.connect(ctx.destination);
      src.onended = () => { if (cur !== me || me.done) return; me.done = true; cur = null; fire(u, 'end'); next(); };
      api.last = { text, ms: a.ms, seconds: a.samples.length / a.rate };
      fire(u, 'start'); src.start();
    }, () => {
      if (cur !== me || me.done) return;
      me.done = true; cur = null; fire(u, null, 'synthesis-failed'); next();
    });
  }
  let paused = false;
  const useBuiltin = u => api.have && (u.voice === VOICE || (!(u.voice) && isZh(u.lang) && !ownWorks()));

  synth.getVoices = () => { const v = nat.getVoices(); return api.have ? v.concat([VOICE]) : v; };
  synth.speak = u => { if (useBuiltin(u)) { queue.push(u); next(); } else nat.speak(u); };
  synth.cancel = () => {
    const was = cur; cur = null;
    const dropped = queue.splice(0);
    if (was && !was.done) { was.done = true; try { was.src && was.src.stop(); } catch (e) { /* not started */ } fire(was.u, null, 'interrupted'); }
    for (const u of dropped) fire(u, null, 'canceled');
    nat.cancel();
  };
  synth.pause = () => { paused = true; if (cur && ctx) ctx.suspend().catch(() => {}); nat.pause(); };
  synth.resume = () => { paused = false; if (ctx) ctx.resume().catch(() => {}); nat.resume(); };
  for (const k of ['speaking', 'pending']) {
    const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(synth), k);
    if (d && d.get) Object.defineProperty(synth, k, { configurable: true, get: () => (k === 'speaking' ? !!cur : queue.length > 0) || d.get.call(synth) });
  }
})(typeof self !== 'undefined' ? self : this);
