// Sends every voice pack compressed: each pack file in the built site is replaced by a gzip copy (name.gz, split into
// name.gz.part0, .part1… when over 95 MB, like the plain files). The phone unpacks each file as it downloads
// (app/voice/packs.js) and then checks the SHA-256 of the UNPACKED file, which is the same as before, so packs already
// on a phone stay valid and the models themselves are byte for byte the same.
// In models/manifest.json each file gets gz: { bytes, parts? } and each pack dl = the bytes to download.
// Old translator packs (legacy) are left as they are: they are never downloaded again.
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { gzip, constants } from 'node:zlib';
import { promisify } from 'node:util';

const gz = promisify(gzip);
const PART = 95 * 1024 * 1024;

export async function gzipPacks(out) {
  const mf = `${out}/models/manifest.json`;
  let manifest;
  try { manifest = JSON.parse(readFileSync(mf, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const jobs = [];
  for (const p of manifest.packs) {
    if (p.legacy) continue;
    for (const f of p.files) jobs.push((async () => {
      const dir = `${out}/models/${p.id}/`;
      const names = (f.parts || [f.name]).map(x => x.name || x);
      const raw = Buffer.concat(names.map(n => readFileSync(dir + n)));
      if (raw.length !== f.bytes) throw new Error(`${p.id}/${f.name}: ${raw.length} bytes, manifest says ${f.bytes}`);
      const z = await gz(raw, { level: 9, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY });
      if (z.length > raw.length * 0.97) return; // already compressed (for example the stroke data): sent as it is
      for (const n of names) rmSync(dir + n);
      const parts = [];
      if (z.length > PART) for (let i = 0, o = 0; o < z.length; i++, o += PART) { const n = `${f.name}.gz.part${i}`; writeFileSync(dir + n, z.subarray(o, o + PART)); parts.push(n); }
      else writeFileSync(dir + f.name + '.gz', z);
      f.gz = { bytes: z.length, ...(parts.length ? { parts } : {}) };
    })());
  }
  await Promise.all(jobs);
  for (const p of manifest.packs) if (!p.legacy) p.dl = p.files.reduce((a, f) => a + (f.gz ? f.gz.bytes : f.bytes), 0);
  writeFileSync(mf, JSON.stringify(manifest, null, 2));
  return manifest.packs.filter(p => !p.legacy).map(p => [p.id, p.bytes, p.dl]);
}
