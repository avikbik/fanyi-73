/* Fānyì 73: stroke order on the Practice Writing pad (Cards → All cards).
   Adds Free | Watch | Trace | Write above the pad:
   - Free:  the plain drawing pad (writepad.js), unchanged.
   - Watch: the character is drawn stroke by stroke in a 田字格 grid, with each stroke's number. Replay, Slow.
   - Trace: the character is shown faintly; draw each stroke over it. A wrong stroke is not kept; after 3 misses the
            next stroke is shown as a hint.
   - Write: blank grid; write from memory, each stroke checked for order and direction. At the end the strokes you
            missed are shown in red.
   Stroke data is the "Stroke pack" (models/strokes/strokes.json.gz, downloaded once in Settings → Voice packs and kept
   in IndexedDB). Drawing and checking use Hanzi Writer (vendor/hanzi-writer.min.js, MIT). Results never change the
   card's progress. */
(function (root) {
  'use strict';
  const HAN = /\p{Script=Han}/u;
  const MODES = [['free', 'Free'], ['watch', 'Watch'], ['trace', 'Trace'], ['write', 'Write']];
  const INK = '#14213d', MISS = '#c0392b', FAINT = '#e6ddd2', NUM = '#b5523b';
  // 田字格: a square with a dashed cross
  const GRID = 'url("data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">' +
    '<g fill="none" stroke="#e7b9b4" stroke-width="0.6" stroke-dasharray="3 3"><line x1="50" y1="0" x2="50" y2="100"/>' +
    '<line x1="0" y1="50" x2="100" y2="50"/></g></svg>') + '")';
  const PAD = 0.06; // space around the character, as a share of the box

  let data = null, dataP = null;
  /** Reads the Stroke pack from the device (once per session). Resolves to null when it isn't downloaded. */
  function loadData() {
    if (data) return Promise.resolve(data);
    return dataP || (dataP = (async () => {
      const blob = root.VoiceStore && await root.VoiceStore.getFile('strokes/strokes.json.gz');
      if (!blob) { dataP = null; return null; }
      const text = await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
      data = JSON.parse(text);
      return data;
    })().catch(e => { dataP = null; throw e; }));
  }
  function forget() { data = null; dataP = null; }

  const charsOf = (text) => [...new Set([...String(text || '')].filter(ch => HAN.test(ch)))].slice(0, 24);
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /** A still picture of a character from its stroke data: missed strokes in red. Same 1024 box as Hanzi Writer. */
  function charSVG(d, missed) {
    const m = missed || new Set();
    return '<svg class="wpstill" viewBox="0 0 1024 1024" aria-hidden="true"><g transform="translate(0,900) scale(1,-1)">' +
      d.strokes.map((p, i) => `<path d="${p}" fill="${m.has(i) ? MISS : INK}"/>`).join('') + '</g></svg>';
  }

  /** Adds the stroke order modes to a WritePad. hooks:
      mode(), setMode(m)   remembered choice ('free' | 'watch' | 'trace' | 'write')
      lib()                Promise that loads Hanzi Writer
      pack()               {state:'ok'} | {state:'need', size} | {state:'busy', text} | {state:'off', text}
      getPack()            downloads the Stroke pack (Promise)
      hidden()             true while the card's front must not give the characters away (English / Listening). */
  function attach(pad, hooks) {
    const el = pad.el;
    const bar = document.createElement('div');
    bar.className = 'seg wpmodes'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Writing practice');
    bar.innerHTML = MODES.map(([k, t]) => `<button type="button" data-sm="${k}" aria-pressed="false">${t}</button>`).join('');
    const stage = document.createElement('div');
    stage.className = 'wpstage'; stage.hidden = true;
    stage.innerHTML = '<div class="wppick" role="group" aria-label="Character"></div>' +
      '<div class="wpbox" style="background-image:' + GRID.replace(/"/g, "'") + '"><div class="wphw"></div><svg class="wpnums" viewBox="0 0 1024 1024" aria-hidden="true"></svg><div class="wpres"></div></div>' +
      '<p class="wpsay" role="status"></p><div class="wpbtns"></div>';
    el.querySelector('.wphead').after(bar);
    el.appendChild(stage);
    const $ = (s) => stage.querySelector(s);
    const box = $('.wpbox'), hw = $('.wphw'), nums = $('.wpnums'), res = $('.wpres'), say = $('.wpsay'), btns = $('.wpbtns'), pick = $('.wppick');

    let chars = [], idx = 0, writer = null, wch = '', wsize = 0, run = 0, slow = false, lastPick = '', polling = null;
    let peeked = false; // "Show it anyway" on an English/Listening card's front
    const hidden = () => !peeked && hooks.hidden();

    const mode = () => hooks.mode() || 'free';
    function msg(t) { say.textContent = t || ''; }
    function setButtons(list) {
      btns.innerHTML = list.map(([a, t, primary]) => `<button type="button" class="btn${primary ? ' primary' : ''}" data-sa="${a}">${t}</button>`).join('');
    }
    function clearBox() { nums.innerHTML = ''; res.innerHTML = ''; res.hidden = true; hw.hidden = false; }
    function drawPick() {
      const hide = hidden();
      const key = chars.join('') + '|' + idx + '|' + hide;
      if (key === lastPick) return; lastPick = key;
      pick.hidden = chars.length < 2;
      pick.innerHTML = chars.map((c, i) => `<button type="button" class="${hide ? '' : 'hz'}" lang="zh-CN" data-sc="${i}" aria-pressed="${i === idx}" aria-label="Character ${i + 1} of ${chars.length}">${hide ? i + 1 : esc(c)}</button>`).join('');
    }
    function boxSize() {
      const w = stage.getBoundingClientRect().width || 300;
      return Math.max(160, Math.min(320, Math.floor(w - 4)));
    }

    // ---------- show the chosen mode ----------
    async function show() {
      const m = mode();
      bar.querySelectorAll('[data-sm]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sm === m)));
      const free = m === 'free';
      el.querySelector('.wptools').hidden = free ? false : true;
      el.querySelector('.wpwrap').hidden = !free;
      stage.hidden = free;
      if (free) { run++; clearBox(); stopPoll(); pad.fit(); return; }
      drawPick();
      const me = ++run; clearBox();
      const size = boxSize(); box.style.width = box.style.height = size + 'px';
      if (!chars.length) { hw.innerHTML = ''; setButtons([]); return msg('This card has no Chinese characters to write.'); }
      if (hidden() && m !== 'write') {
        hw.innerHTML = ''; setButtons([['write', 'Write from memory', true], ['peek', 'Show it anyway']]);
        return msg('Watch and Trace show the answer. Flip the card first, or test yourself with Write.');
      }
      const st = hooks.pack();
      if (st.state !== 'ok') {
        hw.innerHTML = ''; setButtons(st.state === 'need' ? [['get', `Download the Stroke pack (${st.size})`, true]] : []);
        if (st.state === 'busy') startPoll();
        return msg(st.state === 'need' ? 'Stroke order needs the Stroke pack, downloaded once (it then works with no internet). You can also get it in Settings → Voice packs.' : st.text);
      }
      stopPoll();
      msg('Loading…'); setButtons([]);
      let d;
      try { await hooks.lib(); d = await loadData(); } catch (e) { if (me === run) msg('Stroke order couldn’t load. Close and reopen the app, then try again.'); return; }
      if (me !== run) return;
      if (!d) { forget(); return msg('The Stroke pack isn’t on this device yet. Download it in Settings → Voice packs.'); }
      const ch = chars[idx], cd = d[ch];
      if (!cd) { hw.innerHTML = ''; return msg(`There’s no stroke order for ${ch} in the Stroke pack.`); }
      make(ch, cd, size, m);
      if (m === 'watch') watch(me, cd);
      else quiz(me, cd, m);
    }

    function make(ch, cd, size, m) {
      if (writer && wch === ch && wsize === size) { writer.cancelQuiz(); return; }
      hw.innerHTML = '';
      wch = ch; wsize = size;
      writer = root.HanziWriter.create(hw, ch, {
        width: size, height: size, padding: Math.round(size * PAD), renderer: 'svg',
        showCharacter: false, showOutline: m !== 'write',
        strokeColor: INK, outlineColor: FAINT, drawingColor: '#3a5a8c', highlightColor: '#8fb1e0',
        drawingWidth: Math.max(14, Math.round(size / 14)), strokeFadeDuration: 0,
        charDataLoader: (c, ok, err) => (data && data[c] ? ok(data[c]) : err('missing')),
      });
    }

    // ---------- Watch ----------
    function addNum(cd, i) {
      const [x, y] = cd.medians[i][0], ty = 900 - y;
      nums.insertAdjacentHTML('beforeend', `<g><circle cx="${x}" cy="${ty}" r="46" fill="#fff" stroke="${NUM}" stroke-width="8"/><text x="${x}" y="${ty + 22}" text-anchor="middle" font-size="64" font-weight="700" fill="${NUM}">${i + 1}</text></g>`);
    }
    async function watch(me, cd) {
      const n = cd.strokes.length;
      setButtons([['replay', 'Replay', true], ['slow', slow ? 'Normal speed' : 'Slow']]);
      writer.showOutline(); writer.hideCharacter({ duration: 0 });
      nums.innerHTML = '';
      await new Promise(r => setTimeout(r, 250));
      for (let i = 0; i < n; i++) {
        if (me !== run) return;
        msg(`Stroke ${i + 1} of ${n}`);
        addNum(cd, i);
        await new Promise(r => writer.animateStroke(i, { onComplete: r }));
        await new Promise(r => setTimeout(r, slow ? 700 : 250));
      }
      if (me === run) msg(`${wch}: ${n} stroke${n === 1 ? '' : 's'}. Tap Replay to watch again, or try Trace.`);
    }
    // ---------- Trace and Write ----------
    function quiz(me, cd, m) {
      const n = cd.strokes.length, missed = new Set();
      setButtons([['again', 'Start again']].concat(m === 'write' ? [['peek', 'Show the answer']] : []));
      if (m === 'write') writer.hideOutline(); else writer.showOutline();
      msg(m === 'write' ? `Write ${hidden() ? 'the character' : wch} from memory: ${n} stroke${n === 1 ? '' : 's'}. Each stroke is checked.` : `Trace ${wch} stroke by stroke: ${n} stroke${n === 1 ? '' : 's'}.`);
      writer.quiz({
        leniency: 1.1, showHintAfterMisses: 3, highlightOnComplete: true, acceptBackwardsStrokes: false,
        onMistake: (s) => {
          if (me !== run) return;
          missed.add(s.strokeNum);
          msg(`Not quite: stroke ${s.strokeNum + 1} of ${n}${s.isBackwards ? ' goes the other way' : ''}. Try again${s.mistakesOnStroke >= 3 ? '; follow the hint' : ''}.`);
        },
        onCorrectStroke: (s) => { if (me === run && s.strokesRemaining) msg(`Stroke ${s.strokeNum + 1} of ${n} ✓`); },
        onComplete: (s) => {
          if (me !== run) return;
          const k = s.totalMistakes, done = m === 'write' ? 'Written' : 'Traced';
          msg(k ? `${done} with ${k} mistake${k === 1 ? '' : 's'}. ${m === 'write' ? `The stroke${missed.size === 1 ? '' : 's'} you missed ${missed.size === 1 ? 'is' : 'are'} in red.` : ''}` : `${done} with no mistakes. Well done!`);
          if (m === 'write' && missed.size) setTimeout(() => { if (me !== run) return; res.innerHTML = charSVG(cd, missed); res.hidden = false; hw.hidden = true; }, 700);
          setButtons([['again', 'Again', true]].concat(chars.length > 1 && idx < chars.length - 1 ? [['nextc', 'Next character']] : []));
        },
      });
    }

    // ---------- Stroke pack download progress ----------
    function startPoll() {
      if (polling) return;
      polling = setInterval(() => {
        const st = hooks.pack();
        if (st.state === 'busy') msg(st.text);
        else { stopPoll(); show(); }
      }, 400);
    }
    function stopPoll() { if (polling) { clearInterval(polling); polling = null; } }

    // ---------- buttons ----------
    bar.addEventListener('click', e => {
      const b = e.target.closest('[data-sm]'); if (!b) return;
      e.stopPropagation();
      hooks.setMode(b.dataset.sm); show();
    });
    stage.addEventListener('click', e => {
      const c = e.target.closest('[data-sc]'), a = e.target.closest('[data-sa]');
      if (!c && !a) return;
      e.stopPropagation();
      if (c) { idx = +c.dataset.sc; lastPick = ''; return show(); }
      const k = a.dataset.sa;
      if (k === 'replay' || k === 'again') return show();
      if (k === 'slow') { slow = !slow; return show(); }
      if (k === 'write') { hooks.setMode('write'); return show(); }
      if (k === 'nextc') { idx = Math.min(chars.length - 1, idx + 1); lastPick = ''; return show(); }
      if (k === 'peek') {
        if (hidden() && mode() !== 'write') { peeked = true; lastPick = ''; return show(); }
        run++; if (writer) { writer.cancelQuiz(); writer.showCharacter(); }
        setButtons([['again', 'Start again', true]]); return msg(`This is ${wch}. Tap Start again to write it yourself.`);
      }
      if (k === 'get') {
        setButtons([]); msg('Starting the download…');
        Promise.resolve(hooks.getPack()).finally(() => { forget(); show(); });
        setTimeout(startPoll, 300);
      }
    });

    // Rotate / resize: rebuild the box at its new size when it changes a lot
    if (root.ResizeObserver) new ResizeObserver(() => {
      if (stage.hidden || !writer) return;
      const s = boxSize(); if (Math.abs(s - wsize) > 12) show();
    }).observe(el);

    bar.querySelectorAll('[data-sm]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sm === mode())));
    el.querySelector('.wptools').hidden = mode() !== 'free';
    el.querySelector('.wpwrap').hidden = mode() !== 'free';

    return {
      /** A new card: its characters, starting again at the first one. */
      setText(text) { chars = charsOf(text); idx = 0; peeked = false; lastPick = ''; show(); },
      /** The same card redrawn (for example flipped): refresh what depends on it. */
      update() {
        if (stage.hidden) return;
        const was = lastPick; drawPick();
        // Flipping an English/Listening card un-hides the characters: show Watch/Trace if they were waiting for it.
        if (was !== lastPick && mode() !== 'write') show();
      },
      show,
      get mode() { return mode(); },
      get chars() { return chars.slice(); },
      get index() { return idx; },
    };
  }

  root.StrokePad = { attach, charsOf, loadData, forget, charSVG };
})(typeof window !== 'undefined' ? window : globalThis);
