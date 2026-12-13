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

/** Handles one request. store: { get(id), put(id, rec), del(id), all() }; env: { HUB_OWNER_KEY }. */
export async function handle(req, store, env = {}, now = Date.now()) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    if (path.endsWith('/api/ping')) return json({ ok: true, at: now });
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
      return json(classView(await store.all(), now, validId(me) ? me : null));
    }
    if (path.endsWith('/api/owner') && req.method === 'GET') {
      if (!(await ownerOk(req, env))) return json({ error: 'owner key needed' }, 401);
      return json(ownerView(await store.all(), now));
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
