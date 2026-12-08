// Tiny static server for tests. Serves Fānyì 73 at /fanyi-73/ and, when available,
// Hànyǔ 73 at /hanyu-studio/, on one origin, the same way GitHub Pages serves both apps.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.css': 'text/css' };

export async function serve(roots) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const prefix = Object.keys(roots).find(p => url.pathname.startsWith(p));
    if (!prefix) { res.writeHead(404); return res.end(); }
    let rel = normalize(decodeURIComponent(url.pathname.slice(prefix.length)));
    if (rel.startsWith('..')) { res.writeHead(403); return res.end(); }
    let file = join(roots[prefix], rel);
    try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); } catch {}
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
