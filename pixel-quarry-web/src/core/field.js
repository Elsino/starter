// The field: 10,000,000 pixels in 160 chunks of 256×256 bytes, grouped into 16×16 blocks.
// Every pixel of a block holds the same material; health and cracks are kept per block,
// so a block cracks bit by bit and then breaks out whole.
import { W, H, CS, SHIFT, MASK, CX, CY, BLOCK, BSHIFT, BPC, BW, BH } from '../config.js';
import { AIR, BEDROCK, TNT, CORE, GATE, SEAL, FALLS, SAND, RUBBLE, RUBBLE_OF, WATER, LAVA, STONE, SPAN, STRAIN, blockHp, isFluid, isRubble, gateAtRow, FINDS } from './materials.js';
import { SPREAD } from './generator.js';

const MAX_EVENTS = 6000;
const BPC_SHIFT = SHIFT - BSHIFT; // log2(blocks per chunk side)
const FLOW_LOOK = 16;       // how far (blocks) surface liquid looks along its row for a drop to run to
const PUSH_LOOK = 64;       // how far back along its row surface liquid feels the push of a taller column
export const TNT_RADIUS = 40;
const WATCH_CAP = 4000;     // structures (block indices) strainStep keeps an eye on
const RUN_MAX = 48;         // widest ceiling run measured, in blocks (24 each way from where it is looked at)
const FIN_MAX = 24;         // tallest fin measured, in blocks
const HOT_MAX = 32;         // groaning structures the renderer is told about (grit, minimap)
/** What strainStep found at a block: nothing to hold up, a ceiling run, or a fin (a thin wall between two shafts). */
export const NONE = 0, CEILING = 1, FIN = 2;
// A falling slab block carries one number in field.loose: (fell << 10) | (wild << 9) | (controlled << 8) | eventId.
// fell = rows fallen so far (at most 63), eventId = which cave-in it broke loose in (8 bits, wraps around).
export const LOOSE_WILD = 1 << 9, LOOSE_CTL = 1 << 8, LOOSE_FELL = 10;
export const looseFlags = (eventId, wild, ctl = false, fell = 0) =>
  (Math.min(63, fell) << LOOSE_FELL) | (wild ? LOOSE_WILD : 0) | (ctl ? LOOSE_CTL : 0) | (eventId & 255);
/** Health of rubble `rid` at depth y from host rock `host`: a wild cave-in packs it (STRAIN.PACKED x the tier's
 *  health, never more than the rock it came from), a demolition leaves it loose (STRAIN.LOOSE x). */
export const rubbleHp = (host, rid, y, wild) => Math.max(1, Math.round(wild
  ? Math.min(blockHp(host, y), blockHp(rid, y) * STRAIN.PACKED) : blockHp(rid, y) * STRAIN.LOOSE));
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
    // cave-ins: rock that hangs over more than it can hold (a ceiling over too wide a gap, a fin between two shafts
    // that stands too tall) fills up a strain meter. It creaks, groans, and at 255 fails: a ceiling falls as a slab
    // and lands as rubble, a fin shatters at the top. Hitting it while it groans brings it down under control
    this.strain = new Float32Array(BW * BH);   // 0..255 per block; every block of one structure shares the same value
    this.strainLv = new Uint8Array(BW * BH);   // what the renderer shows: level 0-3 in bits 0-1, bit 4 = fin (seen blocks only)
    this.creakAt = new Uint32Array(BW * BH);   // tick the block first creaked (0 = not yet): it fails no sooner than STRAIN.WARN later
    this.stamp = new Uint32Array(BW * BH);     // tick the block's structure was last measured
    this.watch = new Set();    // blocks whose structure needs measuring (block index, insertion order, at most WATCH_CAP)
    this.ctl = new Map();      // blocks hit while groaning: block index -> ticks the 'controlled' tag has left
    this.tick = 1;             // strainStep calls so far (20 a second)
    this.drops = [];           // structures that failed this step: { x, y, n, wild, fin, id, cells: [material, row, …], warn (s it showed CREAK or worse) }
    this.creaks = [];          // structures that rose to CREAK or GROAN this step: x, y, level, seen, fin, …
    // for the renderer only (never read by the simulation): seen structures that groan or worse, rebuilt at 4 Hz.
    // hot = [{ lv, fin, x0, y0, x1, y1 }] in blocks, at most HOT_MAX, the worst first (grit, minimap dots)
    this.hot = [];
    this.hotMap = new Map();   // first block of a structure -> its latest hot entry (with the tick it was measured)
    this.noWatch = false;
    this.loose = new Map();    // slab blocks falling right now: block index -> looseFlags (rows fallen, wild, controlled, cave-in id)
    this.caveSeq = 0;          // id of the last cave-in (8 bits): every slab block of one cave-in carries it
    this.landed = [];          // slabs that hit the ground this step: x, y
    // the band's climax: slabs that fall 2+ rows onto an armed seal or an open gate hit its health pool
    this.impacts = [];         // { kind: 'seal' | 'gate', row, gate, dmg, id (cave-in), x, y } (the game caps each cave-in's share)
    this.splashed = new Set(); // cave-ins (eventId) whose slab already splashed into a liquid
    this.splashAt = [];        // where a falling slab splashed into a liquid this step: x, y
    this.tremorHit = new Set(); // blocks the last tremor pushed to FAIL: their cave-in is a tremor's doing
    this.steam = [];           // water that boiled away this step (lava, blasts): x, y
    // pit props the player stood up (the game keeps the list; this is 1 on every block a prop stands in). Not blocks:
    // balls, liquids and sand pass them by. They only hold rock up: weak() is false on them, so a prop splits a
    // ceiling run, and a run that reaches one counts that end as held
    this.props = new Uint8Array(BW * BH);
    this.propHits = [];        // prop blocks a falling slab landed on this step (block index): the game snaps those props
  }

  /** Rock that can hang as a ceiling (and fall in). */
  spanOf(bx, by) { return this.loose.has(by * BW + bx) ? 0 : SPAN[this.block(bx, by)]; }

  /** Nothing under (bx, by) holds weight: open, falling, or cracked past 60%. */
  weak(bx, by) {
    if (by >= BH) return false;
    if (this.props[by * BW + bx]) return false; // a pit prop holds it up
    const id = this.block(bx, by);
    if (id === AIR || isFluid(id) || this.loose.has(by * BW + bx)) return true;
    if (!SPAN[id]) return false;
    const c = this.chunkOf(bx, by);
    return this.wear[c.ci][c.bi] >= 155;
  }

  /** Watches block k (when it is rock that can hang): its structure gets measured by strainStep. */
  watchAdd(k) {
    const w = this.watch;
    if (w.has(k) || !this.spanOf(k % BW, (k / BW) | 0)) return;
    if (w.size >= WATCH_CAP) w.delete(w.values().next().value);
    w.add(k);
  }

  /** Something changed at (bx, by): the rock above it and beside it may hang now. */
  watchAround(bx, by) {
    if (by > 0) this.watchAdd((by - 1) * BW + bx);
    if (bx > 0) this.watchAdd(by * BW + bx - 1);
    if (bx < BW - 1) this.watchAdd(by * BW + bx + 1);
  }

  /** Open for a fin's sides: air, liquid or a falling slab block. */
  openAt(x, y) {
    const id = this.block(x, y);
    return id === AIR || isFluid(id) || this.loose.has(y * BW + x);
  }

  /** What block k belongs to: null (nothing hangs there), or a structure
   *  { kind: CEILING, r, a, b, w, cap, over, cells } (a run of row r, columns a..b, over a gap) or
   *  { kind: FIN, x0, x1, top, bot, cap, over, cells } (a 1-2 wide wall with open sides on rows top..bot).
   *  over = demand / capacity: above 1 it strains. */
  classify(k) {
    const bx = k % BW, r = (k / BW) | 0;
    let span = this.spanOf(bx, r);
    if (!span) return null;
    if (r + 1 < BH && this.weak(bx, r + 1)) {
      // a ceiling run: rock of row r with nothing holding it up from below
      let a = bx, b = bx;
      while (a > 1 && bx - a < RUN_MAX / 2 && this.spanOf(a - 1, r) && this.weak(a - 1, r + 1)) a--;
      while (b < BW - 2 && b - a + 1 < RUN_MAX && this.spanOf(b + 1, r) && this.weak(b + 1, r + 1)) b++;
      const cells = [];
      let wet = false;
      for (let x = a; x <= b; x++) {
        cells.push(r * BW + x);
        span = Math.min(span, this.spanOf(x, r));
        if (!wet) for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
          const id = this.block(x + dx, r + dy);
          if (id === WATER || id === LAVA) { wet = true; break; }
        }
      }
      // an end hangs free when the block past it is open or falling; rock (or a find, a node, a prop, a heap of sand
      // or rubble packed against it) holds it
      const free = (x) => { const id = this.block(x, r); return this.props[r * BW + x] ? 0 : id === AIR || isFluid(id) || this.loose.has(r * BW + x) ? 1 : 0; };
      const ends = free(a - 1) + free(b + 1);
      // the weight on it: rows of rock straight above its middle (at most 5)
      const mid = (a + b) >> 1;
      let o = 0;
      while (o < 5 && r - o - 1 >= 0 && this.spanOf(mid, r - o - 1)) o++;
      // held at both ends: SPAN. One end free (a lip, a crater rim), or a tongue hanging from the rock above it:
      // a cantilever, max(2, SPAN - 1). A bridge (both ends free, nothing on top): 1. Wet or hot: 1 less.
      // Everything times STRAIN.HOLD
      let cap = ends === 0 ? span : ends === 1 || o ? Math.max(2, span - 1) : 1;
      if (wet) cap = Math.max(1, cap - 1);
      cap *= STRAIN.HOLD;
      const w = b - a + 1;
      return { kind: CEILING, r, a, b, w, cap, over: (w * (0.75 + 0.05 * o)) / cap, cells };
    }
    // a fin: a wall 1 or 2 blocks wide with open space on both sides, stacked over several rows
    let x0 = -1, x1 = -1;
    const oL = this.openAt(bx - 1, r), oR = this.openAt(bx + 1, r);
    if (oL && oR) { x0 = x1 = bx; }
    else if (oL && this.spanOf(bx + 1, r) && this.openAt(bx + 2, r)) { x0 = bx; x1 = bx + 1; }
    else if (oR && this.spanOf(bx - 1, r) && this.openAt(bx - 2, r)) { x0 = bx - 1; x1 = bx; }
    if (x0 < 1 || x1 > BW - 2) return null;
    const rowOk = (y) => {
      if (y < 0 || y >= BH || !this.openAt(x0 - 1, y) || !this.openAt(x1 + 1, y)) return false;
      for (let x = x0; x <= x1; x++) if (!this.spanOf(x, y)) return false;
      return true;
    };
    let top = r, bot = r;
    while (bot - top + 1 < FIN_MAX && rowOk(top - 1)) top--;
    while (bot - top + 1 < FIN_MAX && rowOk(bot + 1)) bot++;
    const cells = [];
    for (let y = top; y <= bot; y++) for (let x = x0; x <= x1; x++) { cells.push(y * BW + x); span = Math.min(span, this.spanOf(x, y)); }
    const width = x1 - x0 + 1, h = bot - top + 1, cap = Math.round(STRAIN.FIN * span * width);
    return { kind: FIN, x0, x1, top, bot, h, cap, over: h / cap, cells };
  }

  /** Does structure s0 touch a pit prop? (a ceiling: a prop past either end, in its row or the row under it; a fin:
   *  a prop beside it). Propped rock eases off even after it creaked. */
  propped(s0) {
    const P = this.props;
    if (s0.kind === CEILING) {
      for (let y = s0.r; y <= s0.r + 1 && y < BH; y++) for (let x = s0.a - 1; x <= s0.b + 1; x++) if (P[y * BW + x]) return true;
      return false;
    }
    for (let y = s0.top; y <= s0.bot; y++) if (P[y * BW + s0.x0 - 1] || P[y * BW + s0.x1 + 1]) return true;
    return false;
  }

  /** Writes the renderer's strain code of block k (only when it changes, and only for blocks you have seen). */
  setLevel(k, code) {
    if (!this.seen[k]) code = 0;
    if (this.strainLv[k] === code) return;
    this.strainLv[k] = code;
    this.markWear(((((k / BW) | 0) >> BPC_SHIFT) * CX) + ((k % BW) >> BPC_SHIFT));
  }

  /** Block k is no longer part of a strained structure. */
  clearStrain(k) {
    this.strain[k] = 0; this.creakAt[k] = 0; this.ctl.delete(k);
    this.setLevel(k, 0);
  }

  /** A hit on block k while it groans: it strains a little more and is tagged controlled for a moment (so are the
   *  groaning blocks next to it, in case this one breaks). */
  tap(k) {
    const S = STRAIN;
    this.strain[k] = Math.min(S.FAIL, this.strain[k] + S.TAP);
    for (const j of [k, k - 1, k + 1, k - BW, k + BW]) if (j >= 0 && j < BW * BH && this.strain[j] >= S.GROAN) this.ctl.set(j, S.CTL_TICKS);
    this.watchAdd(k);
  }

  /** One 20 Hz step of cave-ins: measures up to `budget` watched structures (round-robin), fills or drains their
   *  strain and brings down the ones that reach FAIL. mulFn(bx, by) gives the strain rate multiplier there
   *  (depth, band, upgrades), or 0 to stop watching it. `rand` is not used (no randomness: replays stay exact). */
  strainStep(rand, mulFn = () => 1, budget = 80, dt = 0.05) {
    const S = STRAIN, tick = ++this.tick, st = this.strain;
    for (const [k, t] of this.ctl) { if (t <= 1) this.ctl.delete(k); else this.ctl.set(k, t - 1); }
    if (tick % 5 === 0) this.rebuildHot();
    if (!this.watch.size) return;
    const list = [];
    for (const k of this.watch) { list.push(k); if (list.length >= budget) break; }
    const warnTicks = Math.round(S.WARN / dt);
    for (const k of list) {
      if (!this.watch.delete(k)) continue;
      if (this.stamp[k] === tick) continue; // measured this tick as part of another block's structure
      const bx = k % BW, by = (k / BW) | 0, m = mulFn(bx, by);
      const s0 = this.classify(k);
      if (!s0 || m <= 0) {
        // nothing hangs here (any more), or it is outside the bands being played: its strain goes
        const cells = s0 ? s0.cells : [k];
        for (const c of cells) {
          if (!st[c]) continue;
          this.clearStrain(c);
          // its old structure mates get another look
          if (!s0) for (const j of [c - 1, c + 1, c - BW, c + BW]) if (j >= 0 && j < BW * BH && st[j] > 0) this.watchAdd(j);
        }
        continue;
      }
      const fin = s0.kind === FIN, cells = s0.cells;
      let v = 0, creak = 0, last = 0, ctl = false;
      for (const c of cells) {
        if (st[c] > v) v = st[c];
        const ca = this.creakAt[c];
        if (ca && (!creak || ca < creak)) creak = ca;
        if (this.stamp[c] > last) last = this.stamp[c];
        if (!ctl && this.ctl.has(c)) ctl = true;
      }
      // time since it was last measured (one tick for a structure that was not followed just before)
      const v0 = v, el = (last && tick - last <= 20 ? tick - last : 1) * dt;
      // rock that holds (trimmed, propped, or only shaken by a blast) eases off, 25/s (40/s with a pit prop under
      // it), and it never comes down: only rock that is over its span fails
      const prop = s0.over <= 1 && v > 0 && this.propped(s0);
      if (s0.over > 1) v += Math.min(S.CAP_RATE, (S.BASE + S.SLOPE * (s0.over - 1)) * m) * el;
      else v = Math.max(0, v - (prop ? S.PROP_DECAY : S.DECAY) * el);
      v = Math.min(s0.over > 1 ? S.FAIL : S.SHOCK_CAP, v);
      if (v >= S.CREAK && !creak) creak = tick;
      // the warning floor: nothing caves in on its own sooner than WARN seconds after it first creaked
      if (v >= S.FAIL && !ctl && tick - creak < warnTicks) v = S.SHOCK_CAP;
      const lv = v >= S.CRIT ? 3 : v >= S.GROAN ? 2 : v >= S.CREAK ? 1 : 0, lv0 = v0 >= S.CRIT ? 3 : v0 >= S.GROAN ? 2 : v0 >= S.CREAK ? 1 : 0;
      const code = lv ? lv | (fin ? 16 : 0) : 0;
      for (const c of cells) {
        st[c] = v; this.stamp[c] = tick; this.creakAt[c] = v >= S.CREAK ? creak : 0;
        this.setLevel(c, code);
      }
      if (lv >= 2) {
        // the renderer's list of groaning structures (only ones you can see)
        let seen = false;
        for (const c of cells) if (this.seen[c]) { seen = true; break; }
        if (seen) this.hotMap.set(cells[0], fin ? { lv, fin, x0: s0.x0, y0: s0.top, x1: s0.x1, y1: s0.bot, t: tick }
          : { lv, fin, x0: s0.a, y0: s0.r, x1: s0.b, y1: s0.r, t: tick });
      }
      if (lv > lv0 && lv <= 2) {
        const cx = fin ? (s0.x0 + s0.x1 + 1) / 2 : (s0.a + s0.b + 1) / 2, cy = fin ? s0.top : s0.r;
        let seen = 0;
        for (const c of cells) if (this.seen[c]) { seen = 1; break; }
        this.creaks.push(cx * BLOCK, cy * BLOCK + BLOCK / 2, lv, seen, fin ? 1 : 0);
      }
      if (v >= S.FAIL) { this.fail(s0, !ctl, (tick - creak) * dt); continue; }
      // still something to follow: it is straining, or easing off
      if (s0.over > 1 || v > 0) this.watch.add(k);
    }
  }

  /** Rebuilds field.hot from the structures measured lately: an entry stays while its first block still shows
   *  strains at GROAN or worse and was last measured as part of that same structure. The worst (level 3) come first. */
  rebuildHot() {
    const out = [];
    for (const [k, e] of this.hotMap) {
      const v = this.strain[k];
      if (v < STRAIN.GROAN || this.stamp[k] !== e.t) { this.hotMap.delete(k); continue; }
      e.lv = v >= STRAIN.CRIT ? 3 : 2;
      out.push(e);
    }
    out.sort((p, q) => q.lv - p.lv);
    if (out.length > HOT_MAX) out.length = HOT_MAX;
    this.hot = out;
  }

  /** Adds `amt` strain (at most SHOCK_CAP) to block k and watches it: kept only if it is part of a structure. */
  loadShift(k, amt) {
    if (!this.spanOf(k % BW, (k / BW) | 0)) return;
    this.strain[k] = Math.min(STRAIN.SHOCK_CAP, this.strain[k] + amt);
    this.watchAdd(k);
  }

  /** Shocks the rock in block rows by0..by1, columns bx0..bx1 (and where `inside(bx, by)` says so): every rock
   *  block that could hang (open under it, or open beside it) gets `amt` more strain, at most `cap`, and is watched.
   *  strainStep drops it again if it is not part of a structure. Weapons stop at SHOCK_CAP (254), so they ripen rock
   *  but never bring it down; a tremor (cap FAIL) can, but only seen rock that was already glowing (GROAN - 35 or more). */
  shockRect(bx0, by0, bx1, by1, amt, cap = STRAIN.SHOCK_CAP, inside = null) {
    if (!(amt > 0)) return 0;
    bx0 = Math.max(1, bx0); bx1 = Math.min(BW - 2, bx1); by0 = Math.max(0, by0); by1 = Math.min(BH - 1, by1);
    const S = STRAIN, st = this.strain, last = cap >= S.FAIL;
    let n = 0;
    for (let by = by0; by <= by1; by++) for (let bx = bx0; bx <= bx1; bx++) {
      if (inside && !inside(bx, by)) continue;
      if (!this.ready[(by >> BPC_SHIFT) * CX + (bx >> BPC_SHIFT)] || !this.spanOf(bx, by)) continue;
      // only rock that can hang: a ceiling (nothing under it) or a fin (open beside it). Rock open only above is
      // a floor, which strainStep would reset at once anyway
      if (!(by + 1 < BH && this.weak(bx, by + 1)) && !this.openAt(bx - 1, by) && !this.openAt(bx + 1, by)) continue;
      // a tremor finishes only rock the player saw glowing red: not faint rock, and nothing still in the fog
      const k = by * BW + bx, c = last && (st[k] < S.GROAN - 35 || !this.seen[k]) ? S.SHOCK_CAP : cap;
      const v = Math.min(c, st[k] + amt);
      if (v > st[k]) st[k] = v;
      if (last && v >= S.FAIL) this.tremorHit.add(k);
      this.watchAdd(k);
      n++;
    }
    return n;
  }

  /** A shock around pixel (cx, cy) reaching `rBlocks` blocks (a blast). */
  shock(cx, cy, rBlocks, amt, cap = STRAIN.SHOCK_CAP) {
    const bx = cx / BLOCK, by = cy / BLOCK, r2 = rBlocks * rBlocks;
    return this.shockRect(Math.floor(bx - rBlocks), Math.floor(by - rBlocks), Math.floor(bx + rBlocks), Math.floor(by + rBlocks), amt, cap,
      (x, y) => (x + 0.5 - bx) ** 2 + (y + 0.5 - by) ** 2 <= r2);
  }

  /** A shock through whole block rows [top, bot) (a node breaking, a tremor). */
  shockRows(top, bot, amt, cap = STRAIN.SHOCK_CAP) { return this.shockRect(1, top, BW - 2, bot - 1, amt, cap); }

  /** The cave-ins (eventIds) that still have slab blocks falling. */
  liveCaveIns() {
    const ids = new Set();
    for (const v of this.loose.values()) ids.add(v & 255);
    return ids;
  }

  /** A structure gives way. A ceiling drops a slab (controlled: as wide as it must, one row thick; wild: wider and
   *  2-3 rows thick), a fin shatters into rubble above its base. The rock around takes on the load. */
  fail(s0, wild, warn = 0) {
    const id = (this.caveSeq = (this.caveSeq + 1) & 255), cells = [], shift = wild ? 80 : 40;
    let tremor = false;   // brought down by a tremor (it was already glowing; the tremor had its own warning)
    if (this.tremorHit.size) for (const c of s0.cells) if (this.tremorHit.delete(c)) tremor = true;
    if (s0.kind === CEILING) {
      const { a, b, r, w, cap, over } = s0;
      const F = Math.max(1, Math.min(16, w, over >= 2 ? w : w - cap + 2));
      const fw = wild ? Math.min(20, w, F + 2) : F, T = wild ? (over >= 2 ? 3 : 2) : 1;
      const c0 = Math.max(a, Math.min(b - fw + 1, Math.round((a + b) / 2 - fw / 2)));
      const flags = looseFlags(id, wild, !wild);
      const loosen = (x, y) => {
        const k = y * BW + x;
        cells.push(this.block(x, y), y);
        this.loose.set(k, flags); this.active.add(k); this.clearStrain(k);
      };
      const above = [];
      for (let x = c0; x < c0 + fw; x++) {
        let top = r;
        loosen(x, r);
        for (let t = 1; t < T && r - t >= 1 && this.spanOf(x, r - t); t++) { top = r - t; loosen(x, top); }
        // a badly cracked block that was holding it up crumbles with it
        if (r + 1 < BH && SPAN[this.block(x, r + 1)] && !this.loose.has((r + 1) * BW + x) && this.weak(x, r + 1)) loosen(x, r + 1);
        if (top > 0) above.push((top - 1) * BW + x);
      }
      // the rest of the run no longer carries the slab: it starts over, and the blocks it rests on take the load
      for (let x = a; x <= b; x++) if (x < c0 || x >= c0 + fw) this.clearStrain(r * BW + x);
      for (const x of [c0 - 1, c0 + fw]) for (let y = r; y <= r + 2 && y < BH; y++) this.loadShift(y * BW + x, shift);
      for (const k of above) this.loadShift(k, shift);
      this.drops.push({ x: (c0 + fw / 2) * BLOCK, y: r * BLOCK + BLOCK / 2, n: cells.length / 2, wild, fin: false, id, cells, warn, tremor });
    } else {
      // a fin keeps its base (as tall as it can stand) and shatters beyond it into rubble that spills into both
      // shafts: a 2-wide fin's halves to their own sides, a 1-wide fin's rows to alternate sides (where that is air).
      // A fin that stands on something keeps its bottom rows; one that hangs (open under all of it) keeps its top
      // rows, where it holds on, so no piece of it is left floating in mid-air
      const { x0, x1, top, bot, cap } = s0, base = Math.max(2, Math.floor(cap));
      let stands = false;
      for (let x = x0; x <= x1; x++) if (!this.weak(x, bot + 1)) stands = true;
      const y0 = stands ? top : Math.min(bot, top + base), y1 = stands ? Math.max(top, bot - base) : bot;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const host = this.block(x, y), rid = RUBBLE_OF[host] || RUBBLE;
        cells.push(host, y);
        this.clearStrain(y * BW + x);
        const side = x1 > x0 ? (x === x0 ? -1 : 1) : (y - top + id) & 1 ? 1 : -1;
        let tx = x;
        if (this.block(x + side, y) === AIR && !this.loose.has(y * BW + x + side)) { tx = x + side; this.setBlock(x, y, AIR, 0); }
        this.setBlock(tx, y, rid, rubbleHp(host, rid, y * BLOCK + BLOCK / 2, wild));
      }
      for (let y = y0; y <= y1; y++) for (let x = x0 - 1; x <= x1 + 1; x++) { this.wake(x, y); this.watchAround(x, y); }
      for (let y = top; y <= bot; y++) if (y < y0 || y > y1) for (let x = x0; x <= x1; x++) this.clearStrain(y * BW + x);
      // the row of the base next to the break takes the load
      const by = stands ? y1 + 1 : y0 - 1;
      for (let x = x0; x <= x1; x++) {
        if (by >= top && by <= bot) this.loadShift(by * BW + x, shift);
        if (stands && top > 0) this.watchAdd((top - 1) * BW + x); // what the fin held up, if anything
      }
      this.drops.push({ x: ((x0 + x1 + 1) / 2) * BLOCK, y: top * BLOCK + BLOCK / 2, n: cells.length / 2, wild, fin: true, id, cells, warn, tremor });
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
    this.watchAdd(by * BW + bx); // the new rock is ordinary rock: it can hang too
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
   *  from deep rock, ...), packed hard after a wild cave-in and loose after a controlled one (see rubbleHp). A find riding along
   *  (ore, chest, TNT, ...) lands whole. `flags` is its field.loose value. Returns what lies there now. */
  land(bx, by, flags = LOOSE_WILD) {
    const c = this.chunkOf(bx, by), m = this.mat[c.ci];
    const id = m[c.p];
    this.landed.push(bx * BLOCK + BLOCK / 2, by * BLOCK + BLOCK / 2);
    this.impact(bx, by, id, looseFell(flags), flags & 255);
    if (FINDS[id]) return id; // keeps its id and health
    const rid = RUBBLE_OF[id] || RUBBLE;
    const rows = Math.min(BLOCK, H - c.y0);
    for (let y = 0; y < rows; y++) m.fill(rid, c.p + (y << SHIFT), c.p + (y << SHIFT) + BLOCK);
    this.hp[c.ci][c.bi] = rubbleHp(id, rid, by * BLOCK + BLOCK / 2, flags & LOOSE_WILD);
    this.wear[c.ci][c.bi] = 0;
    this.touched[c.ci] = 1; this.markDirty(c.ci); this.markWear(c.ci);
    return rid;
  }

  /** A slab block of rock `id` that fell `fell` rows lands at (bx, by). On an armed seal or an open gate, after 2+
   *  rows, it hits the health pool (0.5 x the rock's health x rows fallen, at most 6): f.impacts ({ kind, row, gate
   *  index, dmg, id (cave-in), x, y }), which the game caps
   *  at 15% of the pool per cave-in. A seal not armed yet or a locked gate only flashes; nodes, chests, TNT and
   *  crystals take nothing. */
  impact(bx, by, id, fell, eventId) {
    if (by + 1 >= BH || fell < 2 || !SPAN[id]) return;
    const below = this.block(bx, by + 1), row = by + 1;
    if (below !== SEAL && below !== GATE) return;
    const c = this.chunkOf(bx, row), fl = this.flash[c.ci];
    const live = below === SEAL ? !!this.sealLive[row] : this.gateOpen[gateAtRow(row)];
    if (!live) { // only a soft pulse
      if (fl[c.bi] < 24) { if (fl[c.bi] === 0) this.flashList.push(c.ci * 256 + c.bi); fl[c.bi] = 70; this.markWear(c.ci); }
      return;
    }
    if (fl[c.bi] === 0) this.flashList.push(c.ci * 256 + c.bi);
    fl[c.bi] = 255; this.markWear(c.ci);
    const dmg = Math.round(0.5 * blockHp(id, by * BLOCK + BLOCK / 2) * Math.min(6, fell));
    if (dmg > 0) this.impacts.push({ kind: below === SEAL ? 'seal' : 'gate', row, gate: gateAtRow(row), dmg, id: eventId, x: bx * BLOCK + BLOCK / 2, y: row * BLOCK });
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
          // strained rock that comes into view gets measured again, so it shows its level (unseen, it showed none)
          if (this.strain[i] > 0) this.watchAdd(i);
          const id = this.block(x, y);
          if (id === AIR || isFluid(id)) {
            q.push(x, y);
            // a cave you broke into: its roof and walls get measured from now on ("you woke the cavern")
            if (y > 0) this.watchAdd(i - BW);
            if (y + 1 < BH) this.watchAdd(i + BW);
            if (x > 0) this.watchAdd(i - 1);
            if (x + 1 < BW) this.watchAdd(i + 1);
          }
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
        if (this.props[k + BW]) {
          // it lands on a pit prop: the prop takes the blow and snaps (the game takes it away)
          this.propHits.push(k + BW);
          this.loose.delete(k); this.land(bx, by, slab); this.wake(bx, by);
        } else if (below === AIR || isFluid(below)) {
          // the first block of a cave-in to fall into water or lava throws it about (once per cave-in)
          const ev = slab & 255;
          if (isFluid(below) && !this.splashed.has(ev)) {
            this.splashed.add(ev);
            this.splashAt.push(bx * BLOCK + BLOCK / 2, (by + 1) * BLOCK + BLOCK / 2);
            this.swap(bx, by, bx, by + 1);
            this.splashBlast(bx * BLOCK + BLOCK / 2, (by + 1) * BLOCK + BLOCK / 2, 24);
          } else this.swap(bx, by, bx, by + 1);
          this.loose.delete(k); this.loose.set(k + BW, (slab & 1023) | (Math.min(63, looseFell(slab) + 1) << LOOSE_FELL));
          this.active.add(k + BW);
          this.moved++; this.wake(bx, by);
          this.watchAround(bx, by); // what was resting on it may hang now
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
      this.watchAround(bx, by); // sand or water that drained away no longer holds up the rock above or beside it
      if (isFluid(id) && by > 0) {
        // the cell it left may be a new drop for surface liquid further along the row above
        for (let x = Math.max(1, bx - FLOW_LOOK), x1 = Math.min(BW - 2, bx + FLOW_LOOK), k1 = (by - 1) * BW; x <= x1; x++) {
          if (x !== bx && isFluid(this.block(x, by - 1))) this.active.add(k1 + x);
        }
      }
    }
    // a cave-in whose slab has all landed can splash again the next time its id comes round
    if (this.splashed.size) { const live = this.liveCaveIns(); for (const ev of this.splashed) if (!live.has(ev)) this.splashed.delete(ev); }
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
    // a hit on groaning rock, or on the solid rock over it (up to STRAIN.REACH rows above it: balls come from above),
    // brings it down controlled
    for (let d = 0, k = by * BW + bx; d <= STRAIN.REACH && by + d < BH; d++, k += BW) {
      if (this.strain[k] >= STRAIN.GROAN) { this.tap(k); break; }
      if (d && !SPAN[this.block(bx, by + d)]) break;
    }
    const left = h[bi] - dmg;
    this.touched[ci] = 1;
    this.markWear(ci);
    if (left > 0) {
      h[bi] = left;
      const w = 255 - Math.floor((255 * left) / blockHp(id, y0 + BLOCK / 2));
      if (w >= 155 && wr[bi] < 155 && SPAN[id]) this.watchAround(bx, by); // badly cracked: can it still hold up the rock above?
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
    const k = by * BW + bx;
    this.loose.delete(k); // a falling slab block broken in mid-air: nothing is left to land
    this.strain[k] = 0; this.creakAt[k] = 0; this.strainLv[k] = 0; this.ctl.delete(k); // nothing left to strain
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
    if (!this.noWatch) this.watchAround(bx, by);
    return id;
  }

  /** Opens a sealed floor: every SEAL block of block row `row` breaks. */
  openSeal(row, quiet = false) {
    const mined = this.mined, ev = this.eventCount;
    this.noWatch = true; // a seal opening is not a cave-in
    for (let bx = 0; bx < BW; bx++) if (this.block(bx, row) === SEAL) this.breakBlock(bx, row, SEAL);
    this.noWatch = false;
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

  clearEvents() {
    this.eventCount = 0; this.blastLog.length = 0; this.drops.length = 0; this.creaks.length = 0; this.landed.length = 0; this.steam.length = 0;
    this.impacts.length = 0; this.splashAt.length = 0; this.propHits.length = 0;
  }
}

export { CS };
