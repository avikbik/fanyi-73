// Fānyì 73 backup hub on Netlify Functions (free plan) with Netlify Blobs. Logic: ../../core.mjs.
import { getStore } from '@netlify/blobs';
import { handle } from '../../core.mjs';

const blobStore = () => {
  const s = getStore({ name: 'fanyi-hub-devices', consistency: 'strong' });
  return {
    async get(id) { return s.get(id, { type: 'json' }); },
    async put(id, rec) { await s.setJSON(id, rec); },
    async del(id) { await s.delete(id); },
    async all() {
      const { blobs } = await s.list();
      const out = await Promise.all(blobs.slice(0, 5000).map(b => s.get(b.key, { type: 'json' })));
      return out.filter(Boolean);
    }
  };
};

export default async req => handle(req, blobStore(), { HUB_OWNER_KEY: Netlify.env.get('HUB_OWNER_KEY') });

export const config = { path: '/api/*' };
