// Coins, weapons and upgrades. All tuning numbers live in UPGRADES and recompute().
import { VALUE, isOre, depthValue } from './materials.js';

// group: which weapon (or "extras") an upgrade belongs to; needs: an upgrade that must be bought first
export const GROUPS = [
  { id: 'ball',  name: 'Balls',  desc: 'Bouncy diggers. Cheap, and the more the better.' },
  { id: 'bomb',  name: 'Bombs',  desc: 'Explode on the first thing they touch.' },
  { id: 'drill', name: 'Drills', desc: 'Fall straight down and grind through block after block.' },
  { id: 'laser', name: 'Laser',  desc: 'A beam from the sky that burns down one column. Recharges by itself.' },
  { id: 'extra', name: 'Extras', desc: 'Better rewards and finds.' },
];

export const UPGRADES = [
  { id: 'capacity', group: 'ball', name: 'Ball capacity', desc: (l) => `${10 + 2 * l} balls in flight`,             base: 60,   growth: 1.6,  max: 80 },
  { id: 'damage',   group: 'ball', name: 'Damage',        desc: (l) => `Hits for ${1 + l} (every weapon)`,           base: 90,   growth: 1.62, max: 60 },
  { id: 'energy',   group: 'ball', name: 'Ball energy',   desc: (l) => `${Math.round(100 * 1.2 ** l)}% hits per ball`, base: 50,  growth: 1.6,  max: 40 },
  { id: 'multi',    group: 'ball', name: 'Multi-drop',    desc: (l) => `${1 + l} ball${l ? 's' : ''} per drop`,      base: 300,  growth: 2.1,  max: 9 },
  { id: 'size',     group: 'ball', name: 'Ball size',     desc: (l) => `Radius ${(3.5 + 0.5 * l).toFixed(1)} px`,    base: 500,  growth: 2.3,  max: 11 },
  { id: 'bounce',   group: 'ball', name: 'Bounce',        desc: (l) => `${45 + 5 * l}% rebound`,                     base: 200,  growth: 1.9,  max: 10 },
  { id: 'crit',     group: 'ball', name: 'Critical hits', desc: (l) => l ? `${3 * l}% chance of a ×3 hit` : 'No critical hits', base: 400, growth: 1.75, max: 15 },
  { id: 'auto',     group: 'ball', name: 'Auto-dropper',  desc: (l) => l ? `${(0.5 * l).toFixed(1)} drops/s` : 'Off', base: 800,  growth: 1.8,  max: 20 },

  { id: 'bomb',       group: 'bomb', name: 'Unlock bombs', desc: (l) => l ? 'Unlocked: 12 coins a bomb' : 'Explode on contact', base: 350, growth: 1, max: 1 },
  { id: 'bombRadius', group: 'bomb', name: 'Blast radius', desc: (l) => `${44 + 8 * l} px blast`,             base: 500,  growth: 1.8,  max: 10, needs: 'bomb' },
  { id: 'bombPower',  group: 'bomb', name: 'Blast power',  desc: (l) => `${(3 + 1.5 * l).toFixed(1)}× damage`, base: 700,  growth: 1.85, max: 15, needs: 'bomb' },
  { id: 'cluster',    group: 'bomb', name: 'Cluster bombs', desc: (l) => l ? `Splits into ${l} bomblet${l > 1 ? 's' : ''}` : 'No bomblets', base: 2500, growth: 2.3, max: 6, needs: 'bomb' },

  { id: 'drill',       group: 'drill', name: 'Unlock drills', desc: (l) => l ? 'Unlocked: 20 coins a drill' : 'Grind straight down', base: 1500, growth: 1, max: 1 },
  { id: 'drillPower',  group: 'drill', name: 'Drill bit',     desc: (l) => `${2 + l}× damage per turn`,        base: 1800, growth: 1.8,  max: 15, needs: 'drill' },
  { id: 'drillLength', group: 'drill', name: 'Drill fuel',    desc: (l) => `${25 + 20 * l} turns`,             base: 1600, growth: 1.75, max: 15, needs: 'drill' },
  { id: 'drillSpeed',  group: 'drill', name: 'Drill motor',   desc: (l) => `${12 + 4 * l} turns per second`,   base: 3000, growth: 2.0,  max: 8,  needs: 'drill' },

  { id: 'laser',       group: 'laser', name: 'Unlock laser',  desc: (l) => l ? 'Unlocked' : 'Burn down from the sky', base: 6000, growth: 1, max: 1 },
  { id: 'laserPower',  group: 'laser', name: 'Laser power',   desc: (l) => `${(1 + 0.6 * l).toFixed(1)}× damage`, base: 6000, growth: 1.75, max: 20, needs: 'laser' },
  { id: 'laserTime',   group: 'laser', name: 'Beam time',     desc: (l) => `${(2 + 0.6 * l).toFixed(1)} s beam`,  base: 5000, growth: 1.7,  max: 15, needs: 'laser' },
  { id: 'laserCharge', group: 'laser', name: 'Fast recharge', desc: (l) => `Ready every ${(20 * 0.88 ** l).toFixed(1)} s`, base: 8000, growth: 1.8, max: 12, needs: 'laser' },
  { id: 'laserWidth',  group: 'laser', name: 'Wide beam',     desc: (l) => `${1 + l} block${l ? 's' : ''} wide`, base: 15000, growth: 2.6, max: 2, needs: 'laser' },

  { id: 'oreluck',    group: 'extra', name: 'Ore luck',     desc: (l) => `Ore worth ×${(1 + 0.15 * l).toFixed(2)}`,     base: 900,  growth: 1.7,  max: 30 },
  { id: 'prospector', group: 'extra', name: 'Prospector',   desc: (l) => `All blocks worth ×${(1 + 0.1 * l).toFixed(1)}`, base: 1200, growth: 1.75, max: 30 },
  { id: 'treasure',   group: 'extra', name: 'Treasure hunter', desc: (l) => `Chests pay ×${(1 + 0.5 * l).toFixed(1)}`, base: 1000, growth: 1.9,  max: 15 },
  { id: 'frenzy',     group: 'extra', name: 'Crystal frenzy', desc: (l) => `${8 + 2 * l} s of double damage`,       base: 1500, growth: 1.9,  max: 15 },
];

export const WEAPONS = ['ball', 'bomb', 'drill', 'laser'];
export const BOMB_COST = 12, DRILL_COST = 20;

export class Economy {
  constructor() {
    this.coins = 30;
    this.earned = 0;
    this.spent = 0;
    this.balls = 0;
    this.level = Object.fromEntries(UPGRADES.map((u) => [u.id, 0]));
    this.value = new Float32Array(256); // coins per broken block near the surface, by material
    this.mul = 1;                       // damage multiplier right now (2 during a crystal frenzy)
    this.recompute();
  }

  cost(u) { return Math.round(u.base * u.growth ** this.level[u.id]); }
  locked(u) { return !!u.needs && this.level[u.needs] < 1; }
  canBuy(u) { return !this.locked(u) && this.level[u.id] < u.max && this.coins >= this.cost(u); }
  has(weapon) { return weapon === 'ball' || this.level[weapon] > 0; }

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
    this.energy = 24 * 1.2 ** L.energy;
    this.drops = 1 + L.multi;
    this.radius = 3.5 + 0.5 * L.size;
    this.restitution = 0.45 + 0.05 * L.bounce;
    this.crit = 0.03 * L.crit;
    this.autoRate = 0.5 * L.auto;
    // bombs
    this.bombRadius = 44 + 8 * L.bombRadius;
    this.bombPower = 3 + 1.5 * L.bombPower;   // × damage
    this.cluster = L.cluster;
    // drills
    this.drillPower = 2 + L.drillPower;       // × damage
    this.drillFuel = 25 + 20 * L.drillLength;
    this.drillRate = 12 + 4 * L.drillSpeed;
    // laser
    this.laserPower = 1 + 0.6 * L.laserPower; // × damage, 12 burns per second
    this.laserTime = 2 + 0.6 * L.laserTime;
    this.laserRecharge = 20 * 0.88 ** L.laserCharge;
    this.laserWidth = 1 + L.laserWidth;
    // extras
    this.frenzyTime = 8 + 2 * L.frenzy;
    this.chestMul = 1 + 0.5 * L.treasure;
    const ore = 1 + 0.15 * L.oreluck, all = 1 + 0.1 * L.prospector;
    for (let i = 0; i < 256; i++) this.value[i] = VALUE[i] * all * (isOre(i) ? ore : 1);
  }

  /** Coins for breaking a block of material id at depth y. */
  blockValue(id, y) { return this.value[id] * depthValue(y); }
  /** Coins in a treasure chest at depth y: much more deeper down. */
  chestValue(y) { return 40 * depthValue(y) ** 2 * (1 + 0.1 * this.level.prospector) * this.chestMul; }

  earn(v) { this.coins += v; this.earned += v; }

  toJSON() { return { coins: this.coins, earned: this.earned, spent: this.spent, balls: this.balls, level: this.level }; }
  load(d) {
    if (!d) return;
    for (const k of ['coins', 'earned', 'spent', 'balls']) if (typeof d[k] === 'number') this[k] = d[k];
    if (d.level) for (const u of UPGRADES) if (typeof d.level[u.id] === 'number') this.level[u.id] = Math.min(u.max, d.level[u.id]);
    this.recompute();
  }
}
