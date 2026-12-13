// A local hub for tests and development: node hub/dev-server.mjs [port] — keeps everything in memory.
import { createServer } from 'node:http';
import { handle, memoryStore } from './core.mjs';

/** Starts a hub on a free port. Returns { url, store, close, setDown(bool), setSlow(ms), hits }. */
export function startHub({ port = 0, key = 'owner-test-key' } = {}) {
  const store = memoryStore();
  let down = false, slow = 0;
  const hits = [];
  const srv = createServer(async (rq, rs) => {
    const chunks = [];
    for await (const c of rq) chunks.push(c);
    hits.push(rq.method + ' ' + rq.url);
    if (slow) await new Promise(r => setTimeout(r, slow));
    if (down) { rs.writeHead(503, { 'Access-Control-Allow-Origin': '*' }); rs.end('down'); return; }
    const req = new Request('http://hub' + rq.url, { method: rq.method, headers: rq.headers, body: ['GET', 'HEAD'].includes(rq.method) ? undefined : Buffer.concat(chunks) });
    const res = await handle(req, store, { HUB_OWNER_KEY: key });
    rs.writeHead(res.status, Object.fromEntries(res.headers));
    rs.end(Buffer.from(await res.arrayBuffer()));
  });
  return new Promise(ok => srv.listen(port, '127.0.0.1', () => ok({
    url: `http://127.0.0.1:${srv.address().port}`, store, hits,
    setDown: v => { down = v; }, setSlow: ms => { slow = ms; },
    close: () => new Promise(r => { srv.closeAllConnections?.(); srv.close(r); })
  })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const h = await startHub({ port: +process.argv[2] || 7374 });
  console.log('Hub at ' + h.url + '/api/');
}
