// Saves the run in the browser (IndexedDB). Only changed chunks are stored, gzip-compressed;
// everything else is rebuilt from the seed. If storage is blocked, saving is silently skipped.
const DB = 'pixel-quarry', STORE = 'saves', KEY = 'slot1', BACKUP = 'slot1-backup';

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
  // two generations: the previous save moves to the backup slot in the same transaction, so a bad
  // or interrupted write can never take the last good save with it
  await tx('readwrite', (s) => {
    const prev = s.get(KEY);
    prev.onsuccess = () => { if (prev.result) s.put(prev.result, BACKUP); s.put(snap, KEY); };
    return prev;
  });
  return snap;
}

/** True if a stored save looks whole enough to load. */
function valid(snap) {
  return !!snap && typeof snap === 'object' && Number.isFinite(snap.seed) && snap.eco && typeof snap.eco === 'object'
    && Number.isFinite(snap.eco.coins) && (snap.version === 2 ? Array.isArray(snap.chunks) : snap.version === 3 && Array.isArray(snap.cis) && snap.blocks);
}

/** Loads the save; if it is damaged, the backup from the save before it. */
export async function loadGame() {
  try {
    const snap = await unpack(await tx('readonly', (s) => s.get(KEY)));
    if (snap) return snap;
  } catch { /* damaged: try the backup */ }
  try { const b = await unpack(await tx('readonly', (s) => s.get(BACKUP))); if (b) b.fromBackup = true; return b; } catch { return null; }
}

async function unpack(snap) {
  if (!snap) return null;
  if (!valid(snap)) throw new Error('damaged save');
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

export const deleteSave = () => tx('readwrite', (s) => { s.delete(BACKUP); return s.delete(KEY); });

// ── export and import: a save as a small text file you can keep or move to another browser ──
const b64 = (u8) => { let t = ''; for (let i = 0; i < u8.length; i += 0x8000) t += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(t); };
const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

/** The stored save as JSON text (null if there is none). */
export async function exportSave() {
  const snap = await tx('readonly', (s) => s.get(KEY));
  if (!snap) return null;
  return JSON.stringify({ app: 'pixel-quarry', ...snap, blocks: snap.blocks ? b64(snap.blocks) : undefined });
}

/** Stores a save from exported text. Throws if the text is not a Pixel Quarry save. */
export async function importSave(text) {
  const data = JSON.parse(text);
  if (data.app !== 'pixel-quarry') throw new Error('Not a Pixel Quarry save');
  delete data.app;
  if (typeof data.blocks === 'string') data.blocks = unb64(data.blocks);
  if (!valid(data) || data.version !== 3) throw new Error('This save file is damaged or too old');
  await unpack({ ...data, blocks: data.blocks.slice() }); // must decode before it replaces anything
  await tx('readwrite', (s) => s.put(data, KEY));
}

/** Holds the save lock for this tab: only one open tab saves, so two tabs never overwrite each other.
 *  Resolves to true if this tab may save. */
export function claimSaveLock() {
  if (!navigator.locks?.request) return Promise.resolve(true);
  return new Promise((resolve) => {
    navigator.locks.request('pixel-quarry-save', { ifAvailable: true }, (lock) => {
      resolve(!!lock);
      return lock ? new Promise(() => {}) : null; // keep it until the tab closes
    }).catch(() => resolve(true));
  });
}

/** Resolves to the value, or to `fallback` if the promise fails or takes too long. */
export function within(ms, promise, fallback = null) {
  return Promise.race([promise.catch(() => fallback), new Promise((r) => setTimeout(() => r(fallback), ms))]);
}
