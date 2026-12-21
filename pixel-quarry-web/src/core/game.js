// The whole game state and rules. No three.js and no DOM, so it also runs in Node.
import { W, H, CX, CY, SPAWN_Y, DROP_COST, FREE_DROP_EVERY, BLOCK, BW, BH } from '../config.js';
import { mulberry32 } from './rng.js';
import { Field } from './field.js';
import { Generator } from './generator.js';
import { Balls, BALL, BOMB, DRILL, BOMBLET, MAGNET, SPLIT } from './balls.js';
import { Economy, WEAPONS } from './economy.js';
import {
  AIR, BEDROCK, CHEST, CRYSTAL, FOSSIL, GATES, GATE, SEAL, NODE, FLOORS, floorQuota, bandOfRow, NODES_NEEDED, NODES_PER_FLOOR, SEAL_SHARE, BAND_BONUS, HARDNESS, gateAtRow, STONE, DEEP, MAGMA, SOLID, LAVA, STRAIN, isOre, isFluid, blockHp, depthValue, kmAt, layerAt,
} from './materials.js';
import { RELICS, relicLayer } from './progress.js';

const COMBO_STEPS = [50, 100, 250, 500, 1000, 2500, 5000, 10000];
const LASER_RATE = 12; // burns per second
const GATE_MAT = [STONE, DEEP, MAGMA];
// the earthquake shakes a fixed patch of the world around where you aim (not the whole screen,
// so zooming out does not make it stronger)
export const QUAKE_W = 720, QUAKE_H = 480;
export const CANNON_WEAPONS = ['ball', 'drill', 'split', 'bomb', 'magnet'];
// the band's climax: once 2 nodes of the floor are broken, tremors shake its band until its seal (or gate) breaks
export const TREMOR_WARN = 2;        // seconds of warning before a tremor hits
export const TREMOR_SHOCK = 35;      // strain a tremor adds to every structure of the band (it may be the last straw)
export const NODE_SHOCK = 40;        // strain a node breaking adds to its band
export const IMPACT_CAP = 0.15;      // share of a seal's or gate's pool one cave-in can knock off
export const ACTIVE_SECS = 60;       // how long the player counts as active after an input (tremors only then)
export const PROP_WAIT = 10;         // seconds before a prop the mountain broke can be stood up again
export const PROP_PULL = 60;         // strain a pulled prop leaves on the rock it held (and it is tagged controlled)
export const ROOF_ROWS = 6;          // rows of the band above the one being dug that still strain (its roof)
export const PROP_FLOOR = 1;         // props can be placed once this many floors are open

export class Game {
  /** opts: mods (economy modifiers), limit (seconds, for a daily challenge), startCoins */
  constructor(seed = 20261220, opts = {}) {
    this.seed = seed;
    this.rand = mulberry32(seed ^ 0x9e3779b9);
    this.field = new Field();
    this.gen = new Generator(seed, opts.terrain);
    this.balls = new Balls();
    this.eco = new Economy(opts.mods);
    if (opts.startCoins) this.eco.coins = opts.startCoins;
    this.limit = opts.limit || 0;   // a daily challenge ends after this many seconds
    this.time = 0;
    this.freeTimer = FREE_DROP_EVERY;
    this.autoTimer = 0;
    this.wonAt = 0;        // game time when the core was reached
    this.weapon = 'ball';  // what a tap uses
    this.laserCharge = 1;  // 0..1, the laser can fire at 1
    this.quakeCharge = 1;  // 0..1, the earthquake can go off at 1
    this.after = null;     // a pending aftershock
    this.lasers = [];      // active beams: { x (block column), w (columns), t (seconds left), acc, hy (where it burns) }
    this.frenzy = 0;       // seconds of double damage left
    this.combo = 0; this.comboTimer = 0; this.comboStep = 0;
    this.notices = [];     // things the interface shows once: { type, x, y, amount, … }
    this.gates = GATES.map((g, i) => { const max = this.gateMax(i); return { hp: max, max }; });
    this.critters = [];    // bats and ember wisps in open caves
    this.critterTimer = 2;
    this.bots = [];        // auto-miners
    this.focus = { x0: 0, y0: 0, x1: W, y1: 800 }; // what the player is looking at (set by the interface)
    this.settleAcc = 0;
    this.income = 0;       // coins per second from digging (bonuses left out), smoothed
    this.income5 = 0;      // the same over about five minutes: what offline earnings are based on
    this.lastEarned = 0;
    this.bonus = 0;        // coins from bonuses: goals, chests, critters, relics, gates, combos
    this.hasRelic = () => false; // the interface tells the game which relics are already in the museum
    this.stats = { ore: 0, oreKinds: {}, chests: 0, crystals: 0, relics: 0, critters: 0, gates: 0, bestCombo: 0, runCombo: 0, quakes: 0, flowed: 0, goals: 0, uses: {}, layers: {}, caveIns: { wild: 0, controlled: 0, fin: 0, ceiling: 0 }, demolition: 0 };
    this.goals = [];
    for (let i = 0; i < 3; i++) this.addGoal();
    // floors: each band of rock is sealed underneath until most of it has been dug out
    this.surfRow = new Int16Array(BW);
    for (let bx = 0; bx < BW; bx++) this.surfRow[bx] = Math.round(this.gen.column(bx * BLOCK)[0] / BLOCK);
    this.revealSurface();
    this.floor = 0;        // index into FLOORS of the first floor still sealed (FLOORS.length: all open)
    this.floorPct = 0;     // how much of the band above that floor is open, 0..1
    this.floorT = 0;
    this.nodes = this.gen.nodes; // stability nodes, per floor: [{ bx, by }]
    this.seals = [];       // armed seals by floor index: { hp, max, wear } (a seal floor arms once its needs are met)
    this.cannons = [];     // launchers the player placed: { x, y, w (weapon), t (seconds to the next shot), buried }
    this.cannonChk = 0;    // seconds to the next look at whether cannons are buried (2 Hz)
    // pit props: timber posts the player stands up in open space, from the rock above down to the floor below.
    // { bx, top, bot } (block column, first and last block row). Mirrored into field.props
    this.props = [];
    this.propWait = [];    // seconds left before each prop the mountain broke can be placed again
    this.propChk = 0;      // seconds to the next look at whether props still have rock above and below them (2 Hz)
    // the band's climax. stab[k]: how steady band k is, 1 (untouched) .. 0 (hollowed out, nodes broken); the
    // interface sets activeT (seconds) on every input, and tremors only come while it is above 0
    this.stab = [];
    this.activeT = 0;
    this.tremor = { band: -1, t: -1, warn: 0 }; // band shaking, seconds to the next tremor (-1: none due), warning left
    this.impactDealt = new Map(); // cave-in id -> damage its slab has done to a seal or gate so far
    // cave-ins: how fast rock strains at (bx, by). Only the band being dug (and, at half speed, the ROOF_ROWS rows
    // over its first row, seal included: the floor of the band above, its roof) is measured; deeper rock strains faster; rock bolts slow it. 0 = not measured
    this.roofK = -1;       // the floor roofRow was worked out for
    this.roofRow = 0;      // the band above strains only from this row down (the ROOF_ROWS rows over the band being dug)
    this.rowBand = Uint8Array.from({ length: BH }, (_, by) => bandOfRow(by));
    this.strainMul = (bx, by) => {
      const band = this.rowBand[by], k = this.floor;
      if (this.roofK !== k) { this.roofK = k; this.roofRow = this.bandRows(Math.min(k, FLOORS.length))[0] - ROOF_ROWS; }
      const near = band === k ? 1 : band === k - 1 && by >= this.roofRow ? 0.5 : 0;
      if (!near) return 0;
      const stab = this.stab[band] ?? 1; // band stability S_k: 1 = steady
      return near * (1 + 0.5 * by / BH) * (1 + (1 - stab)) * (1 - 0.06 * Math.min(8, this.eco.level.bolts || 0));
    };
  }

  /** Places a cannon at (x, y) firing `weapon`, or removes the one already there.
   *  On rock it climbs to the first open block above. Returns 'placed', 'removed', 'full', 'locked' or 'blocked'. */
  toggleCannon(x, y, weapon = this.weapon) {
    const near = this.cannons.findIndex((c) => Math.abs(c.x - x) < 22 && Math.abs(c.y - y) < 26);
    if (near >= 0) { this.cannons.splice(near, 1); return 'removed'; }
    const eco = this.eco;
    if (!eco.cannons) return 'locked';
    if (this.cannons.length >= eco.cannons) return 'full';
    const bx = Math.max(1, Math.min(BW - 2, Math.floor(x / BLOCK)));
    let by = Math.max(0, Math.floor(y / BLOCK));
    while (by > 0 && SOLID[this.field.block(bx, by)]) by--;
    if (SOLID[this.field.block(bx, by)]) return 'blocked';
    if (!CANNON_WEAPONS.includes(weapon)) weapon = 'ball';
    this.cannons.push({ x: (bx + 0.5) * BLOCK, y: (by + 0.5) * BLOCK, w: weapon, t: 0.3 });
    return 'placed';
  }

  /** The prop standing at field point (x, y) (a little leeway around its post, for fingers), or -1. */
  propAt(x, y) {
    return this.props.findIndex((p) => Math.abs((p.bx + 0.5) * BLOCK - x) < 12 && y >= p.top * BLOCK - 8 && y < (p.bot + 1) * BLOCK + 8);
  }

  /** Writes prop p into field.props (on) or takes it out, and has the rock it touches measured again. */
  markProp(p, on) {
    const f = this.field;
    for (let y = p.top; y <= p.bot; y++) f.props[y * BW + p.bx] = on ? 1 : 0;
    for (let x = p.bx - 1; x <= p.bx + 1; x++) if (x >= 0 && x < BW && p.top > 0) f.watchAdd((p.top - 1) * BW + x);
    for (let y = p.top; y <= p.bot; y++) for (const x of [p.bx - 1, p.bx + 1]) f.watchAdd(y * BW + x);
  }

  /** Taps with the Shoring tool at field point (x, y): pulls the prop there, or stands a new one up in the open
   *  block tapped, from the first solid block above it down to the first solid block below. Returns 'placed',
   *  'pulled', 'locked' (floor 1 is not open yet), 'full', 'wait' (a broken prop's slot is not free yet), 'tall'
   *  (more than eco.propHeight blocks), 'blocked' (not open there) or 'unseen' (in the fog). */
  toggleProp(x, y) {
    const i = this.propAt(x, y);
    if (i >= 0) { this.pullProp(i); return 'pulled'; }
    if (this.floor < PROP_FLOOR) return 'locked';
    const f = this.field, eco = this.eco;
    const bx = Math.floor(x / BLOCK), by = Math.floor(y / BLOCK);
    if (bx < 1 || bx > BW - 2 || by < 1 || by > BH - 2) return 'blocked';
    if (!f.seen[by * BW + bx]) return 'unseen';
    const open = (yy) => yy >= 0 && yy < BH && f.ready[f.chunkOf(bx, yy).ci] && !SOLID[f.block(bx, yy)] && !f.loose.has(yy * BW + bx) && !f.props[yy * BW + bx];
    if (!open(by)) return 'blocked';
    if (this.props.length + this.propWait.length >= eco.props) return this.propWait.length ? 'wait' : 'full';
    const most = eco.propHeight;
    let top = by, bot = by;
    while (bot - top < most && open(top - 1)) top--;
    while (bot - top < most && open(bot + 1)) bot++;
    // it has to wedge between solid rock above and below, within its height
    if (bot - top + 1 > most || !this.propHolds(bx, top - 1) || !this.propHolds(bx, bot + 1)) return 'tall';
    const p = { bx, top, bot };
    this.props.push(p);
    this.markProp(p, true);
    this.stats.props = (this.stats.props || 0) + 1;
    this.notices.push({ type: 'prop', x: (bx + 0.5) * BLOCK, y: (top + bot + 1) / 2 * BLOCK, n: bot - top + 1 });
    return 'placed';
  }

  /** Can a prop's head or foot rest on block (bx, by)? Solid ground that is not falling. */
  propHolds(bx, by) {
    const f = this.field;
    return by >= 0 && by < BH && !!f.ready[f.chunkOf(bx, by).ci] && !!SOLID[f.block(bx, by)] && !f.loose.has(by * BW + bx);
  }

  /** The player pulls prop i: the rock it held takes the load at once (PROP_PULL more strain, at most SHOCK_CAP)
   *  and is tagged controlled, so if it comes down now it is a demolition. */
  pullProp(i) {
    const f = this.field, [p] = this.props.splice(i, 1);
    this.markProp(p, false);
    if (p.top > 0) {
      const s = f.classify((p.top - 1) * BW + p.bx);
      if (s) {
        let v = 0;
        for (const c of s.cells) v = Math.max(v, f.strain[c]);
        v = Math.min(STRAIN.SHOCK_CAP, v + PROP_PULL);
        for (const c of s.cells) { f.strain[c] = v; f.ctl.set(c, STRAIN.CTL_TICKS); f.watchAdd(c); }
      }
    }
    this.notices.push({ type: 'propPull', x: (p.bx + 0.5) * BLOCK, y: (p.top + p.bot + 1) / 2 * BLOCK });
  }

  /** The mountain breaks prop i (a slab landed on it, or the rock at its head or foot is gone): it is taken away,
   *  and its slot comes back after PROP_WAIT seconds. */
  snapProp(i) {
    const [p] = this.props.splice(i, 1);
    this.markProp(p, false);
    this.propWait.push(PROP_WAIT);
    this.stats.propSnaps = (this.stats.propSnaps || 0) + 1;
    this.notices.push({ type: 'propSnap', x: (p.bx + 0.5) * BLOCK, y: (p.top + p.bot + 1) / 2 * BLOCK, wait: PROP_WAIT });
  }

  /** Props: slots of broken ones free up again, props a slab landed on snap, and (twice a second) a prop whose
   *  rock above or below is gone falls away. */
  stepProps(dt) {
    const w = this.propWait;
    for (let i = w.length - 1; i >= 0; i--) if ((w[i] -= dt) <= 0) w.splice(i, 1);
    if (!this.props.length) return;
    if ((this.propChk -= dt) > 0) return;
    this.propChk = 0.5;
    // rock in a chunk that is not built yet (just after loading a save) is not known to be gone: it still holds
    const f = this.field, holds = (bx, by) => by >= 0 && by < BH && (!f.ready[f.chunkOf(bx, by).ci] || this.propHolds(bx, by));
    for (let i = this.props.length - 1; i >= 0; i--) {
      const p = this.props[i];
      if (!holds(p.bx, p.top - 1) || !holds(p.bx, p.bot + 1)) this.snapProp(i);
    }
  }

  /** Props that falling slabs landed on this step (field.propHits) snap. */
  propHits() {
    const f = this.field, hits = f.propHits;
    for (const k of hits) {
      const bx = k % BW, by = (k / BW) | 0, i = this.props.findIndex((p) => p.bx === bx && by >= p.top && by <= p.bot);
      if (i >= 0) this.snapProp(i);
    }
    hits.length = 0;
  }

  /** Cannons reload and fire straight down; a shot costs what the weapon costs. */
  stepCannons(dt) {
    const eco = this.eco, b = this.balls, f = this.field;
    if (this.cannons.length > eco.cannons) this.cannons.length = eco.cannons;
    // a cannon under rock (a cave-in, rubble) is buried: it holds fire until it is dug out. Looked at twice a second
    if ((this.cannonChk -= dt) <= 0) {
      this.cannonChk = 0.5;
      for (const c of this.cannons) {
        const bx = Math.floor(c.x / BLOCK), by = Math.floor(c.y / BLOCK), id = f.block(bx, by);
        const buried = !!SOLID[id] || f.loose.has(by * BW + bx);
        if (buried === !!c.buried) continue;
        c.buried = buried;
        this.notices.push({ type: buried ? 'buried' : 'unburied', x: c.x, y: c.y });
      }
    }
    for (const c of this.cannons) {
      if (c.buried) continue;
      if ((c.t -= dt) > 0) continue;
      c.t = eco.cannonEvery;
      const w = eco.has(c.w) ? c.w : 'ball', cost = eco.costOf(w);
      const n = w === 'ball' ? Math.min(eco.drops, 3) : 1;
      for (let k = 0; k < n; k++) {
        if (b.n >= eco.capacity || eco.coins < cost) break;
        const kind = { ball: BALL, drill: DRILL, split: SPLIT, bomb: BOMB, magnet: MAGNET }[w];
        if (!b.spawn(c.x + (n > 1 ? (k - (n - 1) / 2) * 6 : 0), c.y + 4, kind === DRILL ? 0 : (this.rand() - 0.5) * 30, eco.cannonKick, eco, kind)) break;
        eco.coins -= cost; eco.spent += cost; eco.balls++;
        c.fired = (c.fired || 0) + 1; c.flash = 0.15;
      }
    }
  }

  /** Rows [top, bottom) of the band of rock above floor k. */
  bandRows(k) {
    const top = k === 0 ? 0 : FLOORS[k - 1].row + (FLOORS[k - 1].gate >= 0 ? 2 : 1);
    return [top, k < FLOORS.length ? FLOORS[k].row : BH];
  }

  /** Share (0..1) of band k that is dug out. Only rock that was there at the start counts: caves and
   *  water or lava pockets the world began with are left out, so a new floor starts at 0%. */
  bandOpen(k) {
    const f = this.field, [top, bot] = this.bandRows(k), mask = this.bandMask(k);
    let open = 0, all = 0, i = 0;
    for (let bx = 1; bx < BW - 1; bx++) {
      for (let by = Math.max(top, k === 0 ? this.surfRow[bx] : 0); by < bot; by++, i++) {
        if (!mask[i]) continue;
        all++;
        const id = f.block(bx, by);
        if (id === AIR || isFluid(id)) open++;
      }
    }
    return all ? open / all : 1;
  }

  /** For band k, which blocks the world generated as solid (1) rather than open cave or liquid (0). */
  bandMask(k) {
    const masks = (this.bandMasks ||= []);
    if (masks[k]) return masks[k];
    const g = this.gen, [top, bot] = this.bandRows(k), out = [];
    for (let bx = 1; bx < BW - 1; bx++) {
      const x = bx * BLOCK, c = g.column(x).slice(), xc = x + BLOCK / 2;
      for (let by = Math.max(top, k === 0 ? this.surfRow[bx] : 0); by < bot; by++) {
        const id = g.blockAt(xc, by * BLOCK + BLOCK / 2, c);
        out.push(id === AIR || isFluid(id) ? 0 : 1);
      }
    }
    return (masks[k] = Uint8Array.from(out));
  }

  /** Opens floor k: a seal breaks away, a gate can now be hit. */
  openFloor(k, quiet = false) {
    const fl = FLOORS[k], f = this.field, y = fl.row * BLOCK;
    if (fl.gate >= 0) {
      f.gateOpen[fl.gate] = true;
      if (!quiet) this.notices.push({ type: 'gateOpen', x: W / 2, y, gate: fl.gate });
    } else {
      this.gen.openSeals.add(fl.row);
      f.openSeal(fl.row);
      if (!quiet) {
        const v = Math.round(25 * this.eco.blockValue(STONE, y) * depthValue(y));
        this.payBonus(v); this.stats.floors = (this.stats.floors || 0) + 1;
        this.notices.push({ type: 'floor', x: W / 2, y, amount: v, floor: this.floorNumber(k) });
      }
    }
  }

  /** The number players see for floor k (floors are counted from the surface, gates included). */
  floorNumber(k) { return k + 1; }

  /** Stability nodes of floor k already broken (a node in rock not yet generated counts as standing). */
  nodesBroken(k) {
    if (k >= FLOORS.length) return NODES_NEEDED;
    const f = this.field;
    let n = 0;
    for (const { bx, by } of this.nodes[k]) if (f.ready[f.chunkOf(bx, by).ci] && f.block(bx, by) !== NODE) n++;
    return n;
  }

  /** True once band k has been dug out to its quota (latched: rubble that refills the band later can't take it away). */
  quotaMet(k) { return !!(this.stats.quotaMet && this.stats.quotaMet[k]); }

  /** What floor k still needs: { pct, quota, quotaMet, nodes, need, ready, armed, sealPct }.
   *  ready: quota and nodes are done. armed: it is a seal that now has to be broken; sealPct: its health left, 0..1. */
  floorNeeds(k = this.floor) {
    const quota = floorQuota(k), nodes = this.nodesBroken(k), pct = k < FLOORS.length ? this.floorPct : 1;
    const met = pct >= quota || this.quotaMet(k), s = this.seals[k];
    return {
      pct, quota, quotaMet: met, nodes: Math.min(nodes, NODES_NEEDED), need: NODES_NEEDED, ready: met && nodes >= NODES_NEEDED,
      armed: !!s && s.hp > 0, sealPct: s ? s.hp / s.max : 1,
    };
  }

  /** Health pool of the seal of floor k: SEAL_SHARE of the health of all the rock its band began with (so a seal
   *  takes about as long as a fixed share of digging its band, wherever the layers happen to meet). */
  sealMax(k) {
    return Math.max(1, Math.round(SEAL_SHARE * this.bandHp(k)));
  }

  /** Total health of the rock band k was generated with (caves and liquid pockets left out). */
  bandHp(k) {
    const hp = (this.bandHps ||= []);
    if (hp[k] !== undefined) return hp[k];
    const g = this.gen, [top, bot] = this.bandRows(k), mask = this.bandMask(k);
    let sum = 0, i = 0;
    for (let bx = 1; bx < BW - 1; bx++) {
      const x = bx * BLOCK, c = g.column(x).slice(), xc = x + BLOCK / 2;
      for (let by = Math.max(top, k === 0 ? this.surfRow[bx] : 0); by < bot; by++, i++) {
        if (!mask[i]) continue;
        const yc = by * BLOCK + BLOCK / 2;
        sum += blockHp(g.blockAt(xc, yc, c), yc);
      }
    }
    return (hp[k] = sum);
  }

  /** The seal of floor k arms: from now on every hit on it drains its shared health pool. */
  armSeal(k, hp = null, quiet = false) {
    const fl = FLOORS[k], f = this.field, max = this.sealMax(k);
    const s = (this.seals[k] = { hp: Math.max(1, Math.min(max, hp ?? max)), max, wear: -1 });
    f.sealLive[fl.row] = true;
    this.sealCracks(k);
    if (!quiet) {
      f.flashRow(fl.row);
      this.notices.push({ type: 'sealArmed', x: W / 2, y: fl.row * BLOCK, floor: this.floorNumber(k), hp: s.hp });
    }
  }

  /** Draws an armed seal's cracks: a hairline at once, wider as its health goes. Only when they change. */
  sealCracks(k) {
    const s = this.seals[k];
    if (!s) return;
    const w = Math.max(9, Math.min(250, Math.ceil(28 * (1 - Math.max(0, s.hp) / s.max)) * 9));
    if (w !== s.wear) { s.wear = w; this.field.sealWear(FLOORS[k].row, w); }
  }

  /** Checks the first sealed floor. Once enough of its band is dug out and two of its nodes are broken, a gate
   *  unlocks (and the next floor is checked), and a seal arms: it then has to be broken with weapons.
   *  Also pays the extra bonuses for clearing a band (the current one and the one just above it) further. */
  checkFloor() {
    while (this.floor < FLOORS.length) {
      const k = this.floor;
      this.floorPct = this.bandOpen(k);
      this.bandBonus(k, this.floorPct);
      if (this.floorPct >= floorQuota(k) && !this.quotaMet(k)) (this.stats.quotaMet ||= {})[k] = true;
      if (!this.quotaMet(k) || this.nodesBroken(k) < NODES_NEEDED) break;
      if (FLOORS[k].gate < 0) { if (!this.seals[k]) this.armSeal(k); break; } // a seal opens only when it is broken
      this.openFloor(this.floor++);
    }
    if (this.floor >= FLOORS.length) this.floorPct = 1;
    this.eco.floor = this.floor; // shoring upgrades open with floor 1
    let above = 1;
    if (this.floor > 0) { above = this.bandOpen(this.floor - 1); this.bandBonus(this.floor - 1, above); }
    // how steady the bands being dug are: hollowing a band out past 30% and breaking its nodes shakes it loose
    if (this.floor < FLOORS.length) this.stab[this.floor] = this.stability(this.floor, this.floorPct);
    if (this.floor > 0) this.stab[this.floor - 1] = this.stability(this.floor - 1, above);
  }

  /** Stability S of band k when `open` of it is dug out: clamp(1 - 1.6 x (open - 0.30) - 0.15 x nodes broken, 0, 1).
   *  Below 1 its rock strains faster (up to 2x at 0), and tremors come more often. */
  stability(k, open) {
    const nodes = k < FLOORS.length ? Math.min(NODES_PER_FLOOR, this.nodesBroken(k)) : 0;
    return Math.max(0, Math.min(1, 1 - 1.6 * Math.max(0, open - 0.3) - 0.15 * nodes));
  }

  /** The band tremors shake right now, or -1: the current floor's once 2 of its nodes are broken (until its seal
   *  breaks), or the band above an unlocked boss gate that still stands. */
  tremorBand() {
    const k = this.floor;
    if (k >= FLOORS.length) return -1;
    if (this.nodesBroken(k) >= NODES_NEEDED) return k;
    const j = k - 1;
    if (j >= 0 && FLOORS[j].gate >= 0 && this.gates[FLOORS[j].gate].hp > 0) return j;
    return -1;
  }

  /** Seconds between tremors in band k: (18 + 30 x S) x 0.8..1.2 (a steadier band shakes less often). */
  tremorEvery(k) {
    const S = (this.stab[k] = this.stability(k, this.bandOpen(k))); // as it is now (the floor check runs only twice a second)
    return (18 + 30 * S) * (0.8 + 0.4 * this.rand());
  }

  /** Tremors: while a band is in its climax and the player is active, one comes every 18-48 s. Each is announced
   *  TREMOR_WARN seconds ahead ('tremorWarn'), then shakes the whole band ('tremor'): every structure in it strains
   *  TREMOR_SHOCK more, and rock that already glowed can give way. Never while idle (activeT 0) or offline. */
  stepTremor(dt) {
    const tr = this.tremor, band = this.tremorBand();
    if (band !== tr.band) { tr.band = band; tr.t = -1; tr.warn = 0; }
    if (band < 0) return;
    if (tr.warn > 0) { // announced: it comes even if the player stops for a moment
      if ((tr.warn -= dt) > 0) return;
      tr.warn = 0;
      const [top, bot] = this.bandRows(band), f = this.field;
      f.tremorHit.clear();
      f.shockRows(top, bot, TREMOR_SHOCK, STRAIN.FAIL);
      this.stats.tremors = (this.stats.tremors || 0) + 1;
      this.notices.push({ type: 'tremor', x: W / 2, y: ((top + bot) / 2) * BLOCK, band, floor: this.floorNumber(band) });
      tr.t = this.tremorEvery(band);
      return;
    }
    if (this.activeT <= 0) return;
    if (tr.t < 0) { tr.t = this.tremorEvery(band); return; }
    if ((tr.t -= dt) > 0) return;
    tr.t = 0; tr.warn = TREMOR_WARN;
    const [top, bot] = this.bandRows(band);
    this.notices.push({ type: 'tremorWarn', x: W / 2, y: ((top + bot) / 2) * BLOCK, band, floor: this.floorNumber(band), secs: TREMOR_WARN });
  }

  /** Slab impacts on an armed seal or an open gate (f.impacts) become hits on its pool, at most IMPACT_CAP of the
   *  pool per cave-in. A cave-in's tally is forgotten once all of its slab has landed. */
  takeImpacts() {
    const f = this.field, im = f.impacts, dealt = this.impactDealt;
    for (const h of im) {
      let pool = null;
      if (h.kind === 'seal') { const k = this.floor; if (k < FLOORS.length && FLOORS[k].row === h.row) pool = this.seals[k]; }
      else if (h.gate >= 0 && f.gateOpen[h.gate]) pool = this.gates[h.gate];
      if (!pool || pool.hp <= 0) continue;
      const done = dealt.get(h.id) || 0, dmg = Math.min(h.dmg, Math.floor(IMPACT_CAP * pool.max) - done);
      if (dmg <= 0) continue;
      dealt.set(h.id, done + dmg);
      if (h.kind === 'seal') f.sealHits.push(h.row, dmg); else f.gateHits.push(h.gate, dmg);
      this.stats.impact = (this.stats.impact || 0) + dmg;
      this.notices.push({ type: 'sealHit', kind: h.kind, x: h.x, y: h.y, amount: dmg });
    }
    im.length = 0;
    if (dealt.size) { const live = f.liveCaveIns(); for (const id of dealt.keys()) if (!live.has(id)) dealt.delete(id); }
  }

  /** Pays the clearing bonuses of band k that `pct` has reached and that were not paid yet. */
  bandBonus(k, pct) {
    const paid = (this.stats.bandBonus ||= []);
    let step = paid[k] || 0;
    while (step < BAND_BONUS.length && pct >= BAND_BONUS[step]) {
      const [top, bot] = this.bandRows(k), y = ((top + bot) / 2) * BLOCK;
      const v = Math.round((step ? 30 : 15) * this.eco.blockValue(STONE, y) * depthValue(y));
      this.payBonus(v);
      this.notices.push({ type: 'cleared', x: W / 2, y, amount: v, pct: Math.round(BAND_BONUS[step] * 100), floor: this.floorNumber(k) });
      step++;
    }
    paid[k] = step;
  }

  gateMax(i) { return [1100, 1600, 2000][i] * blockHp(GATE_MAT[i], GATES[i].row * BLOCK); }

  /** Generates chunks nearest to row `focusRow` until `budgetMs` is used. Returns chunks left. */
  generate(budgetMs, focusRow = 0, now = () => performance.now()) {
    const t0 = now();
    let left = 0;
    for (;;) {
      let best = -1, bestD = 1e9;
      for (let ci = 0; ci < CX * CY; ci++) {
        if (this.field.ready[ci]) continue;
        const d = Math.abs(((ci / CX) | 0) - focusRow) * 10 + Math.abs((ci % CX) - CX / 2);
        if (d < bestD) { bestD = d; best = ci; }
      }
      if (best < 0) return 0;
      const { mat, hp } = this.gen.generateChunk(best);
      this.field.setChunk(best, mat, hp);
      this.field.revealWaiting();
      // an armed seal running through a chunk made just now gets its cracks too
      const s = this.seals[this.floor], cy = (best / CX) | 0;
      if (s && this.floor < FLOORS.length && FLOORS[this.floor].row >> 4 === cy) { s.wear = -1; this.sealCracks(this.floor); }
      if (now() - t0 > budgetMs) {
        for (let ci = 0; ci < CX * CY; ci++) if (!this.field.ready[ci]) left++;
        return left;
      }
    }
  }

  /** Fog of war: the sky is open, and you can see a little way into the ground from it. */
  revealSurface() {
    const f = this.field;
    for (let bx = 0; bx < BW; bx++) for (let by = 0; by < this.surfRow[bx]; by++) if (!f.seen[by * BW + bx]) { f.seen[by * BW + bx] = 1; f.seenCount++; }
    for (let bx = 0; bx < BW; bx++) if (this.surfRow[bx] > 0) f.reveal(bx, this.surfRow[bx] - 1);
  }

  /** The fog as runs of unseen / seen blocks (small enough for the save). */
  seenRuns() {
    const s = this.field.seen, runs = [];
    let cur = 0, n = 0;
    for (let i = 0; i < s.length; i++) { if (s[i] !== cur) { runs.push(n); cur = s[i]; n = 0; } n++; }
    runs.push(n);
    return runs;
  }

  generateAll() { while (this.generate(1e9) > 0); }

  /** A daily challenge is over when its time runs out. */
  get over() { return this.limit > 0 && this.time >= this.limit; }

  /** Pays a bonus (kept out of the income figure, which bonuses are based on). */
  payBonus(v) { this.eco.earn(v); this.bonus += v; }

  /** Uses the selected weapon at x. Returns how many things were dropped (or 1 for a laser shot or quake). */
  drop(x, weapon = this.weapon) {
    if (this.over) return 0;
    if (!this.eco.has(weapon)) weapon = 'ball';
    let n = 0;
    if (weapon === 'laser') n = this.fireLaser(x);
    else if (weapon === 'quake') n = this.quake(1, null, x);
    else if (weapon === 'ball') n = this.dropBalls(x);
    else {
      const eco = this.eco, cost = eco.costOf(weapon);
      const kind = { bomb: BOMB, drill: DRILL, split: SPLIT, magnet: MAGNET }[weapon];
      const count = weapon === 'drill' && eco.twinDrill ? 2 : 1;
      for (let k = 0; k < count; k++) {
        if (this.balls.n >= eco.capacity || eco.coins < cost) break;
        let bx = Math.min(W - 20, Math.max(20, x + k * BLOCK));
        if (kind === DRILL) bx = Math.floor(bx / BLOCK) * BLOCK + BLOCK / 2;
        if (!this.balls.spawn(bx, SPAWN_Y, kind === DRILL ? 0 : (this.rand() - 0.5) * 40, 120, eco, kind)) break;
        eco.coins -= cost; eco.spent += cost; eco.balls++;
        n++;
      }
    }
    if (n) this.stats.uses[weapon] = (this.stats.uses[weapon] || 0) + 1;
    return n;
  }

  /** Drops the current number of balls around x. Returns how many were dropped. */
  dropBalls(x) {
    const eco = this.eco;
    const room = eco.capacity - this.balls.n;
    if (room <= 0) return 0;
    let n = Math.min(eco.drops, room, Math.floor(eco.coins / DROP_COST));
    let free = false;
    if (n <= 0) {
      if (this.freeTimer < FREE_DROP_EVERY) return 0;
      n = 1; free = true; this.freeTimer = 0;
    }
    const spread = eco.radius * 2.4;
    let dropped = 0;
    for (let k = 0; k < n; k++) {
      const bx = Math.min(W - 20, Math.max(20, x + (k - (n - 1) / 2) * spread + (this.rand() - 0.5) * 3));
      if (!this.balls.spawn(bx, SPAWN_Y, (this.rand() - 0.5) * 80, 30 + this.rand() * 40, eco)) break;
      dropped++;
    }
    if (!free) { eco.coins -= dropped * DROP_COST; eco.spent += dropped * DROP_COST; }
    eco.balls += dropped;
    return dropped;
  }

  fireLaser(x) {
    if (this.laserCharge < 1 || !this.eco.has('laser')) return 0;
    const w = this.eco.laserWidth;
    const bx = Math.min(BW - 1 - w, Math.max(1, Math.floor(x / BLOCK) - Math.floor((w - 1) / 2)));
    this.lasers.push({ x: bx, w, t: this.eco.laserTime, acc: 0, hy: new Float32Array(w) });
    this.laserCharge = 0;
    return 1;
  }

  /** Burns the first block under the sky in each column of a beam (the beam passes through liquids). */
  burn(l) {
    const f = this.field, eco = this.eco;
    for (let c = 0; c < l.w; c++) {
      const bx = l.x + c;
      let by = 0, id = AIR;
      for (; by * BLOCK < H; by++) { id = f.block(bx, by); if (id !== AIR && !isFluid(id)) break; }
      l.hy[c] = Math.min(H, by * BLOCK);
      if (id === AIR || id === BEDROCK) continue;
      const y = by * BLOCK + BLOCK / 2;
      // the laser is the tool for hard rock and armour: it hits harder the harder the block
      const hard = id === GATE || (id === SEAL && f.sealLive[by]) ? 2 : 1 + 0.25 * Math.max(0, HARDNESS[id] - 1);
      const broke = f.hitBlock(bx, by, Math.max(1, Math.round(eco.damage * eco.laserPower * eco.mul * hard)));
      if (broke) eco.earn(eco.blockValue(broke, y));
    }
  }

  /** The earthquake: every block in a fixed patch (QUAKE_W × QUAKE_H) around x and the middle of the view takes a hit. */
  quake(power = 1, rect = null, x = null) {
    const eco = this.eco;
    if (!rect) {
      if (this.quakeCharge < 1 || !eco.has('quake')) return 0;
      this.quakeCharge = 0;
      const f = this.focus, cx = Math.max(QUAKE_W / 2, Math.min(W - QUAKE_W / 2, x ?? (f.x0 + f.x1) / 2)), cy = (f.y0 + f.y1) / 2;
      rect = { x0: cx - QUAKE_W / 2, y0: Math.max(0, cy - QUAKE_H / 2), x1: cx + QUAKE_W / 2, y1: cy + QUAKE_H / 2 };
      if (eco.aftershock) this.after = { t: 1.4, rect };
      this.stats.quakes++;
    }
    const fd = this.field, dmg = Math.max(1, Math.round(eco.damage * eco.quakePower * eco.mul * power));
    const bx0 = Math.max(0, Math.floor(rect.x0 / BLOCK)), bx1 = Math.min(BW - 1, Math.floor(rect.x1 / BLOCK));
    const by0 = Math.max(0, Math.floor(rect.y0 / BLOCK)), by1 = Math.min(BH - 1, Math.floor(rect.y1 / BLOCK));
    let earned = 0;
    for (let by = by0; by <= by1; by++) for (let bx = bx0; bx <= bx1; bx++) {
      const id = fd.block(bx, by);
      if (id === AIR || id === BEDROCK || isFluid(id)) continue;
      const broke = fd.hitBlock(bx, by, dmg);
      if (broke) earned += eco.blockValue(broke, by * BLOCK + BLOCK / 2);
    }
    eco.earn(earned);
    // the whole patch is shaken: rock that hangs there strains (+120, the aftershock +60), up to just short of failing
    fd.shockRect(bx0, by0, bx1, by1, 120 * power);
    this.notices.push({ type: 'quake', x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2, amount: power });
    return 1;
  }

  // ── goals: three small targets at a time, each paying a bonus ─────────────
  goalCounter(kind, w) {
    const s = this.stats;
    switch (kind) {
      case 'blocks': return this.field.mined;
      case 'ore': return s.ore;
      case 'chest': return s.chests;
      case 'critter': return s.critters;
      case 'relic': return s.relics;
      case 'weapon': return s.uses[w] || 0;
      default: return 0;
    }
  }

  addGoal() {
    const tier = this.stats.goals, have = new Set(this.goals.map((g) => g.kind));
    const owned = WEAPONS.filter((w) => w !== 'ball' && w !== 'quake' && this.eco.has(w));
    const kinds = ['blocks', 'ore', 'combo', 'depth', 'chest', 'critter', 'relic', ...(owned.length ? ['weapon'] : [])].filter((k) => !have.has(k));
    const kind = kinds[(this.rand() * kinds.length) | 0];
    const g = { kind, w: null, target: 1, base: 0, text: '' };
    if (kind === 'blocks') { g.target = Math.round(60 * (1 + tier * 0.5) ** 1.3 / 10) * 10; g.text = `Break ${g.target.toLocaleString('en-US')} blocks`; }
    else if (kind === 'ore') { g.target = 5 + 3 * tier; g.text = `Break ${g.target} ore blocks`; }
    else if (kind === 'combo') { g.target = [50, 100, 150, 250, 400, 600, 1000][Math.min(6, tier >> 1)]; g.text = `Reach a combo of ${g.target}`; }
    else if (kind === 'depth') {
      const km = Math.max(0, kmAt(this.field.deepest)), step = km > 100 ? 50 : 1;
      g.target = Math.min(6371, Math.ceil((km * 1.35 + 3) / step) * step); g.text = `Dig down to ${g.target.toLocaleString('en-US')} km`;
    }
    else if (kind === 'chest') { g.target = 1 + (tier >> 2); g.text = g.target > 1 ? `Open ${g.target} treasure chests` : 'Open a treasure chest'; }
    else if (kind === 'critter') { g.target = 1 + Math.floor(tier / 4); g.text = g.target > 1 ? `Pop ${g.target} cave critters with balls` : 'Pop a cave critter with a ball'; }
    else if (kind === 'relic') { g.target = 1; g.text = 'Dig up a fossil'; }
    else { g.w = owned[(this.rand() * owned.length) | 0]; g.target = 8 + 4 * tier; g.text = `Use ${({ bomb: 'bombs', split: 'splitters', drill: 'drills', laser: 'the laser', magnet: 'magnets' })[g.w]} ${g.target} times`; }
    g.base = kind === 'combo' || kind === 'depth' ? 0 : this.goalCounter(kind, g.w);
    if (kind === 'combo') this.stats.runCombo = 0;
    this.goals.push(g);
  }

  goalProgress(g) {
    if (g.kind === 'combo') return Math.min(g.target, this.stats.runCombo || 0);
    if (g.kind === 'depth') return Math.min(g.target, Math.floor(kmAt(this.field.deepest)));
    return Math.min(g.target, this.goalCounter(g.kind, g.w) - g.base);
  }

  checkGoals() {
    for (let i = 0; i < this.goals.length; i++) {
      const g = this.goals[i];
      if (this.goalProgress(g) < g.target) continue;
      const reward = Math.round(Math.max(40, this.income * 20) * (1 + 0.04 * Math.min(20, this.stats.goals)));
      this.payBonus(reward);
      this.stats.goals++;
      this.notices.push({ type: 'goal', x: W / 2, y: this.field.deepest, amount: reward, text: g.text });
      this.goals.splice(i, 1); i--;
      this.addGoal();
    }
  }

  // ── cave critters: bats near the top, ember wisps deep down ──────────────
  isOpen(x, y) { return !SOLID[this.field.get(x | 0, y | 0)]; }

  spawnCritter() {
    const f = this.focus;
    for (let tries = 0; tries < 12; tries++) {
      const x = f.x0 + this.rand() * (f.x1 - f.x0), y = Math.max(320, f.y0 + this.rand() * (f.y1 - f.y0));
      if (y > H - 40 || x < 30 || x > W - 30) continue;
      let ok = true;
      for (let dy = -20; dy <= 20 && ok; dy += 10) for (let dx = -20; dx <= 20; dx += 10) {
        if (this.field.get((x + dx) | 0, (y + dy) | 0) !== AIR) { ok = false; break; }
      }
      if (!ok) continue;
      this.critters.push({ x, y, vx: 0, vy: 0, tx: x, ty: y, t: 0, kind: y < 3200 ? 0 : 1, phase: this.rand() * 6 });
      return;
    }
  }

  stepCritters(dt) {
    if ((this.critterTimer -= dt) <= 0) { this.critterTimer = 2.5 + this.rand() * 3; if (this.critters.length < 8) this.spawnCritter(); }
    const b = this.balls, f = this.focus;
    for (let i = this.critters.length - 1; i >= 0; i--) {
      const c = this.critters[i];
      c.t += dt;
      if (this.rand() < dt * 0.8) { c.tx = c.x + (this.rand() - 0.5) * 220; c.ty = c.y + (this.rand() - 0.5) * 120; }
      let ax = (c.tx - c.x) * 2.5, ay = (c.ty - c.y) * 2.5 + Math.sin(c.t * 9 + c.phase) * 60;
      // flee from balls, and pop if one hits
      let hit = -1;
      for (let k = 0; k < b.n; k++) {
        const dx = c.x - b.px[k], dy = c.y - b.py[k], d2 = dx * dx + dy * dy;
        if (d2 < (b.r[k] + 7) ** 2) { hit = k; break; }
        if (d2 < 90 * 90) { const d = Math.sqrt(d2) + 1; ax += (dx / d) * 2400; ay += (dy / d) * 2400; }
      }
      if (hit >= 0) {
        const v = Math.round(25 * depthValue(c.y) ** 2 * this.eco.mods.value);
        this.payBonus(v); this.stats.critters++;
        this.notices.push({ type: 'critter', x: c.x, y: c.y, amount: v, kind: c.kind });
        this.critters.splice(i, 1);
        continue;
      }
      c.vx = (c.vx + ax * dt) * 0.92; c.vy = (c.vy + ay * dt) * 0.92;
      const sp = Math.hypot(c.vx, c.vy), max = 260;
      if (sp > max) { c.vx *= max / sp; c.vy *= max / sp; }
      const nx = c.x + c.vx * dt, ny = c.y + c.vy * dt;
      if (this.isOpen(nx, c.y)) c.x = nx; else { c.vx = -c.vx; c.tx = c.x - (c.tx - c.x); }
      if (this.isOpen(c.x, ny) && ny > 280) c.y = ny; else { c.vy = -c.vy; c.ty = c.y - (c.ty - c.y); }
      const far = c.x < f.x0 - 600 || c.x > f.x1 + 600 || c.y < f.y0 - 600 || c.y > f.y1 + 600;
      if (far || c.t > 70 || !this.isOpen(c.x, c.y)) this.critters.splice(i, 1);
    }
  }

  // ── auto-miners: little robots that fall, then drill down (and now and then sideways) ──
  // A robot's y is its middle; its feet are 8 px lower.
  stepBots(dt) {
    const eco = this.eco, fd = this.field;
    while (this.bots.length < eco.miners) {
      const x = (Math.floor((40 + this.rand() * (W - 80)) / BLOCK) + 0.5) * BLOCK;
      this.bots.push({ x, y: this.gen.column(x)[0] - 8, vy: 0, cool: 0.5, dir: this.rand() < 0.5 ? -1 : 1, stuck: 0, lastY: 0, spark: 0 });
    }
    let earned = 0;
    for (const r of this.bots) {
      r.spark = Math.max(0, r.spark - dt);
      const bx = Math.floor(r.x / BLOCK), under = fd.get(r.x | 0, (r.y + 8) | 0);
      if (!SOLID[under]) { // falling (also through water and lava)
        r.vy = Math.min(500, r.vy + 900 * dt);
        r.y += r.vy * dt;
        const now = fd.get(r.x | 0, (r.y + 8) | 0);
        if (now === LAVA || r.y > H - 10) r.y = -1e9;                         // melted: a new one starts at the top
        else if (SOLID[now]) { r.y = Math.floor((r.y + 8) / BLOCK) * BLOCK - 8; r.vy = 0; }
        continue;
      }
      r.vy = 0;
      if ((r.cool -= dt) > 0) continue;
      r.cool = 1 / eco.minerRate;
      // pick what to drill: mostly straight down, sometimes sideways to open a tunnel
      const by = Math.floor((r.y + 8) / BLOCK);
      let tx = bx, ty = by;
      const wall = (id, y) => id === BEDROCK || (id === SEAL && !fd.sealLive[y]) || (id === GATE && !fd.gateOpen[gateAtRow(y)]);
      // buried (rubble fell on it): it digs itself out first
      if (SOLID[fd.block(bx, by - 1)] && !wall(fd.block(bx, by - 1), by - 1)) ty = by - 1;
      else if (this.rand() < 0.22 || wall(fd.block(bx, by), by)) { // robots that reach a sealed floor dig sideways along it
        if (wall(fd.block(bx + r.dir, by - 1), by - 1) || this.rand() < 0.15) r.dir = -r.dir;
        tx = bx + r.dir; ty = by - 1;
        if (!SOLID[fd.block(tx, ty)]) { r.x = Math.max(24, Math.min(W - 24, (tx + 0.5) * BLOCK)); continue; }
      }
      const id = fd.block(tx, ty);
      const broke = fd.hitBlock(tx, ty, Math.max(1, Math.round(eco.damage * eco.minerPower * eco.mul)));
      if (broke) { earned += eco.blockValue(broke, ty * BLOCK + 8); if (tx !== bx) r.x = (tx + 0.5) * BLOCK; }
      if (wall(id, ty)) r.dir = -r.dir;
      r.spark = 0.12;
      // a robot that hasn't got anywhere for a long time goes back to the surface
      if (Math.abs(r.y - r.lastY) > 32) { r.lastY = r.y; r.stuck = 0; } else if ((r.stuck += 1 / eco.minerRate) > 40) r.y = -1e9;
    }
    for (let i = this.bots.length - 1; i >= 0; i--) if (this.bots[i].y < -1e8 || this.bots.length > eco.miners) this.bots.splice(i, 1);
    if (earned) eco.earn(earned);
  }

  /** Which relic a fossil at depth y holds: one from this layer not yet in the museum, if any. */
  pickRelic(y) {
    const L = relicLayer(y), here = RELICS.filter((r) => r.layer === L);
    const fresh = here.filter((r) => !this.hasRelic(r.id));
    const pool = fresh.length ? fresh : here;
    return pool[(this.rand() * pool.length) | 0];
  }

  step(dt) {
    if (this.over) return;
    this.time += dt;
    this.freeTimer += dt;
    if (this.activeT > 0) this.activeT = Math.max(0, this.activeT - dt);
    const eco = this.eco, f = this.field;
    eco.mul = this.frenzy > 0 ? 2 : 1;
    if (this.frenzy > 0) this.frenzy = Math.max(0, this.frenzy - dt);
    if (eco.autoRate > 0) {
      this.autoTimer += dt * eco.autoRate;
      while (this.autoTimer >= 1) { this.autoTimer -= 1; this.dropBalls(20 + this.rand() * (W - 40)); }
    }
    const e0 = f.eventCount;
    const b = this.balls;
    b.step(dt, f, eco, this.rand);
    // bombs that split: bomblets fly out of the blast
    const cl = b.clusters;
    for (let i = 0; i < cl.length; i += 2) {
      for (let k = 0; k < eco.cluster; k++) {
        const a = -Math.PI / 2 + (k - (eco.cluster - 1) / 2) * 0.55;
        b.spawn(cl[i], cl[i + 1], Math.cos(a) * 260, Math.sin(a) * 300, eco, BOMBLET);
      }
    }
    cl.length = 0;
    // splitters that burst into a fan of balls
    const sl = b.splits;
    for (let i = 0; i < sl.length; i += 5) {
      const n = eco.splitCount, gen = sl[i + 4];
      // the balls of a burst share one energy budget: a bigger burst spreads wider, it doesn't hit much more
      const share = Math.min(1, (2.4 + 0.25 * (n - 3)) / n);
      for (let k = 0; k < n; k++) {
        const a = -Math.PI / 2 + (k - (n - 1) / 2) * (2.4 / n);
        const kind = gen < eco.splitChain ? SPLIT : BALL;
        if (!b.spawn(sl[i], sl[i + 1] - 3, Math.cos(a) * 320 + sl[i + 2] * 0.2, Math.sin(a) * 320, eco, kind)) break;
        b.energy[b.n - 1] *= share;
        if (kind === SPLIT) b.cool[b.n - 1] = gen + 1;
      }
      this.notices.push({ type: 'split', x: sl[i], y: sl[i + 1] });
    }
    sl.length = 0;
    // recharging weapons, beams and aftershocks
    if (eco.has('laser') && this.laserCharge < 1) this.laserCharge = Math.min(1, this.laserCharge + dt / eco.laserRecharge);
    if (eco.has('quake') && this.quakeCharge < 1) this.quakeCharge = Math.min(1, this.quakeCharge + dt / eco.quakeRecharge);
    if (this.after && (this.after.t -= dt) <= 0) { const r = this.after.rect; this.after = null; this.quake(0.5, r); }
    for (let i = this.lasers.length - 1; i >= 0; i--) {
      const l = this.lasers[i];
      l.t -= dt; l.acc += dt * LASER_RATE;
      while (l.acc >= 1) { l.acc -= 1; this.burn(l); }
      if (l.t <= 0) this.lasers.splice(i, 1);
    }
    this.stepBots(dt);
    this.stepCannons(dt);
    this.stepProps(dt);
    this.stepCritters(dt);
    // falling sand and flowing liquids, 20 times a second
    this.settleAcc += dt;
    if (this.settleAcc >= 0.05) {
      this.settleAcc = 0;
      const m0 = f.moved;
      f.strainStep(this.rand, this.strainMul, 80);
      this.caveIns();
      f.settle();
      this.propHits();
      this.takeImpacts();
      if (f.splashAt.length) { this.notices.push({ type: 'slabSplash', pts: f.splashAt.slice(0, 8) }); f.splashAt.length = 0; }
      if (f.landed.length) { this.notices.push({ type: 'rubble', pts: f.landed.slice(0, 24) }); f.landed.length = 0; }
      if (f.steam.length) { this.notices.push({ type: 'steam', pts: f.steam.slice(0, 30) }); this.stats.steam = (this.stats.steam || 0) + f.steam.length / 2; f.steam.length = 0; }
      this.stats.flowed += f.moved - m0;
    }
    if (f.coreReached && !this.wonAt) this.wonAt = this.time;
    // explosions found this step (chains are handled in later steps). Power 0 = a TNT block.
    const bl = f.blasts;
    if (bl.length) {
      const list = bl.splice(0, bl.length);
      let earned = 0;
      for (let i = 0; i < list.length; i += 4) {
        const power = list[i + 3] || (4 + eco.damage * 4) * eco.mul;
        f.explode(list[i], list[i + 1], list[i + 2], power, (id, y) => { earned += eco.blockValue(id, y); });
        // the blast shakes the rock around it (2.5x as far): a bomb by its power, TNT always the same
        f.shock(list[i], list[i + 1], 2.5 * list[i + 2] / BLOCK, 60 * (list[i + 3] ? Math.min(1.5, power / (4 + 4 * eco.damage)) : 1));
      }
      eco.earn(earned);
    }
    // hits on boss gates drain their shared health; at zero the whole gate shatters
    const gh = f.gateHits;
    for (let i = 0; i < gh.length; i += 2) {
      const gi = gh[i], g = this.gates[gi];
      if (!g || g.hp <= 0) continue;
      g.hp -= gh[i + 1];
      const w = Math.min(250, Math.ceil(28 * (1 - Math.max(0, g.hp) / g.max)) * 9);
      if (w !== g.wear) { g.wear = w; f.gateWear(GATES[gi].row, w); }
      if (g.hp <= 0) {
        g.hp = 0;
        f.shatterGate(GATES[gi].row);
        const y = GATES[gi].row * BLOCK, v = Math.round(80 * eco.blockValue(GATE_MAT[gi], y) * depthValue(y));
        this.payBonus(v); this.stats.gates++;
        this.notices.push({ type: 'gate', x: W / 2, y, amount: v, gate: gi });
      }
    }
    gh.length = 0;
    // hits on armed seals drain their pool the same way; at zero the seal shatters and the next floor opens
    const sh = f.sealHits;
    for (let i = 0; i < sh.length; i += 2) {
      const k = this.floor, s = this.seals[k];
      if (!s || s.hp <= 0 || k >= FLOORS.length || FLOORS[k].row !== sh[i]) continue;
      s.hp -= sh[i + 1];
      this.sealCracks(k);
      if (s.hp <= 0) { s.hp = 0; this.openFloor(this.floor++); this.checkFloor(); }
    }
    sh.length = 0;
    // special blocks broken this step, and the combo
    const broken = f.eventCount - e0;
    for (let e = e0; e < f.eventCount; e++) {
      const id = f.events[e * 3 + 2], x = f.events[e * 3], y = f.events[e * 3 + 1];
      if (isOre(id)) { this.stats.ore++; this.stats.oreKinds[id] = (this.stats.oreKinds[id] || 0) + 1; }
      if (id === CHEST) { const v = eco.chestValue(y); this.payBonus(v); this.stats.chests++; this.notices.push({ type: 'chest', x, y, amount: v }); }
      else if (id === NODE) {
        const k = this.nodes.findIndex((list) => list.some((nd) => nd.bx === Math.floor(x / BLOCK) && nd.by === Math.floor(y / BLOCK)));
        const v = Math.round(6 * eco.blockValue(STONE, y) * depthValue(y));
        this.payBonus(v);
        this.stats.nodes = (this.stats.nodes || 0) + 1;
        // the band shudders: every structure in it strains a little more (never past SHOCK_CAP)
        if (k >= 0) { const [top, bot] = this.bandRows(k); f.shockRows(top, bot, NODE_SHOCK); }
        this.notices.push({ type: 'node', x, y, amount: v, floor: k, broken: k >= 0 ? this.nodesBroken(k) : 0, need: NODES_NEEDED });
      }
      else if (id === CRYSTAL) { this.frenzy += eco.frenzyTime; this.stats.crystals++; this.notices.push({ type: 'crystal', x, y, amount: eco.frenzyTime }); }
      else if (id === FOSSIL) {
        const r = this.pickRelic(y), v = Math.round(30 * depthValue(y) ** 2 * eco.mods.value);
        this.payBonus(v); this.stats.relics++;
        this.notices.push({ type: 'relic', x, y, amount: v, relic: r.id });
      }
    }
    if (broken > 0) {
      this.combo += broken; this.comboTimer = 1.5;
      this.stats.bestCombo = Math.max(this.stats.bestCombo, this.combo);
      this.stats.runCombo = Math.max(this.stats.runCombo || 0, this.combo);
    }
    else if (this.comboTimer > 0 && (this.comboTimer -= dt) <= 0) { this.combo = 0; this.comboStep = 0; }
    if (this.comboStep < COMBO_STEPS.length && this.combo >= COMBO_STEPS[this.comboStep]) {
      const n = COMBO_STEPS[this.comboStep++];
      const bonus = n * 0.02 * (eco.value[2] + eco.value[4] + eco.value[5]) * (1 + f.deepest / 1000);
      this.payBonus(bonus);
      const last = (f.eventCount - 1) * 3;
      this.notices.push({ type: 'combo', x: f.events[last] || W / 2, y: f.events[last + 1] || 200, amount: n, bonus });
    }
    // the time each real layer was first reached
    const layer = layerAt(f.deepest).name;
    if (!(layer in this.stats.layers)) this.stats.layers[layer] = this.time;
    // income, smoothed over about half a minute
    const d = eco.earned - this.bonus - this.lastEarned; this.lastEarned = eco.earned - this.bonus;
    this.income += (d / dt - this.income) * Math.min(1, dt / 30);
    this.income5 += (d / dt - this.income5) * Math.min(1, dt / 300);
    if ((this.goalT = (this.goalT || 0) + dt) > 0.5) { this.goalT = 0; this.checkGoals(); }
    if ((this.floorT += dt) > 0.5) { this.floorT = 0; this.checkFloor(); }
    this.stepTremor(dt);
    if (this.notices.length > 60) this.notices.splice(0, this.notices.length - 60);
  }

  /** Structures that failed (f.drops) and rock that began to creak (f.creaks) become notices. A controlled drop
   *  (brought down by a hit while it groaned) pays a Demolition bonus on the rock that fell and counts toward the
   *  combo; a wild one pays nothing. */
  caveIns() {
    const f = this.field, eco = this.eco, st = (this.stats.caveIns ||= { wild: 0, controlled: 0, fin: 0, ceiling: 0 });
    for (const d of f.drops) {
      st[d.wild ? 'wild' : 'controlled']++; st[d.fin ? 'fin' : 'ceiling']++;
      if (d.tremor) st.tremor = (st.tremor || 0) + 1;
      let amount = 0;
      if (!d.wild) {
        let sum = 0;
        for (let i = 0; i < d.cells.length; i += 2) sum += eco.blockValue(d.cells[i], d.cells[i + 1] * BLOCK + BLOCK / 2);
        amount = Math.round((0.3 + 0.1 * Math.min(5, eco.level.demolition || 0)) * sum);
        if (amount > 0) { this.payBonus(amount); this.stats.demolition = (this.stats.demolition || 0) + amount; }
        this.combo += d.n; this.comboTimer = 1.5;
        this.stats.bestCombo = Math.max(this.stats.bestCombo, this.combo);
        this.stats.runCombo = Math.max(this.stats.runCombo || 0, this.combo);
      }
      this.notices.push({ type: 'cavein', x: d.x, y: d.y, n: d.n, wild: d.wild, kind: d.fin ? 'fin' : 'ceiling', amount, id: d.id, tremor: !!d.tremor });
    }
    f.drops.length = 0;
    const c = f.creaks;
    for (let i = 0, n = 0; i < c.length && n < 6; i += 5, n++) this.notices.push({ type: 'creak', x: c[i], y: c[i + 1], level: c[i + 2], seen: !!c[i + 3], fin: !!c[i + 4] });
    c.length = 0;
  }

  /** Everything needed to restore this run. Untouched chunks are rebuilt from the seed. */
  snapshot() {
    const f = this.field, chunks = [];
    for (let ci = 0; ci < CX * CY; ci++) {
      if (f.touched[ci] && f.ready[ci]) chunks.push({ ci, mat: f.mat[ci], hp: f.hp[ci], wear: f.wear[ci] });
    }
    return {
      version: 3, seed: this.seed, time: this.time, wonAt: this.wonAt, eco: this.eco.toJSON(), mined: f.mined, deepest: f.deepest, weapon: this.weapon,
      floor: this.floor, cannons: this.cannons.map((c) => ({ x: c.x, y: c.y, w: c.w, ...(c.buried ? { b: 1 } : {}) })), tremor: { band: this.tremor.band, t: this.tremor.t, warn: this.tremor.warn }, gates: this.gates.map((g) => g.hp), seals: this.sealsSave(), stats: this.stats, goals: this.goals, income: this.income, income5: this.income5, bonus: this.bonus, active: [...f.active], loose: [...f.loose], caveSeq: f.caveSeq,
      strain: this.strainSave(), watch: [...f.watch], props: this.props.map((p) => [p.bx, p.top, p.bot]), propWait: this.propWait.map((w) => Math.ceil(w * 10) / 10), chunks, seen: this.seenRuns(),
    };
  }

  /** Strained blocks for the save: [block index, strain] pairs. */
  strainSave() {
    const st = this.field.strain, out = [];
    for (let k = 0; k < st.length; k++) if (st[k] > 0) out.push([k, Math.round(st[k] * 10) / 10]);
    return out;
  }

  /** Armed seals for the save: { floor index: health left }. */
  sealsSave() {
    const out = {};
    this.seals.forEach((s, k) => { if (s && s.hp > 0 && k >= this.floor) out[k] = s.hp; });
    return out;
  }

  restore(save) {
    this.time = save.time || 0;
    this.wonAt = save.wonAt || 0;
    if (this.wonAt) this.field.coreReached = { x: 0, y: 0 };
    this.eco.load(save.eco);
    this.bonus = save.bonus || 0;
    this.lastEarned = this.eco.earned - this.bonus;
    if (save.weapon && this.eco.has(save.weapon)) this.weapon = save.weapon;
    this.field.mined = save.mined || 0;
    this.field.deepest = save.deepest || 0;
    if (Array.isArray(save.gates)) save.gates.forEach((hp, i) => { if (this.gates[i] && typeof hp === 'number') this.gates[i].hp = Math.min(hp, this.gates[i].max); });
    this.gates.forEach((g) => { g.wear = -1; }); // cracks are redrawn on the next hit
    if (save.stats) this.stats = { ...this.stats, ...save.stats };
    // a save from before strain counted only its (wild) cave-ins
    const ci = this.stats.caveIns;
    if (!ci || typeof ci !== 'object') { const n = Number.isFinite(ci) ? ci : 0; this.stats.caveIns = { wild: n, controlled: 0, fin: 0, ceiling: n }; }
    if (Array.isArray(save.goals) && save.goals.length) this.goals = save.goals.slice(0, 3);
    this.income = save.income || 0;
    this.income5 = save.income5 ?? this.income;
    // floors opened before (an old save without floors opens every floor above its deepest point)
    const upTo = typeof save.floor === 'number' ? save.floor : FLOORS.filter((fl) => fl.row * BLOCK < (save.deepest || 0)).length;
    for (let k = 0; k < Math.min(upTo, FLOORS.length); k++) {
      const fl = FLOORS[k];
      if (fl.gate >= 0) this.field.gateOpen[fl.gate] = true;
      else { this.gen.openSeals.add(fl.row); this.field.openSeal(fl.row, true); } // chunks generated before the restore
    }
    this.floor = Math.min(upTo, FLOORS.length);
    this.eco.floor = this.floor;
    if (Array.isArray(save.cannons)) this.cannons = save.cannons.slice(0, 4).map((c) => ({ x: +c.x || 0, y: +c.y || 0, w: CANNON_WEAPONS.includes(c.w) ? c.w : 'ball', t: 1, buried: !!c.b }));
    // the tremor clock of the band in its climax (older saves have none: it starts over)
    const tr = save.tremor;
    if (tr && Number.isInteger(tr.band) && Number.isFinite(tr.t) && Number.isFinite(tr.warn)) this.tremor = { band: tr.band, t: Math.min(60, tr.t), warn: Math.max(0, Math.min(TREMOR_WARN, tr.warn)) };
    for (const c of save.chunks || []) {
      this.field.setChunk(c.ci, c.mat, c.hp, c.wear);
      this.field.touched[c.ci] = 1;
    }
    for (const k of save.active || []) this.field.active.add(k);
    // slab blocks that were falling: [block index, looseFlags] pairs (only where their rock was saved; older saves have none)
    if (Number.isInteger(save.caveSeq)) this.field.caveSeq = save.caveSeq & 255;
    if (Array.isArray(save.loose)) for (const e of save.loose) {
      if (!Array.isArray(e)) continue;
      const k = e[0], v = e[1];
      if (!Number.isInteger(k) || k < 0 || k >= BW * BH || !Number.isInteger(v) || v < 0) continue;
      const x = k % BW, y = (k / BW) | 0;
      if (!this.field.touched[(y >> 4) * CX + (x >> 4)]) continue;
      this.field.loose.set(k, v & 0xffff); this.field.active.add(k);
    }
    // strained rock and the structures being watched (older saves have none: every structure starts at 0)
    const okK = (k) => Number.isInteger(k) && k >= 0 && k < BW * BH;
    if (Array.isArray(save.strain)) for (const e of save.strain) {
      if (!Array.isArray(e) || !okK(e[0]) || !Number.isFinite(e[1]) || e[1] <= 0) continue;
      this.field.strain[e[0]] = Math.min(255, e[1]);
      if (this.field.watch.size < 4000) this.field.watch.add(e[0]); // measured again (and shown) on the next steps
    }
    if (Array.isArray(save.watch)) for (const k of save.watch) if (okK(k) && this.field.watch.size < 4000) this.field.watch.add(k);
    // pit props (older saves have none): [column, top row, bottom row], each checked for sense
    this.props = [];
    if (Array.isArray(save.props)) for (const e of save.props) {
      if (!Array.isArray(e) || this.props.length >= this.eco.props) continue;
      const [bx, top, bot] = e;
      if (![bx, top, bot].every(Number.isInteger) || bx < 1 || bx > BW - 2 || top < 1 || bot > BH - 2 || bot < top || bot - top >= this.eco.propHeight) continue;
      if (this.props.some((p) => p.bx === bx && p.top <= bot && top <= p.bot)) continue;
      const p = { bx, top, bot };
      this.props.push(p); this.markProp(p, true);
    }
    // slots of props the mountain broke that were still waiting
    this.propWait = [];
    if (Array.isArray(save.propWait)) for (const w of save.propWait) {
      if (Number.isFinite(w) && w > 0 && this.props.length + this.propWait.length < this.eco.props) this.propWait.push(Math.min(PROP_WAIT, w));
    }
    // an armed seal comes back with the health it had (a save from before seals could be broken arms on the next
    // floor check if its floor is ready, at full health)
    const sk = this.floor, sealHp = save.seals && save.seals[sk];
    if (sk < FLOORS.length && FLOORS[sk].gate < 0 && typeof sealHp === 'number' && sealHp > 0) this.armSeal(sk, sealHp, true);
    // fog of war: as saved, or (an older save) lifted around every block that was dug out
    const f = this.field;
    f.seen.fill(0); f.seenCount = 0; f.seenWait.length = 0;
    if (Array.isArray(save.seen)) {
      let i = 0, on = 0;
      for (const n of save.seen) { if (on) f.seen.fill(1, i, Math.min(f.seen.length, i + n)); i += n; on ^= 1; }
      for (let k = 0; k < f.seen.length; k++) f.seenCount += f.seen[k];
      // caves seen in chunks that are rebuilt later still need their open blocks found
      for (let k = 0; k < f.seen.length; k++) {
        const x = k % BW, y = (k / BW) | 0;
        if (f.seen[k] && !f.ready[(y >> 4) * CX + (x >> 4)]) f.seenWait.push(k);
      }
      f.seenWait = f.seenWait.filter((k) => { const x = k % BW, y = (k / BW) | 0; return y >= this.surfRow[x]; });
    } else {
      this.revealSurface();
      for (const ch of save.chunks || []) {
        const cx = ch.ci % CX, cy = (ch.ci / CX) | 0;
        for (let by = cy * 16; by < cy * 16 + 16 && by < BH; by++) for (let bx = cx * 16; bx < cx * 16 + 16 && bx < BW; bx++) {
          const id = f.block(bx, by);
          if (id !== AIR && !isFluid(id)) continue;
          const was = this.gen.blockAt(bx * BLOCK + BLOCK / 2, by * BLOCK + BLOCK / 2, this.gen.column(bx * BLOCK).slice());
          if (was !== AIR && !isFluid(was)) f.reveal(bx, by);
        }
      }
    }
    for (let ci = 0; ci < CX * CY; ci++) if (f.ready[ci]) f.markDirty(ci);
  }

  get freeIn() { return Math.max(0, FREE_DROP_EVERY - this.freeTimer); }
}
