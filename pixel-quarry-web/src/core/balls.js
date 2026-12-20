// All balls in flat typed arrays (no object per ball) for speed.
import { GRAVITY, MAX_SPEED, MIN_KICK, MAX_BALLS, MAX_AGE, PLOW_DRAG } from '../config.js';
import { HARDNESS } from './materials.js';

export class Balls {
  constructor() {
    const n = MAX_BALLS;
    this.n = 0;
    this.px = new Float32Array(n); this.py = new Float32Array(n);
    this.vx = new Float32Array(n); this.vy = new Float32Array(n);
    this.r = new Float32Array(n); this.energy = new Float32Array(n);
    this.dmg = new Uint8Array(n); this.age = new Float32Array(n);
    this.rest = new Float32Array(n);
    // impacts this frame (x, y, strength), read by effects; cleared by the renderer
    this.hitMax = 600; this.hitN = 0; this.hits = new Float32Array(this.hitMax * 3);
  }

  spawn(x, y, vx, vy, eco) {
    if (this.n >= MAX_BALLS) return false;
    const i = this.n++;
    this.px[i] = x; this.py[i] = y; this.vx[i] = vx; this.vy[i] = vy;
    this.r[i] = eco.radius; this.energy[i] = eco.energy; this.dmg[i] = eco.damage;
    this.rest[i] = eco.restitution; this.age[i] = 0;
    return true;
  }

  kill(i) {
    const j = --this.n; // swap the last ball into this slot
    this.px[i] = this.px[j]; this.py[i] = this.py[j]; this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j];
    this.r[i] = this.r[j]; this.energy[i] = this.energy[j]; this.dmg[i] = this.dmg[j];
    this.age[i] = this.age[j]; this.rest[i] = this.rest[j];
  }

  step(dt, field, eco, rand) {
    const g = GRAVITY * dt, value = eco.value;
    let earned = 0;
    for (let i = 0; i < this.n; i++) {
      let px = this.px[i], py = this.py[i], vx = this.vx[i], vy = this.vy[i] + g;
      const R = this.r[i], R2 = R * R, dmg = this.dmg[i];
      let energy = this.energy[i];
      let sp = Math.hypot(vx, vy);
      if (sp > MAX_SPEED) { vx *= MAX_SPEED / sp; vy *= MAX_SPEED / sp; sp = MAX_SPEED; }
      // Sub-steps no longer than 3/4 of the radius: the ball can never skip a pixel.
      const steps = Math.max(1, Math.ceil((sp * dt) / Math.max(1, R * 0.75)));
      const sx = (vx * dt) / steps, sy = (vy * dt) / steps;
      for (let s = 0; s < steps; s++) {
        const nx = px + sx, ny = py + sy;
        let ax = 0, ay = 0, solid = 0, held = 0;
        const x0 = Math.floor(nx - R), x1 = Math.floor(nx + R);
        const y0 = Math.floor(ny - R), y1 = Math.floor(ny + R);
        for (let y = y0; y <= y1; y++) {
          const dy = y + 0.5 - ny;
          for (let x = x0; x <= x1; x++) {
            const dx = x + 0.5 - nx;
            if (dx * dx + dy * dy > R2) continue;
            const id = field.get(x, y);
            if (id === 0) continue;
            solid++; ax -= dx; ay -= dy;
            energy -= HARDNESS[id];
            const broke = field.damage(x, y, dmg);
            if (broke) earned += value[broke]; else held++;
          }
        }
        if (solid === 0) { px = nx; py = ny; continue; }
        field.bruise(nx, ny, R + 4.5, 30);
        // Plowing: everything we touched broke, so push on into the hole, slowed by drag.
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
      if (energy <= 0 || this.age[i] > MAX_AGE) { this.kill(i); i--; }
    }
    if (earned) eco.earn(earned);
  }
}
