/* ================================================================
 * store.js — IndexedDB 小封装（键值库 katirio / kv）
 * 用途：自动保存草稿（容量比 localStorage 大），浏览器不支持时调用方回退 localStorage
 * ================================================================ */
(function (global) {
  'use strict';

  const DB_NAME = 'katirio';
  const STORE_NAME = 'kv';
  const VERSION = 1;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('no indexedDB')); return; }
      let req;
      try { req = indexedDB.open(DB_NAME, VERSION); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
      req.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
  }

  function run(mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      let tx;
      try { tx = db.transaction(STORE_NAME, mode); } catch (e) { reject(e); return; }
      const store = tx.objectStore(STORE_NAME);
      let req;
      try { req = fn(store); } catch (e) { reject(e); return; }
      let result;
      if (req) req.onsuccess = () => { result = req.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB tx error'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB tx abort'));
    }));
  }

  const Store = {
    available: () => typeof indexedDB !== 'undefined',
    get: (key) => run('readonly', s => s.get(key)),
    set: (key, value) => run('readwrite', s => s.put(value, key)).then(() => true),
    del: (key) => run('readwrite', s => s.delete(key)).then(() => true)
  };

  global.MCStore = Store;
  if (typeof module !== 'undefined' && module.exports) module.exports = Store;
})(typeof window !== 'undefined' ? window : globalThis);
