// Saves the run in the browser (IndexedDB). Only changed chunks are stored, gzip-compressed;
// everything else is rebuilt from the seed. If storage is blocked, saving is silently skipped.
const DB = 'pixel-quarry', STORE = 'saves', KEY = 'slot1';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode), store = t.objectStore(STORE);
      const req = fn(store);
      t.oncomplete = () => resolve(req?.result);
      t.onerror = () => reject(t.error);
    });
  } finally { db.close(); }
}

const canZip = typeof CompressionStream === 'function';
async function pipe(u8, stream) {
  return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());
}
const gzip = (u8) => (canZip ? pipe(u8, new CompressionStream('gzip')) : u8.slice());
const gunzip = (u8, zipped) => (zipped ? pipe(u8, new DecompressionStream('gzip')) : u8);

export async function saveGame(game) {
  const snap = game.snapshot();
  snap.zipped = canZip;
  snap.chunks = await Promise.all(snap.chunks.map(async (c) => ({
    ci: c.ci, mat: await gzip(c.mat), hp: await gzip(new Uint8Array(c.hp.buffer, c.hp.byteOffset, c.hp.byteLength)), wear: await gzip(c.wear),
  })));
  snap.savedAt = Date.now();
  await tx('readwrite', (s) => s.put(snap, KEY));
  return snap;
}

export async function loadGame() {
  const snap = await tx('readonly', (s) => s.get(KEY));
  if (!snap || snap.version !== 2) return null; // older saves were made of single pixels, not blocks
  snap.chunks = await Promise.all((snap.chunks || []).map(async (c) => ({
    ci: c.ci, mat: await gunzip(c.mat, snap.zipped), hp: u16(await gunzip(c.hp, snap.zipped)), wear: await gunzip(c.wear, snap.zipped),
  })));
  return snap;
}

const u16 = (u8) => new Uint16Array(u8.slice().buffer); // block health is stored as 16-bit numbers

export const deleteSave = () => tx('readwrite', (s) => s.delete(KEY));

/** Resolves to the value, or to `fallback` if the promise fails or takes too long. */
export function within(ms, promise, fallback = null) {
  return Promise.race([promise.catch(() => fallback), new Promise((r) => setTimeout(() => r(fallback), ms))]);
}
