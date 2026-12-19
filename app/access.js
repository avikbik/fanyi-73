// Invite-only website: a NEW device can only use Fānyì 73 after Bikash lets it in.
//
// - Devices that already used the app before this change keep working exactly as before. The very first time a page of
//   this version opens, a tiny script at the top of index.html notes whether this browser already had Fānyì 73 data
//   ("old") or not ("new"), and keeps that note ("fanyi-access") for good.
// - A "new" device sees the invitation screen: Install, then "Request access" (name + WhatsApp/phone or email), which
//   alerts Bikash (Settings → Owner → Requests, and his phone). He taps Approve and gets a 4-digit code that works once,
//   on that device only, for 24 hours, and stops after 5 wrong tries (hub/core.mjs checks it). Right code = "in".
// - An "in" device works offline like everyone else. When online it checks about every 6 hours whether Bikash removed it.
// - The PC/CD version (product codes, licence.js), automated test browsers and copies with no hub never use this.
(function (root) {
  'use strict';
  const KEY = 'fanyi-access', CHECK_MS = 6 * 36e5, POLL_MS = 20e3;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch (e) { return {}; } };
  const write = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) {} };
  const upd = p => { const o = Object.assign(read(), p); write(o); return o; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Is the invitation lock switched on for this copy? Only the website, with a hub, outside automated tests. */
  function on() {
    if (!root.FANYI_INVITE || !root.__PWA) return false;
    if (root.FANYI_EDITION && root.FANYI_EDITION.pc) return false;
    if (root.Licence && root.Licence.isPC && root.Licence.isPC()) return false;
    return !!(root.Hub && root.Hub.enabled());
  }
  /** "old" (used the app before), "new" (must ask), "in" (let in by Bikash) or "removed". */
  function state() { const s = read().s; return s === 'old' || s === 'in' || s === 'removed' ? s : 'new'; }
  const needed = () => on() && (state() === 'new' || state() === 'removed');

  // ---------- words (English / हिन्दी) ----------
  const W = {
    en: {
      sub: 'By invitation only', lang: 'हिन्दी',
      s1: '1. Install the app', inst: 'Install Fānyì 73', instd: '✓ Installed. Open Fānyì 73 from your home screen.', instHere: '✓ You are in the installed app.',
      ios: 'On iPhone or iPad: tap Share, then “Add to Home Screen”.', menu: 'To install: open your browser menu and choose “Install app” or “Add to Home screen”. You can also carry on here.',
      s2: '2. Ask Bikash for access', name: 'Your name', contact: 'WhatsApp number or email', ask: 'Request access', askAgain: 'Send the request again',
      sent: '✓ Request sent. Bikash will send you a 4-digit code.', sentAt: 'Request sent', approved: '✓ Bikash has approved you. Enter the code he sends you.',
      s3: '3. Enter your 4-digit code', unlock: 'Unlock', haveCode: 'Enter the 4 digits Bikash sent you.',
      need: 'Please type your name and your WhatsApp number or email.', four: 'Type all 4 digits.',
      wrong: n => `That code isn’t right. ${n} ${n === 1 ? 'try' : 'tries'} left.`, tries: 'Too many wrong tries. Ask Bikash for a new code.',
      expired: 'This code has expired (a code lasts 24 hours). Ask Bikash for a new one.', waiting: 'Bikash hasn’t approved your request yet. Please wait for his code.',
      refused: 'Bikash said no to this request.', removed: 'Your access to Fānyì 73 was removed. Ask Bikash if you think this is a mistake.',
      none: 'Ask for access first (step 2).', offline: 'Connect to the internet to ask for access or enter your code.', noanswer: 'Couldn’t reach Fānyì 73’s server. Try again in a minute.',
      done: '✓ Welcome! Fānyì 73 is unlocked on this device.', start: 'Start', after: 'After this the app works offline. If you clear your browser’s data or change phone, you will need a new code.',
      owner: 'I’m Bikash (the owner)', okey: 'Owner key', oopen: 'Open', obad: 'That key didn’t work.'
    },
    hi: {
      sub: 'केवल आमंत्रण से', lang: 'English',
      s1: '1. ऐप इंस्टॉल करें', inst: 'Fānyì 73 इंस्टॉल करें', instd: '✓ इंस्टॉल हो गया। होम स्क्रीन से Fānyì 73 खोलें।', instHere: '✓ आप इंस्टॉल किए गए ऐप में हैं।',
      ios: 'iPhone या iPad पर: Share दबाएँ, फिर “Add to Home Screen” चुनें।', menu: 'इंस्टॉल करने के लिए: ब्राउज़र का मेन्यू खोलें और “Install app” या “Add to Home screen” चुनें। आप यहीं भी आगे बढ़ सकते हैं।',
      s2: '2. बिकाश से अनुमति माँगें', name: 'आपका नाम', contact: 'व्हाट्सऐप नंबर या ईमेल', ask: 'अनुमति माँगें', askAgain: 'अनुरोध फिर से भेजें',
      sent: '✓ अनुरोध भेज दिया गया। बिकाश आपको 4 अंकों का कोड भेजेंगे।', sentAt: 'अनुरोध भेजा गया', approved: '✓ बिकाश ने आपको स्वीकार कर लिया है। उनका भेजा कोड डालें।',
      s3: '3. अपना 4 अंकों का कोड डालें', unlock: 'खोलें', haveCode: 'बिकाश के भेजे 4 अंक डालें।',
      need: 'कृपया अपना नाम और व्हाट्सऐप नंबर या ईमेल लिखें।', four: 'चारों अंक डालें।',
      wrong: n => `यह कोड सही नहीं है। ${n} कोशिश बाकी है।`, tries: 'बहुत सारी गलत कोशिशें। बिकाश से नया कोड माँगें।',
      expired: 'यह कोड पुराना हो गया है (कोड 24 घंटे चलता है)। बिकाश से नया कोड माँगें।', waiting: 'बिकाश ने अभी आपका अनुरोध स्वीकार नहीं किया है। कृपया उनके कोड का इंतज़ार करें।',
      refused: 'बिकाश ने यह अनुरोध अस्वीकार कर दिया है।', removed: 'Fānyì 73 पर आपकी अनुमति हटा दी गई है। अगर यह गलती लगे तो बिकाश से पूछें।',
      none: 'पहले अनुमति माँगें (चरण 2)।', offline: 'अनुमति माँगने या कोड डालने के लिए इंटरनेट चालू करें।', noanswer: 'Fānyì 73 के सर्वर से संपर्क नहीं हो सका। एक मिनट बाद फिर कोशिश करें।',
      done: '✓ स्वागत है! इस डिवाइस पर Fānyì 73 खुल गया है।', start: 'शुरू करें', after: 'इसके बाद ऐप बिना इंटरनेट के चलेगा। अगर आप ब्राउज़र का डेटा मिटाएँ या फ़ोन बदलें, तो नया कोड लगेगा।',
      owner: 'मैं बिकाश हूँ (मालिक)', okey: 'मालिक की कुंजी', oopen: 'खोलें', obad: 'यह कुंजी काम नहीं कर रही।'
    }
  };

  let box = null, hooks = {}, startFn = null, timer = 0;
  const st = { lang: 'en', msg: '', msgOk: false, busy: false, done: false, status: '', owner: false, digits: ['', '', '', ''] };
  const t = () => W[st.lang];

  function installHTML() {
    const T = t();
    let h = `<div class="panel"><h2 style="margin-top:0">${T.s1}</h2>`;
    if (hooks.standalone && hooks.standalone()) h += `<p class="sub" style="margin:0">${T.instHere}</p>`;
    else if (hooks.installed && hooks.installed()) h += `<p class="sub" style="margin:0">${T.instd}</p>`;
    else if (hooks.canInstall && hooks.canInstall()) h += `<div class="row left" style="margin:0"><button class="btn primary" id="acInstall">⬇ ${T.inst}</button></div>`;
    else h += `<p class="sub" style="margin:0">${hooks.ios && hooks.ios() ? T.ios : T.menu}</p>`;
    return h + '</div>';
  }
  function draw() {
    if (!box) return;
    const T = t(), a = read(), inp = 'width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--line,#d6dbe6);border-radius:12px;font:inherit;font-size:1.05rem;background:#fff;margin:0 0 8px';
    const focusId = document.activeElement && box.contains(document.activeElement) ? document.activeElement.id : '';
    let h = `<div style="max-width:520px;margin:0 auto"><div style="display:flex;justify-content:flex-end"><button class="btn" id="acLang" style="min-height:0;padding:6px 12px">${T.lang}</button></div>`;
    h += `<div style="text-align:center;margin:4px 0 14px"><div style="font-size:2rem;font-weight:700;color:#16876f">翻译 Fānyì 73</div><div class="sub" id="acSub" style="margin:2px 0 0">${T.sub}</div></div>`;
    if (st.done) {
      h += `<div class="panel ok" id="acDone"><h2 style="margin-top:0">${T.done}</h2><p class="sub">${T.after}</p><div class="row left"><button class="btn primary" id="acStart">${T.start}</button></div></div>`;
      box.innerHTML = h + '</div>'; return;
    }
    if (state() === 'removed') h += `<div class="banner warn" role="alert" id="acRemoved"><span>${T.removed}</span></div>`;
    h += installHTML();
    const asked = !!a.asked;
    h += `<div class="panel"><h2 style="margin-top:0">${T.s2}</h2>`;
    if (asked) h += `<p class="sub" id="acSent" style="margin:0 0 8px">${st.status === 'approved' ? T.approved : st.status === 'refused' ? T.refused : T.sent}</p>`;
    h += `<input id="acName" style="${inp}" placeholder="${T.name}" value="${esc(a.name || '')}" maxlength="40" autocomplete="name">`;
    h += `<input id="acContact" style="${inp}" placeholder="${T.contact}" value="${esc(a.contact || '')}" maxlength="80" autocomplete="tel">`;
    h += `<div class="row left" style="margin:0"><button class="btn${asked ? '' : ' primary'}" id="acAsk"${st.busy ? ' disabled' : ''}>${asked ? T.askAgain : T.ask}</button></div></div>`;
    h += `<div class="panel"><h2 style="margin-top:0">${T.s3}</h2><p class="sub" style="margin:0 0 8px">${T.haveCode}</p><div style="display:flex;gap:10px;justify-content:center;margin:0 0 10px">`;
    for (let i = 0; i < 4; i++) h += `<input id="acD${i}" data-d="${i}" value="${esc(st.digits[i])}" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="${i ? 'off' : 'one-time-code'}" aria-label="Digit ${i + 1}" style="width:54px;height:62px;text-align:center;font-size:1.8rem;font-weight:700;border:1px solid var(--line,#d6dbe6);border-radius:12px;background:#fff">`;
    h += `</div><div class="row left" style="margin:0"><button class="btn${asked ? ' primary' : ''}" id="acUnlock"${st.busy ? ' disabled' : ''}>${T.unlock}</button></div></div>`;
    if (st.msg) h += `<div class="banner ${st.msgOk ? 'ok' : 'warn'}" role="alert" id="acMsg"><span>${esc(st.msg)}</span></div>`;
    h += `<p class="sub" style="margin:10px 0 0">${T.after}</p>`;
    h += `<details id="acOwner"${st.owner ? ' open' : ''} style="margin-top:14px"><summary class="sub">${T.owner}</summary><input id="acKey" type="password" style="${inp};margin-top:8px" placeholder="${T.okey}" autocomplete="current-password"><div class="row left" style="margin:0"><button class="btn" id="acKeyGo">${T.oopen}</button></div></details>`;
    box.innerHTML = h + '</div>';
    if (focusId && box.querySelector('#' + focusId)) box.querySelector('#' + focusId).focus();
  }
  const say = (m, ok) => { st.msg = m || ''; st.msgOk = !!ok; draw(); };
  const offline = () => !navigator.onLine;

  async function ask() {
    const T = t(), name = (box.querySelector('#acName').value || '').trim(), contact = (box.querySelector('#acContact').value || '').trim();
    upd({ name, contact });
    if (!name || !contact) return say(T.need);
    if (offline()) return say(T.offline);
    st.busy = true; say('');
    const r = await root.Hub.join(name, contact, st.lang);
    st.busy = false;
    if (r.ok) { upd({ asked: Date.now() }); st.status = r.status; if (r.status === 'in') return letIn(); return say(T.sent, true); }
    say(r.http ? (r.error || T.noanswer) : T.noanswer);
  }
  async function unlock() {
    const T = t(), code = st.digits.join('');
    if (!/^\d{4}$/.test(code)) { say(T.four); return focusDigit(st.digits.findIndex(d => !d)); }
    if (offline()) return say(T.offline);
    st.busy = true; say('');
    const r = await root.Hub.enter(code);
    st.busy = false;
    if (r.ok) return letIn();
    if (!r.http) return say(T.noanswer);
    st.digits = ['', '', '', ''];
    const e = r.error;
    say(e === 'wrong' ? T.wrong(r.left) : e === 'tries' ? T.tries : e === 'expired' ? T.expired : e === 'waiting' ? T.waiting : e === 'refused' ? T.refused : e === 'removed' ? T.removed : e === 'none' ? T.none : T.noanswer);
    focusDigit(0);
  }
  function letIn() { clearInterval(timer); upd({ s: 'in', inAt: Date.now(), chk: Date.now() }); st.done = true; st.msg = ''; draw(); const b = box.querySelector('#acStart'); if (b) b.focus(); }
  async function ownerKey() {
    const T = t(), k = (box.querySelector('#acKey').value || '').trim(); if (!k) return;
    if (offline()) return say(T.offline);
    const r = await root.Hub.requests(0, k);
    if (!r.ok) return say(r.http ? T.obad : T.noanswer);
    root.Hub.setOwnerKey(k); letIn();
  }
  async function poll() {
    if (!box || st.done || !read().asked || offline() || document.hidden) return;
    const r = await root.Hub.access();
    if (!r.ok || !box || st.done) return;
    if (r.status === 'in') return letIn();
    if (r.status !== st.status) { st.status = r.status; draw(); }
  }
  function focusDigit(i) { const e = box && box.querySelector('#acD' + Math.max(0, Math.min(3, i))); if (e) { e.focus(); e.select && e.select(); } }

  /** Shows the invitation screen over the page; start() runs once this device is let in. */
  function lock(start, h) {
    startFn = start; if (h) hooks = h;
    Object.assign(st, { msg: '', msgOk: false, busy: false, done: false, status: '', digits: ['', '', '', ''] });
    st.lang = root.Hindi && root.Hindi.on && root.Hindi.on() ? 'hi' : 'en';
    if (box) box.remove();
    box = document.createElement('div');
    box.id = 'accessLock';
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Fānyì 73 is by invitation');
    box.style.cssText = 'position:fixed;inset:0;z-index:100000;background:var(--bg,#f6f7fb);overflow:auto;padding:20px 16px 40px;box-sizing:border-box';
    document.body.appendChild(box);
    document.body.classList.add('access-locked');
    draw();
    box.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'acLang') { st.lang = st.lang === 'en' ? 'hi' : 'en'; st.msg = ''; draw(); }
      else if (b.id === 'acInstall' && hooks.install) Promise.resolve(hooks.install()).then(draw);
      else if (b.id === 'acAsk') ask();
      else if (b.id === 'acUnlock') unlock();
      else if (b.id === 'acKeyGo') ownerKey();
      else if (b.id === 'acStart') { const f = startFn; box.remove(); box = null; document.body.classList.remove('access-locked'); if (f) f(); }
    });
    box.addEventListener('toggle', e => { if (e.target.id === 'acOwner') st.owner = e.target.open; }, true);
    box.addEventListener('input', e => {
      const i = e.target.dataset && e.target.dataset.d; if (i == null) return;
      const v = String(e.target.value || '').replace(/\D/g, '');
      if (v.length > 1) { const all = v.slice(0, 4).split(''); for (let k = 0; k < 4; k++) st.digits[k] = all[k] || ''; draw(); if (all.length === 4) return unlock(); return focusDigit(all.length); }
      st.digits[+i] = v; e.target.value = v;
      if (v && +i < 3) focusDigit(+i + 1);
      else if (v && st.digits.every(Boolean)) unlock();
    });
    box.addEventListener('keydown', e => {
      const i = e.target.dataset && e.target.dataset.d;
      if (i != null && e.key === 'Backspace' && !e.target.value && +i > 0) { st.digits[+i - 1] = ''; focusDigit(+i - 1); e.preventDefault(); }
      if (e.key === 'Enter') { if (i != null) unlock(); else if (e.target.id === 'acKey') ownerKey(); else if (e.target.id === 'acName' || e.target.id === 'acContact') ask(); }
    });
    clearInterval(timer); timer = setInterval(poll, POLL_MS); poll();
  }
  /** Redraws (the Install button appears once the browser offers it). */
  const refresh = () => { if (box && !st.done) draw(); };

  /** For a device that was let in: every few hours, when online, asks the hub whether Bikash took access away. */
  async function watch(force) {
    if (!on() || state() !== 'in' || offline()) return;
    const a = read(); if (!force && Date.now() - (a.chk || 0) < CHECK_MS) return;
    const r = await root.Hub.access();
    if (!r.ok) return; // no answer: keep working (offline-first)
    upd({ chk: Date.now() });
    if (r.status === 'removed' || r.status === 'refused') { upd({ s: 'removed', asked: 0 }); lock(() => location.reload(), hooks); }
  }

  /** The page's install helpers (Install button, installed or not, iPhone or not). */
  const use = h => { hooks = h || {}; };

  root.Access = { on, state, needed, use, lock, refresh, watch, KEY };
})(typeof window !== 'undefined' ? window : globalThis);
