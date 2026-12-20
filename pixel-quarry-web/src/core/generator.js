// Seeded terrain: wavy layers, harder pockets, caves and ore veins.
import { W, H, CS, CX } from '../config.js';
import { makeNoise2D } from './noise.js';
import {
  AIR, GRASS, TOPSOIL, CLAY, STONE, DEEP, MAGMA, COPPER, SILVER, GOLD, TNT, CORE, BEDROCK, HP,
} from './materials.js';

const LAYER_MATS = [TOPSOIL, CLAY, STONE, DEEP, MAGMA];

export class Generator {
  constructor(seed) {
    this.seed = seed;
    this.nSurface = makeNoise2D(seed + 1);
    this.nLayer = makeNoise2D(seed + 2);
    this.nCave = makeNoise2D(seed + 3);
    this.nCave2 = makeNoise2D(seed + 4);
    this.nOre = makeNoise2D(seed + 5);
    this.nOreKind = makeNoise2D(seed + 6);
    this.nPocket = makeNoise2D(seed + 7);
    this.nTnt = makeNoise2D(seed + 8);
    this.col = new Float32Array(6); // scratch: surface + 4 boundaries + bedrock floor
  }

  /** Fills this.col with the surface and layer boundaries for column x. */
  column(x) {
    const c = this.col, s = this.nSurface, l = this.nLayer;
    c[0] = 150 + 34 * s(x * 0.003, 0.5) + 9 * s(x * 0.025, 3.1);
    c[1] = 600 + 70 * l(x * 0.002, 11.3) + 14 * l(x * 0.02, 1.7);
    c[2] = 1800 + 90 * l(x * 0.002, 21.9) + 16 * l(x * 0.02, 8.2);
    c[3] = 3200 + 100 * l(x * 0.002, 37.4) + 18 * l(x * 0.02, 4.4);
    c[4] = 4600 + 70 * l(x * 0.002, 52.8) + 14 * l(x * 0.02, 9.9);
    c[5] = H - 110 + 14 * l(x * 0.004, 77.7) + 4 * l(x * 0.05, 3.3); // top of the core
    return c;
  }

  /** Builds one chunk. Pixels outside the field are air (and never collide). */
  generateChunk(ci) {
    const cx = ci % CX, cy = (ci / CX) | 0;
    const mat = new Uint8Array(CS * CS);
    const hp = new Uint8Array(CS * CS);
    const x0 = cx * CS, y0 = cy * CS;
    const cave = this.nCave, cave2 = this.nCave2, ore = this.nOre, oreKind = this.nOreKind, pocket = this.nPocket, tnt = this.nTnt;
    for (let lx = 0; lx < CS; lx++) {
      const x = x0 + lx;
      if (x >= W) break;
      const c = this.column(x);
      const surface = c[0], floor = c[5];
      const wall = x < 3 || x >= W - 3;
      for (let ly = 0; ly < CS; ly++) {
        const y = y0 + ly;
        if (y >= H) break;
        let id;
        if (y < surface) id = AIR;
        else if (wall) id = BEDROCK;
        else if (y >= floor) id = CORE;
        else {
          let layer = 0;
          // (everything below is the rock above the core)
          while (layer < 4 && y >= c[layer + 1]) layer++;
          id = y < surface + 5 ? GRASS : LAYER_MATS[layer];
          const depth01 = y / H;
          // harder pockets of the next layer down
          if (layer < 4 && pocket(x * 0.012, y * 0.012) > 0.68) id = LAYER_MATS[layer + 1];
          // caves: stretched sideways, bigger deeper down, none right under the grass
          if (y > surface + 40) {
            const n = cave(x * 0.0045, y * 0.009) * 0.75 + cave2(x * 0.02, y * 0.02) * 0.25;
            if (n > 0.62 - depth01 * 0.12) id = AIR;
          }
          // ore veins: thin bands where |noise| is near zero
          // (only inside "ore fields", which get more common deeper down)
          if (id !== AIR && y > surface + 20 && pocket(x * 0.0025 + 50, y * 0.0025 + 50) > 0.45 - depth01 * 0.15) {
            const v = ore(x * 0.009, y * 0.009);
            if (v > -0.03 - depth01 * 0.02 && v < 0.03 + depth01 * 0.02) {
              const k = oreKind(x * 0.004, y * 0.004) + depth01 * 1.6 - 0.4;
              id = k < 0.15 ? COPPER : k < 0.75 ? SILVER : GOLD;
            }
          }
        }
        // TNT pockets: small red blobs from the clay down, inside sparse "blast zones"
        if (id !== AIR && id !== BEDROCK && id !== CORE && y > 700 && tnt(x * 0.06, y * 0.06) > 0.86 && tnt(x * 0.004 + 40, y * 0.004) > 0.4) id = TNT;
        const li = (ly << 8) | lx;
        mat[li] = id;
        hp[li] = HP[id];
      }
    }
    return { mat, hp };
  }
}
