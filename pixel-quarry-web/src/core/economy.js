// Coins and upgrades. All tuning numbers live in UPGRADES.
import { VALUE, isOre } from './materials.js';
import { COIN_RATE } from '../config.js';

export const UPGRADES = [
  { id: 'capacity', name: 'Ball capacity', desc: (l) => `${10 + 2 * l} balls in flight`,           base: 75,   growth: 1.65, max: 80 },
  { id: 'damage',   name: 'Ball damage',   desc: (l) => `Hits for ${1 + l}`,                       base: 150,   growth: 1.75, max: 60 },
  { id: 'energy',   name: 'Ball energy',   desc: (l) => `${Math.round(100 * 1.22 ** l)}% dig power`, base: 50, growth: 1.65, max: 40 },
  { id: 'multi',    name: 'Multi-drop',    desc: (l) => `${1 + l} ball${l ? 's' : ''} per drop`,   base: 375,  growth: 2.2,  max: 9 },
  { id: 'size',     name: 'Ball size',     desc: (l) => `Radius ${(3.5 + 0.5 * l).toFixed(1)} px`, base: 625,  growth: 2.4,  max: 11 },
  { id: 'bounce',   name: 'Bounce',        desc: (l) => `${45 + 5 * l}% rebound`,                  base: 250,  growth: 1.9,  max: 10 },
  { id: 'auto',     name: 'Auto-dropper',  desc: (l) => l ? `${(0.5 * l).toFixed(1)} drops/s` : 'Off', base: 1000, growth: 1.8, max: 20 },
  { id: 'oreluck',  name: 'Ore luck',      desc: (l) => `Ore worth ×${(1 + 0.1 * l).toFixed(1)}`,  base: 1250,  growth: 1.7,  max: 30 },
];

export class Economy {
  constructor() {
    this.coins = 30;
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
    this.capacity = 10 + 2 * L.capacity;
    this.damage = 1 + L.damage;
    this.energy = 30 * 1.22 ** L.energy;
    this.drops = 1 + L.multi;
    this.radius = 3.5 + 0.5 * L.size;
    this.restitution = 0.45 + 0.05 * L.bounce;
    this.autoRate = 0.5 * L.auto;
    const ore = 1 + 0.1 * L.oreluck;
    for (let i = 0; i < 256; i++) this.value[i] = VALUE[i] * COIN_RATE * (isOre(i) ? ore : 1);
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
