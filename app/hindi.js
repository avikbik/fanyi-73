/* Fānyì 73 in Hindi (हिन्दी).
   The EN | हिन्दी switch at the top right makes the whole app English (as it always was) or Hindi. Chinese stays Chinese.
   - Menus, buttons and messages: the app writes them in English as before; in the Hindi app each piece of English on
     screen is swapped for its Hindi (hindi-ui.js, made from tools/hindi/ui-core.tsv and ui-machine.tsv). Card text,
     Chinese, book names and anything the learner typed are never touched (see SKIP).
   - Card meanings and example sentences: from the Hindi pack ("hi-data", downloaded with the other Hindi packs).
   - Nothing changes for anyone who stays on English.
   The choice is kept on this device (localStorage "fanyi-lang"). */
(function (root) {
  'use strict';
  const KEY = 'fanyi-lang';
  let on = false;
  try { on = localStorage.getItem(KEY) === 'hi'; } catch (e) {}

  /* ---------- menus and messages ---------- */
  const exact = new Map(), pats = [];
  let compiled = false, uiP = null;
  // The Hindi word list (about 100 KB) is fetched only by people who use the Hindi app.
  function loadUI() {
    if (root.HI_UI) return Promise.resolve();
    return uiP || (uiP = new Promise(res => {
      const s = document.createElement('script'); s.src = 'hindi-ui.js';
      s.onload = () => { compiled = false; exact.clear(); pats.length = 0; res(); };
      s.onerror = () => { uiP = null; res(); };
      document.head.appendChild(s);
    }));
  }
  function compile() {
    if (compiled || !root.HI_UI) return; compiled = true;
    for (const [en, hi] of root.HI_UI || []) {
      if (!/\{\d+\}/.test(en)) { exact.set(en, hi); continue; }
      const order = []; let src = '^';
      for (const p of en.split(/(\{\d+\})/)) {
        const m = p.match(/^\{(\d+)\}$/);
        if (m) { order.push(+m[1]); src += '([\\s\\S]*?)'; } else src += p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }
      // Longer patterns first, so "Card {1} of {2}. Space flips…" wins over "Card {1} of {2}".
      pats.push({ re: new RegExp(src + '$'), order, hi, len: en.length });
    }
    pats.sort((a, b) => b.len - a.len);
  }
  /** The Hindi for one piece of English, or null when there is none. */
  function word(text) {
    compile();
    const t = String(text).replace(/\s+/g, ' ').trim();
    if (!t || !/[A-Za-z]/.test(t)) return null;
    const x = exact.get(t);
    if (x != null) return x;
    for (const p of pats) {
      const m = t.match(p.re);
      if (m) return p.hi.replace(/\{(\d+)\}/g, (_, n) => { const i = p.order.indexOf(+n); return i < 0 ? '' : m[i + 1]; });
    }
    return null;
  }
  // Card text, Chinese, pinyin, the learner's own words, book names and translations are left as they are.
  const SKIP = '.hz,[lang^="zh"],.py,.sp,.en,.enq,.se,.cat,.ex,.notes,.gdres,.gdpy,.lline,.lout,.vtest,.camres,.anaout,.hi-keep,textarea,script,style,code,pre,#deckSel,#catSel,.bkopen b,.dict-entry,.hdlist,.hm,.lline,.camsent,.audlist,.noi18n,[contenteditable]';
  const ATTRS = ['placeholder', 'aria-label', 'title'];
  function swapNode(n) {
    const v = n.nodeValue;
    if (!v || !/[A-Za-z]/.test(v)) return;
    const p = n.parentElement;
    if (!p || p.closest(SKIP)) return;
    const h = word(v);
    if (h != null && h !== v.trim()) { swapped.set(n, v); n.nodeValue = v.replace(v.trim(), h); }
  }
  function swapEl(el) {
    if (el.closest && el.closest(SKIP)) return;
    for (const a of ATTRS) { const v = el.getAttribute && el.getAttribute(a); if (v) { const h = word(v); if (h != null && h !== v) { attrs.add(el); el.setAttribute('data-en-' + a, v); el.setAttribute(a, h); } } }
  }
  // What was swapped, so switching back to EN puts the English back on the parts of the page that aren't redrawn.
  const swapped = new Map(), attrs = new Set();
  function restore() {
    for (const [n, v] of swapped) if (n.isConnected) n.nodeValue = v;
    for (const el of attrs) for (const a of ATTRS) { const v = el.getAttribute('data-en-' + a); if (v != null) { el.setAttribute(a, v); el.removeAttribute('data-en-' + a); } }
    swapped.clear(); attrs.clear();
  }
  // Forget nodes that left the page now and then, so the list doesn't grow while the app is used.
  const tidy = () => { for (const n of swapped.keys()) if (!n.isConnected) swapped.delete(n); for (const el of attrs) if (!el.isConnected) attrs.delete(el); };
  /** Puts Hindi on everything under root (the whole page when no root is given). */
  function tr(rootEl) {
    if (!on) return;
    const r = rootEl || document.body;
    if (!r) return;
    if (r.nodeType === 3) return swapNode(r);
    if (r.nodeType !== 1) return;
    swapEl(r);
    const w = document.createTreeWalker(r, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? swapNode(n) : swapEl(n);
  }
  let mo = null;
  function watch() {
    if (mo || typeof MutationObserver === 'undefined' || !document.body) return;
    setInterval(tidy, 60000);
    mo = new MutationObserver(list => {
      if (!on) return;
      for (const m of list) {
        if (m.type === 'characterData') swapNode(m.target);
        else if (m.type === 'attributes') swapEl(m.target);
        else m.addedNodes.forEach(n => tr(n));
      }
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  /* ---------- card meanings, sentences and the dictionary (the "hi-data" pack) ---------- */
  let data = null, dataP = null;
  function load() {
    if (data) return Promise.resolve(data);
    return dataP || (dataP = (async () => {
      const blob = root.VoiceStore && await root.VoiceStore.getFile('hi-data/hindi.json.gz');
      if (!blob) { dataP = null; return null; }
      const text = await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
      data = JSON.parse(text);
      // Meanings by Chinese word, for the dictionary and the Words tab.
      data.byZh = new Map();
      for (const [k, v] of Object.entries(data.cards || {})) if (v[3] && !data.byZh.has(v[3])) data.byZh.set(v[3], { m: v[0], ok: v[2], k });
      for (const [zh, v] of Object.entries(data.words || {})) if (!data.byZh.has(zh)) data.byZh.set(zh, { m: v[0], ok: v[1] });
      return data;
    })().catch(e => { dataP = null; throw e; }));
  }
  function forget() { data = null; dataP = null; }
  /** Hindi for a built-in card (c = the card): {m: meaning, s: sentence, ok: checked by a person} or null.
      Only when the Chinese matches, so the learner's own cards never get another card's Hindi. */
  function card(c) {
    if (!data || !data.cards || !c) return null;
    const v = data.cards[c[7]];
    return v && v[3] === c[0] ? { m: v[0], s: v[1], ok: !!v[2] } : null;
  }
  /** Hindi meaning for a Chinese word from the prepared lists, or null. */
  function zh(w) { return data && data.byZh ? data.byZh.get(w) || null : null; }

  /* ---------- the recorded Hindi voice (the "hi-voice" pack) ---------- */
  /** The Hindi as it is read aloud: no brackets, at most three senses (same as tools/hindi/voice-text.mjs). */
  function sayText(m) {
    let e = String(m || '').split(/\s+·\s+/)[0].replace(/\([^)]*\)/g, '').replace(/[“”"]/g, '');
    e = e.split(/[;；]/).map(x => x.trim()).filter(Boolean).slice(0, 3).join('; ');
    return e.replace(/\s+/g, ' ').replace(/^[\s;,/]+|[\s;,/]+$/g, '');
  }
  let vIdx = null, vIdxP = null; const vFiles = new Map(), urls = new Map();
  function voiceIndex() {
    if (vIdx) return Promise.resolve(vIdx);
    return vIdxP || (vIdxP = (async () => {
      const b = root.VoiceStore && await root.VoiceStore.getFile('hi-voice/index.json');
      if (!b) { vIdxP = null; return null; }
      return (vIdx = JSON.parse(await b.text()));
    })().catch(() => { vIdxP = null; return null; }));
  }
  /** A playable address for the recorded Hindi of this text, or null when it isn't on the phone. */
  async function clip(text) {
    const t = String(text || '').trim();
    if (!t || !root.crypto || !crypto.subtle) return null;
    if (urls.has(t)) return urls.get(t);
    const idx = await voiceIndex(); if (!idx) return null;
    const h = [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(t)))].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 16);
    const at = idx.clips[h]; if (!at) return null;
    const f = idx.files[at[0]];
    let blob = vFiles.get(f);
    if (!blob) { blob = await root.VoiceStore.getFile('hi-voice/' + f); if (!blob) return null; vFiles.set(f, blob); }
    const url = URL.createObjectURL(blob.slice(at[1], at[1] + at[2], 'audio/mpeg'));
    if (urls.size > 300) { for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); }
    urls.set(t, url);
    return url;
  }
  function forgetVoice() { vIdx = null; vIdxP = null; vFiles.clear(); }

  /* ---------- the switch ---------- */
  const listeners = [];
  function set(v) {
    const was = on; on = !!v;
    try { localStorage.setItem(KEY, on ? 'hi' : 'en'); } catch (e) {}
    document.documentElement.lang = on ? 'hi' : 'en';
    document.documentElement.classList.toggle('hindi', on);
    paintSwitch();
    if (on) { watch(); tr(); loadUI().then(() => tr()); } else restore();
    if (was !== on) listeners.forEach(f => { try { f(on); } catch (e) {} });
  }
  function paintSwitch() {
    document.querySelectorAll('[data-lang]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.lang === 'hi') === on)));
  }
  function start() {
    document.documentElement.lang = on ? 'hi' : 'en';
    document.documentElement.classList.toggle('hindi', on);
    paintSwitch();
    if (on) { watch(); tr(); loadUI().then(() => tr()); }
  }

  root.Hindi = {
    on: () => on, set, start, tr, word, load, loadUI, forget, sayText, clip, forgetVoice, card, zh, loaded: () => !!data,
    onChange: f => listeners.push(f),
    /** Hindi when the app is in Hindi, English otherwise; for text the app builds from pieces. */
    t: (en) => (on && word(en)) || en,
  };
})(typeof self !== 'undefined' ? self : this);
