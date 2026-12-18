/* Live interpreter pipeline for Fānyì 73: microphone → speech recognition worker → translation worker.
   Words appear while you speak; when you pause, the sentence is finished and translated. Translations run one
   at a time in order, while listening carries on. Both workers stay loaded, so only the first start waits.
   Used by the page; the pure parts (language check, text clean-up) are also tested in Node. */
(function (root) {
  'use strict';
  const HAN = /[㐀-鿿豈-﫿]/g, LATIN = /[A-Za-z]/g, HAN1 = /[\u3400-\u9fff\uf900-\ufaff]/;

  const DEV = /[\u0900-\u097f]/g;
  /** 'zh', 'en' or 'hi' for a recognised sentence: Chinese characters count double, since one character is about a word. */
  function language(text) {
    const han = (text.match(HAN) || []).length, lat = (text.match(LATIN) || []).length, dev = (text.match(DEV) || []).length;
    if (dev > lat && dev > han * 2) return 'hi';
    return han * 2 >= lat / 4 && han ? 'zh' : 'en';
  }

  /** The recogniser writes English in capitals with no punctuation; make it a normal sentence for the translator. */
  function tidy(text, lang) {
    let t = String(text).replace(/\s+/g, ' ').trim();
    // A lone letter or two is usually noise picked up between sentences.
    if (lang === 'hi') t = t.replace(/^hi>\s*/i, '');
    if (!t || (!/[\u3400-\u9fff]/.test(t) && t.replace(/[^A-Za-z\u0900-\u097f]/g, '').length < 2)) return '';
    if (lang === 'hi') {
      // Hindi (the Hindi speech pack writes no punctuation): end with the danda.
      if (!/[।?!.]$/.test(t)) t += '।';
    } else if (lang === 'en') {
      // The English speech pack already writes capitals and punctuation; only all-capitals or all-small text is redone.
      if (t === t.toUpperCase() || t === t.toLowerCase()) t = t.toLowerCase().replace(/\bi\b/g, 'I').replace(/\bi'(m|ll|d|ve)\b/g, "I'$1");
      t = t.charAt(0).toUpperCase() + t.slice(1);
      if (!/[.!?]$/.test(t)) t += '.';
    } else {
      // Chinese: drop spaces between characters (keep them around English words), end with a full stop.
      t = t.replace(/(?<=[㐀-鿿]) (?=[㐀-鿿])/g, '');
      // English words inside Chinese come out in capitals; write them normally (MONDAY → Monday).
      t = t.replace(/\b[A-Z][A-Z']+\b/g, w => w.charAt(0) + w.slice(1).toLowerCase());
      if (!/[。！？.!?]$/.test(t)) t += '。';
    }
    return t;
  }

  const LNAME = { zh: 'Chinese', en: 'English', hi: 'Hindi' }, dirName = d => String(d).split('-').map(x => LNAME[x] || x).join(' → ');
  const HOLD_MS = 1500;
  /** Under 5 Chinese characters or 4 English words: probably part of a longer sentence. */
  function short(text) {
    const han = (text.match(HAN) || []).length, words = text.replace(HAN, ' ').split(/\s+/).filter(w => /[A-Za-z\u0900-\u097f]/.test(w)).length;
    return han + words * 1.5 < 5;
  }
  function join(a, b) {
    if (!a) return b; if (!b) return a;
    return HAN1.test(a.slice(-1)) && HAN1.test(b[0]) ? a + b : a + ' ' + b;
  }

  /** Long Chinese speech with punctuation (from the punctuation pack) is cut into sentences, so each is translated
      and shown on its own. Very short sentences stay with the next one (你好。我叫王明。 is one line). */
  function sentences(text) {
    const parts = String(text).match(/[^。？！]+[。？！]*|[。？！]+/g) || [];
    const out = [];
    for (const p of parts) {
      if (out.length && (short(out[out.length - 1]) || !/[\u3400-\u9fff]/.test(p))) out[out.length - 1] += p; else out.push(p);
    }
    if (out.length > 1 && short(out[out.length - 1])) out[out.length - 2] += out.pop();
    return out.map(x => x.trim()).filter(Boolean);
  }

  /** Which translation a sentence needs: mode is 'auto', 'zh-en' or 'en-zh', or in the Hindi app 'zh-hi' or 'hi-zh'. */
  function direction(mode, text) {
    if (mode !== 'auto') return mode;
    return language(text) === 'zh' ? 'zh-en' : 'en-zh';
  }

  /** Sends a message to a worker and waits for its answer. If the worker crashes, or gives no answer within ms,
      the wait ends with an error instead of showing "Translating…" for ever. */
  function request(w, msg, want, ms) {
    return new Promise((res, rej) => {
      let timer = 0;
      const done = () => { clearTimeout(timer); w.removeEventListener('message', h); w.removeEventListener('error', crash); };
      const h = (e) => { const d = e.data;
        if (d.type === 'error' && (!msg.id || d.id === msg.id)) { done(); rej(new Error(d.message)); }
        else if (d.type === want && (!msg.id || d.id === msg.id)) { done(); res(d); } };
      const crash = (e) => { if (e && e.data !== undefined) return; done(); if (e && e.preventDefault) e.preventDefault(); const er = new Error('The translator stopped working. Try again.'); er.code = 'crash'; rej(er); };
      if (ms) timer = setTimeout(() => { done(); const er = new Error('The translation took too long. Try again.'); er.code = 'timeout'; rej(er); }, ms);
      w.addEventListener('message', h); w.addEventListener('error', crash); w.postMessage(msg);
    });
  }
  // Longest waits: loading a model (slow phones need 10–30 s) and translating one sentence.
  const LOAD_MS = 120000, TRANSLATE_MS = 30000;

  // A translator that crashes or hangs is replaced by a fresh one at most this many times in a row (no success between).
  const MAX_RESTARTS = 3;

  /**
   * new Interpreter({asr, mt, mode, on, makeMt}) — makeMt() gives a fresh translation worker after a crash — asr and mt are the two workers; on(event) receives:
   *  {type:'status', text} · {type:'partial', text} · {type:'line', line} (new or updated line) · {type:'error', message}
   *  · {type:'mt-restart', mt} (the old translation worker was stopped and this new one replaces it)
   * A line is {n, heard, lang, dir, src, out, state:'translating'|'done'|'failed', ms, waited}.
   */
  /** Longest translation allowed for a piece of text: about twice the Chinese characters or three times the English
      words, plus a little. Stops the translator inventing extra words on short greetings (same rule as the Camera). */
  function maxTokens(t, dir) {
    const n = dir.startsWith('zh') ? (String(t).match(/[\u3400-\u9fff]/g) || []).length * 2 + (String(t).match(/\d+/g) || []).length * 2 : String(t).split(/\s+/).filter(Boolean).length * 3;
    return Math.min(200, Math.max(12, n + 8));
  }
  // iPhones and iPads (iPadOS says it is a Mac, but has a touch screen). Safari restarts a page that uses too much memory.
  const isIOS = () => typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  // Phones with 4 GB or less, and all iPhones/iPads (Safari doesn't say how much memory there is and restarts a page
  // that uses too much), load the second translation direction only when it is first needed, to save memory.
  const lowMemory = () => typeof navigator !== 'undefined' && (isIOS() || (navigator.deviceMemory || 8) <= 4);
  // The accurate Chinese model (SenseVoice) is used on Android phones and computers that report 4 GB or more (Chrome
  // often reports less than a phone has: Bikash's phone says 4 GB and runs it at 1.9x real time), never on iPhones.
  // If the page restarts while the interpreter is on, the app turns it off on that phone ('fanyi-sv-off').
  const accurateOK = () => { if (typeof navigator === 'undefined' || isIOS() || (navigator.deviceMemory || 8) < 4) return false;
    try { return !localStorage.getItem('fanyi-sv-off'); } catch (e) { return true; } };

  class Interpreter {
    constructor({ asr, mt, mode = 'auto', on = () => {}, lazy = lowMemory(), accurate = accurateOK(), makeMt = null, memory = null, translateMs = TRANSLATE_MS, loadMs = LOAD_MS }) {
      Object.assign(this, { asr, mt, mode, on, lazy, accurate, makeMt, memory, translateMs, loadMs, restarts: 0, lines: [], queue: Promise.resolve(), n: 0, live: false, ready: {}, tag: Math.random().toString(36).slice(2, 8) });
      this._msg = (e) => this._asrEvent(e.data);
    }
    async prepare(dirs) {
      const t0 = Date.now();
      if (!this.ready.asr) { this.on({ type: 'status', text: 'Loading speech recognition…' }); await request(this.asr, { type: 'init' }, 'ready'); this.ready.asr = true; }
      // Tell the speech worker which languages to listen for (it uses the English speech pack when English is expected).
      this.asr.postMessage(this.modeMsg());
      for (const d of dirs || (this.mode === 'auto' ? (this.lazy ? ['zh-en'] : ['zh-en', 'en-zh']) : [this.mode])) {
        if (this.ready[d]) continue;
        this.on({ type: 'status', text: `Loading translation ${dirName(d)}…` });
        await request(this.mt, { type: 'init', dir: d }, 'ready'); this.ready[d] = true;
      }
      return Date.now() - t0;
    }
    setMode(mode) { const ch = mode !== this.mode; this.mode = mode; if (ch && this.ready.asr) this.asr.postMessage(this.modeMsg()); }
    /** What the speech worker is told: which languages to expect, and whether to use the accurate Chinese model
        (SenseVoice; not on phones short of memory, where it could make the page restart). */
    modeMsg() { return { type: 'mode', mode: this.asrMode(), accurate: this.accurate }; }
    /** On phones short of memory (iPhones, 4 GB Android), Auto doesn't load the English speech model as well; EN → 中文 does. */
    asrMode() { return this.mode === 'auto' && this.lazy ? 'zh-en' : this.mode === 'zh-hi' ? 'zh-en' : this.mode === 'hi-zh' ? 'hi' : this.mode; }
    /** Feed one sentence of text as if it had been heard (for typing and tests). */
    heard(text, whole) {
      const lang = language(text), dir = direction(this.mode, text), src = tidy(text, dir.slice(0, 2));
      if (!src) return null;
      if (!whole && dir.startsWith('zh')) { const ss = sentences(src); if (ss.length > 1) { let l = null; for (const x of ss) l = this.heard(x, true) || l; return l; } }
      const line = { n: ++this.n, heard: text, lang, dir, src, out: '', state: 'translating', ms: 0, waited: 0, at: Date.now() };
      this.lines.push(line); this.on({ type: 'line', line });
      this.queue = this.queue.then(async () => {
        line.waited = Date.now() - line.at;
        try {
          // Book memory (Hindi app): a sentence or word from the learner's books gets the book's own, checked translation.
          const t0 = Date.now(); let b = null; try { b = this.memory && this.memory(src, dir); } catch (e) {}
          if (b && b.text) { Object.assign(line, { out: b.text, ms: Date.now() - t0, book: b.kind || 's', state: 'done' }); this.on({ type: 'line', line }); return; }
          const r = await this._translate(line, dir, src);
          Object.assign(line, { out: r.text, mid: r.mid || '', ms: r.ms, state: 'done' });
        } catch (e) { Object.assign(line, { out: '', state: 'failed', error: String(e && e.message || e) }); }
        this.on({ type: 'line', line });
      });
      return line;
    }
    /** Translates one line. If the translation worker crashed or hung, it is stopped, a fresh one is started
        (the model is loaded again) and the line is tried once more, so later lines are not stuck behind a dead worker. */
    async _translate(line, dir, src) {
      for (let tryNo = 0; ; tryNo++) {
        try {
          if (!this.ready[dir]) { await request(this.mt, { type: 'init', dir }, 'ready', this.loadMs); this.ready[dir] = true; }
          const r = await request(this.mt, { type: 'translate', id: this.tag + '-' + line.n + (tryNo ? 'r' + tryNo : ''), dir, text: src, max: maxTokens(src, dir) }, 'result', this.translateMs);
          if (tryNo && this.live) this.on({ type: 'status', text: 'Listening' });
          this.restarts = 0;
          return r;
        } catch (e) {
          if (tryNo > 0 || !(e && (e.code === 'crash' || e.code === 'timeout')) || !this.restartMt()) throw e;
          line.retried = true;
        }
      }
    }
    /** Stops the translation worker and starts a new one. False when that isn't possible (or it keeps failing). */
    restartMt() {
      if (!this.makeMt || this.restarts >= MAX_RESTARTS) return false;
      this.restarts++;
      try { this.mt.terminate(); } catch (e) {}
      let w;
      try { w = this.makeMt(); } catch (e) { return false; }
      if (!w) return false;
      this.mt = w;
      // Models must be loaded again in the new worker.
      for (const k of Object.keys(this.ready)) if (k !== 'asr') delete this.ready[k];
      this.on({ type: 'status', text: 'The translator stopped. Restarting it…' });
      this.on({ type: 'mt-restart', mt: w });
      return true;
    }
    _asrEvent(d) {
      if (!this.live) return;
      if (d.type === 'partial') this.on({ type: 'partial', text: d.text });
      else if (d.type === 'final') { this.on({ type: 'partial', text: '' }); this._final(d.ptext || d.text); }
      else if (d.type === 'error') this.on({ type: 'error', message: d.message });
      else if (d.type === 'slow') this.on({ type: 'slow' });
    }
    /** A very short piece ("四十多年来") is held briefly and joined to the next one, so whole sentences are translated. */
    _final(text) {
      clearTimeout(this._hold);
      // A held piece was a fragment, so a full stop the punctuation model gave it is dropped before joining.
      text = join((this._pending || '').replace(/[。.]$/, ''), text); this._pending = '';
      if (short(text)) { this._pending = text; this.on({ type: 'partial', text }); this._hold = setTimeout(() => this._release(), HOLD_MS); }
      else this.heard(text);
    }
    _release() { clearTimeout(this._hold); const t = this._pending; this._pending = ''; if (t) { this.on({ type: 'partial', text: '' }); this.heard(t); } }
    /** Starts the microphone. Resolves once listening. */
    async start() {
      await this.prepare();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      let ctx;
      try { ctx = new AudioContext({ sampleRate: 16000 }); } catch (e) { ctx = new AudioContext(); }
      const src = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(4096, 1, 1), rate = ctx.sampleRate;
      // While a voice reply is spoken (mute), silence is sent instead, so the phone's own voice is never heard and
      // translated again, and the sentence being said before it still ends normally.
      node.onaudioprocess = (e) => { const x = e.inputBuffer.getChannelData(0); this.asr.postMessage({ type: 'audio', rate, samples: this.muted ? new Float32Array(x.length) : new Float32Array(x) }); };
      src.connect(node); node.connect(ctx.destination);
      this.asr.addEventListener('message', this._msg);
      this.live = true;
      // Keep the screen on while listening: if the phone sleeps, the browser stops the microphone.
      const lock = async () => { try { if (this.live && navigator.wakeLock && document.visibilityState === 'visible') this._lock = await navigator.wakeLock.request('screen'); } catch (e) {} };
      const vis = () => { if (document.visibilityState === 'visible') lock(); };
      document.addEventListener('visibilitychange', vis); lock();
      // If the microphone is taken away (another app, or the phone stopped it), say so instead of looking busy.
      const [track] = stream.getAudioTracks();
      this._track = track;
      if (track) track.onended = () => { if (this.live) { this.stop().then(() => this.on({ type: 'stopped', message: 'Listening stopped because the microphone was turned off (the app went to the background or another app used it). Tap Start to listen again.' })); } };
      this._stop = () => { document.removeEventListener('visibilitychange', vis); if (this._lock) { this._lock.release().catch(() => {}); this._lock = null; }
        node.disconnect(); src.disconnect(); stream.getTracks().forEach(t => { t.onended = null; t.stop(); }); ctx.close(); };
      this.on({ type: 'status', text: 'Listening' });
    }
    /** Mutes or unmutes the microphone (listening carries on; silence is heard while muted). */
    mute(on) { this.muted = !!on; this.on({ type: 'muted', on: this.muted }); }
    /** Stops the microphone; the last words heard are finished and translated. */
    async stop() {
      if (!this.live) return;
      this._stop(); this._stop = null;
      const last = await request(this.asr, { type: 'flush' }, 'flushed').catch(() => null);
      this.live = false; this.asr.removeEventListener('message', this._msg);
      // Back to Chinese only, for Say it on cards, which uses the same speech worker.
      this.asr.postMessage({ type: 'mode', mode: 'zh-en' });
      this.on({ type: 'partial', text: '' });
      if (last && last.text && last.text.trim()) this._final(last.ptext || last.text);
      this._release();
      this.on({ type: 'status', text: 'Stopped' });
      await this.queue;
    }
  }

  const api = { language, tidy, direction, short, join, sentences, maxTokens, isIOS, lowMemory, accurateOK, request, Interpreter };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.VoicePipeline = api;
})(typeof self !== 'undefined' ? self : this);
