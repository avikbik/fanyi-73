/* Voice pack manager for Fānyì 73 (page side): lists the packs in models/manifest.json, downloads them with
   progress, checks every file's SHA-256, joins split files, and keeps them on the device in VoiceStore. */
(function (root) {
  'use strict';
  const S = root.VoiceStore;
  let manifest = null;

  async function getManifest(force) {
    if (manifest && !force) return manifest;
    try {
      const r = await fetch('models/manifest.json', { cache: 'no-cache' });
      if (r.ok) { manifest = await r.json(); localStorage.setItem('fanyi-voice-manifest', JSON.stringify(manifest)); return manifest; }
    } catch (e) {}
    try { manifest = JSON.parse(localStorage.getItem('fanyi-voice-manifest') || 'null'); } catch (e) {}
    return manifest || { packs: [] };
  }

  async function status() {
    const m = await getManifest();
    const have = new Map((await S.allPacks()).map(p => [p.id, p]));
    return m.packs.map(p => {
      const h = have.get(p.id);
      return { ...p, installed: !!h, current: !!h && h.revision === p.revision && h.bytes === p.bytes, installedAt: h && h.at };
    });
  }

  const hex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

  async function fetchBytes(url, onBytes, signal) {
    const r = await fetch(url, { cache: 'no-cache', signal });
    if (!r.ok) throw new Error(`Download failed (${r.status}) for ${url.split('/').pop()}`);
    const reader = r.body.getReader(), chunks = [];
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); onBytes(value.length); }
    return new Blob(chunks);
  }

  /** Bytes to download for a pack (packs are sent compressed; older manifests had plain files). */
  const dlBytes = (p) => p.dl || p.bytes;
  const fileDl = (f) => f.gz ? f.gz.bytes : f.bytes;

  // Older browsers without DecompressionStream unpack with fflate (vendor/fflate.js, loaded only then).
  let fflateP = null;
  function loadFflate() {
    if (root.fflate) return Promise.resolve();
    return fflateP || (fflateP = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'vendor/fflate.js';
      s.onload = () => res(); s.onerror = () => { fflateP = null; rej(new Error('Couldn’t load the unpacker. Check the connection and try again.')); };
      document.head.appendChild(s);
    }));
  }
  async function gunzip(blob) {
    if (typeof DecompressionStream === 'function') return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).blob();
    await loadFflate();
    return new Promise((res, rej) => {
      const out = [], g = new root.fflate.Gunzip((chunk, last) => { out.push(chunk); if (last) res(new Blob(out)); });
      const rd = blob.stream().getReader();
      (async () => { for (;;) { const { done, value } = await rd.read(); if (done) { g.push(new Uint8Array(0), true); break; } g.push(value); } })().catch(rej);
    });
  }
  const isGz = async (blob) => { const b = new Uint8Array(await blob.slice(0, 2).arrayBuffer()); return b[0] === 0x1f && b[1] === 0x8b; };

  /** Downloads one pack. onProgress(done, total) in bytes downloaded. Throws on a checksum mismatch.
      Files come compressed (name.gz, or name.gz.partN) and are unpacked here; the check is on the unpacked file, so it
      is exactly the file that was checked before packs were compressed.
      Each finished piece is kept, so if the connection drops, the next try continues from there. The pack only
      replaces the one on the device once every file is in and checked, all in one step. */
  async function download(id, onProgress, signal) {
    const m = await getManifest(true), p = m.packs.find(x => x.id === id);
    if (!p) throw new Error('Unknown pack ' + id);
    const stage = '~staging/' + id + '/', have = new Set(await S.listKeys(stage));
    let done = 0;
    const total = dlBytes(p), tick = (n) => { done += n; onProgress && onProgress(Math.min(done, total), total); };
    const moves = [];
    for (const f of p.files) {
      const key = stage + f.sha256;
      if (have.has(key)) { tick(fileDl(f)); moves.push([key, f.name]); continue; }
      // Compressed pieces are kept under their own names (#z0, #z1…), never mixed with plain pieces from before.
      const names = f.gz ? (f.gz.parts || [f.name + '.gz']) : (f.parts || [f.name]), tag = f.gz ? '#z' : '#', parts = [];
      for (let i = 0; i < names.length; i++) {
        const pk = key + tag + i;
        let b = have.has(pk) ? await S.getFile(pk) : null;
        if (b) tick(b.size);
        else { b = await fetchBytes(`models/${id}/${names[i]}`, tick, signal); if (names.length > 1) await S.putFile(pk, b); }
        parts.push(b);
      }
      let blob = new Blob(parts);
      // A server that unpacks .gz files by itself hands over the plain file: then there is nothing to unpack.
      if (f.gz && blob.size && await isGz(blob)) {
        try { blob = blob.size === f.gz.bytes ? await gunzip(blob) : null; } catch (e) { blob = null; }
        if (!blob) { await S.deleteKeys(key); throw new Error(`${f.name} didn’t download completely. Try again.`); }
      }
      if (blob.size !== f.bytes || hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())) !== f.sha256) {
        await S.deleteKeys(key);
        throw new Error(`${f.name} didn’t pass its check. Try again.`);
      }
      await S.putFile(key, blob); await S.deleteKeys(key + '#');
      moves.push([key, f.name]);
    }
    await S.commitPack(id, moves, { id, revision: p.revision, bytes: p.bytes, at: Date.now() });
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }

  /** Bytes already downloaded towards a pack (kept from a stopped download), counted as download bytes. */
  async function staged(id) {
    const m = await getManifest(), p = m.packs.find(x => x.id === id); if (!p) return 0;
    const keys = new Set(await S.listKeys('~staging/' + id + '/'));
    return p.files.reduce((a, f) => a + (keys.has('~staging/' + id + '/' + f.sha256) ? fileDl(f) : 0), 0);
  }

  async function remove(id) { await S.deletePack(id); await S.deleteKeys('~staging/' + id + '/'); }

  /** Removes packs the app no longer uses (for example a replaced speech model), to free space. */
  async function cleanup() {
    const m = await getManifest(), ids = new Set(m.packs.map(p => p.id)), gone = [];
    if (!m.packs.length) return gone;
    for (const p of await S.allPacks()) if (!ids.has(p.id)) { await S.deletePack(p.id); gone.push(p.id); }
    // Pieces of stopped downloads that no current pack needs any more
    const want = new Set(m.packs.flatMap(p => p.files.map(f => '~staging/' + p.id + '/' + f.sha256)));
    for (const k of await S.listKeys('~staging/')) if (!want.has(String(k).split('#')[0])) await S.deleteKeys(k);
    return gone;
  }

  async function storage() {
    try { const e = await navigator.storage.estimate(); return { used: e.usage || 0, quota: e.quota || 0 }; } catch (e) { return null; }
  }

  root.VoicePacks = { getManifest, status, download, remove, cleanup, storage, staged, dlBytes };
})(typeof self !== 'undefined' ? self : this);
