/* Camera translator for Fānyì 73 (Interpreter → Camera). Take or choose a photo, straighten and tidy it, read the
   printed text on the phone (ocr-worker.mjs) and translate it sentence by sentence (mt-worker.mjs).
   Privacy: the photo is only ever held in memory (a canvas on screen). It is never written to storage, cached or
   sent anywhere. The camera is switched off after capture, when you leave the screen or the app, and on Clear. */
(function (root) {
  'use strict';
  let H = null; // helpers from the page: esc, render, worker, ready()
  const C = { stage: 'start', stream: null, facing: 'environment', video: null, orig: null, cv: null, enh: false,
    crop: null, drag: -1, lines: [], sents: [], mode: 'auto', busy: '', err: '', n: 0, cache: new Map(), gen: 0, warm: null };
  let pending = null; // the worker job now running, so Cancel (or a new photo) can stop it
  const HAN = /[㐀-鿿豈-﫿]/g, HAN1 = /[㐀-鿿豈-﫿]/, LOW = 0.8;
  const MODES = [['auto', 'Auto'], ['zh-en', '中文 → EN'], ['en-zh', 'EN → 中文']];
  // Hindi app: Chinese pages to Hindi, or Hindi pages (read with the Hindi page reader) to Chinese.
  const MODES_HI = [['zh-hi', '中文 → हिन्दी'], ['hi-zh', 'हिन्दी → 中文']];
  const hindi = () => !!(H && H.hindi && H.hindi());
  const modes = () => hindi() ? MODES_HI : MODES;
  /** The direction in use: the app's language decides which set applies. */
  function mode() { const m = modes(); if (!m.some(x => x[0] === C.mode)) C.mode = m[0][0]; return C.mode; }
  const LT = { zh: 'zh-CN', en: 'en', hi: 'hi' }, TAG = { 'zh-en': '中→EN', 'en-zh': 'EN→中', 'zh-hi': '中→हिं', 'hi-zh': 'हिं→中' };

  // The photo picker: a file input in the page (not inside the screen that redraws) and off-screen rather than
  // hidden, because some Android browsers won't open a hidden one. Android shows its gallery / files chooser.
  // A brand-new input every tap: some Android browsers ignore a second tap on an input whose last chooser was
  // closed with Back, so reusing one input sometimes left Choose photo doing nothing.
  function picker() {
    const old = document.getElementById('camFile'); if (old) old.remove();
    const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.id = 'camFile'; i.tabIndex = -1;
    i.setAttribute('aria-hidden', 'true');
    i.style.cssText = 'position:fixed;left:-1000px;top:0;width:1px;height:1px;opacity:0';
    i.addEventListener('change', () => { const f = i.files && i.files[0]; if (f) file(f); });
    document.body.appendChild(i);
    return i;
  }
  function init(h) {
    H = h;
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
    if (!document.getElementById('camCss')) {
      const s = document.createElement('style'); s.id = 'camCss';
      s.textContent = `.camstage{position:relative;margin-top:10px;border-radius:10px;overflow:hidden;background:#111;touch-action:none}
.camstage video,.camstage canvas{display:block;width:100%;height:auto;max-height:70vh;object-fit:contain}
.camstage svg{position:absolute;inset:0;width:100%;height:100%}
.camstage polygon.ln{fill:rgba(37,99,235,.12);stroke:#2563eb;stroke-width:2;vector-effect:non-scaling-stroke;cursor:pointer}
.camstage polygon.ln.low{fill:rgba(234,179,8,.22);stroke:#ca8a04}
.camstage polygon.cr{fill:rgba(255,255,255,.12);stroke:#fff;stroke-width:2;vector-effect:non-scaling-stroke}
.camstage circle{fill:#2563eb;stroke:#fff;stroke-width:3;vector-effect:non-scaling-stroke;cursor:grab}
.camready{font-size:.85rem;margin:0 0 6px}.camready b{color:var(--green,#15803d)}.camready.warn b{color:var(--red,#b91c1c)}
textarea.camline{display:block;width:100%;box-sizing:border-box;field-sizing:content;min-height:2.2em;resize:vertical;margin:4px 0;font-size:1.05rem}
textarea.camline.low{background:#fef9c3;border-color:#ca8a04}
.camsent{padding:8px 0;border-top:1px solid var(--line)}.camsent .lout{font-weight:600;margin-top:2px}`;
      document.head.appendChild(s);
    }
  }

  // ---- camera and photo -----------------------------------------------------------------------------------------
  async function open() {
    C.err = '';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { C.err = 'This browser can’t use the camera here. Use Choose photo instead.'; return H.render(); }
    stop();
    try {
      C.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: C.facing }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
    } catch (e) {
      C.err = e && e.name === 'NotAllowedError' ? 'Allow the camera to take a photo, or use Choose photo.' : 'The camera couldn’t start. Use Choose photo instead.';
      return H.render();
    }
    const v = C.video = document.createElement('video');
    v.playsInline = true; v.muted = true; v.autoplay = true; v.setAttribute('aria-label', 'Camera view'); v.srcObject = C.stream;
    C.stage = 'live'; H.render();
  }
  function stop() {
    if (C.stream) for (const t of C.stream.getTracks()) t.stop();
    C.stream = null;
    if (C.video) { C.video.srcObject = null; C.video = null; }
    if (C.stage === 'live') { C.stage = C.orig ? 'photo' : 'start'; if (H && H.visible()) H.render(); }
  }
  function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function drop(c) { if (c) { c.width = 0; c.height = 0; } }
  async function capture() {
    const v = C.video; if (!v || !v.videoWidth) return;
    const c = canvas(v.videoWidth, v.videoHeight); c.getContext('2d').drawImage(v, 0, 0);
    stop(); setPhoto(c);
  }
  async function file(f) {
    if (!f) return;
    C.err = '';
    try {
      let bmp;
      try { bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }); }
      catch (e) {
        // Older browsers: decode through an <img>, then let go of the temporary in-memory link.
        const url = URL.createObjectURL(f), img = new Image();
        try { img.src = url; await img.decode(); } finally { URL.revokeObjectURL(url); }
        bmp = { width: img.naturalWidth, height: img.naturalHeight, src: img, close() {} };
      }
      // Phone photos are 12+ megapixels; 2000 px is plenty for reading (it reads at 1600) and keeps Enhance quick.
      const s = Math.min(1, 2000 / Math.max(bmp.width, bmp.height)), c = canvas(Math.round(bmp.width * s), Math.round(bmp.height * s));
      c.getContext('2d').drawImage(bmp.src || bmp, 0, 0, c.width, c.height); bmp.close();
      stop(); setPhoto(c);
    } catch (e) { C.err = 'That file couldn’t be opened as a photo.'; H.render(); }
  }
  function setPhoto(c, keep) {
    cancelWork();
    if (C.orig && C.orig !== c) drop(C.orig);
    if (C.cv && C.cv !== C.orig && C.cv !== c) drop(C.cv);
    C.orig = c; C.cv = C.enh ? enhance(c) : c; C.crop = null; C.stage = 'photo';
    if (!keep) { C.lines = []; C.sents = []; }
    H.render();
  }
  function rotate() {
    const o = C.orig; if (!o) return;
    const c = canvas(o.height, o.width), g = c.getContext('2d');
    g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(o, 0, 0);
    setPhoto(c);
  }
  function clear() {
    cancelWork(); stop(); drop(C.orig); if (C.cv !== C.orig) drop(C.cv);
    Object.assign(C, { stage: 'start', orig: null, cv: null, enh: false, crop: null, lines: [], sents: [], busy: '', err: '' });
    C.cache.clear(); H.render();
  }

  // ---- crop with four corners (also straightens a page photographed at an angle) ---------------------------------
  function cropStart() {
    const W = C.orig.width, Hh = C.orig.height, m = 0.04;
    C.crop = [[W * m, Hh * m], [W * (1 - m), Hh * m], [W * (1 - m), Hh * (1 - m)], [W * m, Hh * (1 - m)]]; H.render();
  }
  function cropApply() {
    const q = C.crop; if (!q) return;
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let w = Math.max(d(q[0], q[1]), d(q[3], q[2])), h = Math.max(d(q[0], q[3]), d(q[1], q[2]));
    const s = Math.min(1, 2400 / Math.max(w, h)); w = Math.max(16, Math.round(w * s)); h = Math.max(16, Math.round(h * s));
    setPhoto(warp(C.orig, q, w, h));
  }
  // Maps the output rectangle onto the chosen quadrilateral of the photo (perspective), sampling smoothly.
  function warp(src, q, w, h) {
    const T = homography([[0, 0], [w, 0], [w, h], [0, h]], q);
    const si = src.getContext('2d').getImageData(0, 0, src.width, src.height), sd = si.data, SW = src.width, SH = src.height;
    const out = canvas(w, h), og = out.getContext('2d'), oi = og.createImageData(w, h), od = oi.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const X = x + 0.5, Y = y + 0.5, z = T[6] * X + T[7] * Y + 1;
      let sx = (T[0] * X + T[1] * Y + T[2]) / z - 0.5, sy = (T[3] * X + T[4] * Y + T[5]) / z - 0.5;
      sx = Math.min(Math.max(sx, 0), SW - 1); sy = Math.min(Math.max(sy, 0), SH - 1);
      const x0 = sx | 0, y0 = sy | 0, x1 = Math.min(x0 + 1, SW - 1), y1 = Math.min(y0 + 1, SH - 1), fx = sx - x0, fy = sy - y0, o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const a = sd[(y0 * SW + x0) * 4 + c], b = sd[(y0 * SW + x1) * 4 + c], e = sd[(y1 * SW + x0) * 4 + c], f = sd[(y1 * SW + x1) * 4 + c];
        od[o + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (e * (1 - fx) + f * fx) * fy;
      }
      od[o + 3] = 255;
    }
    og.putImageData(oi, 0, 0);
    return out;
  }
  // 3×3 perspective transform taking points p[i] to q[i] (returned as 8 numbers; the 9th is 1).
  function homography(p, q) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = p[i], [u, v] = q[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    for (let c = 0; c < 8; c++) {
      let m = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[m][c])) m = r;
      [A[c], A[m]] = [A[m], A[c]]; [b[c], b[m]] = [b[m], b[c]];
      for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; }
    }
    return b.map((v, i) => v / A[i][i]);
  }

  // ---- enhance: even out brightness and contrast, then sharpen --------------------------------------------------
  function enhance(src) {
    const w = src.width, h = src.height, out = canvas(w, h), g = out.getContext('2d');
    g.drawImage(src, 0, 0);
    const im = g.getImageData(0, 0, w, h), d = im.data, n = w * h, hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) hist[(d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8]++;
    let lo = 0, hi = 255, acc = 0;
    for (; lo < 255 && (acc += hist[lo]) < n * 0.01; lo++);
    acc = 0; for (; hi > 0 && (acc += hist[hi]) < n * 0.01; hi--);
    const k = hi > lo + 10 ? 255 / (hi - lo) : 1, base = hi > lo + 10 ? lo : 0;
    const lv = new Uint8ClampedArray(d.length);
    for (let i = 0; i < d.length; i += 4) { lv[i] = (d[i] - base) * k; lv[i + 1] = (d[i + 1] - base) * k; lv[i + 2] = (d[i + 2] - base) * k; }
    // Unsharp mask: add back half of the difference from a 3×3 average.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        let s = 0, m = 0;
        for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; s += lv[(yy * w + xx) * 4 + c]; m++; } }
        d[o + c] = lv[o + c] + 0.6 * (lv[o + c] - s / m);
      }
    }
    g.putImageData(im, 0, 0);
    return out;
  }
  function toggleEnhance() {
    if (!C.orig) return;
    if (C.cv !== C.orig) drop(C.cv);
    C.enh = !C.enh; C.cv = C.enh ? enhance(C.orig) : C.orig; C.lines = []; C.sents = []; H.render();
  }

  // ---- read the text --------------------------------------------------------------------------------------------
  // Sends one job to a worker. If the worker goes quiet for too long (no progress at all), crashes, or the job is
  // cancelled, the promise ends with an error instead of waiting for ever; a stuck worker is stopped so the next
  // try starts fresh.
  const QUIET = { ocr: 60000, mt: 90000 };
  function call(kind, msg, transfer, onProgress) {
    const w = H.worker(kind);
    return new Promise((res, rej) => {
      let timer = 0;
      const end = (f, v) => { clearTimeout(timer); w.removeEventListener('message', h); w.removeEventListener('error', crash); if (pending && pending.id === msg.id) pending = null; f(v); };
      const kill = () => { if (H.dropWorker) H.dropWorker(kind); };
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => { kill(); end(rej, new Error(kind === 'ocr'
        ? 'Reading took too long and was stopped. Please try again; cropping to just the text you need makes it faster.'
        : 'Translation took too long and was stopped. Please press Translate again.')); }, QUIET[kind]); };
      const h = (e) => { const d = e.data; if (d.id !== msg.id) return; arm();
        if (d.type === 'progress') { onProgress && onProgress(d); return; }
        d.type === 'error' ? end(rej, new Error(d.message)) : end(res, d); };
      const crash = (e) => { if (e && e.preventDefault) e.preventDefault(); kill();
        end(rej, new Error('The reader stopped unexpectedly (the phone may be short of memory). Please try again.')); };
      // Cancel stops a stuck reader outright; a translation is simply left to finish in the background and ignored.
      pending = { id: msg.id, cancel: () => { if (kind === 'ocr') kill(); end(rej, Object.assign(new Error('Stopped.'), { cancelled: true })); } };
      w.addEventListener('message', h); w.addEventListener('error', crash); arm();
      w.postMessage(msg, transfer || []);
    });
  }
  function cancelWork() {
    C.gen++;
    if (pending) pending.cancel();
    C.busy = '';
  }
  // Loads the reading models in the background as soon as the Camera screen opens, so the first photo doesn't
  // wait for them. Once per reader; a stopped reader is warmed again next time.
  function warm() {
    const w = H.worker('ocr'); if (C.warm === w) return; C.warm = w;
    const h = (e) => { if (e.data && (e.data.type === 'ready' || (e.data.type === 'error' && !e.data.id))) w.removeEventListener('message', h); };
    w.addEventListener('message', h); w.postMessage({ type: 'init' });
  }
  const STAGE = { load: 'Getting the camera reader ready (slower the first time)…', find: 'Finding the text…' };
  function say(t) { C.busy = t; const e = document.getElementById('camBusy'); if (e) e.textContent = t; else H.render(); }
  async function go() {
    if (C.busy || !C.cv) return;
    C.err = '';
    const gen = C.gen;
    if (!C.lines.length) {
      C.busy = 'Reading the text…'; H.render();
      try {
        // Read a copy at most 1600 px on its long side; the copy's pixels move to the worker and are freed there.
        const s = Math.min(1, 1600 / Math.max(C.cv.width, C.cv.height)), w = Math.round(C.cv.width * s), h = Math.round(C.cv.height * s);
        const tmp = canvas(w, h); tmp.getContext('2d').drawImage(C.cv, 0, 0, w, h);
        const im = tmp.getContext('2d').getImageData(0, 0, w, h); drop(tmp);
        C.readLang = mode() === 'hi-zh' ? 'hi' : 'zh';
        const r = await call('ocr', { type: 'read', id: 'cam' + (++C.n), lang: C.readLang, image: { data: im.data, width: w, height: h } }, [im.data.buffer],
          (p) => say(p.stage === 'read' ? `Reading the text: line ${p.done} of ${p.total}…` : STAGE[p.stage] || 'Reading the text…'));
        if (gen !== C.gen) return;
        C.lines = r.lines.map(l => ({ ...l, box: l.box.map(([x, y]) => [x / s, y / s]) }));
        C.read = r.ms;
      } catch (e) { if (e.cancelled || gen !== C.gen) return H.render(); C.err = e.message || String(e); C.busy = ''; return H.render(); }
      if (!C.lines.length) { C.busy = ''; C.err = 'No text was found. Try a closer, sharper photo with the text filling the frame.'; return H.render(); }
    }
    await translate();
  }

  // ---- sentences and translation ---------------------------------------------------------------------------------
  /** Joins OCR lines into sentences: a long line that runs (nearly) the full width of the text and doesn't end a
      sentence continues on the next line; short lines (signs, headings, menus) stand alone. Pieces on one row join first. */
  function sentences(lines) {
    const rows = [];
    for (const l of lines) { const t = l.text.trim(); if (!t) continue; const r = rows[rows.length - 1];
      if (r && r.row === l.row && !l.vertical) { r.text = glue(r.text, t, ' '); r.right = Math.max(r.right, right(l)); }
      else rows.push({ row: l.row, text: t, left: left(l), right: right(l), vertical: l.vertical }); }
    const widths = rows.map(r => r.right - r.left).sort((a, b) => b - a), full = widths[Math.min(1, widths.length - 1)] || 0;
    const out = []; let cur = '';
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]; cur = glue(cur, r.text, ' ');
      const size = (r.text.match(HAN) || []).length + r.text.split(/\s+/).filter(w => /[A-Za-z]/.test(w)).length * 2;
      const wraps = (r.vertical || r.right - r.left >= full * 0.85) && size >= 12 && rows.length > 1 && !/[。！？!?.;；:：]$/.test(r.text);
      if (!wraps || i === rows.length - 1) { out.push(...split(cur)); cur = ''; }
    }
    return out;
  }
  const left = (l) => Math.min(...l.box.map(p => p[0])), right = (l) => Math.max(...l.box.map(p => p[0]));
  const glue = (a, b, sp) => (!a ? b : HAN1.test(a.slice(-1)) && HAN1.test(b[0]) ? a + b : a + sp + b);
  function split(t) {
    // Chinese ends a sentence at 。！？；; English at . ! ? followed by a space (not 5.5 or U.S.).
    return (t.match(/[^。！？；]+[。！？；]?|[。！？；]+/g) || []).flatMap(s => s.split(/(?<=[.!?])\s+(?=[A-Z"“(])/)).map(s => s.trim()).filter(Boolean);
  }
  function direction(text) {
    if (mode() !== 'auto') return C.mode;
    const han = (text.match(HAN) || []).length, lat = (text.match(/[A-Za-z]/g) || []).length;
    return han * 2 >= lat / 4 && han ? 'zh-en' : 'en-zh';
  }
  /** The parts that need translating: on a bilingual sign only the Chinese parts are translated. */
  function pieces(src, dir) {
    if (dir.startsWith('zh') && (src.match(/[A-Za-z]/g) || []).length >= 3) return src.match(/[㐀-鿿豈-﫿][㐀-鿿豈-﫿\d\s，、：:%（）()·\-—]*/g) || [src];
    return [src];
  }
  // Caps the translation length to the input, so a short piece can't run on into invented text.
  function maxTokens(t, dir) {
    const n = dir.startsWith('zh') ? (t.match(HAN) || []).length * 2 + (t.match(/\d+/g) || []).length * 2 : t.split(/\s+/).length * 3;
    return Math.min(200, Math.max(12, n + 8));
  }
  async function translate() {
    const list = sentences(C.lines);
    C.sents = list.map(src => { const dir = direction(src), hit = C.cache.get(dir + '\n' + src); return hit ? { ...hit } : { src, dir, state: 'wait' }; });
    const todo = C.sents.filter(s => s.state !== 'done'), gen = C.gen;
    let i = 0;
    for (const s of todo) {
      if (gen !== C.gen) { stopped(todo); return H.render(); } // cancelled, or a new photo
      i++; C.busy = `Translating ${i} of ${todo.length}…`; s.state = 'doing'; H.render();
      try {
        const t0 = performance.now(), parts = pieces(s.src, s.dir), outs = [];
        for (const p of parts) outs.push((await call('mt', { type: 'translate', id: 'camt' + (++C.n), dir: s.dir, text: p.trim(), max: maxTokens(p, s.dir) })).text);
        Object.assign(s, { out: outs.join(' / '), only: parts.length > 1 || parts[0] !== s.src, ms: performance.now() - t0, state: 'done' });
        C.cache.set(s.dir + '\n' + s.src, { ...s });
      } catch (e) {
        if (gen !== C.gen) { stopped(todo); return H.render(); }
        Object.assign(s, { state: 'failed', error: e.message || String(e) });
      }
    }
    if (gen === C.gen) C.busy = '';
    H.render();
  }
  function stopped(list) { for (const s of list) if (s.state === 'wait' || s.state === 'doing') s.state = 'stopped'; }
  function copy() {
    const t = C.sents.map(s => `${s.src}\n→ ${s.out || ''}`).join('\n\n');
    try { navigator.clipboard.writeText(t); } catch (e) {}
    H.flash('Copied. Paste it into a message.');
  }

  // ---- screen ----------------------------------------------------------------------------------------------------
  const modeBtns = (busy) => modes().map(([k, t]) => `<button class="btn${mode() === k ? ' primary' : ''}" data-a="cam-mode" data-m="${k}" aria-pressed="${C.mode === k}"${busy ? ' disabled' : ''}>${t}</button>`).join('');
  function html() {
    const e = H.esc, st = H.ready();
    let h = `<div class="panel" id="camPanel"><h2>Camera translator</h2>
    <p class="camready${st.ok ? '' : ' warn'}" role="status">${st.ok ? '<b>● Offline ready</b>' : st.busy ? `<b>● Downloading</b> ${e(st.busy)}` : `<b>● Setup required</b> ${e(st.missing)}`}${st.low ? ' · <b style="color:var(--red,#b91c1c)">Storage warning:</b> less than 200 MB free' : ''}</p>
    <p class="sub">Photograph printed Chinese or English: a page, sign, menu or screen. The text is read and translated on this phone with no internet. Photos are kept only while on screen and are never saved; Clear removes them.</p>`;
    if (!st.ok) return h + `<div class="row left"><button class="btn primary" data-a="go-lib">Open Voice packs</button></div></div>`;
    // Hindi app: the page's language is chosen first (a Hindi page is read with the Hindi reader).
    if (hindi()) h += `<div class="row left" role="group" aria-label="Direction">${modeBtns(!!C.busy)}</div>`;
    const busy = !!C.busy;
    if (C.stage === 'live') h += `<div class="row left"><button class="btn primary" data-a="cam-shot">Capture</button><button class="btn" data-a="cam-flip">Switch camera</button><button class="btn" data-a="cam-stop">Close camera</button></div>`;
    else if (C.stage === 'start') h += `<div class="row left"><button class="btn primary" data-a="cam-open">Open camera</button><button class="btn" data-a="cam-pick">Choose photo</button></div>`;
    else if (C.crop) h += `<p class="sub" style="margin:8px 0 0">Drag the four corners onto the corners of the page or text.</p><div class="row left"><button class="btn primary" data-a="cam-cropok">Apply crop</button><button class="btn" data-a="cam-cropno">Cancel</button></div>`;
    // While reading or translating, Cancel, Retake, Choose photo and Clear stay usable, so nothing can lock the screen.
    else h += `<div class="row left">${busy ? '<button class="btn primary" data-a="cam-cancel">Cancel</button>' : `<button class="btn primary" data-a="cam-go">${C.lines.length ? 'Translate again' : 'Translate'}</button>`}<button class="btn" data-a="cam-retake">Retake</button><button class="btn" data-a="cam-pick">Choose photo</button></div>
    <div class="row left"><button class="btn" data-a="cam-rot"${busy ? ' disabled' : ''}>Rotate</button><button class="btn" data-a="cam-crop"${busy ? ' disabled' : ''}>Crop</button><button class="btn${C.enh ? ' primary' : ''}" data-a="cam-enh" aria-pressed="${C.enh}"${busy ? ' disabled' : ''}>Enhance</button><button class="btn" data-a="cam-clear">Clear</button></div>`;
    if (C.stage !== 'start') {
      let svg = '';
      if (C.stage === 'photo' && C.cv) {
        const W = C.crop ? C.orig.width : C.cv.width, Hh = C.crop ? C.orig.height : C.cv.height, r = Math.max(W, Hh) / 40;
        svg = `<svg viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" id="camSvg">` + (C.crop
          ? `<polygon class="cr" points="${C.crop.map(p => p.join(',')).join(' ')}"/>${C.crop.map((p, i) => `<circle data-c="${i}" cx="${p[0]}" cy="${p[1]}" r="${r}"/>`).join('')}`
          : C.lines.map((l, i) => `<polygon class="ln${l.conf < LOW ? ' low' : ''}" data-a="cam-line" data-i="${i}" points="${l.box.map(p => p.map(Math.round).join(',')).join(' ')}"><title>${e(l.text)}</title></polygon>`).join('')) + '</svg>';
      }
      h += `<div class="camstage" id="camStage">${svg}</div>`;
    }
    if (C.busy) h += `<p class="sub" id="camBusy" role="status" style="margin:8px 0 0">${e(C.busy)}</p>`;
    if (C.err) h += `<p class="err" role="alert">${e(C.err)}</p>`;
    h += '</div>';
    if (C.lines.length) {
      const low = C.lines.filter(l => l.conf < LOW).length;
      h += `<div class="panel"><h2>Text found</h2><p class="sub">${C.lines.length} lines${low ? `; <span style="background:#fef9c3">${low} highlighted</span> may be misread, so please check them` : ''}. You can correct any line, then press Translate again.</p>
      ${C.lines.map((l, i) => `<textarea class="camline${l.conf < LOW ? ' low' : ''}${/[㐀-鿿]/.test(l.text) ? ' hz' : ''}" id="camL${i}" data-cam="${i}" rows="1" aria-label="Line ${i + 1}${l.conf < LOW ? ', may be misread' : ''}">${e(l.text)}</textarea>`).join('')}</div>`;
    }
    if (C.sents.length) {
      const done = C.sents.filter(s => s.state === 'done');
      h += `<div class="panel" id="camOut"><h2>Translation</h2><div class="row left" style="margin-top:0" role="group" aria-label="Direction">${hindi() ? '' : modeBtns(busy)}${done.length ? '<button class="btn" data-a="cam-copy">Copy</button>' : ''}</div>`;
      C.sents.forEach((s, i) => h += `<div class="camsent"><div class="${s.dir.startsWith('zh') ? 'hz' : ''}" lang="${LT[s.dir.slice(0, 2)]}">${e(s.src)}</div><div class="lout${s.dir.endsWith('zh') ? ' hz' : ''}" lang="${LT[s.dir.slice(-2)]}">${s.state === 'done' ? e(s.out) : s.state === 'failed' ? `<span class="err">${e(s.error || 'Translation failed')}</span>` : s.state === 'stopped' ? '<span class="sub">Stopped. Press Translate again to finish.</span>' : '<span class="sub">Translating…</span>'}</div>${s.state === 'done' && s.out && H.vr ? H.vr('C' + i, s.dir, s.out) : ''}${s.state === 'done' ? `<div class="dmeta">${TAG[s.dir] || s.dir}${s.only ? ' · Chinese parts only' : ''} · ${(s.ms / 1000).toFixed(1)} s</div>` : ''}</div>`);
      h += '</div>';
    }
    return h;
  }

  // Puts the live video or the photo back on screen after the page redraws, and wires up the crop corners.
  function mount() {
    if (H.ready().ok) setTimeout(warm, 0);
    const stage = document.getElementById('camStage'); if (!stage) return;
    const node = C.stage === 'live' ? C.video : (C.crop ? C.orig : C.cv);
    if (node) { stage.insertBefore(node, stage.firstChild); if (C.stage === 'live' && node.paused) node.play().catch(() => {}); }
    const svg = document.getElementById('camSvg');
    if (svg && C.crop) {
      const at = (ev) => { const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
        return [Math.min(Math.max((ev.clientX - r.left) / r.width * vb.width, 0), vb.width), Math.min(Math.max((ev.clientY - r.top) / r.height * vb.height, 0), vb.height)]; };
      svg.addEventListener('pointerdown', (ev) => { const c = ev.target.closest('circle'); if (!c) return; C.drag = +c.dataset.c; svg.setPointerCapture(ev.pointerId); ev.preventDefault(); });
      svg.addEventListener('pointermove', (ev) => { if (C.drag < 0) return; C.crop[C.drag] = at(ev);
        const c = svg.querySelector(`circle[data-c="${C.drag}"]`); c.setAttribute('cx', C.crop[C.drag][0]); c.setAttribute('cy', C.crop[C.drag][1]);
        svg.querySelector('polygon').setAttribute('points', C.crop.map(p => p.join(',')).join(' ')); });
      const up = () => { C.drag = -1; }; svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
    }
  }

  function act(a, el) {
    if (a === 'cam-open') open();
    else if (a === 'cam-stop') stop();
    else if (a === 'cam-flip') { C.facing = C.facing === 'environment' ? 'user' : 'environment'; open(); }
    else if (a === 'cam-shot') capture();
    else if (a === 'cam-pick') { C.err = ''; picker().click(); }
    else if (a === 'cam-retake') { cancelWork(); open(); }
    else if (a === 'cam-cancel') { cancelWork(); H.render(); }
    else if (a === 'cam-rot') rotate();
    else if (a === 'cam-crop') cropStart();
    else if (a === 'cam-cropok') cropApply();
    else if (a === 'cam-cropno') { C.crop = null; H.render(); }
    else if (a === 'cam-enh') toggleEnhance();
    else if (a === 'cam-clear') clear();
    else if (a === 'cam-go') go();
    else if (a === 'cam-copy') copy();
    else if (a === 'cam-mode') {
      C.mode = el.dataset.m;
      // A page read as Chinese must be read again as Hindi (and back): the two readers see different letters.
      if (C.lines.length && C.readLang && C.readLang !== (C.mode === 'hi-zh' ? 'hi' : 'zh')) { C.lines = []; C.sents = []; return go(); }
      if (C.lines.length) translate(); else H.render();
    }
    else if (a === 'cam-line') { const t = document.getElementById('camL' + el.dataset.i); if (t) { t.focus(); t.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }
  }
  function input(el) { const i = +el.dataset.cam; if (C.lines[i]) C.lines[i].text = el.value; }

  root.Camera = { init, html, mount, act, input, file, stop, clear, state: C, _test: { sentences, split, pieces, maxTokens, homography, QUIET } };
})(typeof self !== 'undefined' ? self : this);
