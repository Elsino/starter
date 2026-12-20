// The 10,000,000-pixel field, stored as 160 chunks of 256×256 bytes.
import { W, H, CS, SHIFT, MASK, CX, CY } from '../config.js';
import { AIR, BEDROCK } from './materials.js';

const MAX_EVENTS = 6000;

export class Field {
  constructor() {
    this.mat = new Array(CX * CY).fill(null); // null = not generated yet
    this.hp = new Array(CX * CY).fill(null);
    this.ready = new Uint8Array(CX * CY);
    this.dirtyFlag = new Uint8Array(CX * CY);
    this.dirtyList = [];
    // Broken-pixel events for this frame (x, y, material), read by effects and sound.
    this.events = new Int32Array(MAX_EVENTS * 3);
    this.eventCount = 0;
    this.mined = 0;       // pixels destroyed in total
    this.deepest = 0;     // deepest y where a pixel was destroyed
  }

  setChunk(ci, mat, hp) {
    this.mat[ci] = mat;
    this.hp[ci] = hp;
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
    if (left > 0) { h[li] = left; return 0; }
    m[li] = AIR;
    this.markDirty(ci);
    this.mined++;
    if (y > this.deepest) this.deepest = y;
    if (this.eventCount < MAX_EVENTS) {
      const e = this.eventCount++ * 3;
      this.events[e] = x; this.events[e + 1] = y; this.events[e + 2] = id;
    }
    return id;
  }

  clearEvents() { this.eventCount = 0; }
}

export { CS };
