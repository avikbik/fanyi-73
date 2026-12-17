// Product codes for the offline PC/CD version of Fānyì 73.
// The website never asks for a code: only a copy built by offline-pc/build.sh (edition.js says pc:true) does.
//
// Each code works on ONE computer. The starter (Start Fanyi 73) reads the computer's own fixed id and serves it at
// /__pcid; that becomes a short Request ID (PC-XXXX-XXXX). Bikash makes a code for that Request ID in his Owner tab
// (the hub keeps the numbered list), and the app checks it here, offline.
//
// A code is an Ed25519 signature of "F73|<number>|<Request ID>". Only the hub holds the signing key (made from the
// owner key); the PC package carries just the public key, which can check a code but can never make one.
// Written form: F73, then 6 rows of 19 letters/numbers. Each row = 18 code letters + 1 check letter, so the screen can
// say which row has a typo. Row 1 starts with the 4-digit code number. Letters are Crockford base 32.
// hub/core.mjs makes codes the same way (tests check both agree).
(function (root, factory) {
  const L = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = L; else root.Licence = L;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';
  const ALPH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const SEED_LABEL = 'fanyi73-product-codes-ed25519';
  const ROWS = 6, ROW = 18, ROWLEN = ROW + 1;
  const EMAIL = 'avikbik@gmail.com';
  const STORE = 'fanyi-pc-licence';
  const enc = s => new TextEncoder().encode(String(s));
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const unhex = h => new Uint8Array((String(h).match(/../g) || []).map(x => parseInt(x, 16)));
  const subtle = () => (root.crypto || globalThis.crypto).subtle;

  /** First `chars` base-32 letters of some bytes (5 bits each; the last letter is padded with 0 bits). */
  function b32(bytes, chars) {
    let bits = 0, val = 0, out = '';
    for (const x of bytes) { val = (val << 8) | x; bits += 8; while (bits >= 5 && out.length < chars) { out += ALPH[(val >>> (bits - 5)) & 31]; bits -= 5; } val &= (1 << bits) - 1; if (out.length >= chars) break; }
    if (out.length < chars && bits > 0) out += ALPH[(val << (5 - bits)) & 31];
    return out;
  }
  /** Base-32 letters back to `len` bytes. */
  function unb32(s, len) {
    const out = new Uint8Array(len); let bits = 0, val = 0, i = 0;
    for (const c of s) { val = (val << 5) | ALPH.indexOf(c); bits += 5; if (bits >= 8) { if (i < len) out[i++] = (val >>> (bits - 8)) & 255; bits -= 8; } val &= (1 << bits) - 1; }
    return out;
  }
  /** Upper case, letters/digits only, and the letters people mix up (O→0, I/L→1, U→V). */
  const tidy = s => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
  /** The check letter for row i (0-5): a small hash, so a typo in a row is caught 31 times in 32. */
  function checkChar(i, row) {
    let h = 2166136261 ^ (i + 1);
    for (const c of row) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
    h ^= h >>> 16; h = Math.imul(h, 2246822507) >>> 0; h ^= h >>> 13;
    return ALPH[h & 31];
  }
  /** Number + 64-byte signature → the 6 written rows. */
  function rowsOf(n, sig) {
    const data = String(n).padStart(4, '0') + b32(sig, 103) + '0';
    const rows = [];
    for (let i = 0; i < ROWS; i++) { const r = data.slice(i * ROW, (i + 1) * ROW); rows.push(r + checkChar(i, r)); }
    return rows;
  }
  const codeOf = rows => 'F73-' + rows.join('-');
  /** A row for people to read: XXXXX XXXXX XXXXX XXXX */
  const spaced = r => r.replace(/(.{5})(?=.)/g, '$1 ');
  /** The code laid out for an email or a file: one row per line. */
  const lines = code => { const p = parse(code); return p && !p.bad.length ? 'F73\n' + p.rows.map((r, i) => (i + 1) + ': ' + spaced(r)).join('\n') : String(code || ''); };

  async function hmac(keyBytes, msg) {
    const k = await subtle().importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await subtle().sign('HMAC', k, enc(msg)));
  }
  /** The 32-byte signing seed, from the owner key. Only the hub and the build machine ever have it. */
  const seedFrom = ownerKey => hmac(enc(ownerKey), SEED_LABEL);
  const PKCS8 = unhex('302e020100300506032b657004220420');
  /** The public key (hex) that goes into the PC package, from the owner key. */
  async function publicKeyFrom(ownerKey) {
    const seed = await seedFrom(ownerKey), der = new Uint8Array(48); der.set(PKCS8); der.set(seed, 16);
    const k = await subtle().importKey('pkcs8', der, { name: 'Ed25519' }, true, ['sign']);
    const x = (await subtle().exportKey('jwk', k)).x.replace(/-/g, '+').replace(/_/g, '/');
    return hex(Uint8Array.from(atob(x + '='.repeat((4 - x.length % 4) % 4)), c => c.charCodeAt(0)));
  }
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
  const message = (n, req) => enc('F73|' + n + '|' + req);
  /** A typed code: { n, rows, code, sig, bad: [row numbers 1-6 with a typo], short } or null when it can't be one.
   *  Rows can be given one by one (an array) or all together (a string). */
  function parse(s) {
    let rows;
    if (Array.isArray(s)) rows = s.map(tidy);
    else { let t = tidy(s); if (t.startsWith('F73')) t = t.slice(3); if (t.length !== ROWS * ROWLEN) { const found = rowsFromText(s); if (!found) return t.length ? { short: true, len: t.length, rows: [], bad: [] } : null; t = found.join(''); } rows = []; for (let i = 0; i < ROWS; i++) rows.push(t.slice(i * ROWLEN, (i + 1) * ROWLEN)); }
    if (rows.length !== ROWS) return null;
    const bad = [];
    rows.forEach((r, i) => { if (r.length !== ROWLEN || [...r].some(c => !ALPH.includes(c)) || checkChar(i, r.slice(0, ROW)) !== r[ROW]) bad.push(i + 1); });
    if (bad.length) return { rows, bad, n: 0 };
    const data = rows.map(r => r.slice(0, ROW)).join('');
    const n = /^\d{4}/.test(data) ? +data.slice(0, 4) : 0;
    if (!n) return { rows, bad: [1], n: 0 };
    return { n, rows, bad, code: codeOf(rows), sig: unb32(data.slice(4, 107), 64) };
  }
  /** Is this one row (1-6) typed right? */
  const rowOk = (i, r) => { r = tidy(r); return r.length === ROWLEN && ![...r].some(c => !ALPH.includes(c)) && checkChar(i - 1, r.slice(0, ROW)) === r[ROW]; };
  /** Checks a signature, with the browser's own Ed25519 or, on older browsers, the bundled one (vendor/ed25519.js). */
  async function verify(pubHex, sig, msg) {
    try {
      if (!root.__F73_NO_WEBCRYPTO_ED) {
        const k = await subtle().importKey('raw', unhex(pubHex), { name: 'Ed25519' }, false, ['verify']);
        return await subtle().verify({ name: 'Ed25519' }, k, sig, msg);
      }
    } catch (e) { /* not supported here: use the bundled checker */ }
    const ed = await edLib();
    try { return await ed.verifyAsync(sig, msg, unhex(pubHex)); } catch (e) { return false; }
  }
  function edLib() {
    if (root.F73Ed) return Promise.resolve(root.F73Ed);
    if (typeof document === 'undefined') return Promise.reject(new Error('no Ed25519'));
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/ed25519.js'; s.onload = () => root.F73Ed ? res(root.F73Ed) : rej(new Error('no Ed25519')); s.onerror = rej; document.head.appendChild(s); });
  }
  /** The code's number when it is right for this Request ID, else 0. */
  async function check(pubHex, code, req) {
    const p = parse(code); req = normReq(req);
    if (!p || !p.n || !req || !pubHex) return 0;
    return (await verify(pubHex, p.sig, message(p.n, req))) ? p.n : 0;
  }
  function mailto(name, req) {
    const subject = `Fanyi 73 product code request - ${name || 'PC'}`;
    const body = `Hello Bikash,\n\nPlease send me a product code for the offline PC/CD version of Fanyi 73.\n\nName: ${name || ''}\nRequest ID: ${req}\n\nThank you.`;
    return `mailto:${EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
  function replyMailto(email, name, req, code, n) {
    const subject = 'Your Fanyi 73 product code';
    const body = `Hello ${name || ''},\n\nHere is your product code for Fanyi 73 (code #${String(n).padStart(4, '0')}). It has 6 rows:\n\n${lines(code)}\n\nOn the "Enter your product code" screen, type each row in its own box (spaces don't matter). The screen tells you if a row has a typo. You can also save this email's code in a .txt file, put it on a USB stick and use "Open code file".\n\nIt works only on the computer with Request ID ${req}.\n\nBikash`;
    return `mailto:${encodeURIComponent(email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
  /** Text for a code file (fanyi73-code-0007.txt) that a USB stick can carry to a standalone PC. */
  const fileText = (code, n, req, name) => `Fanyi 73 product code #${String(n).padStart(4, '0')}${name ? ' for ' + name : ''}\nWorks only on the computer with Request ID ${req}.\n\n${lines(code)}\n`;

  // ---------- the PC lock screen (browser only) ----------
  const ed = () => root.FANYI_EDITION || null;
  const isPC = () => !!(ed() && ed().pc && ed().pub);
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
    try { return (await check(ed().pub, s.code, await pcRequest())) > 0; } catch (e) { return false; }
  }
  function info() { const s = isPC() && saved(); return s ? { n: Math.floor(Number(s.n)) || 0, name: String(s.name || ''), req: String(s.req || '') } : null; }
  function report(hubUrl) {
    const s = info() && saved(); if (!s || !hubUrl || !navigator.onLine) return;
    fetch(hubUrl.replace(/\/+$/, '') + '/api/activate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: s.code, req: s.req }) }).catch(() => {});
  }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const qrSvg = text => { try { const q = root.qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 3, margin: 2, scalable: true }); } catch (e) { return ''; } };
  function loadQr() { return root.qrcode ? Promise.resolve() : new Promise(res => { const s = document.createElement('script'); s.src = 'vendor/qrcode.js'; s.onload = s.onerror = () => res(); document.head.appendChild(s); }); }
  /** Finds the 6 rows in pasted text or a code file (row numbers like "1:" and any other words around them are skipped). */
  function rowsFromText(text) {
    let t = tidy(String(text || '').replace(/(^|\s)[1-6]\s*[:.)]/g, ' '));
    for (let i = 0; i + ROWS * ROWLEN <= t.length; i++) {
      const rows = []; for (let r = 0; r < ROWS; r++) rows.push(t.slice(i + r * ROWLEN, i + (r + 1) * ROWLEN));
      if (rows.every((r, k) => rowOk(k + 1, r))) return rows;
    }
    return null;
  }

  /** Shows the code screen over the page; calls start() once a right code is entered. */
  async function lock(start) {
    const box = document.createElement('div');
    box.id = 'pcLock';
    box.style.cssText = 'position:fixed;inset:0;z-index:100000;background:var(--bg,#f6f7fb);overflow:auto;padding:24px 16px;box-sizing:border-box';
    document.body.appendChild(box);
    const st = { name: (saved() || {}).name || '', msg: '', ok: false, rows: ['', '', '', '', '', ''] };
    let req = null, err = '';
    try { req = await pcRequest(); } catch (e) { err = 'Start Fānyì 73 with “Start Fanyi 73” (Windows) or start-linux-mac.sh, so it can read this computer’s Request ID.'; }
    await loadQr();
    const inp = 'width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--line,#d6dbe6);border-radius:12px;font:inherit;font-size:1.05rem;background:#fff;margin:0 0 4px';
    const rowState = i => { const r = tidy(st.rows[i - 1]); return !r ? '' : r.length < ROWLEN ? 'short' : rowOk(i, r) ? 'ok' : 'bad'; };
    const mark = s => s === 'ok' ? '<span style="color:#16876f">✓</span>' : s === 'bad' ? '<span style="color:#b3261e">✗ typo</span>' : s === 'short' ? '<span style="color:#888">…</span>' : '';
    function draw() {
      const mail = req ? mailto(st.name.trim(), req) : '';
      let h = `<div style="max-width:560px;margin:0 auto"><div style="text-align:center;margin:10px 0 14px"><div style="font-size:2rem;font-weight:700;color:#16876f">翻译 Fānyì 73</div><div class="sub" style="margin:2px 0 0">Offline version for PC</div></div>`;
      if (st.ok) {
        h += `<div class="panel ok" id="pcDone"><h2 style="margin-top:0">✓ Unlocked</h2><p class="sub" style="margin:0 0 6px">Fānyì 73 is ready on this PC. You won’t be asked again.</p><p style="margin:0">Code <b>#${String(st.ok).padStart(4, '0')}</b>${st.name ? ` · licensed to <b>${esc(st.name)}</b>` : ''}</p><div class="row left"><button class="btn primary" id="pcStart">Start learning</button></div></div>`;
      } else {
        h += `<div class="panel"><h2 style="margin-top:0">Enter your product code</h2><p class="sub">This PC/CD copy of Fānyì 73 needs a product code once. After that it works offline on this computer for good. Each code works on one computer only.</p>`;
        if (err) h += `<div class="banner warn"><span>${esc(err)}</span></div>`;
        h += `<p class="sub" style="margin:0 0 8px">Your code has 6 rows. Type each row in its own box. Spaces and small letters are fine.</p>`;
        for (let i = 1; i <= ROWS; i++) h += `<div style="display:grid;grid-template-columns:22px 1fr 64px;gap:8px;align-items:center"><b>${i}</b><input id="pcRow${i}" data-row="${i}" style="${inp};font-family:monospace;letter-spacing:.04em" placeholder="XXXXX XXXXX XXXXX XXXX" value="${esc(st.rows[i - 1])}" autocomplete="off" spellcheck="false" aria-label="Row ${i}"><small id="pcMark${i}">${mark(rowState(i))}</small></div>`;
        if (st.msg) h += `<div class="banner warn" role="alert" style="margin-top:10px"><span>${esc(st.msg)}</span></div>`;
        h += `<div class="row left"><button class="btn primary" id="pcUnlock"${req ? '' : ' disabled'}>Unlock</button><button class="btn" id="pcFileBtn"${req ? '' : ' disabled'}>Open code file</button><input type="file" id="pcFile" accept=".txt,text/plain" hidden></div>`;
        h += `<p class="sub" style="margin:6px 0 0">Got the code as a file (for example on a USB stick)? Use <b>Open code file</b>. You can also paste the whole code into row 1.</p>`;
        h += `<hr style="border:0;border-top:1px solid var(--line,#d6dbe6);margin:16px 0"><p class="sub" style="margin:0 0 6px"><b>Don’t have a code?</b> Ask Bikash by email. Type your name first.</p>`;
        h += `<input id="pcName" style="${inp}" placeholder="Your name" value="${esc(st.name)}" maxlength="40">`;
        h += `<p style="margin:10px 0 4px">Your Request ID: <b id="pcReq" style="font-family:monospace;font-size:1.1rem">${esc(req || '—')}</b></p>`;
        if (req) {
          h += `<div class="row left"><a class="btn" id="pcMail" href="${esc(mail)}">✉ Request a code</a></div>`;
          h += `<div style="display:flex;gap:14px;align-items:center;margin-top:12px"><div id="pcQr" style="width:150px;flex:none;background:#fff;border:1px solid var(--line,#d6dbe6);border-radius:10px;padding:4px">${qrSvg(mail)}</div><p class="sub" style="margin:0">No email on this computer? Scan this with your phone’s camera: your phone’s email opens with the message ready. Or write to <b>${EMAIL}</b> with your name and Request ID.</p></div>`;
        }
        h += `</div>`;
      }
      box.innerHTML = h + '</div>';
    }
    function focusRow(i) { const e = box.querySelector('#pcRow' + i); if (e) { e.focus(); const v = e.value.length; try { e.setSelectionRange(v, v); } catch (x) {} } }
    function fill(rows) { st.rows = rows.map(spaced); st.msg = ''; draw(); }
    draw(); focusRow(1);
    box.addEventListener('input', e => {
      if (e.target.id === 'pcName') { st.name = e.target.value; const a = box.querySelector('#pcMail'), q = box.querySelector('#pcQr'); if (a && req) { const m = mailto(st.name.trim(), req); a.href = m; if (q) q.innerHTML = qrSvg(m); } return; }
      const i = +e.target.dataset.row; if (!i) return;
      st.rows[i - 1] = e.target.value;
      if (tidy(e.target.value).length > ROWLEN) { const rows = rowsFromText(e.target.value); if (rows) { fill(rows); return focusRow(ROWS); } }
      const s = rowState(i); box.querySelector('#pcMark' + i).innerHTML = mark(s);
      if (s === 'ok' && i < ROWS && !tidy(st.rows[i])) focusRow(i + 1);
    });
    box.addEventListener('change', e => {
      if (e.target.id !== 'pcFile' || !e.target.files || !e.target.files[0]) return;
      const f = e.target.files[0];
      if (f.size > 20000) { st.msg = 'That file is too big to be a code file.'; return draw(); }
      f.text().then(t => { const rows = rowsFromText(t); if (rows) { fill(rows); unlock(); } else { st.msg = 'No product code found in that file. Open the .txt file with the code, or type the 6 rows.'; draw(); } });
    });
    async function unlock() {
      const p = parse(st.rows);
      if (!p || st.rows.every(r => !tidy(r))) { st.msg = 'Type the 6 rows of your product code.'; draw(); return focusRow(1); }
      if (p.bad.length) { st.msg = (p.bad.length === 1 ? `Row ${p.bad[0]} has a typo` : `Rows ${p.bad.join(', ')} have typos`) + '. Check each letter in ' + (p.bad.length === 1 ? 'that row' : 'those rows') + '.'; draw(); return focusRow(p.bad[0]); }
      const n = await check(ed().pub, p.code, req);
      if (!n) { st.msg = 'That code isn’t right for this computer. Ask Bikash for a code with this computer’s Request ID.'; return draw(); }
      try { localStorage.setItem(STORE, JSON.stringify({ code: p.code, n, req, name: st.name.trim(), at: Date.now() })); } catch (e) {}
      st.ok = n; st.msg = ''; draw();
    }
    box.addEventListener('click', e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.id === 'pcUnlock') unlock();
      if (t.id === 'pcFileBtn') { const f = box.querySelector('#pcFile'); f.value = ''; f.click(); }
      if (t.id === 'pcStart') { box.remove(); start(); }
    });
    box.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !e.target.dataset || !e.target.dataset.row) return;
      const i = +e.target.dataset.row; if (i < ROWS) focusRow(i + 1); else unlock();
    });
  }

  return { ALPH, SEED_LABEL, EMAIL, b32, unb32, tidy, checkChar, rowsOf, codeOf, spaced, lines, fileText, seedFrom, publicKeyFrom, requestId, normReq, message, parse, rowOk, rowsFromText, check, verify, mailto, replyMailto, isPC, ok, info, lock, report };
});
