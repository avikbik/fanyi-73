// The hub service (hub/core.mjs): what it accepts, what it keeps, who can read what.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, memoryStore, normalise, week, clean } from '../hub/core.mjs';

const KEY = 'correct horse battery staple';
const call = (store, method, path, body, headers = {}, now = Date.now()) =>
  handle(new Request('https://hub.test' + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body == null ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), store, { HUB_OWNER_KEY: KEY }, now);
const sum = (id, extra = {}) => ({ v: 1, id, app: 'abc1234', dev: 'android', inst: true, share: { cls: false, own: false }, ...extra });
const prog = { streak: 9, known: { zh: 1284, en: 402, ls: 0, gr: 55 }, days: Array.from({ length: 28 }, (_, i) => [i, 1]), book: 'NPCR', lesson: 'Lesson 18', books: [{ n: 'NPCR', k: 812, t: 1470 }] };

test('Sync keeps only the anonymous count unless the learner agreed to share', async () => {
  const s = memoryStore(), now = 1e12;
  let r = await call(s, 'POST', '/api/sync', sum('device-aaaaaaaa', { name: 'Ravi', p: prog }), {}, now);
  assert.equal(r.status, 200);
  const rec = await s.get('device-aaaaaaaa');
  assert.deepEqual(Object.keys(rec).sort(), ['app', 'dev', 'first', 'id', 'inst', 'last', 'share'], 'no name, no progress without consent');
  r = await call(s, 'POST', '/api/sync', sum('device-aaaaaaaa', { share: { cls: true, own: false }, name: '<b>Ravi</b>\n', p: prog }), {}, now + 5000);
  assert.equal((await r.json()).skipped, 'too soon', 'a second summary within 20 s is ignored');
  await call(s, 'POST', '/api/sync', sum('device-aaaaaaaa', { share: { cls: true, own: false }, name: '<b>Ravi</b>\n', p: prog }), {}, now + 60e3);
  const r2 = await s.get('device-aaaaaaaa');
  assert.equal(r2.name, 'bRavi/b', 'tags and control characters stripped');
  assert.equal(r2.p.known.zh, 1284);
  assert.equal(r2.first, now, 'first seen is kept');
  assert.equal(r2.last, now + 60e3);
});

test('Bad input is refused', async () => {
  const s = memoryStore();
  assert.equal((await call(s, 'POST', '/api/sync', '{nope')).status, 400);
  assert.equal((await call(s, 'POST', '/api/sync', sum('short'))).status, 400, 'id too short');
  assert.equal((await call(s, 'POST', '/api/sync', sum('BAD ID with spaces!'))).status, 400);
  assert.equal((await call(s, 'POST', '/api/sync', 'x'.repeat(17000))).status, 413);
  assert.equal((await call(s, 'GET', '/api/nothing')).status, 404);
  const n = normalise(sum('device-bbbbbbbb', { dev: 'toaster', share: { cls: true }, name: '', p: { known: { zh: -5, en: 'lots' }, days: [[1e9, 2]], streak: 3.7 } }), 1);
  assert.equal(n.dev, 'other');
  assert.equal(n.name, 'A learner');
  assert.deepEqual(n.p.known, { zh: 0, en: 0, ls: 0, gr: 0 });
  assert.deepEqual(n.p.days, [[5000, 2]]);
  assert.equal(n.p.streak, 3);
  assert.equal(clean('a\u0000b  c', 10), 'ab c');
  assert.equal(s.map.size, 0, 'nothing stored');
});

test('Learners this week: only learners who chose to show progress, ranked by cards answered this week', async () => {
  const s = memoryStore(), now = 2e12, D = 864e5;
  await call(s, 'POST', '/api/sync', sum('device-ravi0000', { share: { cls: true, own: true }, name: 'Ravi', p: { ...prog, days: [[100, 10]] } }), {}, now);
  await call(s, 'POST', '/api/sync', sum('device-anita000', { share: { cls: true, own: false }, name: 'Anita', p: { ...prog, days: [[50, 5]] } }), {}, now);
  await call(s, 'POST', '/api/sync', sum('device-owneronly', { share: { cls: false, own: true }, name: 'Private', p: prog }), {}, now);
  await call(s, 'POST', '/api/sync', sum('device-anon0000'), {}, now);
  await call(s, 'POST', '/api/sync', sum('device-old00000', { share: { cls: true, own: false }, name: 'Gone', p: prog }), {}, now - 8 * D);
  const c = await (await call(s, 'GET', '/api/class?me=device-anita000', null, {}, now)).json();
  assert.deepEqual(c.top.map(r => r.name), ['Ravi', 'Anita'], 'owner-only, anonymous and week-old learners are not listed');
  assert.equal(c.learners, 2);
  assert.equal(c.cards, 165);
  assert.equal(c.top[1].me, true);
  assert.equal(c.top[0].id, undefined, 'device ids are never sent');
  assert.match(c.top[0].k, /^[a-z0-9]+$/, 'a short tag joins the two hubs\' lists');
  assert.ok(!JSON.stringify(c).includes('device-ravi0000'));
  assert.equal(week({ last: now - 2 * D, p: { days: [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8]] } }, now), 2 * (4 + 5 + 6 + 7 + 8), 'sent 2 days ago: its last 5 days count');
});

test('Owner view needs the owner key and shows names only where the learner agreed', async () => {
  const s = memoryStore(), now = 3e12;
  await call(s, 'POST', '/api/sync', sum('device-ravi0000', { share: { cls: true, own: true }, name: 'Ravi', p: prog }), {}, now);
  await call(s, 'POST', '/api/sync', sum('device-anon0000', { name: 'Secret', p: prog, dev: 'windows', inst: false }), {}, now);
  assert.equal((await call(s, 'GET', '/api/owner', null, {}, now)).status, 401);
  assert.equal((await call(s, 'GET', '/api/owner', null, { 'X-Owner-Key': 'wrong' }, now)).status, 401);
  const o = await (await call(s, 'GET', '/api/owner', null, { 'X-Owner-Key': KEY }, now)).json();
  assert.deepEqual([o.devices, o.installed, o.today, o.week, o.sharing], [2, 1, 2, 2, 1]);
  assert.deepEqual(o.versions, { abc1234: 2 });
  const anon = o.list.find(r => r.id === 'device-anon0000');
  assert.equal(anon.name, undefined); assert.equal(anon.p, undefined); assert.equal(anon.dev, 'windows');
  assert.equal(o.list.find(r => r.id === 'device-ravi0000').p.known.zh, 1284);
  // Delete my shared data
  await call(s, 'POST', '/api/forget', { id: 'device-ravi0000' });
  assert.equal(await s.get('device-ravi0000'), null);
});

test('Browsers on any address may call the hub (CORS), including the owner key header', async () => {
  const r = await call(memoryStore(), 'OPTIONS', '/api/sync', null);
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(r.headers.get('Access-Control-Allow-Headers'), /X-Owner-Key/);
  assert.equal((await call(memoryStore(), 'GET', '/api/ping')).status, 200);
});
