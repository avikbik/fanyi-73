/* Fānyì 73: the Audio tab's player. Plays a lesson's words one after another: the Chinese word, a short pause,
   the English meaning, a longer pause, then the next word.
   Chinese is spoken with exactly the same voice and speed as the Word and Sentence buttons on a card (the phone's
   own Chinese voice, at 0.85 speed), so the pronunciation is the one you already know from the app.
   English uses the phone's own English voice. Both work offline when the voices are installed on the phone.
   Nothing here changes decks, cards or progress. */
(function (root) {
  'use strict';

  /** The English meaning as it is read aloud: no lesson numbers, traditional forms or Chinese in brackets. */
  function cleanEn(e) {
    e = String(e || '').split(/\s+·\s+/)[0];
    e = e.replace(/\((?:traditional|also|simplified)[^)]*\)/g, '');
    e = e.replace(/\([^)]*[㐀-鿿][^)]*\)/g, '');
    e = e.replace(/[㐀-鿿]+/g, '');
    e = e.replace(/[“”"]/g, '');
    const parts = e.split(';').map(x => x.trim()).filter(Boolean).slice(0, 3);
    e = parts.join('; ').replace(/\s+/g, ' ').replace(/^[\s;,/]+|[\s;,/]+$/g, '');
    const m = e.match(/^\((.*)\)$/);
    return m ? m[1] : e;
  }

  /* ---------- Phone voices ---------- */
  const synth = root.speechSynthesis || null;
  const isZh = v => /^(zh|cmn)/i.test(v.lang) && !/(HK|yue|MO)/i.test(v.lang);
  const isEn = v => /^en/i.test(v.lang);
  const isHi = v => /^hi/i.test(v.lang);
  /** The Chinese voice the Word button, Audio and Voice reply use: the first Chinese voice, except that with no
      internet a voice installed on the device comes first (an online-only voice can't speak then). */
  function zhDefault(all) {
    all = all || (synth ? synth.getVoices() : []);
    const zh = all.filter(v => /^zh/i.test(v.lang));
    // The PC/CD copy also prefers its own voices: a standalone PC may be on a network with no internet.
    const local = (typeof navigator !== 'undefined' && navigator.onLine === false) || !!(root.FANYI_EDITION && root.FANYI_EDITION.pc);
    return (local && zh.find(v => v.localService)) || zh[0] || null;
  }
  /** Where to install an offline Chinese voice on this device, as one sentence. */
  function voiceSteps() {
    const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent || '';
    if (/Android/i.test(ua)) return 'Android Settings → search “Text-to-speech” → choose Speech Services by Google → settings (⚙) → Install voice data → Chinese (Mandarin). Then close and reopen Fānyì 73.';
    if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)) return 'iPhone/iPad Settings → Accessibility → Spoken Content → Voices → Chinese (China mainland) → download a voice. Then close and reopen Fānyì 73.';
    if (/Windows/i.test(ua)) return 'Windows Settings → Time & language → Speech → Add voices (on Windows 10: Manage voices → Add voices) → Chinese (Simplified, China) → Add. Windows downloads it, so do this once while the PC is online (or ask your IT team to add it). Then close Fānyì 73, including the black window, and start it again.';
    if (/Macintosh|Mac OS/i.test(ua)) return 'Mac System Settings → Accessibility → Spoken Content → System voice → Manage Voices → Chinese (China mainland) → download a voice such as Tingting. Then close and reopen Fānyì 73.';
    return 'add a Chinese (Mandarin) voice in your device’s text-to-speech settings, then close and reopen Fānyì 73.';
  }
  function voicesFor(kind) {
    const all = synth ? synth.getVoices() : [];
    if (kind === 'zh') {
      // The voice the Word and Sentence buttons use comes first, so it is the default here too.
      const first = zhDefault(all);
      return (first ? [first] : []).concat(all.filter(v => v !== first && isZh(v)));
    }
    const rank = v => (/US|GB|IN/i.test(v.lang) ? 0 : 1) + (v.localService ? 0 : 2);
    if (kind === 'hi') return all.filter(isHi).sort((a, b) => rank(a) - rank(b));
    return all.filter(isEn).sort((a, b) => rank(a) - rank(b));
  }
  function pickVoice(kind, name) {
    const l = voicesFor(kind);
    return l.find(v => v.name === name) || l[0] || null;
  }
  // Same speeds as the card buttons: Chinese 0.85 (browserSpeak in index.html), English a touch slower than normal.
  const BASE = { zh: 0.85, en: 0.95, hi: 0.95 };

  /* ---------- One sound at a time, with real pause and resume ---------- */
  function createPlayer() {
    let cur = null, paused = false;

    function tts(text, lang, voice, rate) {
      return new Promise(resolve => {
        if (!synth) { resolve(false); return; }
        const me = { kind: 'tts', timer: 0 };
        me.done = ok => { if (cur !== me) return; cur = null; clearTimeout(me.timer); resolve(ok); };
        me.start = () => {
          const u = new SpeechSynthesisUtterance(text);
          u.lang = lang; if (voice) u.voice = voice; u.rate = rate;
          me.u = u;
          u.onend = () => { if (me.u === u && !paused) me.done(true); };
          u.onerror = () => { if (me.u === u && !paused) me.done(false); };
          // Some phones never fire 'end'; move on after a generous time instead of stalling the lesson.
          clearTimeout(me.timer);
          me.timer = setTimeout(() => { if (me.u === u && !paused) { synth.cancel(); me.done(true); } }, 5000 + text.length * 450 / rate);
          synth.cancel(); synth.speak(u);
        };
        cur = me;
        if (!paused) me.start();
      });
    }

    /** Plays a recorded clip (the Hindi app's recorded voice). */
    function play(url, rate) {
      return new Promise(resolve => {
        const me = { kind: 'clip', a: new Audio(url) };
        me.a.playbackRate = rate || 1; me.a.preservesPitch = true;
        me.done = ok => { if (cur !== me) return; cur = null; me.a.pause(); resolve(ok); };
        me.a.onended = () => me.done(true); me.a.onerror = () => me.done(false);
        me.start = () => { me.a.play().catch(() => me.done(false)); };
        cur = me;
        if (!paused) me.start();
      });
    }
    function wait(ms) {
      return new Promise(resolve => {
        const me = { kind: 'wait', left: ms, last: Date.now(), t: 0 };
        me.done = ok => { if (cur !== me) return; cur = null; clearTimeout(me.t); resolve(ok); };
        const tick = () => {
          if (cur !== me) return;
          const now = Date.now();
          if (!paused) me.left -= now - me.last;
          me.last = now;
          if (me.left <= 0) me.done(true); else me.t = setTimeout(tick, Math.min(100, me.left));
        };
        cur = me;
        me.t = setTimeout(tick, Math.min(100, Math.max(0, ms)));
      });
    }

    function pause() {
      paused = true;
      if (!cur) return;
      if (cur.kind === 'tts') { cur.u = null; clearTimeout(cur.timer); synth.cancel(); }
      if (cur.kind === 'clip') cur.a.pause();
    }
    function resume() {
      paused = false;
      if (!cur) return;
      if (cur.kind === 'tts' || cur.kind === 'clip') cur.start(); // the phone's voice can't continue mid-word, so the word is said again
    }
    function cancel() {
      paused = false;
      const c = cur;
      if (synth) synth.cancel();
      if (c) c.done(false);
    }
    return { tts, play, wait, pause, resume, cancel, get paused() { return paused; } };
  }

  /* ---------- A listening session over one lesson ---------- */
  // opts.items() -> [{ zh, en, enSay }], opts.settings() -> { speed, gap1, gap2, repeat: 'once'|'word'|'lesson',
  // zhVoice, enVoice }, opts.onChange(state)
  function createSession(opts) {
    const P = createPlayer();
    const st = { state: 'stop', i: 0, phase: '', note: '' };
    let token = 0, single = false;
    const changed = () => opts.onChange && opts.onChange(st);
    const set = o => { Object.assign(st, o); changed(); };

    async function part(kind, it, s, t) {
      const say = kind === 'zh' ? it.zh : it.enSay;
      if (!say) return true;
      // Hindi app: the recorded Hindi voice when the clip is on the phone, otherwise the phone's own Hindi voice.
      if (kind === 'en' && it.lang === 'hi') {
        const url = opts.clip ? await opts.clip(say).catch(() => null) : null;
        if (t !== token) return false;
        if (url) return P.play(url, s.speed);
        const hv = pickVoice('hi', s.hiVoice);
        if (!hv) { set({ note: 'No Hindi voice on this device.' }); return false; }
        return P.tts(say, hv.lang || 'hi-IN', hv, BASE.hi * s.speed);
      }
      const v = pickVoice(kind, kind === 'zh' ? s.zhVoice : s.enVoice);
      if (!v && kind === 'en') { set({ note: 'No English voice on this device.' }); return false; }
      // Chinese: like the card buttons, ask for zh-CN even when no voice is listed, so the phone's default is used.
      return P.tts(kind === 'zh' ? say.replace(/…+|\s*[\/+]\s*/g, '，') : say, kind === 'zh' ? 'zh-CN' : (v.lang || 'en-US'), v, BASE[kind] * s.speed);
    }

    async function run(t) {
      while (t === token) {
        const items = opts.items();
        if (!items.length) { stop(); return; }
        if (st.i >= items.length) st.i = 0;
        const it = items[st.i], s = opts.settings();
        set({ phase: 'zh', note: '' });
        await part('zh', it, s, t); if (t !== token) return;
        if (it.enSay) {
          await P.wait(s.gap1 * 1000); if (t !== token) return;
          set({ phase: 'en' });
          await part('en', it, opts.settings(), t); if (t !== token) return;
        }
        if (single) { stop(); return; }
        const rep = opts.settings().repeat;
        let next = st.i;
        if (rep !== 'word') {
          next = st.i + 1;
          if (next >= items.length) {
            if (rep === 'lesson') next = 0;
            else { token++; set({ state: 'stop', phase: 'done' }); return; }
          }
        }
        set({ phase: 'gap' });
        await P.wait(opts.settings().gap2 * 1000); if (t !== token) return;
        st.i = next;
      }
    }

    function start(i, once) {
      const t = ++token; P.cancel();
      single = !!once;
      const n = opts.items().length;
      st.i = Math.max(0, Math.min(n - 1, i));
      set({ state: 'play', phase: '', note: '' });
      run(t);
    }
    function stop() { token++; P.cancel(); single = false; set({ state: 'stop', phase: '' }); }
    function pause() { if (st.state !== 'play') return; P.pause(); set({ state: 'pause' }); }
    function resume() { if (st.state !== 'pause') return; P.resume(); set({ state: 'play' }); }
    /** Previous / Next: move one word. While listening, carry on from there; when stopped, only move. */
    function step(d) {
      const n = opts.items().length; if (!n) return;
      const i = Math.max(0, Math.min(n - 1, st.i + d));
      if (st.state === 'stop') { st.i = i; set({ phase: '' }); } else start(i, false);
    }
    /** Replay the current word: when stopped, play just this word; otherwise carry on from it. */
    function replay() { start(st.i, st.state === 'stop'); }
    return {
      state: st, playAll: () => start(0, false), playFrom: i => start(i, false), pause, resume, stop, step, replay,
      reset() { stop(); st.i = 0; set({ phase: '' }); },
    };
  }

  /* ---------- Voice reply (Interpreter): read a translation aloud ---------- */
  /** Splits text into sentences at 。！？ (and . ! ? ;), so the voice pauses naturally and long text is not cut off
      (Chrome stops a single long utterance after about 15 seconds). Very short pieces join the one before. */
  function splitSpeech(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return [];
    const parts = t.match(/(?:[^。！？!?；;.।]|\.(?=\d))+(?:[。！？!?；;।]+|\.(?!\d)|$)[”"』」）)]*/g) || [t];
    const out = [];
    for (let x of parts) {
      x = x.trim(); if (!x) continue;
      if (out.length && x.replace(/[\s。！？!?；;.,，、”"』」）)]/g, '').length < 2) out[out.length - 1] += x;
      else out.push(x);
    }
    return out.filter(x => /[\p{L}\p{N}]/u.test(x));
  }
  // Chinese at the card speed (0.85), or 0.6 for "Slower"; English a touch slower than normal.
  const REPLY_RATE = { zh: [0.85, 0.6], en: [0.95, 0.7], hi: [0.95, 0.7] };
  /** One reply at a time. While it speaks, mute(true) is called so the interpreter doesn't hear the phone's own voice;
      mute(false) follows a short moment after it ends (the room echo dies away). */
  function createReply(o = {}) {
    const sy = o.synth || synth, U = o.Utterance || root.SpeechSynthesisUtterance;
    const voice = o.voice || (lang => pickVoice(lang, '')), mute = o.mute || (() => {}), change = o.onChange || (() => {}), fail = o.onError || (() => {});
    const GRACE = o.graceMs == null ? 400 : o.graceMs;
    let cur = null, muted = false, unmuteT = 0;
    const setMute = on => { clearTimeout(unmuteT); if (on) { if (!muted) { muted = true; mute(true); } }
      else unmuteT = setTimeout(() => { if (!cur && muted) { muted = false; mute(false); } }, GRACE); };
    function one(me, text) {
      return new Promise(resolve => {
        const u = new U(text), [r0, r1] = REPLY_RATE[me.lang];
        u.lang = me.lang === 'zh' ? 'zh-CN' : me.lang === 'hi' ? 'hi-IN' : 'en-US'; u.rate = me.slow ? r1 : r0;
        const v = voice(me.lang); if (v) u.voice = v;
        let t = 0;
        const done = ok => { clearTimeout(t); if (me.u === u) me.u = null; resolve(ok); };
        u.onend = () => done(true);
        u.onerror = ev => { const e = ev && ev.error; done(e === 'interrupted' || e === 'canceled' ? 'stopped' : e || 'failed'); };
        // Some phones never say when they have finished: move on after a generous time.
        t = setTimeout(() => { if (cur === me) sy.cancel(); done(true); }, 5000 + text.length * 450 / u.rate);
        me.u = u; sy.speak(u);
      });
    }
    async function speak(key, text, lang, slow) {
      if (!sy || !U) { fail('none'); return false; }
      const parts = splitSpeech(text);
      stop(true);
      if (!parts.length) return false;
      const me = cur = { key, lang: lang === 'en' || lang === 'hi' ? lang : 'zh', slow: !!slow };
      setMute(true); change();
      let ok = true;
      for (const p of parts) {
        if (cur !== me) return false;
        const r = await one(me, p);
        if (r !== true) { ok = false; if (r !== 'stopped' && cur === me) fail(r); break; }
      }
      if (cur === me) { cur = null; setMute(false); change(); }
      return ok;
    }
    function stop(quiet) {
      if (!cur) return;
      cur = null; try { sy.cancel(); } catch (e) {}
      if (!quiet) { setMute(false); change(); }
    }
    /** iPhones only let a page speak after a tap: a silent word during a tap lets later replies play by themselves. */
    function unlock() { try { if (sy && U && !cur) { const u = new U(' '); u.volume = 0; sy.speak(u); } } catch (e) {} }
    return { speak, stop: () => stop(false), unlock, get key() { return cur && cur.key; }, get slow() { return !!(cur && cur.slow); }, get muted() { return muted; } };
  }

  root.CardAudio = { cleanEn, voicesFor, pickVoice, zhDefault, voiceSteps, createSession, splitSpeech, createReply, hasSynth: !!synth };
})(typeof window !== 'undefined' ? window : globalThis);
