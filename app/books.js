/* Fānyì 73: Library. Your own book PDFs, kept on this device (IndexedDB 'fanyi-73-books'), read offline in the app.
   Books are never uploaded anywhere: the app's code is public, so textbooks are not bundled with it.
   Storage is per device (shared by accounts on it). Nothing here touches decks, cards or progress. */
(function (root) {
  'use strict';
  let dbp = null;
  function db() {
    return dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('fanyi-73-books', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('books', { keyPath: 'id' }); r.result.createObjectStore('files'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('blocked'));
    }));
  }
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = (stores, mode, fn) => db().then(d => new Promise((res, rej) => {
    const t = d.transaction(stores, mode); let out;
    Promise.resolve(fn(t)).then(v => { out = v; });
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted'));
  }));

  const nameOf = f => String(f.name || 'Book').replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim() || 'Book';
  async function list() {
    const d = await db();
    const all = await req(d.transaction('books').objectStore('books').getAll());
    return all.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }
  /** Adds PDF files. Returns { added: [...], skipped: [names] }. */
  async function add(files) {
    const added = [], skipped = [];
    const have = await list();
    for (const f of files) {
      const isPdf = /\.pdf$/i.test(f.name || '') || f.type === 'application/pdf';
      if (!isPdf) { skipped.push(f.name || 'file'); continue; }
      // The same file added twice is kept once.
      if (have.some(b => b.fileName === f.name && b.size === f.size)) { skipped.push(f.name); continue; }
      const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const meta = { id, name: nameOf(f), fileName: f.name || '', size: f.size, added: Date.now(), page: 1, pages: 0 };
      const blob = f.slice(0, f.size, 'application/pdf');
      await tx(['books', 'files'], 'readwrite', t => { t.objectStore('files').put(blob, id); t.objectStore('books').put(meta); });
      added.push(meta); have.push(meta);
    }
    if (added.length && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    return { added, skipped };
  }
  async function get(id) { const d = await db(); return req(d.transaction('books').objectStore('books').get(id)); }
  async function file(id) { const d = await db(); return req(d.transaction('files').objectStore('files').get(id)); }
  async function update(id, o) {
    return tx(['books'], 'readwrite', async t => {
      const s = t.objectStore('books'), m = await req(s.get(id));
      if (m) s.put(Object.assign(m, o));
    });
  }
  async function remove(id) { return tx(['books', 'files'], 'readwrite', t => { t.objectStore('books').delete(id); t.objectStore('files').delete(id); }); }
  async function storage() { try { return navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; } catch (e) { return null; } }

  /* ---------- Text of a page ---------- */
  /** Turns a page's text pieces into lines in reading order (top to bottom, left to right). */
  function linesOf(tc) {
    const items = tc.items.filter(it => it.str && it.str.trim()).sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
    const rows = []; let cur = null;
    for (const it of items) {
      const h = Math.abs(it.transform[3]) || 10;
      if (!cur || Math.abs(cur.y - it.transform[5]) > h * 0.5) { cur = { y: it.transform[5], items: [] }; rows.push(cur); }
      cur.items.push(it);
    }
    return rows.map(r => {
      r.items.sort((a, b) => a.transform[4] - b.transform[4]);
      let line = '', end = null;
      for (const it of r.items) {
        const x = it.transform[4], gap = end === null ? 0 : x - end, h = Math.abs(it.transform[3]) || 10;
        // A space only between Latin words, or where there is a clear gap; Chinese runs on without spaces.
        if (end !== null && (gap > h * 0.8 || (gap > h * 0.15 && /[A-Za-z0-9.,;:!?)]$/.test(line) && /^[A-Za-z0-9(]/.test(it.str)))) line += ' ';
        line += it.str; end = x + (it.width || 0);
      }
      return line.replace(/\s+/g, ' ').trim();
    }).filter(Boolean);
  }

  /* ---------- Reader: pages drawn as you scroll, with zoom and go-to-page ---------- */
  // opts: { el (scroll container), pdfjs (the pdf.js module), pdfOpts (its settings), blob, page, zoom, onPage(n, total) }
  async function open(opts) {
    const url = URL.createObjectURL(opts.blob);
    const doc = await opts.pdfjs.getDocument({ isEvalSupported: false, ...(opts.pdfOpts || {}), url, disableAutoFetch: true }).promise;
    const el = opts.el, total = doc.numPages;
    let zoom = opts.zoom || 1, cur = Math.min(Math.max(1, opts.page || 1), total), closed = false, obs = null, tick = 0, trail = 0, pos = 0, want = 0;
    const first = await doc.getPage(1);
    const base = first.getViewport({ scale: 1 });
    const slots = [];
    const drawn = new Map(); // page -> render task / canvas

    function width() { return Math.max(200, el.clientWidth - 16) * zoom; }
    function layout() {
      const w = width();
      el.innerHTML = '';
      slots.length = 0;
      for (let p = 1; p <= total; p++) {
        const d = document.createElement('div');
        d.className = 'bkpage'; d.dataset.p = p;
        d.style.width = w + 'px'; d.style.height = Math.round(w * base.height / base.width) + 'px';
        d.setAttribute('aria-label', 'Page ' + p);
        el.appendChild(d); slots.push(d);
      }
      drawn.forEach(t => { try { t.cancel && t.cancel(); } catch (e) {} });
      drawn.clear();
      if (obs) obs.disconnect();
      obs = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) draw(+e.target.dataset.p); }, { root: el, rootMargin: '800px 0px' });
      slots.forEach(s => obs.observe(s));
    }
    async function draw(p) {
      if (closed || drawn.has(p)) return;
      drawn.set(p, {});
      try {
        const page = await doc.getPage(p);
        const slot = slots[p - 1]; if (!slot || closed) return;
        const w = parseFloat(slot.style.width), vp1 = page.getViewport({ scale: 1 });
        const scale = w / vp1.width, dpr = Math.min(2, root.devicePixelRatio || 1);
        const vp = page.getViewport({ scale: scale * dpr });
        slot.style.height = Math.round(vp1.height * scale) + 'px';
        const c = document.createElement('canvas');
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        c.style.width = '100%'; c.style.height = '100%';
        const task = page.render({ canvas: c, viewport: vp });
        drawn.set(p, task);
        await task.promise;
        if (closed || !slot.isConnected) return;
        slot.innerHTML = ''; slot.appendChild(c); slot.classList.add('done');
        // An invisible copy of the page's text over the picture, so text can be selected and copied by
        // pressing and holding on it, as in other PDF readers. Scanned pages have no text, so nothing is added.
        try {
          const tc = await page.getTextContent();
          if (closed || !slot.isConnected || !tc.items.some(it => it.str && it.str.trim())) return;
          const tl = document.createElement('div');
          tl.className = 'textLayer'; tl.style.setProperty('--total-scale-factor', String(scale));
          slot.appendChild(tl);
          await new opts.pdfjs.TextLayer({ textContentSource: tc, container: tl, viewport: page.getViewport({ scale }) }).render();
        } catch (e) {}
      } catch (e) { drawn.delete(p); }
    }
    // Which page is at the top of the view
    // Throttled, with a trailing check so the last scroll position is never missed.
    function onScroll() {
      if (el.isConnected) pos = el.scrollTop;
      clearTimeout(trail);
      const now = Date.now(); if (now - tick < 120) { trail = setTimeout(onScroll, 130); return; } tick = now;
      const top = el.scrollTop + 40;
      let p = 1;
      for (const s of slots) { if (s.offsetTop <= top) p = +s.dataset.p; else break; }
      // Scrolled to the very end: the last page can't reach the top, so count it as the page being read
      if (el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2) p = Math.max(p, Math.min(want || p, total));
      else want = 0;
      if (p !== cur) { cur = p; opts.onPage && opts.onPage(cur, total); }
    }
    function go(p) {
      p = Math.min(Math.max(1, p | 0), total);
      const s = slots[p - 1]; if (!s) return;
      el.scrollTop = s.offsetTop - 4; pos = el.scrollTop; want = p;
      cur = p; opts.onPage && opts.onPage(cur, total);
    }
    function setZoom(z) {
      const keep = cur;
      zoom = Math.min(4, Math.max(0.5, z));
      layout(); go(keep);
      return zoom;
    }
    /** The page's text as lines. Empty for a scanned page (a picture with no text inside). */
    async function text(p) { return linesOf(await (await doc.getPage(p)).getTextContent()).join('\n'); }
    /** The page drawn as a picture about 1800 pixels wide, for the camera reader (scanned pages). */
    async function image(p, w = 1800) {
      const page = await doc.getPage(p), vp1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(4, w / vp1.width) });
      const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      await page.render({ canvas: c, canvasContext: g, viewport: vp }).promise;
      return g.getImageData(0, 0, c.width, c.height);
    }
    el.addEventListener('scroll', onScroll, { passive: true });
    layout(); go(cur);
    return { text, image,
      total, go, setZoom, get zoom() { return zoom; }, get page() { return cur; }, get pos() { return pos; },
      close() { closed = true; clearTimeout(trail); el.removeEventListener('scroll', onScroll); if (obs) obs.disconnect(); try { doc.destroy(); } catch (e) {} URL.revokeObjectURL(url); },
    };
  }

  root.Books = { list, add, get, file, update, remove, storage, open, linesOf };
})(typeof window !== 'undefined' ? window : globalThis);
