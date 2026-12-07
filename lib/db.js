// Biblioteca local do Picote (IndexedDB). Nada sai do computador.
// takes: dados de cada gravação (nome, site, corte, fatias, efeitos…)
// audio: as amostras (Float32Array por canal)
// stems: as partes separadas (vozes, bateria, baixo, resto)
(function (global) {
  'use strict';
  const NAME = 'picote';
  const VERSION = 1;
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('takes')) {
          const s = db.createObjectStore('takes', { keyPath: 'id' });
          s.createIndex('createdAt', 'createdAt');
        }
        if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('stems')) db.createObjectStore('stems', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function tx(store, mode, fn) {
    return open().then(
      (db) =>
        new Promise((resolve, reject) => {
          const t = db.transaction(store, mode);
          const s = t.objectStore(store);
          let out;
          Promise.resolve(fn(s)).then((r) => (out = r));
          t.oncomplete = () => resolve(out);
          t.onerror = () => reject(t.error);
          t.onabort = () => reject(t.error);
        }),
    );
  }

  const req2p = (r) => new Promise((res, rej) => ((r.onsuccess = () => res(r.result)), (r.onerror = () => rej(r.error))));

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  const api = {
    newId,
    async putTake(take) {
      await tx('takes', 'readwrite', (s) => s.put(take));
      return take;
    },
    getTake(id) {
      return tx('takes', 'readonly', (s) => req2p(s.get(id)));
    },
    async updateTake(id, patch) {
      let out = null;
      await tx('takes', 'readwrite', async (s) => {
        const cur = await req2p(s.get(id));
        if (!cur) return;
        out = Object.assign(cur, patch);
        s.put(out);
      });
      return out;
    },
    listTakes() {
      return tx('takes', 'readonly', (s) => req2p(s.getAll())).then((all) =>
        (all || []).sort((a, b) => b.createdAt - a.createdAt),
      );
    },
    putAudio(id, sampleRate, data) {
      return tx('audio', 'readwrite', (s) => s.put({ id, sampleRate, data }));
    },
    getAudio(id) {
      return tx('audio', 'readonly', (s) => req2p(s.get(id)));
    },
    putStems(rec) {
      return tx('stems', 'readwrite', (s) => s.put(rec));
    },
    getStems(id) {
      return tx('stems', 'readonly', (s) => req2p(s.get(id)));
    },
    deleteStems(id) {
      return tx('stems', 'readwrite', (s) => s.delete(id));
    },
    async deleteTake(id) {
      await tx('takes', 'readwrite', (s) => s.delete(id));
      await tx('audio', 'readwrite', (s) => s.delete(id));
      await tx('stems', 'readwrite', (s) => s.delete(id));
    },
    setMeta(k, v) {
      return tx('meta', 'readwrite', (s) => s.put({ k, v }));
    },
    getMeta(k) {
      return tx('meta', 'readonly', (s) => req2p(s.get(k))).then((r) => (r ? r.v : undefined));
    },
    async usage() {
      if (!global.navigator?.storage?.estimate) return null;
      return navigator.storage.estimate();
    },
  };

  global.PicoteDB = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
