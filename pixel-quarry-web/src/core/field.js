// The 10,000,000-pixel field, stored as 160 chunks of 256×256 bytes.
import { W, H, CS, SHIFT, MASK, CX, CY } from '../config.js';
import { AIR, BEDROCK, TNT, CORE, HP } from './materials.js';

const MAX_EVENTS = 6000;

export class Field {
  constructor() {
    this.mat = new Array(CX * CY).fill(null); // null = not generated yet
    this.hp = new Array(CX * CY).fill(null);
    this.wear = new Array(CX * CY).fill(null); // visual damage 0..255 per pixel (cracks, bruises)
    this.touched = new Uint8Array(CX * CY);    // chunks changed since generation (these get saved)
    this.blasts = [];                          // pending TNT explosions: x, y, r, x, y, r…
    this.blastLog = [];                        // explosions this frame, for effects and sound
    this.ready = new Uint8Array(CX * CY);
    this.dirtyFlag = new Uint8Array(CX * CY);
    this.dirtyList = [];
    // Broken-pixel events for this frame (x, y, material), read by effects and sound.
    this.events = new Int32Array(MAX_EVENTS * 3);
    this.eventCount = 0;
    this.mined = 0;       // pixels destroyed in total
    this.deepest = 0;     // deepest y where a pixel was destroyed
    this.coreReached = null; // where the first core pixel broke: the goal
  }

  setChunk(ci, mat, hp, wear = new Uint8Array(CS * CS)) {
    this.mat[ci] = mat;
    this.hp[ci] = hp;
    this.wear[ci] = wear;
    this.ready[ci] = 1;
    this.markDirty(ci);
  }

  markDirty(ci) {
    if (!this.dirtyFlag[ci]) { this.dirtyFlag[ci] = 1; this.dirtyList.push(ci); }
  }

  /** Material at (x, y). Outside the field and in chunks not yet generated it is solid. */
  get(x, y) {
    if (x < 0 || y < 0 || x >= W || y >= H) return BEDROCK;
    const c = this.mat[(y >> SHIFT) * CX + (x >> SHIFT)];
    return c === null ? BEDROCK : c[((y & MASK) << SHIFT) | (x & MASK)];
  }

  /** Hits a pixel. Returns the material id if it broke, otherwise 0. */
  damage(x, y, dmg) {
    if (x < 0 || y < 0 || x >= W || y >= H) return 0;
    const ci = (y >> SHIFT) * CX + (x >> SHIFT);
    const m = this.mat[ci];
    if (m === null) return 0;
    const li = ((y & MASK) << SHIFT) | (x & MASK);
    const id = m[li];
    if (id === AIR || id === BEDROCK) return 0;
    const h = this.hp[ci];
    const left = h[li] - dmg;
    this.touched[ci] = 1;
    this.markDirty(ci);
    if (left > 0) {
      h[li] = left;
      const w = 255 - Math.floor((255 * left) / HP[id]); // fraction of HP lost → cracks
      if (w > this.wear[ci][li]) this.wear[ci][li] = w;
      return 0;
    }
    m[li] = AIR;
    this.wear[ci][li] = 0;
    this.mined++;
    if (y > this.deepest) this.deepest = y;
    if (this.eventCount < MAX_EVENTS) {
      const e = this.eventCount++ * 3;
      this.events[e] = x; this.events[e + 1] = y; this.events[e + 2] = id;
    }
    if (id === TNT) this.blasts.push(x, y, 18);
    if (id === CORE && y >= H - 6 && !this.coreReached) this.coreReached = { x, y }; // the center of the Earth
    return id;
  }

  /** Visual only: darkens and cracks rock around an impact so craters read clearly. */
  bruise(cx, cy, r, amount) {
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.floor(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.floor(cy + r));
    const r2 = r * r;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        if (dx * dx + dy * dy > r2) continue;
        const ci = (y >> SHIFT) * CX + (x >> SHIFT);
        const m = this.mat[ci];
        if (m === null) continue;
        const li = ((y & MASK) << SHIFT) | (x & MASK);
        const id = m[li];
        if (id === AIR || id === BEDROCK) continue;
        const wr = this.wear[ci];
        if (wr[li] < 170) { wr[li] = Math.min(170, wr[li] + amount); this.markDirty(ci); this.touched[ci] = 1; }
      }
    }
  }

  /** Blows a round hole. Returns material ids broken via onBreak(id). Chains into other TNT. */
  explode(cx, cy, r, dmg, onBreak) {
    this.blastLog.push(cx, cy, r);
    const r2 = r * r, inner2 = (r * 0.75) ** 2;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        // inner part is cleared, the outer ring takes heavy damage
        const id = this.damage(x, y, d2 < inner2 ? 255 : dmg * 4);
        if (id) onBreak(id);
      }
    }
    this.bruise(cx, cy, r + 6, 90);
  }

  clearEvents() { this.eventCount = 0; this.blastLog.length = 0; }
}

export { CS };
