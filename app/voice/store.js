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
  root.VoiceStore = api;
})(typeof self !== 'undefined' ? self : this);
