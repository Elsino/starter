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
  }

  get freeIn() { return Math.max(0, FREE_DROP_EVERY - this.freeTimer); }
}
