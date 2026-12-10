/* Fānyì 73: Practice Writing (汉字练习) pad, shown under the flashcard buttons in Cards → All cards.
   Plain canvas + Pointer Events, no libraries, so it works offline.
   - Strokes are kept as points relative to the pad's size, so a resize or phone rotation redraws them to fit.
   - Undo/Redo keep snapshots of the stroke list (pen strokes, erasing and Clear can all be undone).
   - The app calls reset() when a new card is shown, which empties the pad and its history. */
(function (root) {
  'use strict';
  const SIZES = [0.016, 0.03, 0.05, 0.075];          // pen width, as a share of the pad's height
  const SIZE_NAMES = ['Thin', 'Medium', 'Thick', 'Extra thick'];
  const INK = '#14213d';
  // 米字格 guide tile: one square per character, as a background so it is never drawn over or erased.
  const GRID = 'url("data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">' +
    '<g fill="none" stroke="#e7b9b4" stroke-width="0.6" stroke-dasharray="3 3">' +
    '<line x1="50" y1="0" x2="50" y2="100"/><line x1="0" y1="50" x2="100" y2="50"/>' +
    '<line x1="0" y1="0" x2="100" y2="100"/><line x1="100" y1="0" x2="0" y2="100"/></g>' +
    '<rect x="0.5" y="0.5" width="99" height="99" fill="none" stroke="#e2c6c2" stroke-width="1"/></svg>') + '")';

  function create() {
    const el = document.createElement('section');
    el.className = 'wpad';
    el.setAttribute('aria-label', 'Practice Writing');
    el.innerHTML =
      '<h3 class="wphead">Practice Writing <span class="hz" lang="zh-CN">(汉字练习)</span></h3>' +
      '<div class="wptools" role="toolbar" aria-label="Writing tools">' +
      '<button type="button" class="btn wpb" data-w="pen" aria-pressed="true"><i>✎</i>Pen</button>' +
      '<button type="button" class="btn wpb" data-w="eraser" aria-pressed="false"><i>⌫</i>Eraser</button>' +
      '<button type="button" class="btn wpb" data-w="size" aria-label="Pen size: Medium"><i><span class="wpdot"></span></i>Size</button>' +
      '<button type="button" class="btn wpb" data-w="undo" aria-label="Undo"><i>↶</i>Undo</button>' +
      '<button type="button" class="btn wpb" data-w="redo" aria-label="Redo"><i>↷</i>Redo</button>' +
      '<button type="button" class="btn wpb" data-w="clear"><i>✕</i>Clear</button>' +
      '</div>' +
      '<div class="wpwrap"><canvas class="wpcanvas" aria-label="Writing area. Write the characters with your finger, a stylus or the mouse."></canvas></div>';
    const canvas = el.querySelector('canvas'), wrap = el.querySelector('.wpwrap');
    const ctx = canvas.getContext('2d');
    wrap.style.backgroundImage = GRID;

    let strokes = [];            // [{w, pts:[[x,y],...]}], x and y from 0 to 1
    let undo = [], redo = [];    // snapshots of the strokes list
    let tool = 'pen', size = 1;
    let W = 0, H = 0, dpr = 1;
    let active = null;           // { id, stroke } while the pen is down
    let erasing = null;          // { id, before } while the eraser is down

    // ---------- drawing ----------
    function fit() {
      const r = wrap.getBoundingClientRect();
      const w = Math.round(r.width), h = Math.round(r.height), d = root.devicePixelRatio || 1;
      if (!w || !h) return false;
      if (w === W && h === H && d === dpr) return false;
      W = w; H = h; dpr = d;
      canvas.width = Math.round(w * d); canvas.height = Math.round(h * d);
      canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
      wrap.style.backgroundSize = h + 'px ' + h + 'px';
      redraw();
      return true;
    }
    function px(p) { return [p[0] * W, p[1] * H]; }
    function drawStroke(s) {
      const pts = s.pts; if (!pts.length) return;
      ctx.lineWidth = s.w * H; ctx.strokeStyle = INK; ctx.fillStyle = INK;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (pts.length === 1) {
        const [x, y] = px(pts[0]);
        ctx.beginPath(); ctx.arc(x, y, s.w * H / 2, 0, Math.PI * 2); ctx.fill(); return;
      }
      // Smooth line: quadratic curves through the midpoints of the recorded points
      ctx.beginPath();
      let [x0, y0] = px(pts[0]); ctx.moveTo(x0, y0);
      for (let i = 1; i < pts.length - 1; i++) {
        const [x1, y1] = px(pts[i]), [x2, y2] = px(pts[i + 1]);
        ctx.quadraticCurveTo(x1, y1, (x1 + x2) / 2, (y1 + y2) / 2);
      }
      const [xl, yl] = px(pts[pts.length - 1]); ctx.lineTo(xl, yl);
      ctx.stroke();
    }
    // Draw only the newest piece of the stroke being written, so long strokes stay fast
    function drawTail(s) {
      const p = s.pts, n = p.length;
      if (n < 3) { redraw(); return; }
      const [a0, b0] = px(p[n - 3]), [a1, b1] = px(p[n - 2]), [a2, b2] = px(p[n - 1]);
      ctx.lineWidth = s.w * H; ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo((a0 + a1) / 2, (b0 + b1) / 2);
      ctx.quadraticCurveTo(a1, b1, (a1 + a2) / 2, (b1 + b2) / 2);
      ctx.stroke();
    }
    function redraw() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      for (const s of strokes) drawStroke(s);
      if (active) drawStroke(active.stroke);
      buttons();
    }

    // ---------- history ----------
    function commit(before) { undo.push(before); if (undo.length > 200) undo.shift(); redo = []; }
    function doUndo() { if (!undo.length) return; redo.push(strokes); strokes = undo.pop(); redraw(); }
    function doRedo() { if (!redo.length) return; undo.push(strokes); strokes = redo.pop(); redraw(); }
    function doClear() { if (!strokes.length) return; commit(strokes); strokes = []; redraw(); }
    function reset() { strokes = []; undo = []; redo = []; active = null; erasing = null; redraw(); }

    // ---------- eraser: removes whole strokes it touches ----------
    function hits(s, x, y, r) {
      const rr = r + s.w * H / 2;
      const p = s.pts;
      for (let i = 0; i < p.length; i++) {
        const [ax, ay] = px(p[i]);
        if (i === 0) { if (Math.hypot(ax - x, ay - y) <= rr) return true; continue; }
        const [bx, by] = px(p[i - 1]);
        const dx = ax - bx, dy = ay - by, L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((x - bx) * dx + (y - by) * dy) / L)) : 0;
        if (Math.hypot(bx + t * dx - x, by + t * dy - y) <= rr) return true;
      }
      return false;
    }
    function eraseAt(x, y) {
      const r = Math.max(8, H * 0.03);
      const keep = strokes.filter(s => !hits(s, x, y, r));
      if (keep.length !== strokes.length) { strokes = keep; redraw(); }
    }

    // ---------- pointer input (finger, stylus, mouse) ----------
    function pos(e) {
      const r = canvas.getBoundingClientRect();
      return [Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1))), Math.min(1, Math.max(0, (e.clientY - r.top) / (r.height || 1)))];
    }
    canvas.addEventListener('pointerdown', e => {
      if (active || erasing) return;                       // one pen at a time: a resting palm or second finger is ignored
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      fit();
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      // A stylus's eraser end (button 5) erases
      if (tool === 'eraser' || e.button === 5) {
        erasing = { id: e.pointerId, before: strokes };
        const [x, y] = pos(e); eraseAt(x * W, y * H);
        return;
      }
      active = { id: e.pointerId, stroke: { w: SIZES[size], pts: [pos(e)] } };
      redraw();
    });
    canvas.addEventListener('pointermove', e => {
      if (erasing && e.pointerId === erasing.id) {
        e.preventDefault();
        for (const ev of (e.getCoalescedEvents ? e.getCoalescedEvents() : [])) { const [x, y] = pos(ev); eraseAt(x * W, y * H); }
        const [x, y] = pos(e); eraseAt(x * W, y * H);
        return;
      }
      if (!active || e.pointerId !== active.id) return;
      e.preventDefault();
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      const list = evs.length ? evs : [e];
      const pts = active.stroke.pts;
      for (const ev of list) {
        const p = pos(ev), q = pts[pts.length - 1];
        if (Math.hypot((p[0] - q[0]) * W, (p[1] - q[1]) * H) < 0.75) continue; // skip tiny jitters
        pts.push(p); drawTail(active.stroke);
      }
    });
    function end(e) {
      if (erasing && e.pointerId === erasing.id) {
        if (strokes !== erasing.before && strokes.length !== erasing.before.length) commit(erasing.before);
        erasing = null; buttons(); return;
      }
      if (!active || e.pointerId !== active.id) return;
      const s = active.stroke; active = null;
      if (e.type !== 'pointercancel' || s.pts.length > 1) { commit(strokes); strokes = strokes.concat([s]); }
      redraw();
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', end);
    // Older iOS Safari can still scroll or zoom on touch: stop it only inside the pad
    canvas.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
    canvas.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());

    // ---------- toolbar ----------
    const btn = n => el.querySelector('[data-w="' + n + '"]');
    function buttons() {
      btn('pen').setAttribute('aria-pressed', String(tool === 'pen'));
      btn('eraser').setAttribute('aria-pressed', String(tool === 'eraser'));
      btn('undo').disabled = !undo.length;
      btn('redo').disabled = !redo.length;
      btn('clear').disabled = !strokes.length;
      const sb = btn('size'); sb.setAttribute('aria-label', 'Pen size: ' + SIZE_NAMES[size]);
      const dot = sb.querySelector('.wpdot'), d = 4 + size * 4; dot.style.width = dot.style.height = d + 'px';
      canvas.classList.toggle('erase', tool === 'eraser');
    }
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-w]'); if (!b) return;
      e.stopPropagation();
      const w = b.dataset.w;
      if (w === 'pen' || w === 'eraser') tool = w;
      else if (w === 'size') { size = (size + 1) % SIZES.length; tool = 'pen'; }
      else if (w === 'undo') doUndo();
      else if (w === 'redo') doRedo();
      else if (w === 'clear') doClear();
      buttons();
    });

    // Keep the writing when the screen is resized or the phone is rotated
    if (root.ResizeObserver) new ResizeObserver(() => fit()).observe(wrap);
    root.addEventListener('resize', () => fit());
    buttons();

    return {
      el, reset, fit, undo: doUndo, redo: doRedo, clear: doClear,
      get strokes() { return strokes.length; },
      get tool() { return tool; },
      get size() { return size; },
      get history() { return { undo: undo.length, redo: redo.length }; }
    };
  }

  root.WritePad = { create };
})(typeof window !== 'undefined' ? window : globalThis);
