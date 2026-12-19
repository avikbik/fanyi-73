// Fānyì 73 main hub on Cloudflare Workers (free plan) with a D1 database. Logic: ../core.mjs.
import { handle } from '../core.mjs';

const d1Store = db => ({
  async get(id) { const r = await db.prepare('SELECT data FROM devices WHERE id = ?').bind(id).first(); return r ? JSON.parse(r.data) : null; },
  async put(id, rec) { await db.prepare('INSERT INTO devices (id, data, last) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, last = excluded.last').bind(id, JSON.stringify(rec), rec.last).run(); },
  async del(id) { await db.prepare('DELETE FROM devices WHERE id = ?').bind(id).run(); },
  async all() { const { results } = await db.prepare('SELECT data FROM devices ORDER BY last DESC LIMIT 5000').all(); return results.map(r => JSON.parse(r.data)); }
});

export default {
  async fetch(req, env, ctx) { return handle(req, d1Store(env.DB), { HUB_OWNER_KEY: env.HUB_OWNER_KEY, waitUntil: p => ctx.waitUntil(p) }); }
};
