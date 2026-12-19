// Fānyì 73 hub: the small online service that collects progress summaries (learner count, Learners this week, Owner view).
// The same code runs on Cloudflare Workers (main hub, with D1) and on Netlify Functions (backup hub, with Blobs);
// each host only supplies a store with get / put / del / all.
//
//   POST /api/sync    a device's summary (always: random id, app version, device type, installed;
//                     with consent: name and progress). Replaces that device's previous summary.
//   POST /api/forget  deletes a device's summary ("Delete my shared data").
//   GET  /api/class   what learners who chose "Show my progress to other learners" shared, for the
//                     "Learners this week" card. Nothing else.
//   GET  /api/owner   everything, for Bikash's Owner view. Needs the owner key (header X-Owner-Key).
//   POST /api/code    makes a numbered PC/CD product code for one computer's Request ID (owner key).
//   GET  /api/codes   the list of codes given (owner key).
//   POST /api/activate an unlocked PC, when online, reports its code (checked) so the list shows it in use.
//   POST /api/seen    a copy of the app opened at another address reports that address (from app/guard.js).
//   GET  /api/copies  the addresses where copies were opened, for Settings → Owner → Copies seen (owner key).
//
// Invite-only website (app/access.js): a NEW device must be let in by Bikash. Devices that used the app before stay in.
//   POST /api/join     a new device asks for access (name + WhatsApp/phone or email). Bikash's phone gets an alert.
//   POST /api/enter    the device sends the 4-digit code Bikash gave it. Right code = this device is in.
//   GET  /api/access   ?dev=…  where this device stands: none / waiting / approved / in / refused / removed.
//   GET  /api/requests the requests list (owner key). ?after=<time> answers {same:true} when nothing changed.
//   POST /api/approve  makes a 4-digit code for one request (owner key). It works once, on that device, for 24 hours,
//                      and stops after 5 wrong tries.
//   POST /api/refuse, /api/remove   say no to a request / take access away again (owner key).
//   GET  /api/push-key, POST /api/push-sub, /api/push-off, /api/push-test   phone alerts for new requests (Web Push).
//
// Address check: a browser always says which website a request comes from (the Origin header) and a page can't
// change it. Requests from any website other than Fānyì 73's own addresses are refused (except /api/seen).
//
// Nothing here is ever sent: words, decks, notes, books, recordings, photos, passwords, backups.

const MAX_BODY = 16000;
const DAY = 864e5;
const WAYS = ['zh', 'en', 'ls', 'gr'];
const DEVS = ['android', 'ios', 'windows', 'mac', 'linux', 'other'];

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Owner-Key',
  'Access-Control-Max-Age': '86400'
};
/** Fānyì 73's own addresses (same list as app/guard.js): the website, the PC/CD version and test computers
 *  (localhost / 127.0.0.1, any port) and the Claude preview. No Origin = not a web page (allowed; it can't use a copy). */
export function originOk(origin) {
  if (origin == null || origin === '') return true;
  let u; try { u = new URL(origin); } catch (e) { return false; }
  const h = u.hostname.toLowerCase();
  if (['localhost', '127.0.0.1', '[::1]', '::1'].includes(h)) return u.protocol === 'http:' || u.protocol === 'https:';
  if (u.protocol !== 'https:') return false;
  return h === 'avikbik.github.io' || /(^|\.)(claudeusercontent\.com|claude\.ai|claude\.site)$/.test(h);
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const int = (v, max = 1e7) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0; };
/** Plain text only: no tags, no control characters, trimmed. */
export function clean(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
const validId = id => typeof id === 'string' && /^[a-z0-9-]{12,64}$/.test(id);

/** Checks and trims a summary from the app. Returns null when it isn't one. */
export function normalise(b, now) {
  if (!b || typeof b !== 'object' || !validId(b.id)) return null;
  const share = { cls: !!(b.share && b.share.cls), own: !!(b.share && b.share.own) };
  const rec = {
    id: b.id,
    app: clean(b.app, 40),
    dev: DEVS.includes(b.dev) ? b.dev : 'other',
    inst: !!b.inst,
    share,
    last: now
  };
  if (share.cls || share.own) {
    const p = b.p && typeof b.p === 'object' ? b.p : {};
    rec.name = clean(b.name, 30) || 'A learner';
    const known = {};
    for (const w of WAYS) known[w] = int(p.known && p.known[w]);
    const days = Array.isArray(p.days) ? p.days.slice(-28).map(d => [int(Array.isArray(d) && d[0], 5000), int(Array.isArray(d) && d[1], 5000)]) : [];
    rec.p = {
      streak: int(p.streak, 10000),
      known,
      days, // got / again for each of the last (up to) 28 days, oldest first, ending on the day it was sent
      book: clean(p.book, 60),
      lesson: clean(p.lesson, 60),
      books: Array.isArray(p.books) ? p.books.slice(0, 30).map(x => ({ n: clean(x && x.n, 60), k: int(x && x.k), t: int(x && x.t) })) : []
    };
  }
  return rec;
}

/** Cards answered in the 7 days up to now, from a record (0 when it was sent more than a week ago). */
export function week(rec, now) {
  if (!rec.p || !rec.p.days.length) return 0;
  const age = Math.floor((now - rec.last) / DAY);
  if (age >= 7) return 0;
  return rec.p.days.slice(-(7 - age)).reduce((a, d) => a + d[0] + d[1], 0);
}

async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function ownerOk(req, env) {
  const want = env.HUB_OWNER_KEY, got = req.headers.get('X-Owner-Key');
  if (!want || !got) return false;
  const [a, b] = await Promise.all([sha(want), sha(got)]);
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---------- PC/CD product codes (same rules as app/licence.js; tests check they agree) ----------
// A code is an Ed25519 signature of "F73|<number>|<Request ID>", made with a signing key derived from the owner key.
// The PC package only has the public key, so it can check codes but not make them.
const ALPH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODES = '~product-codes';
const SEED_LABEL = 'fanyi73-product-codes-ed25519';
const enc = s => new TextEncoder().encode(String(s));
async function hmac(keyBytes, msg) {
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc(msg)));
}
function b32(bytes, chars) {
  let bits = 0, val = 0, out = '';
  for (const x of bytes) { val = (val << 8) | x; bits += 8; while (bits >= 5 && out.length < chars) { out += ALPH[(val >>> (bits - 5)) & 31]; bits -= 5; } val &= (1 << bits) - 1; if (out.length >= chars) break; }
  if (out.length < chars && bits > 0) out += ALPH[(val << (5 - bits)) & 31];
  return out;
}
function checkChar(i, row) {
  let h = 2166136261 ^ (i + 1);
  for (const c of row) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 2246822507) >>> 0; h ^= h >>> 13;
  return ALPH[h & 31];
}
const tidy = s => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
export function normReq(s) {
  let t = tidy(s); if (t.startsWith('PC')) t = t.slice(2);
  return /^[0-9A-Z]{8}$/.test(t) ? 'PC-' + t.slice(0, 4) + '-' + t.slice(4) : null;
}
const PKCS8 = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];
const signers = new Map();
async function signer(ownerKey) {
  if (!signers.has(ownerKey)) {
    const der = new Uint8Array(48); der.set(PKCS8); der.set(await hmac(enc(ownerKey), SEED_LABEL), 16);
    signers.set(ownerKey, await crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign']));
  }
  return signers.get(ownerKey);
}
/** The product code for number n on the computer with Request ID req: F73 + 6 rows of 19 (18 letters + a check letter). */
export async function productCode(ownerKey, n, req) {
  req = normReq(req); n = Math.floor(Number(n));
  if (!ownerKey || !req || !(n >= 1 && n <= 9999)) return null;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, await signer(ownerKey), enc('F73|' + n + '|' + req)));
  const data = String(n).padStart(4, '0') + b32(sig, 103) + '0', rows = [];
  for (let i = 0; i < 6; i++) { const r = data.slice(i * 18, (i + 1) * 18); rows.push(r + checkChar(i, r)); }
  return 'F73-' + rows.join('-');
}
const COPIES = '~copies-seen';
const isDevice = r => r && !r.codes && !r.copies && !r.acc && !r.push;

/** A short stable tag for a record, so the app can join the two hubs' lists without seeing device ids. */
export function tag(id) { let h = 2166136261; for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); }

/** The "Learners this week" list: only learners who chose to show their progress, active in the last 7 days. */
export function classView(all, now, me) {
  const rows = [];
  for (const r of all) {
    if (!r.share || !r.share.cls || !r.p || now - r.last > 7 * DAY) continue;
    rows.push({ k: tag(r.id), me: r.id === me || undefined, name: r.name, streak: r.p.streak, known: r.p.known.zh, week: week(r, now), book: r.p.book, lesson: r.p.lesson, last: r.last });
  }
  rows.sort((a, b) => b.week - a.week || b.streak - a.streak || b.known - a.known);
  return { at: now, learners: rows.length, cards: rows.reduce((a, r) => a + r.week, 0), top: rows.slice(0, 200) };
}

/** Bikash's Owner view: every device; names and progress only where the learner agreed to share. */
export function ownerView(all, now) {
  const day = r => now - r.last < DAY, wk = r => now - r.last < 7 * DAY;
  const list = all.map(r => ({
    id: r.id, app: r.app, dev: r.dev, inst: r.inst, first: r.first || r.last, last: r.last, share: r.share,
    name: r.share && (r.share.own || r.share.cls) ? r.name : undefined,
    p: r.share && (r.share.own || r.share.cls) ? r.p : undefined,
    week: week(r, now)
  })).sort((a, b) => b.last - a.last);
  const versions = {};
  for (const r of all) versions[r.app || '?'] = (versions[r.app || '?'] || 0) + 1;
  return {
    at: now,
    devices: all.length,
    installed: all.filter(r => r.inst).length,
    today: all.filter(day).length,
    week: all.filter(wk).length,
    sharing: all.filter(r => r.share && (r.share.own || r.share.cls)).length,
    versions,
    list
  };
}


// ---------- Invite-only access (same rules as app/access.js) ----------
const ACC = '~acc-', ACCSUM = '~acc-sum', PUSH = '~push';
const CODE_MS = DAY, TRIES = 5;
const STATUSES = ['waiting', 'approved', 'in', 'refused', 'removed'];
const digits = s => String(s == null ? '' : s).replace(/\D/g, '');
/** A fresh 4-digit code (0000-9999), from the secure random generator. */
export function fourDigits() {
  const a = new Uint32Array(1);
  do crypto.getRandomValues(a); while (a[0] >= 4294960000); // no bias towards small numbers
  return String(a[0] % 10000).padStart(4, '0');
}
/** What the owner sees of a request. */
const reqView = (r, now) => ({ dev: r.dev, name: r.name, contact: r.contact, dt: r.dt, lang: r.lang, status: r.status, asked: r.asked, first: r.first, code: r.status === 'approved' && now < r.exp ? r.code : undefined, exp: r.status === 'approved' ? r.exp : undefined, tries: r.tries || 0, inAt: r.inAt, at: r.last });
async function touchSum(store, now) { const s = (await store.get(ACCSUM)) || { acc: true }; s.last = now; await store.put(ACCSUM, s); }

const b64u = bytes => { let t = ''; for (const x of new Uint8Array(bytes)) t += String.fromCharCode(x); return btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
/** The hub's own Web Push key pair (made once, kept in the hub's store). Only the public half ever leaves the hub. */
async function pushRec(store, now) {
  let p = await store.get(PUSH);
  if (!p) p = { push: true, subs: [] };
  if (!p.jwk) {
    const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    p.jwk = await crypto.subtle.exportKey('jwk', k.privateKey);
    p.pub = b64u(await crypto.subtle.exportKey('raw', k.publicKey));
    p.last = now; await store.put(PUSH, p);
  }
  return p;
}
/** Wakes every owner device that asked for alerts. The alert carries no data: the phone shows "New access request". */
export async function pushAll(store, now) {
  const p = await store.get(PUSH);
  if (!p || !p.jwk || !p.subs || !p.subs.length) return 0;
  const key = await crypto.subtle.importKey('jwk', { kty: p.jwk.kty, crv: p.jwk.crv, x: p.jwk.x, y: p.jwk.y, d: p.jwk.d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  let sent = 0, gone = [];
  await Promise.all(p.subs.map(async s => {
    try {
      const claims = b64u(enc(JSON.stringify({ aud: new URL(s.endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://avikbik.github.io/fanyi-73/' })));
      const sig = b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc(head + '.' + claims)));
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(s.endpoint, { method: 'POST', signal: ctl.signal, headers: { Authorization: `vapid t=${head}.${claims}.${sig}, k=${p.pub}`, TTL: '86400', Urgency: 'high' } }).finally(() => clearTimeout(t));
      if (r.status === 404 || r.status === 410) gone.push(s.endpoint); else if (r.ok) sent++;
    } catch (e) { /* this phone is offline or its alert address is broken; it is tried again next time */ }
  }));
  if (gone.length) { p.subs = p.subs.filter(s => !gone.includes(s.endpoint)); p.last = now; await store.put(PUSH, p); }
  return sent;
}
const pushUrlOk = u => { try { const x = new URL(u); return x.protocol === 'https:' || (x.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(x.hostname)); } catch (e) { return false; } };

async function access(path, req, url, store, env, now) {
  const body = async () => { const t = await req.text(); if (t.length > 4000) throw new Error('too big'); try { return JSON.parse(t) || {}; } catch (e) { return {}; } };
  if (path.endsWith('/api/join') && req.method === 'POST') {
    const b = await body();
    if (!validId(b.dev)) return json({ error: 'bad device' }, 400);
    const name = clean(b.name, 40), contact = clean(b.contact, 80);
    if (!name || !contact) return json({ error: 'Please type your name and your WhatsApp number or email.' }, 400);
    const old = await store.get(ACC + b.dev);
    if (old && old.status === 'in') return json({ ok: true, status: 'in' });
    if (old && old.status === 'approved' && now < old.exp) return json({ ok: true, status: 'approved' });
    const fresh = !old || old.status !== 'waiting' || now - (old.asked || 0) > 60e3;
    const rec = { acc: true, dev: b.dev, name, contact, dt: DEVS.includes(b.dt) ? b.dt : 'other', lang: b.lang === 'hi' ? 'hi' : 'en', status: 'waiting', asked: now, first: (old && old.first) || now, last: now, tries: 0 };
    await store.put(ACC + b.dev, rec);
    await touchSum(store, now);
    if (fresh) { const p = pushAll(store, now).catch(() => 0); if (env.waitUntil) env.waitUntil(p); else await p; }
    return json({ ok: true, status: 'waiting' });
  }
  if (path.endsWith('/api/enter') && req.method === 'POST') {
    const b = await body();
    if (!validId(b.dev)) return json({ error: 'bad device' }, 400);
    const r = await store.get(ACC + b.dev);
    if (!r) return json({ error: 'none', status: 'none' }, 404);
    if (r.status === 'in') return json({ ok: true, status: 'in' });
    if (r.status !== 'approved') return json({ error: r.status, status: r.status }, 403);
    if (now >= r.exp) return json({ error: 'expired', status: 'approved' }, 403);
    if ((r.tries || 0) >= TRIES) return json({ error: 'tries', status: 'approved', left: 0 }, 403);
    if (digits(b.code) !== r.code) {
      r.tries = (r.tries || 0) + 1; r.last = now; await store.put(ACC + b.dev, r);
      return json({ error: 'wrong', status: 'approved', left: TRIES - r.tries }, 403);
    }
    r.status = 'in'; r.inAt = now; r.code = null; r.last = now;
    await store.put(ACC + b.dev, r); await touchSum(store, now);
    return json({ ok: true, status: 'in' });
  }
  if (path.endsWith('/api/access') && req.method === 'GET') {
    const dev = url.searchParams.get('dev');
    if (!validId(dev)) return json({ error: 'bad device' }, 400);
    const r = await store.get(ACC + dev);
    return json({ status: r ? (r.status === 'approved' && now >= r.exp ? 'waiting' : r.status) : 'none' });
  }
  if (path.endsWith('/api/push-key') && req.method === 'GET') return json({ key: (await pushRec(store, now)).pub });
  if (!(await ownerOk(req, env))) return json({ error: 'owner key needed' }, 401);
  if (path.endsWith('/api/requests') && req.method === 'GET') {
    const sum = await store.get(ACCSUM), last = (sum && sum.last) || 0, after = Number(url.searchParams.get('after')) || 0;
    if (after && last <= after) return json({ same: true, last, at: now });
    const list = (await store.all()).filter(r => r && r.acc && r.dev).map(r => reqView(r, now)).sort((a, b) => b.asked - a.asked);
    return json({ last, at: now, list });
  }
  if (/\/api\/(approve|refuse|remove)$/.test(path) && req.method === 'POST') {
    const b = await body(), r = validId(b.dev) && await store.get(ACC + b.dev);
    if (!r) return json({ error: 'No such request' }, 404);
    if (path.endsWith('/approve')) { r.status = 'approved'; r.code = fourDigits(); r.exp = now + CODE_MS; r.tries = 0; r.okAt = now; }
    else if (path.endsWith('/refuse')) { r.status = 'refused'; r.code = null; }
    else { r.status = 'removed'; r.code = null; r.offAt = now; }
    r.last = now; await store.put(ACC + b.dev, r); await touchSum(store, now);
    return json(reqView(r, now));
  }
  if (path.endsWith('/api/push-sub') && req.method === 'POST') {
    const b = await body(), s = b.sub;
    if (!s || !pushUrlOk(s.endpoint)) return json({ error: 'bad alert address' }, 400);
    const p = await pushRec(store, now);
    p.subs = [{ endpoint: String(s.endpoint).slice(0, 1000), name: clean(b.name, 40), at: now }, ...p.subs.filter(x => x.endpoint !== s.endpoint)].slice(0, 10);
    p.last = now; await store.put(PUSH, p);
    return json({ ok: true, n: p.subs.length });
  }
  if (path.endsWith('/api/push-off') && req.method === 'POST') {
    const b = await body(), p = await store.get(PUSH);
    if (p && p.subs) { p.subs = p.subs.filter(x => x.endpoint !== b.endpoint); p.last = now; await store.put(PUSH, p); }
    return json({ ok: true });
  }
  if (path.endsWith('/api/push-test') && req.method === 'POST') return json({ ok: true, sent: await pushAll(store, now) });
  return null;
}

/** Handles one request. store: { get(id), put(id, rec), del(id), all() }; env: { HUB_OWNER_KEY, waitUntil? }. */
export async function handle(req, store, env = {}, now = Date.now()) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    if (path.endsWith('/api/ping')) return json({ ok: true, at: now });
    if (path.endsWith('/api/seen') && req.method === 'POST') {
      const text = await req.text(); if (text.length > 2000) return json({ error: 'too big' }, 413);
      let b; try { b = JSON.parse(text); } catch (e) { b = {}; }
      const o = req.headers.get('Origin') || '';
      // The page's own address is what the browser says (Origin); the body only adds the path.
      let host = ''; try { host = o && o !== 'null' ? new URL(o).host : ''; } catch (e) {}
      host = clean(host || (o === 'null' ? 'file:// or hidden page' : (b && b.host) || 'unknown'), 100);
      if (o && originOk(o)) return json({ ok: true, skipped: 'official' });
      const where = { host, path: clean(b && b.path, 120) || '/', ref: clean(b && b.ref, 200) };
      const reg = (await store.get(COPIES)) || { copies: true, list: [] };
      let r = reg.list.find(x => x.host === where.host && x.path === where.path);
      if (!r) { if (reg.list.length >= 300) reg.list.shift(); r = { host: where.host, path: where.path, first: now, n: 0 }; reg.list.push(r); }
      const fresh = !r.last || now - r.last > 600e3;
      r.n++; r.last = now; if (where.ref) r.ref = where.ref;
      reg.last = now;
      if (fresh || r.n === 1) await store.put(COPIES, reg);
      return json({ ok: true });
    }
    if (!originOk(req.headers.get('Origin'))) return json({ error: 'This is not the official Fānyì 73. Use https://avikbik.github.io/fanyi-73/' }, 403);
    if (/\/api\/(join|enter|access|requests|approve|refuse|remove|push-key|push-sub|push-off|push-test)$/.test(path)) {
      const r = await access(path, req, url, store, env, now);
      if (r) return r;
    }
    if (path.endsWith('/api/copies') && req.method === 'GET') {
      if (!(await ownerOk(req, env))) return json({ error: 'owner key needed' }, 401);
      const reg = await store.get(COPIES);
      return json({ list: reg ? reg.list.slice().sort((a, b) => b.last - a.last) : [] });
    }
    if (path.endsWith('/api/sync') && req.method === 'POST') {
      const text = await req.text();
      if (text.length > MAX_BODY) return json({ error: 'too big' }, 413);
      let body; try { body = JSON.parse(text); } catch (e) { return json({ error: 'bad json' }, 400); }
      const rec = normalise(body, now);
      if (!rec) return json({ error: 'bad summary' }, 400);
      const old = await store.get(rec.id);
      if (old && now - old.last < 20e3) return json({ ok: true, skipped: 'too soon' }, 200);
      rec.first = old && old.first ? old.first : now;
      await store.put(rec.id, rec);
      return json({ ok: true, at: now });
    }
    if (path.endsWith('/api/forget') && req.method === 'POST') {
      let body; try { body = JSON.parse(await req.text()); } catch (e) { return json({ error: 'bad json' }, 400); }
      if (!body || !validId(body.id)) return json({ error: 'bad id' }, 400);
      await store.del(body.id);
      return json({ ok: true });
    }
    if (path.endsWith('/api/class') && req.method === 'GET') {
      const me = url.searchParams.get('me');
      return json(classView((await store.all()).filter(isDevice), now, validId(me) ? me : null));
    }
    if (path.endsWith('/api/owner') && req.method === 'GET') {
      if (!(await ownerOk(req, env))) return json({ error: 'owner key needed' }, 401);
      return json(ownerView((await store.all()).filter(isDevice), now));
    }
    if (path.endsWith('/api/codes') && req.method === 'GET') {
      if (!(await ownerOk(req, env))) return json({ error: 'owner key needed' }, 401);
      const reg = await store.get(CODES);
      return json({ list: reg ? reg.list.slice().reverse() : [] });
    }
    if (path.endsWith('/api/code') && req.method === 'POST') {
      if (!(await ownerOk(req, env))) return json({ error: 'owner key needed' }, 401);
      let b; try { b = JSON.parse(await req.text()); } catch (e) { return json({ error: 'bad json' }, 400); }
      const rq = normReq(b && b.req);
      if (!rq) return json({ error: 'Request ID should look like PC-XXXX-XXXX' }, 400);
      const reg = (await store.get(CODES)) || { codes: true, list: [] };
      let n = Math.floor(Number(b.n)) || 0, repl = false;
      if (n) { if (!reg.list.some(x => x.n === n)) return json({ error: 'No code #' + n + ' to replace' }, 400); repl = true; }
      else n = reg.list.reduce((a, x) => Math.max(a, x.n), 0) + 1;
      if (n > 9999) return json({ error: 'all 9999 numbers used' }, 400);
      const code = await productCode(env.HUB_OWNER_KEY, n, rq);
      const prev = reg.list.find(x => x.n === n);
      const rec = { n, code, req: rq, name: clean(b.name, 40) || (prev && prev.name) || '', email: clean(b.email, 80) || (prev && prev.email) || '', at: now, repl: repl || undefined };
      reg.list.push(rec); reg.last = now;
      await store.put(CODES, reg);
      return json(rec);
    }
    if (path.endsWith('/api/activate') && req.method === 'POST') {
      const text = await req.text(); if (text.length > 1000) return json({ error: 'too big' }, 413);
      let b; try { b = JSON.parse(text); } catch (e) { return json({ error: 'bad json' }, 400); }
      const reg = await store.get(CODES); const rq = normReq(b && b.req);
      const rec = reg && rq && reg.list.find(x => x.req === rq && tidy(x.code) === tidy(b.code));
      if (!rec) return json({ error: 'unknown code' }, 404);
      if (!rec.first) rec.first = now;
      if (now - (rec.seen || 0) > 3600e3) { rec.seen = now; await store.put(CODES, reg); }
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: 'hub error' }, 500);
  }
}

/** An in-memory store (tests and the local dev hub). */
export function memoryStore() {
  const m = new Map();
  return {
    async get(id) { return m.has(id) ? structuredClone(m.get(id)) : null; },
    async put(id, rec) { m.set(id, structuredClone(rec)); },
    async del(id) { m.delete(id); },
    async all() { return [...m.values()].map(r => structuredClone(r)); },
    map: m
  };
}
