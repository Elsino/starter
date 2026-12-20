// Coins and upgrades. All tuning numbers live in UPGRADES.
import { VALUE, isOre } from './materials.js';

export const UPGRADES = [
  { id: 'capacity', name: 'Ball capacity', desc: (l) => `${6 + 3 * l} balls in flight`,           base: 30,   growth: 1.6,  max: 60 },
  { id: 'damage',   name: 'Ball damage',   desc: (l) => `Hits for ${1 + l}`,                       base: 60,   growth: 1.9,  max: 25 },
  { id: 'energy',   name: 'Ball energy',   desc: (l) => `${Math.round(100 * 1.25 ** l)}% dig power`, base: 20, growth: 1.65, max: 40 },
  { id: 'multi',    name: 'Multi-drop',    desc: (l) => `${1 + l} ball${l ? 's' : ''} per drop`,   base: 150,  growth: 2.2,  max: 9 },
  { id: 'size',     name: 'Ball size',     desc: (l) => `Radius ${(2.5 + 0.5 * l).toFixed(1)} px`, base: 250,  growth: 2.4,  max: 11 },
  { id: 'bounce',   name: 'Bounce',        desc: (l) => `${45 + 5 * l}% rebound`,                  base: 100,  growth: 1.9,  max: 10 },
  { id: 'auto',     name: 'Auto-dropper',  desc: (l) => l ? `${(0.5 * l).toFixed(1)} drops/s` : 'Off', base: 400, growth: 1.8, max: 20 },
  { id: 'oreluck',  name: 'Ore luck',      desc: (l) => `Ore worth ×${(1 + 0.1 * l).toFixed(1)}`,  base: 500,  growth: 1.7,  max: 30 },
];

export class Economy {
  constructor() {
    this.coins = 20;
    this.earned = 0;
    this.spent = 0;
    this.balls = 0;
    this.level = Object.fromEntries(UPGRADES.map((u) => [u.id, 0]));
    this.value = new Float32Array(256); // coins per broken pixel, by material
    this.recompute();
  }

  cost(u) { return Math.round(u.base * u.growth ** this.level[u.id]); }
  canBuy(u) { return this.level[u.id] < u.max && this.coins >= this.cost(u); }

  buy(id) {
    const u = UPGRADES.find((x) => x.id === id);
    if (!u || !this.canBuy(u)) return false;
    const c = this.cost(u);
    this.coins -= c; this.spent += c;
    this.level[id]++;
    this.recompute();
    return true;
  }

  recompute() {
    const L = this.level;
    this.capacity = 6 + 3 * L.capacity;
    this.damage = 1 + L.damage;
    this.energy = 10 * 1.25 ** L.energy;
    this.drops = 1 + L.multi;
    this.radius = 2.5 + 0.5 * L.size;
    this.restitution = 0.45 + 0.05 * L.bounce;
    this.autoRate = 0.5 * L.auto;
    const ore = 1 + 0.1 * L.oreluck;
    for (let i = 0; i < 256; i++) this.value[i] = VALUE[i] * (isOre(i) ? ore : 1);
  }

  earn(v) { this.coins += v; this.earned += v; }

  toJSON() { return { coins: this.coins, earned: this.earned, spent: this.spent, balls: this.balls, level: this.level }; }
  load(d) {
    if (!d) return;
    for (const k of ['coins', 'earned', 'spent', 'balls']) if (typeof d[k] === 'number') this[k] = d[k];
    if (d.level) for (const u of UPGRADES) if (typeof d.level[u.id] === 'number') this.level[u.id] = Math.min(u.max, d.level[u.id]);
    this.recompute();
  }
}
