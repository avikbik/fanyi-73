// Product codes for the offline PC/CD version of Fānyì 73.
// The website never asks for a code: only a copy built by offline-pc/build.sh (edition.js says pc:true) does.
//
// Each code works on ONE computer. The starter (Start Fanyi 73) reads the computer's own fixed id and serves it at
// /__pcid; that becomes a short Request ID (PC-XXXX-XXXX). Bikash makes a code for that Request ID in his Owner tab
// (the hub keeps the numbered list), and the app checks it here, offline:
//   code = F73-<number, 4 digits>-<12 letters> where the letters are the first 60 bits of
//          HMAC-SHA256(key, "<number>|<Request ID>") in Crockford base 32, and key = HMAC-SHA256(owner key, KEY_LABEL).
// hub/core.mjs makes codes the same way (tests check both agree).
(function (root, factory) {
  const L = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = L; else root.Licence = L;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';
  const ALPH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const KEY_LABEL = 'fanyi73-product-codes';
  const EMAIL = 'avikbik@gmail.com';
  const STORE = 'fanyi-pc-licence';
  const enc = s => new TextEncoder().encode(String(s));
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const unhex = h => new Uint8Array((String(h).match(/../g) || []).map(x => parseInt(x, 16)));
  const subtle = () => (root.crypto || globalThis.crypto).subtle;

  /** First `chars` base-32 letters of some bytes (5 bits each). */
  function b32(bytes, chars) {
    let bits = 0, val = 0, out = '';
    for (const x of bytes) { val = (val << 8) | x; bits += 8; while (bits >= 5 && out.length < chars) { out += ALPH[(val >>> (bits - 5)) & 31]; bits -= 5; } val &= (1 << bits) - 1; if (out.length >= chars) break; }
    return out;
  }
  /** Upper case, letters/digits only, and the letters people mix up (O→0, I/L→1, U→V). */
  const tidy = s => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');

  async function hmac(keyBytes, msg) {
    const k = await subtle().importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await subtle().sign('HMAC', k, enc(msg)));
  }
  /** The code key, from the owner key (the hub and the PC package both derive it; the owner key itself is never shipped). */
  async function keyFrom(ownerKey) { return hex(await hmac(enc(ownerKey), KEY_LABEL)); }
  /** Request ID for a computer id: PC-XXXX-XXXX. */
  async function requestId(machineId) {
    const d = new Uint8Array(await subtle().digest('SHA-256', enc('fanyi73-pc|' + String(machineId).trim().toLowerCase())));
    const s = b32(d, 8);
    return 'PC-' + s.slice(0, 4) + '-' + s.slice(4);
  }
  /** A typed Request ID in standard form, or null. */
  function normReq(s) {
    let t = tidy(s); if (t.startsWith('PC')) t = t.slice(2);
    return /^[0-9A-Z]{8}$/.test(t) && ![...t].some(c => !ALPH.includes(c)) ? 'PC-' + t.slice(0, 4) + '-' + t.slice(4) : null;
  }
  async function make(keyHex, n, req) {
    n = Math.floor(Number(n)); req = normReq(req);
    if (!(n >= 1 && n <= 9999) || !req) return null;
    const m = b32(await hmac(unhex(keyHex), n + '|' + req), 12);
    return `F73-${String(n).padStart(4, '0')}-${m.slice(0, 4)}-${m.slice(4, 8)}-${m.slice(8)}`;
  }
  /** A typed code in standard form ({ n, code }), or null when it can't be one. */
  function parse(s) {
    let t = tidy(s); if (t.startsWith('F73')) t = t.slice(3);
    if (!/^\d{4}[0-9A-Z]{12}$/.test(t) || [...t.slice(4)].some(c => !ALPH.includes(c))) return null;
    const n = +t.slice(0, 4); if (!n) return null;
    return { n, code: `F73-${t.slice(0, 4)}-${t.slice(4, 8)}-${t.slice(8, 12)}-${t.slice(12)}` };
  }
  /** The code's number when it is right for this Request ID, else 0. */
  async function check(keyHex, code, req) {
    const p = parse(code); if (!p || !normReq(req)) return 0;
    const want = await make(keyHex, p.n, req);
    let d = want.length ^ p.code.length; for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ p.code.charCodeAt(i);
    return d === 0 ? p.n : 0;
  }
  function mailto(name, req) {
    const subject = `Fanyi 73 product code request - ${name || 'PC'}`;
    const body = `Hello Bikash,\n\nPlease send me a product code for the offline PC/CD version of Fanyi 73.\n\nName: ${name || ''}\nRequest ID: ${req}\n\nThank you.`;
    return `mailto:${EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
  function replyMailto(email, name, req, code, n) {
    const subject = 'Your Fanyi 73 product code';
    const body = `Hello ${name || ''},\n\nHere is your product code for Fanyi 73 (code #${String(n).padStart(4, '0')}):\n\n${code}\n\nType it on the "Enter your product code" screen. It works only on the computer with Request ID ${req}.\n\nBikash`;
    return `mailto:${encodeURIComponent(email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  // ---------- the PC lock screen (browser only) ----------
  const ed = () => root.FANYI_EDITION || null;
  const isPC = () => !!(ed() && ed().pc && ed().k);
  const saved = () => { try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { return null; } };
  let REQ = null;
  async function pcRequest() {
    if (REQ) return REQ;
    const r = await fetch('/__pcid', { cache: 'no-store' });
    if (!r.ok) throw new Error('no pcid');
    const j = await r.json();
    if (!j || !j.id) throw new Error('no pcid');
    return (REQ = await requestId(j.id));
  }
  /** True when this copy may start: the website, or a PC copy unlocked for this computer. */
  async function ok() {
    if (!isPC()) return true;
    const s = saved(); if (!s || !s.code) return false;
    try { return (await check(ed().k, s.code, await pcRequest())) > 0; } catch (e) { return false; }
  }
  function info() { const s = isPC() && saved(); return s ? { n: s.n, name: s.name, req: s.req } : null; }
  function report(hubUrl) {
    const s = info() && saved(); if (!s || !hubUrl || !navigator.onLine) return;
    fetch(hubUrl.replace(/\/+$/, '') + '/api/activate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: s.code, req: s.req }) }).catch(() => {});
  }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const qrSvg = text => { try { const q = root.qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 3, margin: 2, scalable: true }); } catch (e) { return ''; } };
  function loadQr() { return root.qrcode ? Promise.resolve() : new Promise(res => { const s = document.createElement('script'); s.src = 'vendor/qrcode.js'; s.onload = s.onerror = () => res(); document.head.appendChild(s); }); }

  /** Shows the code screen over the page; calls start() once a right code is entered. */
  async function lock(start) {
    const box = document.createElement('div');
    box.id = 'pcLock';
    box.style.cssText = 'position:fixed;inset:0;z-index:100000;background:var(--bg,#f6f7fb);overflow:auto;padding:24px 16px;box-sizing:border-box';
    document.body.appendChild(box);
    const st = { name: (saved() || {}).name || '', msg: '', ok: false, busy: false };
    let req = null, err = '';
    try { req = await pcRequest(); } catch (e) { err = 'Start Fānyì 73 with “Start Fanyi 73” (Windows) or start-linux-mac.sh, so it can read this computer’s Request ID.'; }
    await loadQr();
    const inp = 'style="width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--line,#d6dbe6);border-radius:12px;font:inherit;font-size:1.05rem;background:#fff;margin:0 0 4px"';
    function draw() {
      const mail = req ? mailto(st.name.trim(), req) : '';
      let h = `<div style="max-width:520px;margin:0 auto"><div style="text-align:center;margin:10px 0 14px"><div style="font-size:2rem;font-weight:700;color:#16876f">翻译 Fānyì 73</div><div class="sub" style="margin:2px 0 0">Offline version for PC</div></div>`;
      if (st.ok) {
        h += `<div class="panel ok" id="pcDone"><h2 style="margin-top:0">✓ Unlocked</h2><p class="sub" style="margin:0 0 6px">Fānyì 73 is ready on this PC. You won’t be asked again.</p><p style="margin:0">Code <b>#${String(st.ok).padStart(4, '0')}</b>${st.name ? ` · licensed to <b>${esc(st.name)}</b>` : ''}</p><div class="row left"><button class="btn primary" id="pcStart">Start learning</button></div></div>`;
      } else {
        h += `<div class="panel"><h2 style="margin-top:0">Enter your product code</h2><p class="sub">This PC/CD copy of Fānyì 73 needs a product code once. After that it works offline on this computer for good. Each code works on one computer only.</p>`;
        if (err) h += `<div class="banner warn"><span>${esc(err)}</span></div>`;
        h += `<input id="pcCode" ${inp} placeholder="F73-____-____-____-____" autocomplete="off" spellcheck="false">`;
        if (st.msg) h += `<div class="banner warn" role="alert" style="margin-top:10px"><span>${esc(st.msg)}</span></div>`;
        h += `<div class="row left"><button class="btn primary" id="pcUnlock"${req ? '' : ' disabled'}>Unlock</button></div>`;
        h += `<hr style="border:0;border-top:1px solid var(--line,#d6dbe6);margin:16px 0"><p class="sub" style="margin:0 0 6px"><b>Don’t have a code?</b> Ask Bikash by email. Type your name first.</p>`;
        h += `<input id="pcName" ${inp} placeholder="Your name" value="${esc(st.name)}" maxlength="40">`;
        h += `<p style="margin:10px 0 4px">Your Request ID: <b id="pcReq" style="font-family:monospace;font-size:1.1rem">${esc(req || '—')}</b></p>`;
        if (req) {
          h += `<div class="row left"><a class="btn" id="pcMail" href="${esc(mail)}">✉ Request a code</a></div>`;
          h += `<div style="display:flex;gap:14px;align-items:center;margin-top:12px"><div id="pcQr" style="width:150px;flex:none;background:#fff;border:1px solid var(--line,#d6dbe6);border-radius:10px;padding:4px">${qrSvg(mail)}</div><p class="sub" style="margin:0">No email on this computer? Scan this with your phone’s camera: your phone’s email opens with the message ready. Or write to <b>${EMAIL}</b> with your name and Request ID.</p></div>`;
        }
        h += `</div>`;
      }
      box.innerHTML = h + '</div>';
      const c = box.querySelector('#pcCode'); if (c) c.focus();
    }
    draw();
    box.addEventListener('input', e => {
      if (e.target.id === 'pcName') { st.name = e.target.value; const a = box.querySelector('#pcMail'), q = box.querySelector('#pcQr'); if (a && req) { const m = mailto(st.name.trim(), req); a.href = m; if (q) q.innerHTML = qrSvg(m); } }
    });
    async function unlock() {
      const typed = (box.querySelector('#pcCode') || {}).value || '';
      const p = parse(typed);
      if (!p) { st.msg = 'That doesn’t look like a product code. It starts with F73 and has 16 letters and numbers after it.'; return draw(); }
      const n = await check(ed().k, p.code, req);
      if (!n) { st.msg = 'That code isn’t right for this computer. Check each letter, or ask Bikash for a code with this computer’s Request ID.'; draw(); box.querySelector('#pcCode').value = typed; return; }
      try { localStorage.setItem(STORE, JSON.stringify({ code: p.code, n, req, name: st.name.trim(), at: Date.now() })); } catch (e) {}
      st.ok = n; st.msg = ''; draw();
    }
    box.addEventListener('click', e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.id === 'pcUnlock') unlock();
      if (t.id === 'pcStart') { box.remove(); start(); }
    });
    box.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'pcCode') unlock(); });
  }

  return { ALPH, KEY_LABEL, EMAIL, b32, tidy, keyFrom, requestId, normReq, make, parse, check, mailto, replyMailto, isPC, ok, info, lock, report };
});
