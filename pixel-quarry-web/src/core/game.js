// The whole game state and rules. No three.js and no DOM, so it also runs in Node.
import { W, CX, CY, SPAWN_Y, DROP_COST, FREE_DROP_EVERY } from '../config.js';
import { mulberry32 } from './rng.js';
import { Field } from './field.js';
import { Generator } from './generator.js';
import { Balls } from './balls.js';
import { Economy } from './economy.js';

export class Game {
  constructor(seed = 20261220) {
    this.seed = seed;
    this.rand = mulberry32(seed ^ 0x9e3779b9);
    this.field = new Field();
    this.gen = new Generator(seed);
    this.balls = new Balls();
    this.eco = new Economy();
    this.time = 0;
    this.freeTimer = FREE_DROP_EVERY;
    this.autoTimer = 0;
    this.wonAt = 0; // game time when the core was reached
  }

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
      if (now() - t0 > budgetMs) {
        for (let ci = 0; ci < CX * CY; ci++) if (!this.field.ready[ci]) left++;
        return left;
      }
    }
  }

  generateAll() { while (this.generate(1e9) > 0); }

  /** Drops the current number of balls around x. Returns how many were dropped. */
  drop(x) {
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
      const bx = Math.min(W - 8, Math.max(8, x + (k - (n - 1) / 2) * spread + (this.rand() - 0.5) * 3));
      if (!this.balls.spawn(bx, SPAWN_Y, (this.rand() - 0.5) * 80, 30 + this.rand() * 40, eco)) break;
      dropped++;
    }
    if (!free) { eco.coins -= dropped * DROP_COST; eco.spent += dropped * DROP_COST; }
    eco.balls += dropped;
    return dropped;
  }

  step(dt) {
    this.time += dt;
    this.freeTimer += dt;
    if (this.eco.autoRate > 0) {
      this.autoTimer += dt * this.eco.autoRate;
      while (this.autoTimer >= 1) { this.autoTimer -= 1; this.drop(20 + this.rand() * (W - 40)); }
    }
    this.balls.step(dt, this.field, this.eco, this.rand);
    if (this.field.coreReached && !this.wonAt) this.wonAt = this.time;
    // TNT: explosions found this step (chains are handled in later steps)
    const b = this.field.blasts;
    if (b.length) {
      const list = b.splice(0, b.length), value = this.eco.value;
      let earned = 0;
      for (let i = 0; i < list.length; i += 3) {
        this.field.explode(list[i], list[i + 1], list[i + 2], this.eco.damage, (id) => { earned += value[id]; });
      }
      this.eco.earn(earned);
    }
  }

  /** Everything needed to restore this run. Untouched chunks are rebuilt from the seed. */
  snapshot() {
    const f = this.field, chunks = [];
    for (let ci = 0; ci < CX * CY; ci++) {
      if (f.touched[ci] && f.ready[ci]) chunks.push({ ci, mat: f.mat[ci], hp: f.hp[ci], wear: f.wear[ci] });
    }
    return { version: 1, seed: this.seed, time: this.time, wonAt: this.wonAt, eco: this.eco.toJSON(), mined: f.mined, deepest: f.deepest, chunks };
  }

  restore(save) {
    this.time = save.time || 0;
    this.wonAt = save.wonAt || 0;
    if (this.wonAt) this.field.coreReached = { x: 0, y: 0 };
    this.eco.load(save.eco);
    this.field.mined = save.mined || 0;
    this.field.deepest = save.deepest || 0;
    for (const c of save.chunks || []) {
      this.field.setChunk(c.ci, c.mat, c.hp, c.wear);
      this.field.touched[c.ci] = 1;
    }
  }

  get freeIn() { return Math.max(0, FREE_DROP_EVERY - this.freeTimer); }
}
