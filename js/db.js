// Small key-value store on IndexedDB (holds far more than localStorage,
// so large papers fit). Falls back to memory if IndexedDB is unavailable.
const memory = new Map();
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise(resolve => {
    try {
      const req = indexedDB.open('veracite', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbp;
}

export async function dbGet(key, fallback) {
  const db = await open();
  if (!db) return memory.has(key) ? memory.get(key) : fallback;
  return new Promise(resolve => {
    try {
      const r = db.transaction('kv').objectStore('kv').get(key);
      r.onsuccess = () => resolve(r.result === undefined ? fallback : r.result);
      r.onerror = () => resolve(fallback);
    } catch { resolve(fallback); }
  });
}

export async function dbSet(key, value) {
  const db = await open();
  if (!db) { memory.set(key, value); return true; }
  return new Promise(resolve => {
    try {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch { resolve(false); }
  });
}

export async function dbDel(key) {
  const db = await open();
  if (!db) { memory.delete(key); return true; }
  return new Promise(resolve => {
    try {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch { resolve(false); }
  });
}

export async function storageEstimate() {
  try {
    const e = await navigator.storage?.estimate?.();
    return e ? { used: e.usage || 0, quota: e.quota || 0 } : null;
  } catch { return null; }
}
