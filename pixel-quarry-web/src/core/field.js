// The field: 10,000,000 pixels in 160 chunks of 256×256 bytes, grouped into 16×16 blocks.
// Every pixel of a block holds the same material; health and cracks are kept per block,
// so a block cracks bit by bit and then breaks out whole.
import { W, H, CS, SHIFT, MASK, CX, CY, BLOCK, BSHIFT, BPC, BW, BH } from '../config.js';
import { AIR, BEDROCK, TNT, CORE, GATE, SEAL, FALLS, SAND, RUBBLE, RUBBLE_OF, WATER, LAVA, STONE, SPAN, blockHp, isFluid, isRubble, gateAtRow, FINDS } from './materials.js';
import { SPREAD } from './generator.js';

const MAX_EVENTS = 6000;
const BPC_SHIFT = SHIFT - BSHIFT; // log2(blocks per chunk side)
const FLOW_LOOK = 16;       // how far (blocks) surface liquid looks along its row for a drop to run to
const PUSH_LOOK = 64;       // how far back along its row surface liquid feels the push of a taller column
export const TNT_RADIUS = 40;
// A falling slab block carries one number in field.loose: (fell << 10) | (wild << 9) | (controlled << 8) | eventId.
// fell = rows fallen so far (at most 63), eventId = which cave-in it broke loose in (8 bits, wraps around).
export const LOOSE_WILD = 1 << 9, LOOSE_CTL = 1 << 8, LOOSE_FELL = 10;
export const looseFlags = (eventId, wild, ctl = false, fell = 0) =>
  (Math.min(63, fell) << LOOSE_FELL) | (wild ? LOOSE_WILD : 0) | (ctl ? LOOSE_CTL : 0) | (eventId & 255);
/** Rows a slab block has fallen, from its field.loose value. */
export const looseFell = (v) => v >>> LOOSE_FELL;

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
    this.active = new Set();   // sand, gravel and liquid blocks that may move (block index by * BW + bx)
    this.gateHits = [];        // hits on gate armour this step: gate index, damage, …
    this.moved = 0;            // blocks that fell or flowed this frame (for sound)
    this.gateOpen = [false, false, false]; // a boss gate only takes damage once the floor above it is cleared
    this.sealBumps = 0;        // hits on sealed floors and locked gates (the interface points at the floor's progress)
    this.sealLive = {};        // seal rows (block row -> true) that are armed: their hits drain the seal's health pool
    this.sealHits = [];        // hits on armed seals this step: row, damage, …
    // fog of war: blocks you have seen. Rock you haven't dug near stays dark, and what's inside it
    // (ore, chests, crystals, fossils, TNT, caves, water and lava) looks like plain rock
    this.seen = new Uint8Array(BW * BH);
    this.sight = 2;            // blocks you see around anything you dig out
    this.seenWait = [];        // open blocks found in chunks not generated yet: their caves open up later
    this.seenCount = 0;
    // cave-ins: rock is rigid, but a ceiling hanging over a gap wider than its rock can span (or held up by a
    // badly cracked block) breaks loose, falls as a slab and lands as rubble
    this.stress = new Set();   // blocks whose ceiling needs a look (block index), from breaks and bad cracks
    this.loose = new Map();    // slab blocks falling right now: block index -> looseFlags (rows fallen, wild, controlled, cave-in id)
    this.caveSeq = 0;          // id of the last cave-in (8 bits): every slab block of one cave-in carries it
    this.caveIns = [];         // this step: x, y, blocks
    this.landed = [];          // slabs that hit the ground this step: x, y
    this.steam = [];           // water that boiled away this step (lava, blasts): x, y
    this.noStress = false;
  }

  /** Rock that can hang as a ceiling (and fall in). */
  spanOf(bx, by) { return this.loose.has(by * BW + bx) ? 0 : SPAN[this.block(bx, by)]; }

  /** Nothing under (bx, by) holds weight: open, falling, or cracked past 60%. */
  weak(bx, by) {
    if (by >= BH) return false;
    const id = this.block(bx, by);
    if (id === AIR || isFluid(id) || this.loose.has(by * BW + bx)) return true;
    if (!SPAN[id]) return false;
    const c = this.chunkOf(bx, by);
    return this.wear[c.ci][c.bi] >= 155;
  }

  /** Looks at the ceilings that lost support this step and lets the ones that are too wide fall in. */
  collapse(rand, budget = 40) {
    if (!this.stress.size) return;
    const list = [...this.stress]; this.stress.clear();
    let n = 0;
    for (const k of list) {
      if (n++ >= budget) { this.stress.add(k); continue; }
      const bx = k % BW, r = ((k / BW) | 0) - 1;  // the row above the block that broke or cracked
      if (r < 1 || !this.spanOf(bx, r) || !this.weak(bx, r + 1)) continue;
      let a = bx, b = bx;
      while (a > 1 && bx - a < 24 && this.spanOf(a - 1, r) && this.weak(a - 1, r + 1)) a--;
      while (b < BW - 2 && b - bx < 24 && this.spanOf(b + 1, r) && this.weak(b + 1, r + 1)) b++;
      const width = b - a + 1, span = this.spanOf(bx, r);
      if (width <= span) continue;
      // the middle of the span gives way (all of it if it is far too wide), at most 12 blocks at a time
      const fall = Math.min(12, width >= span * 2 ? width : width - span + 2);
      const c0 = Math.max(a, Math.min(b - fall + 1, Math.round((a + b) / 2 - fall / 2)));
      this.caveSeq = (this.caveSeq + 1) & 255;
      const flags = looseFlags(this.caveSeq, true); // nobody brought it down on purpose: a wild cave-in
      for (let x = c0; x < c0 + fall; x++) {
        this.loose.set(r * BW + x, flags); this.active.add(r * BW + x);
        // a cracked block that was holding it up crumbles with it
        if (r + 1 < BH && SPAN[this.block(x, r + 1)] && this.weak(x, r + 1)) { this.loose.set((r + 1) * BW + x, flags); this.active.add((r + 1) * BW + x); }
      }
      this.caveIns.push((c0 + fall / 2) * BLOCK, r * BLOCK + BLOCK / 2, fall);
      // now and then the rock above lets go too: small chains, never the whole ceiling
      if (rand() < 0.3) this.stress.add(r * BW + Math.round(c0 + fall / 2));
    }
  }

  /** Lava at (bx, by) next to water turns into rock; the water next to it boils off as steam. */
  quench(bx, by) {
    let hit = false;
    for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
      const x = bx + dx, y = by + dy;
      if (x < 1 || x >= BW - 1 || y < 0 || y >= BH || this.block(x, y) !== WATER) continue;
      this.setBlock(x, y, AIR, 0); this.wake(x, y); hit = true;
    }
    if (!hit) return false;
    this.setBlock(bx, by, STONE, blockHp(STONE, by * BLOCK + BLOCK / 2));
    this.wake(bx, by);
    this.steam.push(bx * BLOCK + BLOCK / 2, by * BLOCK + BLOCK / 2);
    return true;
  }

  /** Overwrites block (bx, by) with material id and health hp (no event, no coins). */
  setBlock(bx, by, id, hp) {
    const c = this.chunkOf(bx, by), m = this.mat[c.ci];
    const rows = Math.min(BLOCK, H - c.y0);
    for (let y = 0; y < rows; y++) m.fill(id, c.p + (y << SHIFT), c.p + (y << SHIFT) + BLOCK);
    this.hp[c.ci][c.bi] = hp; this.wear[c.ci][c.bi] = 0;
    this.touched[c.ci] = 1; this.markDirty(c.ci); this.markWear(c.ci);
  }

  /** A blast shoves the liquid around it outward and up, and boils some of the water close to it. */
  splashBlast(cx, cy, r) {
    const bx0 = Math.max(1, Math.floor((cx - r) / BLOCK)), bx1 = Math.min(BW - 2, Math.floor((cx + r) / BLOCK));
    const by0 = Math.max(0, Math.floor((cy - r) / BLOCK)), by1 = Math.min(BH - 1, Math.floor((cy + r) / BLOCK));
    for (let by = by0; by <= by1; by++) for (let bx = bx0; bx <= bx1; bx++) {
      const id = this.block(bx, by);
      if (!isFluid(id)) continue;
      const dx = (bx + 0.5) * BLOCK - cx, dy = (by + 0.5) * BLOCK - cy, d = Math.hypot(dx, dy);
      if (d > r) continue;
      if (id === WATER && d < r * 0.45) { this.setBlock(bx, by, AIR, 0); this.steam.push(bx * BLOCK + 8, by * BLOCK + 8); this.wake(bx, by); continue; }
      const sx = dx >= 0 ? 1 : -1;
      for (const [tx, ty] of [[bx + sx, by - 1], [bx + sx, by], [bx, by - 1], [bx + 2 * sx, by - 1]]) {
        if (tx < 1 || tx >= BW - 1 || ty < 0 || this.block(tx, ty) !== AIR) continue;
        this.swap(bx, by, tx, ty);
        const c = this.chunkOf(tx, ty); this.hp[c.ci][c.bi] = SPREAD;
        this.active.add(ty * BW + tx); this.wake(bx, by);
        break;
      }
    }
  }

  /** A falling slab block lands: rock shatters into the rubble of its own tier (clay rubble from clay, deep rubble
   *  from deep rock, ...), at full health after a wild cave-in and 60% after a controlled one. A find riding along
   *  (ore, chest, TNT, ...) lands whole. `flags` is its field.loose value. Returns what lies there now. */
  land(bx, by, flags = LOOSE_WILD) {
    const c = this.chunkOf(bx, by), m = this.mat[c.ci];
    const id = m[c.p];
    this.landed.push(bx * BLOCK + BLOCK / 2, by * BLOCK + BLOCK / 2);
    if (FINDS[id]) return id; // keeps its id and health
    const rid = RUBBLE_OF[id] || RUBBLE;
    const rows = Math.min(BLOCK, H - c.y0);
    for (let y = 0; y < rows; y++) m.fill(rid, c.p + (y << SHIFT), c.p + (y << SHIFT) + BLOCK);
    this.hp[c.ci][c.bi] = Math.max(1, Math.round(blockHp(rid, by * BLOCK + BLOCK / 2) * (flags & LOOSE_WILD ? 1 : 0.6)));
    this.wear[c.ci][c.bi] = 0;
    this.touched[c.ci] = 1; this.markDirty(c.ci); this.markWear(c.ci);
    return rid;
  }

  /** Lifts the fog around block (bx, by). An open block it uncovers (a cave, a pocket of water) lifts the fog
   *  around itself too, so breaking into a cave shows all of it. */
  reveal(bx, by, r = this.sight) {
    const q = this.revealQ || (this.revealQ = []), r2 = r * r + 1;
    q.length = 0; q.push(bx, by);
    while (q.length) {
      const y0 = q.pop(), x0 = q.pop();
      for (let dy = -r; dy <= r; dy++) {
        const y = y0 + dy;
        if (y < 0 || y >= BH) continue;
        for (let dx = -r; dx <= r; dx++) {
          const x = x0 + dx;
          if (x < 0 || x >= BW || dx * dx + dy * dy > r2) continue;
          const i = y * BW + x;
          if (this.seen[i]) continue;
          this.seen[i] = 1; this.seenCount++;
          const ci = (y >> BPC_SHIFT) * CX + (x >> BPC_SHIFT);
          if (!this.mat[ci]) { this.seenWait.push(i); continue; }
          this.markDirty(ci);
          const id = this.block(x, y);
          if (id === AIR || isFluid(id)) q.push(x, y);
        }
      }
    }
  }

  /** Shows the hidden finds (ore, chests, crystals, fossils, TNT) within `r` pixels of (x, y), and nothing else:
   *  what a magnet senses. Returns how many it found. */
  sense(x, y, r) {
    const b0 = Math.max(0, (x - r) >> BSHIFT), b1 = Math.min(BW - 1, (x + r) >> BSHIFT);
    const c0 = Math.max(0, (y - r) >> BSHIFT), c1 = Math.min(BH - 1, (y + r) >> BSHIFT);
    let n = 0;
    for (let by = c0; by <= c1; by++) for (let bx = b0; bx <= b1; bx++) {
      const i = by * BW + bx;
      if (this.seen[i] || !FINDS[this.block(bx, by)]) continue;
      const dx = bx * BLOCK + BLOCK / 2 - x, dy = by * BLOCK + BLOCK / 2 - y;
      if (dx * dx + dy * dy > r * r) continue;
      this.seen[i] = 1; this.seenCount++; n++;
      this.markDirty((by >> BPC_SHIFT) * CX + (bx >> BPC_SHIFT));
    }
    return n;
  }

  /** Open blocks the fog reached before their chunk existed: lift the fog around them now. */
  revealWaiting() {
    if (!this.seenWait.length) return;
    const wait = this.seenWait; this.seenWait = [];
    for (const i of wait) {
      const x = i % BW, y = (i / BW) | 0, ci = (y >> BPC_SHIFT) * CX + (x >> BPC_SHIFT);
      if (!this.mat[ci]) { this.seenWait.push(i); continue; }
      this.markDirty(ci);
      const id = this.block(x, y);
      if (id === AIR || isFluid(id)) { this.seen[i] = 0; this.seenCount--; this.reveal(x, y); }
    }
  }

  /** Wakes up loose blocks around (bx, by): something under or beside them changed. */
  wake(bx, by) {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = bx + dx, y = by + dy;
      if (x < 0 || y < 0 || x >= BW || y >= BH) continue;
      const id = this.block(x, y);
      if (FALLS[id] || isFluid(id)) this.active.add(y * BW + x);
    }
  }

  /** Swaps two whole blocks: material, health and cracks. */
  swap(ax, ay, bx, by) {
    const ca = this.chunkOf(ax, ay), cb = this.chunkOf(bx, by);
    const ma = this.mat[ca.ci], mb = this.mat[cb.ci];
    const ida = ma[ca.p], idb = mb[cb.p];
    for (const [m, c, id] of [[ma, ca, idb], [mb, cb, ida]]) {
      const rows = Math.min(BLOCK, H - (c.y0));
      for (let y = 0; y < rows; y++) m.fill(id, c.p + (y << SHIFT), c.p + (y << SHIFT) + BLOCK);
    }
    const ha = this.hp[ca.ci], hb = this.hp[cb.ci], wa = this.wear[ca.ci], wb = this.wear[cb.ci];
    let t = ha[ca.bi]; ha[ca.bi] = hb[cb.bi]; hb[cb.bi] = t;
    t = wa[ca.bi]; wa[ca.bi] = wb[cb.bi]; wb[cb.bi] = t;
    for (const c of [ca, cb]) { this.touched[c.ci] = 1; this.markDirty(c.ci); this.markWear(c.ci); }
  }

  chunkOf(bx, by) {
    const x0 = bx << BSHIFT, y0 = by << BSHIFT, ci = (y0 >> SHIFT) * CX + (x0 >> SHIFT);
    return { ci, y0, p: ((y0 & MASK) << SHIFT) | (x0 & MASK), bi: ((by & (BPC - 1)) << (SHIFT - BSHIFT)) | (bx & (BPC - 1)) };
  }

  /** One step of falling sand and flowing liquid, for up to `budget` blocks. */
  settle(budget = 2500) {
    if (!this.active.size) return;
    const list = [...this.active].sort((a, b) => b - a); // bottom rows first, so columns fall together
    this.active.clear();
    let n = 0;
    for (const k of list) {
      if (n++ > budget) { this.active.add(k); continue; }
      const bx = k % BW, by = (k / BW) | 0, id = this.block(bx, by);
      const slab = this.loose.get(k);
      if (slab !== undefined && !SPAN[id] && !FINDS[id]) this.loose.delete(k); // no rock here any more (air, sand, liquid): it moves as itself
      else if (slab !== undefined) {
        if (!this.mat[this.chunkOf(bx, by).ci]) { this.loose.delete(k); continue; } // its rock is not there (yet): it stays put
        const below = by + 1 < BH ? this.block(bx, by + 1) : BEDROCK;
        if (below === AIR || isFluid(below)) {
          this.swap(bx, by, bx, by + 1);
          this.loose.delete(k); this.loose.set(k + BW, (slab & 1023) | (Math.min(63, looseFell(slab) + 1) << LOOSE_FELL));
          this.active.add(k + BW);
          this.moved++; this.wake(bx, by);
          this.stress.add(k); // what was resting on it may hang now
        } else if (this.loose.has(k + BW)) this.active.add(k); // the slab under it is still falling: wait for it
        else { this.loose.delete(k); this.land(bx, by, slab); this.wake(bx, by); }
        continue;
      }
      if (!FALLS[id] && !isFluid(id)) continue;
      const below = by + 1 < BH ? this.block(bx, by + 1) : BEDROCK;
      let tx = -1, ty = by;
      // lava touching water: the lava sets into rock and the water boils away
      if (id === LAVA && this.quench(bx, by)) continue;
      if (below === AIR || (FALLS[id] && isFluid(below))) { tx = bx; ty = by + 1; }
      else if (id === SAND || isFluid(id) || isRubble(id)) {
        this.flip = (Math.imul(this.flip || 1, 1103515245) + 12345) >>> 0;   // seeded, so a run replays exactly
        const d = this.flip & 0x10000 ? -1 : 1;
        // rubble is rough: it tumbles off a step only 3 times in 4 (bits 17-18 of the same seeded number; otherwise it
        // comes to rest on the step), so its heaps stand steeper than sand's, about 45-60 degrees. It tumbles into
        // liquid as well as into air
        const rub = isRubble(id);
        if (!rub || this.flip & 0x60000) for (const dx of [d, -d]) {
          const sx = bx + dx;
          if (sx < 1 || sx >= BW - 1) continue;
          if (this.block(sx, by) !== AIR) continue;
          if (by + 1 < BH) {
            const dn = this.block(sx, by + 1);
            if (dn === AIR || (rub && isFluid(dn))) { tx = sx; ty = by + 1; break; } // slide down a slope
          }
        }
        if (tx < 0 && isFluid(id)) {
          // liquids flow sideways: a block with liquid on top of it is pushed out (so pools level out);
          // a block on the surface only runs toward the nearest drop it can reach (FLOW_LOOK blocks at most)
          // and otherwise lies still, so it never wanders back and forth
          const pressed = by > 0 && isFluid(this.block(bx, by - 1));
          const c = this.chunkOf(bx, by);
          if (pressed) {
            for (const dx of [d, -d]) {
              const sx = bx + dx;
              if (sx < 1 || sx >= BW - 1 || this.block(sx, by) !== AIR) continue;
              tx = sx; ty = by; break;
            }
          } else {
            let best = 99, bdx = 0;
            if (this.hp[c.ci][c.bi] > 0) {
              for (const dx of [d, -d]) {
                for (let s = 1, sx = bx + dx; s <= FLOW_LOOK && sx >= 1 && sx < BW - 1 && this.block(sx, by) === AIR; s++, sx += dx) {
                  if (by + 1 < BH && this.block(sx, by + 1) === AIR) { if (s < best) { best = s; bdx = dx; } break; }
                }
              }
              if (bdx) this.hp[c.ci][c.bi]--;
            }
            // pushed by a taller column behind it (liquid along its row with liquid on top): it runs away from
            // that column, so a pool pours along a flat tunnel until it is down to the tunnel's level. Always
            // away from the push, so it never steps back either
            for (let j = 0; j < 2 && !bdx; j++) {
              const dx = j ? -d : d, nx = bx + dx;
              if (nx < 1 || nx >= BW - 1 || this.block(nx, by) !== AIR) continue;
              for (let s = 1, sx = bx - dx; s <= PUSH_LOOK && sx >= 0 && sx < BW && isFluid(this.block(sx, by)); s++, sx -= dx) {
                if (by > 0 && isFluid(this.block(sx, by - 1))) { bdx = dx; break; }
              }
            }
            if (bdx) { tx = bx + bdx; ty = by; }
          }
        }
      }
      if (tx < 0) continue;
      if (isFluid(id) && ty > by) { const c = this.chunkOf(bx, by); this.hp[c.ci][c.bi] = SPREAD; } // falling refills the spread
      this.swap(bx, by, tx, ty);
      this.moved++;
      this.active.add(ty * BW + tx);
      this.wake(bx, by);
      if (isFluid(id) && by > 0) {
        // the cell it left may be a new drop for surface liquid further along the row above
        for (let x = Math.max(1, bx - FLOW_LOOK), x1 = Math.min(BW - 2, bx + FLOW_LOOK), k1 = (by - 1) * BW; x <= x1; x++) {
          if (x !== bx && isFluid(this.block(x, by - 1))) this.active.add(k1 + x);
        }
      }
    }
  }

  setChunk(ci, mat, hp, wear = new Uint8Array(BPC * BPC)) {
    this.mat[ci] = mat;
    this.hp[ci] = hp;
    this.wear[ci] = wear;
    this.flash[ci] = new Uint8Array(BPC * BPC);
    this.ready[ci] = 1;
    this.markDirty(ci);
    this.markWear(ci);
    // liquids start moving as soon as their rock exists: no water left hanging over a cave
    const bx0 = (ci % CX) * BPC, by0 = ((ci / CX) | 0) * BPC;
    for (let by = by0; by < by0 + BPC && by < BH; by++) for (let bx = bx0; bx < bx0 + BPC && bx < BW; bx++) {
      const c = this.chunkOf(bx, by);
      if (isFluid(mat[c.p])) this.active.add(by * BW + bx);
    }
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
    if (id === AIR || id === BEDROCK || isFluid(id)) return 0;
    const bi = ((by & (BPC - 1)) << BPC_SHIFT) | (bx & (BPC - 1));
    if (id === SEAL && this.sealLive[by]) { // an armed seal: like gate armour, the hit goes to its shared pool
      this.sealHits.push(by, dmg);
      const fl = this.flash[ci];
      if (fl[bi] === 0) this.flashList.push(ci * 256 + bi);
      fl[bi] = 255; this.markWear(ci);
      return 0;
    }
    if (id === SEAL || (id === GATE && !this.gateOpen[gateAtRow(by)])) { // sealed: it only flashes
      this.sealBumps++;
      // a soft pulse, and only once the last one has faded: balls rattling on it must not strobe the row
      const fl = this.flash[ci];
      if (fl[bi] < 24) { if (fl[bi] === 0) this.flashList.push(ci * 256 + bi); fl[bi] = 70; this.markWear(ci); }
      return 0;
    }
    if (id === GATE) { // gate armour: the hit goes to the gate's shared health pool
      this.gateHits.push(gateAtRow(by), dmg);
      const fl = this.flash[ci];
      if (fl[bi] === 0) this.flashList.push(ci * 256 + bi);
      fl[bi] = 255; this.markWear(ci);
      return 0;
    }
    const h = this.hp[ci], wr = this.wear[ci];
    const left = h[bi] - dmg;
    this.touched[ci] = 1;
    this.markWear(ci);
    if (left > 0) {
      h[bi] = left;
      const w = 255 - Math.floor((255 * left) / blockHp(id, y0 + BLOCK / 2));
      if (w >= 155 && wr[bi] < 155 && SPAN[id]) this.stress.add(by * BW + bx); // badly cracked: can it still hold up the rock above?
      if (w > wr[bi]) wr[bi] = w;
      const fl = this.flash[ci];
      if (fl[bi] === 0) this.flashList.push(ci * 256 + bi);
      fl[bi] = 255;
      return 0;
    }
    return this.breakBlock(bx, by, id);
  }

  /** Removes block (bx, by) of material id: air in its pixels, an event, TNT and core checks. */
  breakBlock(bx, by, id) {
    const x0 = bx << BSHIFT, y0 = by << BSHIFT;
    const ci = (y0 >> SHIFT) * CX + (x0 >> SHIFT), m = this.mat[ci];
    const lx = x0 & MASK, ly = y0 & MASK;
    const bi = ((by & (BPC - 1)) << BPC_SHIFT) | (bx & (BPC - 1));
    this.touched[ci] = 1;
    this.markDirty(ci); this.markWear(ci);
    this.hp[ci][bi] = 0; this.wear[ci][bi] = 0; this.flash[ci][bi] = 0;
    this.loose.delete(by * BW + bx); // a falling slab block broken in mid-air: nothing is left to land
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
    this.wake(bx, by);
    this.reveal(bx, by);
    if (!this.noStress) this.stress.add(by * BW + bx);
    return id;
  }

  /** Opens a sealed floor: every SEAL block of block row `row` breaks. */
  openSeal(row, quiet = false) {
    const mined = this.mined, ev = this.eventCount;
    this.noStress = true; // a seal opening is not a cave-in
    for (let bx = 0; bx < BW; bx++) if (this.block(bx, row) === SEAL) this.breakBlock(bx, row, SEAL);
    this.noStress = false;
    if (quiet) { this.mined = mined; this.eventCount = ev; } // restoring a save: no rocks counted, no effects
  }

  /** Breaks every armour block of gate rows `row` and `row + 1`. */
  shatterGate(row) {
    for (let by = row; by <= row + 1; by++) for (let bx = 0; bx < BW; bx++) if (this.block(bx, by) === GATE) this.breakBlock(bx, by, GATE);
  }

  /** Shows how worn a gate is: the same cracks on every armour block of rows `row` and `row + 1`. */
  gateWear(row, w) {
    for (let by = row; by <= row + 1; by++) for (let bx = 0; bx < BW; bx++) {
      if (this.block(bx, by) !== GATE) continue;
      const c = this.chunkOf(bx, by);
      this.wear[c.ci][c.bi] = w; this.markWear(c.ci);
    }
  }

  /** An armed seal is a weak point, not a wall (robots dig into it, the laser burns it twice as hard). */
  sealArmed(bx, by) { return !!this.sealLive[by] && this.block(bx, by) === SEAL; }

  /** Shows how worn an armed seal is: the same cracks on every SEAL block of row `row` (SEAL never falls,
   *  so this wear never counts as a weak support). */
  sealWear(row, w) {
    for (let bx = 0; bx < BW; bx++) {
      if (this.block(bx, row) !== SEAL) continue;
      const c = this.chunkOf(bx, row);
      this.wear[c.ci][c.bi] = w; this.markWear(c.ci);
    }
  }

  /** A seal arms: a crack flash runs along its whole row. */
  flashRow(row) {
    for (let bx = 0; bx < BW; bx++) {
      if (this.block(bx, row) !== SEAL) continue;
      const c = this.chunkOf(bx, row), fl = this.flash[c.ci];
      if (fl[c.bi] === 0) this.flashList.push(c.ci * 256 + c.bi);
      fl[c.bi] = 255; this.markWear(c.ci);
    }
  }

  /** Hits the block that holds pixel (x, y). */
  damage(x, y, dmg) { return this.hitBlock(x >> BSHIFT, y >> BSHIFT, dmg); }

  /** An explosion: 3× `power` in the middle, fading to 0.6× at the edge.
   *  Calls onBreak(id, y) for every block that breaks. Chains into other TNT. */
  explode(cx, cy, r, power, onBreak) {
    this.blastLog.push(cx, cy, r);
    this.splashBlast(cx, cy, r * 1.3);
    const r2 = r * r;
    const bx0 = Math.floor((cx - r) / BLOCK), bx1 = Math.floor((cx + r) / BLOCK);
    const by0 = Math.floor((cy - r) / BLOCK), by1 = Math.floor((cy + r) / BLOCK);
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const dx = (bx + 0.5) * BLOCK - cx, dy = (by + 0.5) * BLOCK - cy, d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const id = this.hitBlock(bx, by, Math.max(1, Math.round(power * (3 - 2.4 * Math.sqrt(d2) / r))));
        if (id) onBreak(id, by * BLOCK + BLOCK / 2);
      }
    }
  }

  clearEvents() { this.eventCount = 0; this.blastLog.length = 0; this.caveIns.length = 0; this.landed.length = 0; this.steam.length = 0; }
}

export { CS };
