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

// Version 3 stores each changed chunk as 1 KB: one material byte, two health bytes and one crack byte per block
// (version 2 stored every pixel: 64 KB a chunk, slow to compress). Version 2 saves still load.
const CB = 256; // blocks per chunk

export async function saveGame(game) {
  const snap = game.snapshot();
  const n = snap.chunks.length, buf = new Uint8Array(n * CB * 4);
  snap.chunks.forEach((c, k) => {
    const o = k * CB * 4;
    for (let b = 0; b < CB; b++) buf[o + b] = c.mat[((b >> 4) << 12) | ((b & 15) << 4)];
    buf.set(new Uint8Array(c.hp.buffer, c.hp.byteOffset, CB * 2), o + CB);
    buf.set(c.wear, o + CB * 3);
  });
  snap.version = 3;
  snap.zipped = canZip;
  snap.cis = snap.chunks.map((c) => c.ci);
  snap.blocks = await gzip(buf);
  delete snap.chunks;
  snap.savedAt = Date.now();
  await tx('readwrite', (s) => s.put(snap, KEY));
  return snap;
}

export async function loadGame() {
  const snap = await tx('readonly', (s) => s.get(KEY));
  if (!snap) return null;
  if (snap.version === 2) { // pixels
    snap.chunks = await Promise.all((snap.chunks || []).map(async (c) => ({
      ci: c.ci, mat: await gunzip(c.mat, snap.zipped), hp: u16(await gunzip(c.hp, snap.zipped)), wear: await gunzip(c.wear, snap.zipped),
    })));
    return snap;
  }
  if (snap.version !== 3) return null; // older saves were made of single pixels, not blocks
  const buf = await gunzip(snap.blocks, snap.zipped);
  snap.chunks = (snap.cis || []).map((ci, k) => {
    const o = k * CB * 4, mat = new Uint8Array(CB * CB);
    for (let b = 0; b < CB; b++) {
      const id = buf[o + b], p0 = ((b >> 4) << 12) | ((b & 15) << 4);
      for (let y = 0; y < 16; y++) mat.fill(id, p0 + (y << 8), p0 + (y << 8) + 16);
    }
    return { ci, mat, hp: u16(buf.subarray(o + CB, o + CB * 3)), wear: buf.slice(o + CB * 3, o + CB * 4) };
  });
  delete snap.blocks;
  return snap;
}

const u16 = (u8) => new Uint16Array(u8.slice().buffer); // block health is stored as 16-bit numbers

export const deleteSave = () => tx('readwrite', (s) => s.delete(KEY));

/** Resolves to the value, or to `fallback` if the promise fails or takes too long. */
export function within(ms, promise, fallback = null) {
  return Promise.race([promise.catch(() => fallback), new Promise((r) => setTimeout(() => r(fallback), ms))]);
}
