/* Live interpreter pipeline for Fānyì 73: microphone → speech recognition worker → translation worker.
   Words appear while you speak; when you pause, the sentence is finished and translated. Translations run one
   at a time in order, while listening carries on. Both workers stay loaded, so only the first start waits.
   Used by the page; the pure parts (language check, text clean-up) are also tested in Node. */
(function (root) {
  'use strict';
  const HAN = /[㐀-鿿豈-﫿]/g, LATIN = /[A-Za-z]/g, HAN1 = /[\u3400-\u9fff\uf900-\ufaff]/;

  /** 'zh' or 'en' for a recognised sentence: Chinese characters count double, since one character is about a word. */
  function language(text) {
    const han = (text.match(HAN) || []).length, lat = (text.match(LATIN) || []).length;
    return han * 2 >= lat / 4 && han ? 'zh' : 'en';
  }

  /** The recogniser writes English in capitals with no punctuation; make it a normal sentence for the translator. */
  function tidy(text, lang) {
    let t = String(text).replace(/\s+/g, ' ').trim();
    // A lone letter or two is usually noise picked up between sentences.
    if (!t || (!/[\u3400-\u9fff]/.test(t) && t.replace(/[^A-Za-z]/g, '').length < 2)) return '';
    if (lang === 'en') {
      t = t.toLowerCase().replace(/\bi\b/g, 'I').replace(/\bi'(m|ll|d|ve)\b/g, "I'$1");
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

  const HOLD_MS = 1500;
  /** Under 5 Chinese characters or 4 English words: probably part of a longer sentence. */
  function short(text) {
    const han = (text.match(HAN) || []).length, words = text.replace(HAN, ' ').split(/\s+/).filter(w => /[A-Za-z]/.test(w)).length;
    return han + words * 1.5 < 5;
  }
  function join(a, b) {
    if (!a) return b; if (!b) return a;
    return HAN1.test(a.slice(-1)) && HAN1.test(b[0]) ? a + b : a + ' ' + b;
  }

  /** Which translation a sentence needs: mode is 'auto', 'zh-en' or 'en-zh'. */
  function direction(mode, text) {
    if (mode === 'zh-en' || mode === 'en-zh') return mode;
    return language(text) === 'zh' ? 'zh-en' : 'en-zh';
  }

  function request(w, msg, want) {
    return new Promise((res, rej) => {
      const h = (e) => { const d = e.data;
        if (d.type === 'error' && (!msg.id || d.id === msg.id)) { w.removeEventListener('message', h); rej(new Error(d.message)); }
        else if (d.type === want && (!msg.id || d.id === msg.id)) { w.removeEventListener('message', h); res(d); } };
      w.addEventListener('message', h); w.postMessage(msg);
    });
  }

  /**
   * new Interpreter({asr, mt, mode, on}) — asr and mt are the two workers; on(event) receives:
   *  {type:'status', text} · {type:'partial', text} · {type:'line', line} (new or updated line) · {type:'error', message}
   * A line is {n, heard, lang, dir, src, out, state:'translating'|'done'|'failed', ms, waited}.
   */
  class Interpreter {
    constructor({ asr, mt, mode = 'auto', on = () => {} }) {
      Object.assign(this, { asr, mt, mode, on, lines: [], queue: Promise.resolve(), n: 0, live: false, ready: {}, tag: Math.random().toString(36).slice(2, 8) });
      this._msg = (e) => this._asrEvent(e.data);
    }
    async prepare(dirs) {
      const t0 = Date.now();
      if (!this.ready.asr) { this.on({ type: 'status', text: 'Loading speech recognition…' }); await request(this.asr, { type: 'init' }, 'ready'); this.ready.asr = true; }
      for (const d of dirs || (this.mode === 'auto' ? ['zh-en', 'en-zh'] : [this.mode])) {
        if (this.ready[d]) continue;
        this.on({ type: 'status', text: `Loading translation ${d === 'zh-en' ? 'Chinese → English' : 'English → Chinese'}…` });
        await request(this.mt, { type: 'init', dir: d }, 'ready'); this.ready[d] = true;
      }
      return Date.now() - t0;
    }
    setMode(mode) { this.mode = mode; }
    /** Feed one sentence of text as if it had been heard (for typing and tests). */
    heard(text) {
      const lang = language(text), dir = direction(this.mode, text), src = tidy(text, dir.slice(0, 2));
      if (!src) return null;
      const line = { n: ++this.n, heard: text, lang, dir, src, out: '', state: 'translating', ms: 0, waited: 0, at: Date.now() };
      this.lines.push(line); this.on({ type: 'line', line });
      this.queue = this.queue.then(async () => {
        line.waited = Date.now() - line.at;
        try {
          if (!this.ready[dir]) { await request(this.mt, { type: 'init', dir }, 'ready'); this.ready[dir] = true; }
          const r = await request(this.mt, { type: 'translate', id: this.tag + '-' + line.n, dir, text: src }, 'result');
          Object.assign(line, { out: r.text, ms: r.ms, state: 'done' });
        } catch (e) { Object.assign(line, { out: '', state: 'failed', error: String(e && e.message || e) }); }
        this.on({ type: 'line', line });
      });
      return line;
    }
    _asrEvent(d) {
      if (!this.live) return;
      if (d.type === 'partial') this.on({ type: 'partial', text: d.text });
      else if (d.type === 'final') { this.on({ type: 'partial', text: '' }); this._final(d.text); }
      else if (d.type === 'error') this.on({ type: 'error', message: d.message });
    }
    /** A very short piece ("四十多年来") is held briefly and joined to the next one, so whole sentences are translated. */
    _final(text) {
      clearTimeout(this._hold);
      text = join(this._pending || '', text); this._pending = '';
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
      node.onaudioprocess = (e) => { this.asr.postMessage({ type: 'audio', rate, samples: new Float32Array(e.inputBuffer.getChannelData(0)) }); };
      src.connect(node); node.connect(ctx.destination);
      this.asr.addEventListener('message', this._msg);
      this.live = true;
      this._stop = () => { node.disconnect(); src.disconnect(); stream.getTracks().forEach(t => t.stop()); ctx.close(); };
      this.on({ type: 'status', text: 'Listening' });
    }
    /** Stops the microphone; the last words heard are finished and translated. */
    async stop() {
      if (!this.live) return;
      this._stop(); this._stop = null;
      const last = await request(this.asr, { type: 'flush' }, 'flushed').catch(() => null);
      this.live = false; this.asr.removeEventListener('message', this._msg);
      this.on({ type: 'partial', text: '' });
      if (last && last.text && last.text.trim()) this._final(last.text);
      this._release();
      this.on({ type: 'status', text: 'Stopped' });
      await this.queue;
    }
  }

  const api = { language, tidy, direction, short, join, Interpreter };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.VoicePipeline = api;
})(typeof self !== 'undefined' ? self : this);
