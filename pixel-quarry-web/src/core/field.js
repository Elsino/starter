// The field: 10,000,000 pixels in 160 chunks of 256×256 bytes, grouped into 16×16 blocks.
// Every pixel of a block holds the same material; health and cracks are kept per block,
// so a block cracks bit by bit and then breaks out whole.
import { W, H, CS, SHIFT, MASK, CX, CY, BLOCK, BSHIFT, BPC } from '../config.js';
import { AIR, BEDROCK, TNT, CORE, blockHp } from './materials.js';

const MAX_EVENTS = 6000;
const BPC_SHIFT = SHIFT - BSHIFT; // log2(blocks per chunk side)
export const TNT_RADIUS = 40;

export class Field {
  constructor() {
    this.mat = new Array(CX * CY).fill(null);  // material per pixel; null = not generated yet
    this.hp = new Array(CX * CY).fill(null);   // health per block (Uint16, BPC×BPC per chunk)
    this.wear = new Array(CX * CY).fill(null); // cracks per block 0..255 (share of health lost)
    this.touched = new Uint8Array(CX * CY);    // chunks changed since generation (these get saved)
    this.blasts = [];                          // pending explosions: x, y, radius, power, …
    this.blastLog = [];                        // explosions this frame, for effects and sound
    this.ready = new Uint8Array(CX * CY);
    this.dirtyFlag = new Uint8Array(CX * CY);
    this.dirtyList = [];
    this.flash = new Array(CX * CY).fill(null); // hit flash per block 0..255 (fades in the renderer, not saved)
    this.wearFlag = new Uint8Array(CX * CY);    // chunks whose cracks or flashes changed (small upload)
    this.wearList = [];
    this.flashList = [];                         // blocks flashing right now: chunk * 256 + block
    // Broken-block events for this frame (center x, center y, material), read by effects and sound.
    this.events = new Int32Array(MAX_EVENTS * 3);
    this.eventCount = 0;
    this.mined = 0;       // blocks broken in total
    this.deepest = 0;     // deepest y where a block was broken
    this.coreReached = null; // where the first core block at the very bottom broke: the goal
  }

  setChunk(ci, mat, hp, wear = new Uint8Array(BPC * BPC)) {
    this.mat[ci] = mat;
    this.hp[ci] = hp;
    this.wear[ci] = wear;
    this.flash[ci] = new Uint8Array(BPC * BPC);
    this.ready[ci] = 1;
    this.markDirty(ci);
    this.markWear(ci);
  }

  markWear(ci) {
    if (!this.wearFlag[ci]) { this.wearFlag[ci] = 1; this.wearList.push(ci); }
  }

  markDirty(ci) {
    if (!this.dirtyFlag[ci]) { this.dirtyFlag[ci] = 1; this.dirtyList.push(ci); }
  }

  /** Material at pixel (x, y). Outside the field and in chunks not yet generated it is solid. */
  get(x, y) {
    if (x < 0 || y < 0 || x >= W || y >= H) return BEDROCK;
    const c = this.mat[(y >> SHIFT) * CX + (x >> SHIFT)];
    return c === null ? BEDROCK : c[((y & MASK) << SHIFT) | (x & MASK)];
  }

  /** Material of block (bx, by). */
  block(bx, by) { return this.get(bx << BSHIFT, by << BSHIFT); }

  /** Hits block (bx, by) for `dmg`. Returns the material id if it broke, otherwise 0. */
  hitBlock(bx, by, dmg) {
    const x0 = bx << BSHIFT, y0 = by << BSHIFT;
    if (x0 < 0 || y0 < 0 || x0 >= W || y0 >= H) return 0;
    const ci = (y0 >> SHIFT) * CX + (x0 >> SHIFT);
    const m = this.mat[ci];
    if (m === null) return 0;
    const lx = x0 & MASK, ly = y0 & MASK;
    const id = m[(ly << SHIFT) | lx];
    if (id === AIR || id === BEDROCK) return 0;
    const bi = ((by & (BPC - 1)) << BPC_SHIFT) | (bx & (BPC - 1));
    const h = this.hp[ci], wr = this.wear[ci];
    const left = h[bi] - dmg;
    this.touched[ci] = 1;
    this.markWear(ci);
    if (left > 0) {
      h[bi] = left;
      const w = 255 - Math.floor((255 * left) / blockHp(id, y0 + BLOCK / 2));
      if (w > wr[bi]) wr[bi] = w;
      const fl = this.flash[ci];
      if (fl[bi] === 0) this.flashList.push(ci * 256 + bi);
      fl[bi] = 255;
      return 0;
    }
    // break the whole block
    this.markDirty(ci);
    h[bi] = 0; wr[bi] = 0; this.flash[ci][bi] = 0;
    const yEnd = Math.min(BLOCK, H - y0);
    for (let y = 0; y < yEnd; y++) m.fill(AIR, ((ly + y) << SHIFT) | lx, (((ly + y) << SHIFT) | lx) + BLOCK);
    this.mined++;
    const cx = x0 + BLOCK / 2, cy = y0 + Math.min(BLOCK, H - y0) / 2;
    if (y0 + yEnd - 1 > this.deepest) this.deepest = y0 + yEnd - 1;
    if (this.eventCount < MAX_EVENTS) {
      const e = this.eventCount++ * 3;
      this.events[e] = cx; this.events[e + 1] = cy; this.events[e + 2] = id;
    }
    if (id === TNT) this.blasts.push(cx, cy, TNT_RADIUS, 0); // power 0: the game fills in TNT power
    if (id === CORE && y0 + BLOCK >= H && !this.coreReached) this.coreReached = { x: cx, y: cy }; // the center of the Earth
    return id;
  }

  /** Hits the block that holds pixel (x, y). */
  damage(x, y, dmg) { return this.hitBlock(x >> BSHIFT, y >> BSHIFT, dmg); }

  /** An explosion: blocks near the middle take 3× `power`, the ring around them `power`.
   *  Calls onBreak(id, y) for every block that breaks. Chains into other TNT. */
  explode(cx, cy, r, power, onBreak) {
    this.blastLog.push(cx, cy, r);
    const inner2 = (r * 0.6) ** 2, r2 = r * r;
    const bx0 = Math.floor((cx - r) / BLOCK), bx1 = Math.floor((cx + r) / BLOCK);
    const by0 = Math.floor((cy - r) / BLOCK), by1 = Math.floor((cy + r) / BLOCK);
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const dx = (bx + 0.5) * BLOCK - cx, dy = (by + 0.5) * BLOCK - cy, d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const id = this.hitBlock(bx, by, Math.round(d2 < inner2 ? power * 3 : power));
        if (id) onBreak(id, by * BLOCK + BLOCK / 2);
      }
    }
  }

  clearEvents() { this.eventCount = 0; this.blastLog.length = 0; }
}

export { CS };
