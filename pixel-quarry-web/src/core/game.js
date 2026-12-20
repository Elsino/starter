// The whole game state and rules. No three.js and no DOM, so it also runs in Node.
import { W, H, CX, CY, SPAWN_Y, DROP_COST, FREE_DROP_EVERY, BLOCK, BW } from '../config.js';
import { mulberry32 } from './rng.js';
import { Field } from './field.js';
import { Generator } from './generator.js';
import { Balls, BALL, BOMB, DRILL, BOMBLET } from './balls.js';
import { Economy, BOMB_COST, DRILL_COST } from './economy.js';
import { AIR, BEDROCK, CHEST, CRYSTAL } from './materials.js';

const COMBO_STEPS = [50, 100, 250, 500, 1000, 2500, 5000, 10000];
const LASER_RATE = 12; // burns per second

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
    this.wonAt = 0;        // game time when the core was reached
    this.weapon = 'ball';  // what a tap drops: ball, bomb, drill or laser
    this.laserCharge = 1;  // 0..1, the laser can fire at 1
    this.lasers = [];      // active beams: { x (block column), w (columns), t (seconds left), acc, hy (where it burns) }
    this.frenzy = 0;       // seconds of double damage left
    this.combo = 0; this.comboTimer = 0; this.comboStep = 0;
    this.notices = [];     // things the interface shows once: { type, x, y, amount }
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

  /** Uses the selected weapon at x. Returns how many things were dropped (or 1 for a laser shot). */
  drop(x, weapon = this.weapon) {
    if (!this.eco.has(weapon)) weapon = 'ball';
    if (weapon === 'laser') return this.fireLaser(x);
    if (weapon === 'bomb' || weapon === 'drill') {
      const eco = this.eco, cost = weapon === 'bomb' ? BOMB_COST : DRILL_COST;
      if (this.balls.n >= eco.capacity || eco.coins < cost) return 0;
      const bx = Math.min(W - 20, Math.max(20, x));
      if (!this.balls.spawn(weapon === 'drill' ? Math.floor(bx / BLOCK) * BLOCK + BLOCK / 2 : bx, SPAWN_Y,
        weapon === 'drill' ? 0 : (this.rand() - 0.5) * 40, 120, eco, weapon === 'bomb' ? BOMB : DRILL)) return 0;
      eco.coins -= cost; eco.spent += cost; eco.balls++;
      return 1;
    }
    return this.dropBalls(x);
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

  /** Burns the first block under the sky in each column of a beam. */
  burn(l) {
    const f = this.field, eco = this.eco;
    for (let c = 0; c < l.w; c++) {
      const bx = l.x + c;
      let by = 0, id = AIR;
      for (; by * BLOCK < H; by++) { id = f.block(bx, by); if (id !== AIR) break; }
      l.hy[c] = Math.min(H, by * BLOCK);
      if (id === AIR || id === BEDROCK) continue;
      const y = by * BLOCK + BLOCK / 2;
      const broke = f.hitBlock(bx, by, Math.max(1, Math.round(eco.damage * eco.laserPower * eco.mul)));
      if (broke) eco.earn(eco.blockValue(broke, y));
    }
  }

  step(dt) {
    this.time += dt;
    this.freeTimer += dt;
    const eco = this.eco, f = this.field;
    eco.mul = this.frenzy > 0 ? 2 : 1;
    if (this.frenzy > 0) this.frenzy = Math.max(0, this.frenzy - dt);
    if (eco.autoRate > 0) {
      this.autoTimer += dt * eco.autoRate;
      while (this.autoTimer >= 1) { this.autoTimer -= 1; this.dropBalls(20 + this.rand() * (W - 40)); }
    }
    const e0 = f.eventCount;
    this.balls.step(dt, f, eco, this.rand);
    // bombs that split: bomblets fly out of the blast
    const cl = this.balls.clusters;
    for (let i = 0; i < cl.length; i += 2) {
      for (let k = 0; k < eco.cluster; k++) {
        const a = -Math.PI / 2 + (k - (eco.cluster - 1) / 2) * 0.55;
        this.balls.spawn(cl[i], cl[i + 1], Math.cos(a) * 260, Math.sin(a) * 300, eco, BOMBLET);
      }
    }
    cl.length = 0;
    // laser beams
    if (eco.has('laser') && this.laserCharge < 1) this.laserCharge = Math.min(1, this.laserCharge + dt / eco.laserRecharge);
    for (let i = this.lasers.length - 1; i >= 0; i--) {
      const l = this.lasers[i];
      l.t -= dt; l.acc += dt * LASER_RATE;
      while (l.acc >= 1) { l.acc -= 1; this.burn(l); }
      if (l.t <= 0) this.lasers.splice(i, 1);
    }
    if (f.coreReached && !this.wonAt) this.wonAt = this.time;
    // explosions found this step (chains are handled in later steps). Power 0 = a TNT block.
    const b = f.blasts;
    if (b.length) {
      const list = b.splice(0, b.length);
      let earned = 0;
      for (let i = 0; i < list.length; i += 4) {
        const power = list[i + 3] || (4 + eco.damage * 4) * eco.mul;
        f.explode(list[i], list[i + 1], list[i + 2], power, (id, y) => { earned += eco.blockValue(id, y); });
      }
      eco.earn(earned);
    }
    // special blocks broken this step, and the combo
    const broken = f.eventCount - e0;
    for (let e = e0; e < f.eventCount; e++) {
      const id = f.events[e * 3 + 2], x = f.events[e * 3], y = f.events[e * 3 + 1];
      if (id === CHEST) { const v = eco.chestValue(y); eco.earn(v); this.notices.push({ type: 'chest', x, y, amount: v }); }
      else if (id === CRYSTAL) { this.frenzy += eco.frenzyTime; this.notices.push({ type: 'crystal', x, y, amount: eco.frenzyTime }); }
    }
    if (broken > 0) { this.combo += broken; this.comboTimer = 1.5; }
    else if (this.comboTimer > 0 && (this.comboTimer -= dt) <= 0) { this.combo = 0; this.comboStep = 0; }
    if (this.comboStep < COMBO_STEPS.length && this.combo >= COMBO_STEPS[this.comboStep]) {
      const n = COMBO_STEPS[this.comboStep++];
      const bonus = n * 0.02 * (eco.value[2] + eco.value[4] + eco.value[5]) * (1 + f.deepest / 1000);
      eco.earn(bonus);
      const last = (f.eventCount - 1) * 3;
      this.notices.push({ type: 'combo', x: f.events[last] || W / 2, y: f.events[last + 1] || 200, amount: n, bonus });
    }
    if (this.notices.length > 40) this.notices.splice(0, this.notices.length - 40);
  }

  /** Everything needed to restore this run. Untouched chunks are rebuilt from the seed. */
  snapshot() {
    const f = this.field, chunks = [];
    for (let ci = 0; ci < CX * CY; ci++) {
      if (f.touched[ci] && f.ready[ci]) chunks.push({ ci, mat: f.mat[ci], hp: f.hp[ci], wear: f.wear[ci] });
    }
    return { version: 2, seed: this.seed, time: this.time, wonAt: this.wonAt, eco: this.eco.toJSON(), mined: f.mined, deepest: f.deepest, weapon: this.weapon, chunks };
  }

  restore(save) {
    this.time = save.time || 0;
    this.wonAt = save.wonAt || 0;
    if (this.wonAt) this.field.coreReached = { x: 0, y: 0 };
    this.eco.load(save.eco);
    if (save.weapon && this.eco.has(save.weapon)) this.weapon = save.weapon;
    this.field.mined = save.mined || 0;
    this.field.deepest = save.deepest || 0;
    for (const c of save.chunks || []) {
      this.field.setChunk(c.ci, c.mat, c.hp, c.wear);
      this.field.touched[c.ci] = 1;
    }
  }

  get freeIn() { return Math.max(0, FREE_DROP_EVERY - this.freeTimer); }
}
