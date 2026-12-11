// IndexedDB store for finished analyses, so a game is only analysed once per depth.
// Partial results are saved too: an analysis stopped by the killswitch or by closing the
// page carries on where it left off.

const DB_NAME = "fishfryer";
const DB_VERSION = 1;
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("analysis")) d.createObjectStore("analysis", { keyPath: "key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const tx = d.transaction("analysis", mode);
    const req = fn(tx.objectStore("analysis"));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export const analysisKey = (gameId, engineId, depth) => `${gameId}|${engineId}|d${depth}`;

export function getAnalysis(key) {
  return run("readonly", (s) => s.get(key));
}

// record: { key, positions: [...], complete: bool }
export function putAnalysis(record) {
  return run("readwrite", (s) => s.put({ ...record, savedAt: Date.now() }));
}
