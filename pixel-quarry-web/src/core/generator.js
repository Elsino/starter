// Seeded terrain made of 16×16 blocks: wavy layers, harder pockets, caves, ore veins and TNT.
import { W, H, CS, CX, BLOCK, BSHIFT, BPC, BW } from '../config.js';
import { makeNoise2D } from './noise.js';
import {
  AIR, GRASS, TOPSOIL, CLAY, STONE, DEEP, MAGMA, COPPER, SILVER, GOLD, DIAMOND, TNT, CHEST, CRYSTAL, CORE, BEDROCK, blockHp,
  SAND, GRAVEL, WATER, LAVA, FOSSIL, GATE, GATES, SEAL, SEAL_ROWS, NODE, FLOORS, NODES_PER_FLOOR,
} from './materials.js';

const LAYER_MATS = [TOPSOIL, CLAY, STONE, DEEP, MAGMA];
export const SPREAD = 30; // sideways steps a liquid block on the surface may wander before it lies still

export class Generator {
  /** ex: an expedition's terrain changes (see EXPEDITIONS in progress.js): cave, tnt, ore, crystal, fossil, lava */
  constructor(seed, ex = {}) {
    this.seed = seed;
    this.ex = { cave: 0, tnt: 1, ore: 1, crystal: 1, fossil: 1, lava: 0, ...ex };
    this.nSurface = makeNoise2D(seed + 1);
    this.nLayer = makeNoise2D(seed + 2);
    this.nCave = makeNoise2D(seed + 3);
    this.nCave2 = makeNoise2D(seed + 4);
    this.nOre = makeNoise2D(seed + 5);
    this.nOreKind = makeNoise2D(seed + 6);
    this.nPocket = makeNoise2D(seed + 7);
    this.nTnt = makeNoise2D(seed + 8);
    this.nSand = makeNoise2D(seed + 9);
    this.nWater = makeNoise2D(seed + 10);
    this.gateY = GATES.map((g) => g.row * BLOCK);
    this.sealY = SEAL_ROWS.map((r) => r * BLOCK);
    this.openSeals = new Set();     // seal rows (block rows) already opened: new chunks there come out as air
    this.col = new Float32Array(6); // scratch: surface + 4 boundaries + bedrock floor
    // stability nodes: for each floor, one block in each third of the field, 2 to 5 rows above the barrier
    this.nodes = FLOORS.map((fl, k) => {
      const list = [], third = (BW - 4) / NODES_PER_FLOOR;
      for (let i = 0; i < NODES_PER_FLOOR; i++) {
        const bx = 2 + Math.floor(third * i + 4 + this.hash((k * 7 + i) * BLOCK, 3 * BLOCK, 11) * (third - 8));
        const by = fl.row - 2 - Math.floor(this.hash((k * 7 + i) * BLOCK, 5 * BLOCK, 12) * 4);
        list.push({ bx, by });
      }
      return list;
    });
    this.nodeKeys = new Set(this.nodes.flat().map((n) => n.by * BW + n.bx));
  }

  /** Fills this.col with the surface and layer boundaries for the block column holding x.
   *  The surface is snapped to whole blocks, so it steps like the blocks do. */
  column(x) {
    x = (Math.max(0, Math.min(W - 1, x)) >> BSHIFT) * BLOCK + BLOCK / 2;
    const c = this.col, s = this.nSurface, l = this.nLayer;
    const raw = 150 + 34 * s(x * 0.003, 0.5) + 9 * s(x * 0.025, 3.1);
    c[0] = Math.ceil((raw - BLOCK / 2) / BLOCK) * BLOCK;   // top of the first solid block
    c[1] = 600 + 70 * l(x * 0.002, 11.3) + 14 * l(x * 0.02, 1.7);
    c[2] = 1800 + 90 * l(x * 0.002, 21.9) + 16 * l(x * 0.02, 8.2);
    c[3] = 3200 + 100 * l(x * 0.002, 37.4) + 18 * l(x * 0.02, 4.4);
    c[4] = 4600 + 70 * l(x * 0.002, 52.8) + 14 * l(x * 0.02, 9.9);
    c[5] = H - 110 + 14 * l(x * 0.004, 77.7) + 4 * l(x * 0.05, 3.3); // top of the core
    return c;
  }

  /** The plain rock a block would be without its find, cave or liquid: what the fog of war shows in its place. */
  hostAt(x, y) {
    const c = this.column(x);
    if (y < c[0]) return AIR;
    if (y >= c[5]) return CORE;
    let layer = 0;
    while (layer < 4 && y >= c[layer + 1]) layer++;
    if (y < c[0] + BLOCK) return GRASS;
    if (layer < 4 && this.nPocket(x * 0.012, y * 0.012) > 0.68) return LAYER_MATS[layer + 1];
    return LAYER_MATS[layer];
  }

  /** Material of the block whose center is (x, y); c is this.column(x). */
  blockAt(x, y, c) {
    const surface = c[0], floor = c[5];
    if (y < surface) return AIR;
    if (x < BLOCK || x >= W - BLOCK) return BEDROCK;   // one block of bedrock at each side
    if (y >= floor) return CORE;
    let layer = 0;
    while (layer < 4 && y >= c[layer + 1]) layer++;
    // boss gates: armour right across the field, through rock and caves alike
    for (const gy of this.gateY) if (y >= gy && y < gy + 2 * BLOCK) return GATE;
    for (const sy of this.sealY) if (y >= sy && y < sy + BLOCK) return this.openSeals.has(sy / BLOCK) ? AIR : SEAL; // sealed floors between the bands
    if (this.nodeKeys.has((y >> BSHIFT) * BW + (x >> BSHIFT))) return NODE;
    let id = y < surface + BLOCK ? GRASS : LAYER_MATS[layer];
    const depth01 = y / H;
    // loose sand near the top and gravel lower in the crust: they fall when you dig under them
    if (id !== GRASS && y < 2000) {
      const sn = this.nSand(x * 0.011, y * 0.011);
      if (y < 950 && sn > 0.5) id = SAND;
      else if (y > 450 && sn < -0.55) id = GRAVEL;
    }
    // harder pockets of the next layer down
    if (layer < 4 && this.nPocket(x * 0.012, y * 0.012) > 0.68) id = LAYER_MATS[layer + 1];
    // caves: stretched sideways, bigger deeper down, none right under the grass
    if (y > surface + 40) {
      const n = this.nCave(x * 0.0045, y * 0.009) * 0.75 + this.nCave2(x * 0.02, y * 0.02) * 0.25;
      if (n > 0.62 - depth01 * 0.12 - this.ex.cave) {
        id = AIR;
        // some caves are flooded (in the crust) or full of lava (deep down): open them and it pours out
        const wz = this.nWater(x * 0.0032, y * 0.0032);
        if (y > surface + 90 && y < 1700 && wz > 0.32) id = WATER;
        else if (this.ex.lava ? y > 2300 && y < 4560 && wz < -0.12 : y > 3300 && y < 4560 && wz < -0.3) id = LAVA;
      }
    }
    // ore veins: bands where |noise| is near zero, inside "ore fields" that get more common deeper down
    if (id !== AIR && id !== WATER && id !== LAVA && y > surface + 20 && this.nPocket(x * 0.0025 + 50, y * 0.0025 + 50) > 0.45 - depth01 * 0.15) {
      const v = this.nOre(x * 0.009, y * 0.009), wv = (0.045 + depth01 * 0.03) * this.ex.ore;
      if (v > -wv && v < wv) {
        const k = this.nOreKind(x * 0.004, y * 0.004) + depth01 * 1.6 - 0.4;
        id = k < 0.15 ? COPPER : k < 0.75 ? SILVER : k < 1.35 ? GOLD : DIAMOND;
      }
    }
    // TNT blocks: from the clay down, scattered inside sparse "blast zones"
    const plain = id !== AIR && id !== BEDROCK && id !== CORE && id !== WATER && id !== LAVA;
    if (plain && y > 700 && this.nTnt(x * 0.004 + 40, y * 0.004) > 0.4 && this.hash(x, y, 1) < 0.03 * this.ex.tnt) id = TNT;
    // rare finds, placed by a hash of the block so they are scattered evenly:
    // treasure chests pay out coins, power crystals start a damage frenzy
    if (plain && y > surface + 60) {
      const h = this.hash(x, y, 2);
      const c1 = 0.0025 + 0.0012 * this.ex.crystal, c2 = c1 + 0.0015 * this.ex.fossil;
      if (h < 0.0025) id = CHEST;
      else if (h < c1 && y > 500) id = CRYSTAL;
      else if (h < c2 && y < 4850) id = FOSSIL;   // relics for the museum
    }
    return id;
  }

  /** 0..1 from the block holding (x, y), the seed and a salt (so each kind of find gets its own pattern). */
  hash(x, y, salt) {
    let h = Math.imul(Math.floor(x / BLOCK), 0x27d4eb2d) ^ Math.imul(Math.floor(y / BLOCK), 0x165667b1) ^ Math.imul(this.seed + salt * 0x9e3779b1, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  /** Builds one chunk: a material for each block, copied into its 16×16 pixels. */
  generateChunk(ci) {
    const cx = ci % CX, cy = (ci / CX) | 0;
    const mat = new Uint8Array(CS * CS);
    const hp = new Uint16Array(BPC * BPC);
    const x0 = cx * CS, y0 = cy * CS;
    for (let bx = 0; bx < BPC; bx++) {
      const x = x0 + bx * BLOCK;
      if (x >= W) break;
      const c = this.column(x), xc = x + BLOCK / 2;
      for (let by = 0; by < BPC; by++) {
        const y = y0 + by * BLOCK;
        if (y >= H) break;
        const id = this.blockAt(xc, y + BLOCK / 2, c);
        hp[by * BPC + bx] = id === AIR ? 0 : id === WATER || id === LAVA ? SPREAD : blockHp(id, y + BLOCK / 2);
        if (id === AIR) continue;
        const lx = bx * BLOCK;
        for (let ly = by * BLOCK, end = Math.min(ly + BLOCK, H - y0); ly < end; ly++) mat.fill(id, (ly << 8) | lx, ((ly << 8) | lx) + BLOCK);
      }
    }
    return { mat, hp };
  }
}
