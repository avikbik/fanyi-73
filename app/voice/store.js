/* Voice pack storage for Fānyì 73, shared by the page and the voice workers.
   Files live in their own browser database, "fanyi-73-models", apart from decks and progress. */
(function (root) {
  'use strict';
  let dbp = null;
  function db() {
    return dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('fanyi-73-models', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('files'); r.result.createObjectStore('packs'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('blocked'));
    }));
  }
  const tx = (store, mode, fn) => db().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store); let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted'));
  }));
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const api = {
    getFile: (key) => db().then(d => req(d.transaction('files').objectStore('files').get(key))),
    putFile: (key, blob) => tx('files', 'readwrite', s => { s.put(blob, key); }),
    getPack: (id) => db().then(d => req(d.transaction('packs').objectStore('packs').get(id))),
    allPacks: () => db().then(d => req(d.transaction('packs').objectStore('packs').getAll())),
    putPack: (id, info) => tx('packs', 'readwrite', s => { s.put(info, id); }),
    deletePack: (id) => db().then(d => new Promise((res, rej) => {
      const t = d.transaction(['files', 'packs'], 'readwrite');
      // Every file of the pack, including ones an older version of the pack had.
      t.objectStore('files').delete(IDBKeyRange.bound(id + '/', id + '/\uffff'));
      t.objectStore('packs').delete(id);
      t.oncomplete = () => res(); t.onerror = () => rej(t.error);
    })),
  };
  // Downloads are first kept under '~staging/<pack>/…' (each finished, checked piece is kept, so a broken download
  // continues where it stopped). commitPack then swaps the whole pack in one step, so a pack is never half old, half new.
  api.listKeys = (prefix) => db().then(d => req(d.transaction('files').objectStore('files').getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'))));
  api.deleteKeys = (prefix) => tx('files', 'readwrite', s => { s.delete(IDBKeyRange.bound(prefix, prefix + '\uffff')); });
  api.commitPack = (id, moves, info) => db().then(d => new Promise((res, rej) => {
    // moves: [[stagingKey, finalName]]. Everything happens in one transaction: all or nothing.
    const t = d.transaction(['files', 'packs'], 'readwrite'), fs = t.objectStore('files');
    const blobs = new Array(moves.length); let got = 0;
    const put = () => {
      fs.delete(IDBKeyRange.bound(id + '/', id + '/\uffff'));
      moves.forEach(([, name], i) => fs.put(blobs[i], id + '/' + name));
      fs.delete(IDBKeyRange.bound('~staging/' + id + '/', '~staging/' + id + '/\uffff'));
      t.objectStore('packs').put(info, id);
    };
    moves.forEach(([key], i) => { const q = fs.get(key); q.onsuccess = () => {
      if (!q.result) { t.abort(); return; }
      blobs[i] = q.result; if (++got === moves.length) put();
    }; });
    if (!moves.length) put();
    t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('The pack couldn’t be saved. Try again.'));
  }));
  root.VoiceStore = api;
})(typeof self !== 'undefined' ? self : this);
