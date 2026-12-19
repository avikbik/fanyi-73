/* Fānyì 73: talking to the hub (the small online service that counts learners and shares progress).
   Two free hubs: the main one (Cloudflare) and a backup (Netlify). Summaries go to the main hub; if it is full, down
   or slower than 5 seconds they go to the backup, and the main hub is tried again an hour later. Each summary is
   complete, so the two never need copying: readers ask both and keep the newest per learner.
   Nothing here is needed to study: when there is no connection, or no hub, the app works exactly the same.
   No screen code here: index.html builds the summary and draws the cards. */
(function (root) {
  'use strict';

  const TIMEOUT = 5000, RETRY_MAIN = 36e5;
  const LS = {
    dev: 'fanyi-hub-dev',          // this device's random number
    skip: 'fanyi-hub-skip-main',   // until when to skip the main hub (after it failed)
    owner: 'fanyi-hub-owner'       // the owner key, only on Bikash's devices
  };
  const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const set = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };

  /** The hub addresses: [main, backup]. Empty until the hubs are set up, and then nothing is ever sent. */
  const urls = () => (root.FANYI_HUB_URLS || []).filter(Boolean).map(u => String(u).replace(/\/+$/, ''));
  const enabled = () => urls().length > 0;

  /** This device's random number (made once, kept on the device). */
  function deviceId() {
    let d = get(LS.dev);
    if (!d || !/^[a-z0-9]{16,32}$/.test(d)) {
      const b = new Uint8Array(10); crypto.getRandomValues(b);
      d = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
      set(LS.dev, d);
    }
    return d;
  }
  /** One record per account on each device: the device number plus a short tag of the account. */
  function recordId(uid) {
    let h = 2166136261;
    for (const ch of String(uid || 'guest')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
    return deviceId() + '-' + h.toString(36);
  }
  function deviceType() {
    const p = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '') + ' ' + navigator.userAgent;
    if (/android/i.test(p)) return 'android';
    if (/iphone|ipad|ipod|ios/i.test(p)) return 'ios';
    if (/win/i.test(p)) return 'windows';
    if (/mac/i.test(p)) return 'mac';
    if (/linux|cros/i.test(p)) return 'linux';
    return 'other';
  }

  async function req(base, path, opts) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), TIMEOUT);
    try {
      const r = await fetch(base + path, Object.assign({ signal: ctl.signal, cache: 'no-store', mode: 'cors' }, opts));
      if (!r.ok) throw new Error('hub ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }

  /** Sends a summary: main hub first, then the backup. Resolves with the hub used (0 or 1), or -1 when neither answered. */
  async function send(summary) {
    const u = urls(); if (!u.length || !navigator.onLine) return -1;
    const body = JSON.stringify(summary), opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 60000 };
    const skipMain = u.length > 1 && Number(get(LS.skip) || 0) > Date.now();
    for (let i = skipMain ? 1 : 0; i < u.length; i++) {
      try { await req(u[i], '/api/sync', opts); if (i === 0) set(LS.skip, null); return i; }
      catch (e) { if (i === 0 && u.length > 1) set(LS.skip, String(Date.now() + RETRY_MAIN)); }
    }
    return -1;
  }

  /** Asks every hub and keeps the answers that came back. */
  async function askAll(path, headers) {
    const u = urls(); if (!u.length || !navigator.onLine) return [];
    const res = await Promise.all(u.map(b => req(b, path, { headers }).catch(() => null)));
    return res.filter(Boolean);
  }

  /** Joins the hubs' "Learners this week" lists: newest summary per learner, ranked by cards answered this week. */
  function mergeClass(parts) {
    const by = new Map();
    for (const p of parts) for (const r of p.top || []) { const o = by.get(r.k); if (!o || r.last > o.last) by.set(r.k, r); }
    const top = [...by.values()].sort((a, b) => b.week - a.week || b.streak - a.streak || b.known - a.known);
    return { at: Math.max(0, ...parts.map(p => p.at || 0)), learners: top.length, cards: top.reduce((a, r) => a + (r.week || 0), 0), top };
  }
  async function learners(uid) {
    const parts = await askAll('/api/class?me=' + encodeURIComponent(recordId(uid)));
    return parts.length ? mergeClass(parts) : null;
  }

  /** Joins the hubs' owner lists: newest summary per device, counts worked out again from the joined list. */
  function mergeOwner(parts) {
    const by = new Map();
    for (const p of parts) for (const r of p.list || []) { const o = by.get(r.id); if (!o || r.last > o.last) by.set(r.id, Object.assign({}, r, { first: Math.min(r.first || r.last, o ? o.first || o.last : Infinity) })); }
    const list = [...by.values()].sort((a, b) => b.last - a.last), now = Math.max(0, ...parts.map(p => p.at || 0)) || Date.now(), D = 864e5;
    const versions = {};
    for (const r of list) versions[r.app || '?'] = (versions[r.app || '?'] || 0) + 1;
    return {
      at: now, list, versions,
      devices: list.length,
      installed: list.filter(r => r.inst).length,
      today: list.filter(r => now - r.last < D).length,
      week: list.filter(r => now - r.last < 7 * D).length,
      sharing: list.filter(r => r.share && (r.share.own || r.share.cls)).length,
      hubs: parts.length
    };
  }
  async function owner(key) {
    const parts = await askAll('/api/owner', { 'X-Owner-Key': key || get(LS.owner) || '' });
    return parts.length ? mergeOwner(parts) : null;
  }
  const ownerKey = () => get(LS.owner);
  const setOwnerKey = k => set(LS.owner, k || null);

  /** "Delete my shared data": removes this account's summary from every hub. Resolves true when every hub answered. */
  async function forget(uid) {
    const u = urls(); if (!u.length) return true;
    const body = JSON.stringify({ id: recordId(uid) });
    const res = await Promise.all(u.map(b => req(b, '/api/forget', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).then(() => true, () => false)));
    return res.every(Boolean);
  }

  /** PC zip / CD downloads, straight from GitHub's public numbers for the offline-pc release. */
  async function pcDownloads() {
    try {
      const r = await req('https://api.github.com', '/repos/avikbik/fanyi-73/releases/tags/offline-pc', { headers: { Accept: 'application/vnd.github+json' } });
      return (r.assets || []).reduce((a, x) => a + (x.download_count || 0), 0);
    } catch (e) { return null; }
  }

  /** PC/CD product codes (owner only). They live on the main hub alone, so numbers never clash.
   *  codes(): the list, newest first; makeCode({ name, email, req, n? }): a new code (n = replacement for that number). */
  async function codes(key) {
    const u = urls(); if (!u.length) return null;
    try { return (await req(u[0], '/api/codes', { headers: { 'X-Owner-Key': key || get(LS.owner) || '' } })).list; } catch (e) { return null; }
  }
  async function makeCode(c, key) {
    const u = urls(); if (!u.length) throw new Error('no hub');
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(u[0] + '/api/code', { method: 'POST', signal: ctl.signal, cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Owner-Key': key || get(LS.owner) || '' }, body: JSON.stringify(c) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'hub ' + r.status);
      return j;
    } finally { clearTimeout(t); }
  }

  /** Copies of the app opened at other addresses (owner only), from both hubs, newest first. null = no hub answered. */
  async function copies(key) {
    const parts = await askAll('/api/copies', { 'X-Owner-Key': key || get(LS.owner) || '' });
    if (!parts.length) return null;
    const by = new Map();
    for (const p of parts) for (const c of p.list || []) {
      const k = c.host + c.path, o = by.get(k);
      by.set(k, o ? { ...o, first: Math.min(o.first, c.first), last: Math.max(o.last, c.last), n: o.n + c.n, ref: o.ref || c.ref } : c);
    }
    return [...by.values()].sort((a, b) => b.last - a.last);
  }

  /** Invite-only access (app/access.js and Settings → Owner → Requests). These live on the main hub only, so a code
   *  is always checked where it was made. Each resolves { ok, status, ...answer }; ok false with status 0 = no answer. */
  async function call(path, body, key) {
    const u = urls(); if (!u.length) return { ok: false, status: 0 };
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
    const headers = {}; if (body) headers['Content-Type'] = 'application/json'; if (key) headers['X-Owner-Key'] = key;
    try {
      const r = await fetch(u[0] + path, { method: body ? 'POST' : 'GET', signal: ctl.signal, cache: 'no-store', mode: 'cors', headers, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      return Object.assign({}, j, { ok: r.ok, http: r.status });
    } catch (e) { return { ok: false, http: 0 }; } finally { clearTimeout(t); }
  }
  const ok_ = k => k || get(LS.owner) || '';
  const join = (name, contact, lang) => call('/api/join', { dev: deviceId(), name, contact, dt: deviceType(), lang });
  const enter = code => call('/api/enter', { dev: deviceId(), code });
  const access = () => call('/api/access?dev=' + encodeURIComponent(deviceId()));
  const requests = (after, key) => call('/api/requests' + (after ? '?after=' + after : ''), null, ok_(key));
  const decide = (what, dev, key) => call('/api/' + what, { dev }, ok_(key));
  const pushKey = () => call('/api/push-key');
  const pushSub = (sub, name, key) => call('/api/push-sub', { sub, name }, ok_(key));
  const pushOff = (endpoint, key) => call('/api/push-off', { endpoint }, ok_(key));
  const pushTest = key => call('/api/push-test', {}, ok_(key));

  const api = { join, enter, access, requests, decide, pushKey, pushSub, pushOff, pushTest, enabled, urls, deviceId, recordId, deviceType, send, learners, owner, ownerKey, setOwnerKey, forget, pcDownloads, mergeClass, mergeOwner, codes, makeCode, copies };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Hub = api;
})(typeof window !== 'undefined' ? window : globalThis);
