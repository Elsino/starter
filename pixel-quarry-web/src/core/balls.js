// Everything that flies: balls, bombs, drills and bomblets, in flat typed arrays (no object per ball).
import { GRAVITY, MAX_SPEED, MIN_KICK, MAX_BALLS, MAX_AGE, PLOW_DRAG, BSHIFT, BLOCK } from '../config.js';
import { HARDNESS, SOLID, WATER, LAVA, isOre } from './materials.js';

/** Damage multiplier for a hit at speed sp (px/s): about ×1 at 300 px/s, up to ×2.5 near top speed. */
export const speedFactor = (sp) => Math.min(2.5, 0.6 + sp / 700);

export const BALL = 0, BOMB = 1, DRILL = 2, BOMBLET = 3, MAGNET = 4, SPLIT = 5;

// scratch: the blocks one ball touches in one sub-step, and how many of their pixels
const tbx = new Int32Array(64), tby = new Int32Array(64);

export class Balls {
  constructor() {
    const n = MAX_BALLS;
    this.n = 0;
    this.px = new Float32Array(n); this.py = new Float32Array(n);
    this.vx = new Float32Array(n); this.vy = new Float32Array(n);
    this.r = new Float32Array(n); this.energy = new Float32Array(n);
    this.dmg = new Float32Array(n); this.age = new Float32Array(n);
    this.rest = new Float32Array(n);
    this.kind = new Uint8Array(n);
    this.uid = new Uint32Array(n); this.nextUid = 1; // stable id per ball (slots move on kill): the renderer keeps its lights on it
    this.cool = new Float32Array(n);  // drills: time until the next turn of the bit; magnets: next ore scan; splitters: generation
    this.tx = new Float32Array(n); this.ty = new Float32Array(n); // magnets: the ore they pull toward (tx < 0: none)
    this.wet = new Uint8Array(n);     // liquid the ball is in (0, WATER or LAVA)
    this.splashes = [];               // x, y, liquid: a ball just dived into water or lava
    this.splits = [];                 // splitters that burst: x, y, vx, vy, generation, …
    // impacts this frame (x, y, strength), read by effects; cleared by the renderer
    this.hitMax = 600; this.hitN = 0; this.hits = new Float32Array(this.hitMax * 3);
    // critical hits and drill sparks this frame (x, y), read by effects
    this.critMax = 200; this.critN = 0; this.crits = new Float32Array(this.critMax * 2);
    this.sparkMax = 200; this.sparkN = 0; this.sparks = new Float32Array(this.sparkMax * 2);
    this.clusters = []; // bombs that went off and split: x, y, …
  }

  spawn(x, y, vx, vy, eco, kind = BALL) {
    if (this.n >= MAX_BALLS) return false;
    const i = this.n++;
    this.px[i] = x; this.py[i] = y; this.vx[i] = vx; this.vy[i] = vy;
    this.kind[i] = kind; this.uid[i] = this.nextUid++; this.age[i] = 0; this.cool[i] = 0; this.tx[i] = -1; this.wet[i] = 0;
    this.rest[i] = eco.restitution;
    if (kind === BALL) { this.r[i] = eco.radius; this.energy[i] = eco.energy; this.dmg[i] = eco.damage * eco.ballDmgMul; }
    else if (kind === MAGNET) { this.r[i] = 5; this.energy[i] = eco.energy * 1.5; this.dmg[i] = eco.damage * 1.5; }
    else if (kind === SPLIT) { this.r[i] = 5; this.energy[i] = eco.energy; this.dmg[i] = eco.damage * eco.ballDmgMul; }
    else if (kind === BOMB) { this.r[i] = 5.5; this.energy[i] = 1; this.dmg[i] = eco.damage * eco.bombPower; }
    else if (kind === BOMBLET) { this.r[i] = 3.5; this.energy[i] = 1; this.dmg[i] = eco.damage * eco.bombPower * 0.6; }
    else { this.r[i] = 6; this.energy[i] = eco.drillFuel; this.dmg[i] = eco.damage * eco.drillPower; }
    return true;
  }

  kill(i) {
    const j = --this.n; // swap the last ball into this slot
    this.px[i] = this.px[j]; this.py[i] = this.py[j]; this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j];
    this.r[i] = this.r[j]; this.energy[i] = this.energy[j]; this.dmg[i] = this.dmg[j];
    this.age[i] = this.age[j]; this.rest[i] = this.rest[j]; this.kind[i] = this.kind[j]; this.cool[i] = this.cool[j]; this.uid[i] = this.uid[j];
    this.tx[i] = this.tx[j]; this.ty[i] = this.ty[j]; this.wet[i] = this.wet[j];
  }

  /** Magnets look for the nearest ore block within range. */
  seekOre(i, field, range) {
    const bx0 = Math.floor(this.px[i] / BLOCK), by0 = Math.floor(this.py[i] / BLOCK), rb = Math.ceil(range / BLOCK);
    let best = range * range, tx = -1, ty = -1;
    for (let by = by0 - rb; by <= by0 + rb; by++) for (let bx = bx0 - rb; bx <= bx0 + rb; bx++) {
      if (!isOre(field.block(bx, by))) continue;
      const dx = (bx + 0.5) * BLOCK - this.px[i], dy = (by + 0.5) * BLOCK - this.py[i], d = dx * dx + dy * dy;
      if (d < best) { best = d; tx = (bx + 0.5) * BLOCK; ty = (by + 0.5) * BLOCK; }
    }
    this.tx[i] = tx; this.ty[i] = ty;
    field.sense(this.px[i], this.py[i], range); // a magnet is a prospecting tool: it shows the finds hidden around it
  }

  /** Damage for one hit, with the frenzy multiplier, the impact speed and a chance of a critical hit. */
  hitPower(i, x, y, eco, rand, speed = 1) {
    let d = this.dmg[i] * eco.mul * speed;
    if (eco.crit > 0 && rand() < eco.crit) {
      d *= 3;
      if (this.critN < this.critMax) { const c = this.critN++ * 2; this.crits[c] = x; this.crits[c + 1] = y; }
    }
    return Math.max(1, Math.round(d));
  }

  step(dt, field, eco, rand) {
    const g = GRAVITY * dt;
    let earned = 0;
    for (let i = 0; i < this.n; i++) {
      const kind = this.kind[i];
      let px = this.px[i], py = this.py[i], vx = this.vx[i], vy = this.vy[i] + g;
      const R = this.r[i], R2 = R * R;
      let energy = this.energy[i];
      if (kind === DRILL) { vx = 0; this.cool[i] -= dt; }
      if (kind === MAGNET) { // pulled toward the nearest ore
        if ((this.cool[i] -= dt) <= 0) { this.cool[i] = 0.15; this.seekOre(i, field, eco.magnetRange); }
        if (this.tx[i] >= 0) {
          const dx = this.tx[i] - px, dy = this.ty[i] - py, d = Math.hypot(dx, dy) + 1;
          vx += (dx / d) * 1500 * dt; vy += (dy / d) * 1500 * dt - g * 0.6;
        }
      }
      if (this.wet[i]) { // liquids slow everything down a lot (they float up slowly); lava also melts them
        const k = this.wet[i] === LAVA ? 0.89 : 0.94;
        vx *= k; vy = vy * k - g * 0.62;
        if (this.wet[i] === LAVA) energy -= 40 * dt;
      }
      let sp = Math.hypot(vx, vy);
      if (sp > MAX_SPEED) { vx *= MAX_SPEED / sp; vy *= MAX_SPEED / sp; sp = MAX_SPEED; }
      // faster hits hurt more: gravity speeds a falling ball up, so a long drop hits much harder
      const fast = speedFactor(sp);
      // Sub-steps no longer than 3/4 of the radius: the ball can never skip a pixel.
      const steps = Math.max(1, Math.ceil((sp * dt) / Math.max(1, R * 0.75)));
      const sx = (vx * dt) / steps, sy = (vy * dt) / steps;
      for (let s = 0; s < steps; s++) {
        const nx = px + sx, ny = py + sy;
        let ax = 0, ay = 0, solid = 0, held = 0, nb = 0, hard = 0, liquid = 0;
        const x0 = Math.floor(nx - R), x1 = Math.floor(nx + R);
        const y0 = Math.floor(ny - R), y1 = Math.floor(ny + R);
        for (let y = y0; y <= y1; y++) {
          const dy = y + 0.5 - ny;
          for (let x = x0; x <= x1; x++) {
            const dx = x + 0.5 - nx;
            if (dx * dx + dy * dy > R2) continue;
            const id = field.get(x, y);
            if (!SOLID[id]) { if (id) liquid = id; continue; }
            solid++; ax -= dx; ay -= dy;
            const bx = x >> BSHIFT, by = y >> BSHIFT;
            let k = 0;
            while (k < nb && (tbx[k] !== bx || tby[k] !== by)) k++;
            if (k === nb && nb < 64) { tbx[nb] = bx; tby[nb] = by; nb++; hard += HARDNESS[id]; }
          }
        }
        if (liquid !== this.wet[i]) {
          if (liquid && this.splashes.length < 120) this.splashes.push(nx, ny, liquid);
          if (liquid && !this.wet[i]) { vx *= 0.7; vy *= 0.6; sp *= 0.7; } // hitting the surface: most of the speed is gone at once
          this.wet[i] = liquid;
        }
        if (solid === 0) { px = nx; py = ny; continue; }

        // bombs go off on the first touch
        if (kind === BOMB || kind === BOMBLET) {
          const r = kind === BOMB ? eco.bombRadius : eco.bombRadius * 0.6;
          field.blasts.push(nx, ny, r, this.dmg[i] * eco.mul * Math.min(1.6, 0.6 + sp / 1000));
          if (kind === BOMB && eco.cluster > 0) this.clusters.push(nx, ny - 4);
          energy = 0;
          break;
        }

        // drills grind: one turn of the bit at a time, and they never bounce
        if (kind === DRILL) {
          // a falling drill slams in: its first strike is free of the motor and hits harder the faster it fell
          const slam = vy > 150 ? 1 + vy / 450 : 1;
          if (this.cool[i] > 0 && slam === 1) { vy = 0; break; }
          this.cool[i] = 1 / eco.drillRate;
          for (let k = 0; k < nb; k++) {
            const hx = (tbx[k] + 0.5) * BLOCK, hy = (tby[k] + 0.5) * BLOCK;
            const broke = field.hitBlock(tbx[k], tby[k], this.hitPower(i, hx, hy, eco, rand, slam));
            if (broke) earned += eco.blockValue(broke, hy); else held++;
          }
          energy -= 1;
          if (this.sparkN < this.sparkMax) { const c = this.sparkN++ * 2; this.sparks[c] = nx; this.sparks[c + 1] = ny + R; }
          if (held === 0) { px = nx; py = ny; vy = Math.max(vy * 0.9, 120); continue; } // broke through: keeps falling
          vy = 0;
          break;
        }

        // balls: each touched block takes one hit
        energy -= hard;
        for (let k = 0; k < nb; k++) {
          const hx = (tbx[k] + 0.5) * BLOCK, hy = (tby[k] + 0.5) * BLOCK;
          const broke = field.hitBlock(tbx[k], tby[k], this.hitPower(i, hx, hy, eco, rand, fast));
          if (broke) earned += eco.blockValue(broke, hy) * (kind === MAGNET && isOre(broke) ? eco.magnetPay : 1);
          else held++;
        }
        // splitters burst into several balls the first time they hit something they can't break
        if (kind === SPLIT && held > 0) {
          this.splits.push(nx, ny, vx, vy, this.cool[i]);
          energy = 0;
          break;
        }
        // Plowing: every block we touched broke, so push on into the hole, slowed by drag.
        if (held === 0 && energy > 0) {
          px = nx; py = ny; vx *= PLOW_DRAG; vy *= PLOW_DRAG;
          if (this.hitN < this.hitMax && s === 0) {
            const h = this.hitN++ * 3;
            this.hits[h] = nx; this.hits[h + 1] = ny; this.hits[h + 2] = Math.min(1, Math.hypot(vx, vy) / 900);
          }
          continue;
        }
        if (this.hitN < this.hitMax) {
          const h = this.hitN++ * 3;
          this.hits[h] = nx; this.hits[h + 1] = ny; this.hits[h + 2] = Math.min(1, Math.hypot(vx, vy) / 900);
        }
        // Bounce off the average surface direction of the pixels we touched.
        const len = Math.hypot(ax, ay);
        if (len > 1e-6) {
          const nX = ax / len, nY = ay / len, d = vx * nX + vy * nY;
          if (d < 0) { const k = 1 + this.rest[i]; vx -= k * d * nX; vy -= k * d * nY; }
        } else { vx = -vx; vy = -vy; }
        const s2 = Math.hypot(vx, vy);
        if (s2 < MIN_KICK) {
          if (s2 < 1e-3) { vx = (rand() - 0.5) * MIN_KICK; vy = -MIN_KICK; }
          else { vx *= MIN_KICK / s2; vy *= MIN_KICK / s2; }
        }
        break;
      }
      this.px[i] = px; this.py[i] = py; this.vx[i] = vx; this.vy[i] = vy;
      this.energy[i] = energy;
      this.age[i] += dt;
      if (energy <= 0 || this.age[i] > MAX_AGE || py > 5100) { this.kill(i); i--; }
    }
    if (earned) eco.earn(earned);
  }
}
