// Checks whether a web page is a copy of Fānyì 73: downloads the page and its scripts, finds the hidden ownership
// stamps (tools/stamp.mjs) and checks their signatures against the official app's key.
//   node tools/check-copy.mjs <address of the copy> [official address]
// Run by the "Check a copy" GitHub workflow (Actions → Check a copy → Run workflow), which shows the result.
import { findStamps, readStamp } from './stamp.mjs';
import { appendFileSync } from 'node:fs';

const OFFICIAL = process.argv[3] || 'https://avikbik.github.io/fanyi-73/';
const NAMES = ['hub.js', 'guard.js', 'hub-config.js', 'review.js', 'drills.js', 'drills-data.js', 'progress.js', 'sw.js', 'licence.js', 'edition.js', 'access.js'];

async function get(u) {
  try { const r = await fetch(u, { redirect: 'follow', headers: { 'User-Agent': 'Fanyi73-copy-check' } }); return r.ok ? await r.text() : ''; } catch (e) { return ''; }
}
/** All stamps on a page: in the page itself and in its scripts (the ones it names plus the app's usual files). */
export async function scan(page) {
  const base = new URL(page), html = await get(page), files = { [page]: html };
  const srcs = new Set([...html.matchAll(/<script[^>]*\bsrc=["']?([^"' >]+)/gi)].map(m => m[1]).concat(NAMES));
  for (const s of srcs) { let u; try { u = new URL(s, base).href; } catch (e) { continue; } if (!(u in files)) files[u] = await get(u); }
  const found = [];
  for (const [u, t] of Object.entries(files)) for (const s of findStamps(t)) found.push({ file: u, token: s });
  return { reached: !!html, found };
}

export async function check(copy, official = OFFICIAL) {
  const off = await scan(official);
  const pubs = new Set(off.found.map(f => readStamp(f.token)).filter(r => r.ok).map(r => r.pub));
  const pub = [...pubs][0] || process.env.FANYI_OWNER_PUBLIC_KEY || '';
  const c = await scan(copy);
  const rows = c.found.map(f => ({ ...f, ...readStamp(f.token, pub) }));
  return { copy, reached: c.reached, officialKey: pub, rows, proven: rows.some(r => r.owner) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const copy = process.argv[2];
  if (!copy || !/^https?:\/\//.test(copy)) { console.error('Give the address of the copy, starting with https://'); process.exit(2); }
  const r = await check(copy);
  const L = [`# Check a copy: ${copy}`, ''];
  if (!r.reached) L.push('⚠ The page could not be opened. Check the address, or the site may be down.');
  else if (!r.rows.length) L.push('No Fānyì 73 ownership stamps found on this page. It may not be a copy, or the stamps were removed (compare it by eye with the official app).');
  else {
    L.push(r.proven ? `✅ **This is a copy of Bikash Thapa's Fānyì 73.** ${r.rows.filter(x => x.owner).length} signed ownership stamp(s) found that only Bikash's build can make.` : '⚠ Ownership stamps found, but none is signed with the official key (an unsigned test build, or the stamps were changed).', '');
    const seen = new Set();
    for (const x of r.rows) {
      const n = x.note || {}, k = x.token;
      if (seen.has(k)) continue; seen.add(k);
      L.push(`- Build ${n.b || '?'} made ${n.d || '?'} for ${n.o || '?'}${n.c ? ` (code version https://github.com/avikbik/fanyi-73/commit/${n.c})` : ''}: ${x.owner ? 'signature matches the official key' : x.ok ? 'signed with a DIFFERENT key' : x.unsigned ? 'unsigned' : 'signature does not match'}`);
    }
    L.push('', 'Found in: ' + [...new Set(r.rows.map(x => x.file))].join(', '));
  }
  L.push('', `Official key: ${r.officialKey || 'not found (official site unreachable?)'}`);
  const out = L.join('\n');
  console.log(out);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, out + '\n');
}
