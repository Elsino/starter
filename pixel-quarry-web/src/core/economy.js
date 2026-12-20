// Coins, weapons and upgrades. All tuning numbers live in UPGRADES and recompute().
import { VALUE, isOre, depthValue } from './materials.js';
import { DROP_COST } from '../config.js';

// group: which weapon (or "extras") an upgrade belongs to; needs: an upgrade that must be bought first
export const GROUPS = [
  { id: 'ball',   name: 'Balls',      desc: 'Bouncy diggers. Cheap, and the more the better.' },
  { id: 'drill',  name: 'Drills',     desc: 'Fall straight down and grind through block after block. A long fall slams the bit in.' },
  { id: 'split',  name: 'Splitters',  desc: 'Burst into a spray of balls when they hit rock they cannot break.' },
  { id: 'bomb',   name: 'Bombs',      desc: 'Explode on the first thing they touch. Harder the faster they fall.' },
  { id: 'cannon', name: 'Cannons',    desc: 'Place launchers anywhere: they fire your weapons down by themselves.' },
  { id: 'laser',  name: 'Laser',      desc: 'A beam from the sky that burns down one column. Best against hard rock and gate armour. Recharges.' },
  { id: 'magnet', name: 'Magnets',    desc: 'The prospecting tool: pulled toward the nearest ore, and ore they break pays extra.' },
  { id: 'quake',  name: 'Earthquake', desc: 'Shakes a wide patch of rock where you aim and cracks every block in it. Recharges.' },
  { id: 'bots',   name: 'Auto-miners', desc: 'Little robots that dig on their own, even while you are away.' },
  { id: 'shoring', name: 'Shoring',   desc: 'Hold the mountain up: pit props stop a cracking ceiling from falling, rock bolts slow the strain, and demolitions pay more.' },
  { id: 'extra',  name: 'Extras',     desc: 'Better rewards and finds.' },
];

// a specialization: one of two paths for a weapon; buying one closes the other
const sp = (id, group, name, text, base, needs, req, excl) => ({ id, group, name, desc: (l) => (l ? `Chosen: ${text}` : text), base, growth: 1, max: 1, needs, req, excl, spec: true });

export const UPGRADES = [
  { id: 'capacity', group: 'ball', name: 'Ball capacity', desc: (l) => `${10 + 2 * l} balls in flight`,             base: 60,   growth: 1.6,  max: 80 },
  { id: 'damage',   group: 'ball', name: 'Damage',        desc: (l) => `Hits for ${1 + l} (every weapon)`,           base: 90,   growth: 1.62, max: 60 },
  { id: 'energy',   group: 'ball', name: 'Ball energy',   desc: (l) => `${Math.round(100 * 1.2 ** l)}% hits per ball`, base: 50,  growth: 1.6,  max: 40 },
  { id: 'multi',    group: 'ball', name: 'Multi-drop',    desc: (l) => `${1 + l} ball${l ? 's' : ''} per drop`,      base: 300,  growth: 2.1,  max: 9 },
  { id: 'size',     group: 'ball', name: 'Ball size',     desc: (l) => `Radius ${(3.5 + 0.5 * l).toFixed(1)} px`,    base: 500,  growth: 2.3,  max: 11 },
  { id: 'bounce',   group: 'ball', name: 'Bounce',        desc: (l) => `${45 + 5 * l}% rebound`,                     base: 200,  growth: 1.9,  max: 10 },
  { id: 'crit',     group: 'ball', name: 'Critical hits', desc: (l) => l ? `${3 * l}% chance of a ×3 hit` : 'No critical hits', base: 400, growth: 1.75, max: 8 },
  { id: 'auto',     group: 'ball', name: 'Auto-dropper',  desc: (l) => l ? `${(0.5 * l).toFixed(1)} drops/s` : 'Off', base: 800,  growth: 1.8,  max: 20 },
  sp('specHeavy',  'ball', 'Path: heavy balls', '+50% ball damage, a little less bounce', 2500, null, ['damage', 5], 'specBouncy'),
  sp('specBouncy', 'ball', 'Path: super bouncy', '+40% ball energy and +15% bounce', 2500, null, ['damage', 5], 'specHeavy'),

  { id: 'drill',       group: 'drill', name: 'Unlock drills', desc: (l) => l ? 'Unlocked' : 'Grind straight down', base: 400, growth: 1, max: 1 },
  { id: 'drillPower',  group: 'drill', name: 'Drill bit',     desc: (l) => `${5 + 2.5 * l}× damage per turn`,    base: 500,  growth: 1.75, max: 15, needs: 'drill' },
  { id: 'drillLength', group: 'drill', name: 'Drill fuel',    desc: (l) => `${40 + 25 * l} turns`,             base: 450,  growth: 1.7,  max: 15, needs: 'drill' },
  { id: 'drillSpeed',  group: 'drill', name: 'Drill motor',   desc: (l) => `${14 + 4 * l} turns per second`,   base: 900,  growth: 1.9,  max: 8,  needs: 'drill' },
  sp('specTwin', 'drill', 'Path: twin drills', 'Every drill comes with a second one beside it', 5000, 'drill', ['drillPower', 3], 'specDeep'),
  sp('specDeep', 'drill', 'Path: deep-core bit', 'Twice the fuel', 5000, 'drill', ['drillPower', 3], 'specTwin'),

  { id: 'split',      group: 'split', name: 'Unlock splitters', desc: (l) => l ? 'Unlocked' : 'Burst into balls on hard rock', base: 2000, growth: 1, max: 1 },
  { id: 'splitCount', group: 'split', name: 'Burst size',  desc: (l) => `${3 + l} balls per burst`, base: 2500, growth: 1.9, max: 6, needs: 'split' },
  sp('specShrapnel', 'split', 'Path: shrapnel', '2 more balls per burst', 9000, 'split', ['splitCount', 2], 'specChain'),
  sp('specChain',    'split', 'Path: chain split', 'The balls of a burst split once more', 9000, 'split', ['splitCount', 2], 'specShrapnel'),

  { id: 'bomb',       group: 'bomb', name: 'Unlock bombs', desc: (l) => l ? 'Unlocked' : 'Explode on contact', base: 4000, growth: 1, max: 1 },
  { id: 'bombRadius', group: 'bomb', name: 'Blast radius', desc: (l) => `${(2 + 0.2 * l).toFixed(1)} block blast`, base: 3000, growth: 1.85, max: 10, needs: 'bomb' },
  { id: 'bombPower',  group: 'bomb', name: 'Blast power',  desc: (l) => `${(3 + 1.3 * l).toFixed(1)}× damage`, base: 3500, growth: 1.85, max: 15, needs: 'bomb' },
  { id: 'cluster',    group: 'bomb', name: 'Cluster bombs', desc: (l) => l ? `Splits into ${l} bomblet${l > 1 ? 's' : ''}` : 'No bomblets', base: 7000, growth: 2.3, max: 6, needs: 'bomb' },
  sp('specBig',    'bomb', 'Path: big bang', 'Blasts 25% wider', 16000, 'bomb', ['bombRadius', 3], 'specCarpet'),
  sp('specCarpet', 'bomb', 'Path: carpet bombing', '2 extra bomblets from every bomb', 16000, 'bomb', ['bombRadius', 3], 'specBig'),

  { id: 'cannon',     group: 'cannon', name: 'Unlock cannons', desc: (l) => l ? 'Unlocked: place one with the cannon button' : 'Launchers you place that fire by themselves', base: 2500, growth: 1, max: 1 },
  { id: 'cannons',    group: 'cannon', name: 'More cannons',   desc: (l) => `${1 + l} cannon${l ? 's' : ''} at once`, base: 3000, growth: 2.4, max: 3, needs: 'cannon' },
  { id: 'cannonRate', group: 'cannon', name: 'Fast reload',    desc: (l) => `Fires every ${(2.5 * 0.86 ** l).toFixed(1)} s`, base: 2500, growth: 1.8, max: 12, needs: 'cannon' },
  { id: 'cannonKick', group: 'cannon', name: 'Muzzle speed',   desc: (l) => `Shots leave at ${500 + 120 * l} px/s (faster hits harder)`, base: 3500, growth: 1.9, max: 7, needs: 'cannon' },

  { id: 'laser',       group: 'laser', name: 'Unlock laser',  desc: (l) => l ? 'Unlocked' : 'Burns through hard rock and gate armour', base: 6000, growth: 1, max: 1 },
  { id: 'laserPower',  group: 'laser', name: 'Laser power',   desc: (l) => `${(1 + 0.6 * l).toFixed(1)}× damage`, base: 6000, growth: 1.75, max: 20, needs: 'laser' },
  { id: 'laserTime',   group: 'laser', name: 'Beam time',     desc: (l) => `${(2 + 0.6 * l).toFixed(1)} s beam`,  base: 5000, growth: 1.7,  max: 15, needs: 'laser' },
  { id: 'laserCharge', group: 'laser', name: 'Fast recharge', desc: (l) => `Ready every ${(20 * 0.9 ** l).toFixed(1)} s`, base: 8000, growth: 1.8, max: 6, needs: 'laser' },
  { id: 'laserWidth',  group: 'laser', name: 'Wide beam',     desc: (l) => `${1 + l} block${l ? 's' : ''} wide`, base: 15000, growth: 2.6, max: 2, needs: 'laser' },
  sp('specOver', 'laser', 'Path: overcharge', '60% more laser damage', 25000, 'laser', ['laserPower', 3], 'specLong'),
  sp('specLong', 'laser', 'Path: long burn', 'Beams last 60% longer', 25000, 'laser', ['laserPower', 3], 'specOver'),

  { id: 'magnet',      group: 'magnet', name: 'Unlock magnets', desc: (l) => l ? 'Unlocked' : 'Pulled toward ore', base: 20000, growth: 1, max: 1 },
  { id: 'magnetRange', group: 'magnet', name: 'Magnet range',   desc: (l) => `Pulls from ${100 + 25 * l} px away`, base: 18000, growth: 1.8, max: 8, needs: 'magnet' },
  { id: 'magnetPay',   group: 'magnet', name: 'Ore bonus',      desc: (l) => `Ore it breaks pays ×${(2 + 0.5 * l).toFixed(1)}`, base: 25000, growth: 1.9, max: 10, needs: 'magnet' },
  sp('specField', 'magnet', 'Path: strong field', 'Pulls from 60% further away', 60000, 'magnet', ['magnetRange', 2], 'specGold'),
  sp('specGold',  'magnet', 'Path: golden touch', 'Ore bonus ×1.5 on top', 60000, 'magnet', ['magnetRange', 2], 'specField'),

  { id: 'quake',       group: 'quake', name: 'Unlock earthquake', desc: (l) => l ? 'Unlocked' : 'Crack every block in a wide patch', base: 60000, growth: 1, max: 1 },
  { id: 'quakePower',  group: 'quake', name: 'Quake power',  desc: (l) => `${2 + l}× damage to every block it shakes`, base: 50000, growth: 1.85, max: 15, needs: 'quake' },
  { id: 'quakeCharge', group: 'quake', name: 'Quake recharge', desc: (l) => `Ready every ${Math.round(60 * 0.9 ** l)} s`, base: 60000, growth: 1.9, max: 6, needs: 'quake' },
  sp('specAfter',   'quake', 'Path: aftershock', 'A second quake follows at half power', 150000, 'quake', ['quakePower', 2], 'specSeismic'),
  sp('specSeismic', 'quake', 'Path: seismic charge', 'Recharges 25% faster', 150000, 'quake', ['quakePower', 2], 'specAfter'),

  { id: 'miners',     group: 'bots', name: 'Auto-miners',  desc: (l) => l ? `${l} robot${l > 1 ? 's' : ''} digging` : 'No robots yet', base: 4000, growth: 2.0, max: 12 },
  { id: 'minerPower', group: 'bots', name: 'Robot drills', desc: (l) => `${2 + l}× damage per strike`, base: 3000, growth: 1.8, max: 20, needs: 'miners' },
  { id: 'minerSpeed', group: 'bots', name: 'Robot motors', desc: (l) => `${(1.5 + 0.5 * l).toFixed(1)} strikes per second`, base: 4000, growth: 1.9, max: 12, needs: 'miners' },

  // shoring: buyable once floor 1 is open (needsFloor). Props are placed with the Shoring button (key P)
  { id: 'props',      group: 'shoring', name: 'Pit props',  desc: (l) => `${1 + l} prop${l ? 's' : ''}, up to ${6 + Math.floor(l / 2)} blocks tall`, base: 1500, growth: 2.2, max: 6, needsFloor: 1 },
  { id: 'bolts',      group: 'shoring', name: 'Rock bolts', desc: (l) => l ? `Rock strains ${6 * l}% slower` : 'Rock strains at full speed', base: 2500, growth: 1.8, max: 8, needsFloor: 1 },
  { id: 'demolition', group: 'shoring', name: 'Demolition', desc: (l) => `Demolitions pay ${30 + 10 * l}% of the rock that falls`, base: 4000, growth: 1.9, max: 5, needsFloor: 1 },

  { id: 'oreluck',    group: 'extra', name: 'Ore luck',     desc: (l) => `Ore worth ×${(1 + 0.15 * l).toFixed(2)}`,     base: 900,  growth: 1.7,  max: 30 },
  { id: 'prospector', group: 'extra', name: 'Prospector',   desc: (l) => `All blocks worth ×${(1 + 0.1 * l).toFixed(1)}`, base: 1200, growth: 1.75, max: 30 },
  { id: 'treasure',   group: 'extra', name: 'Treasure hunter', desc: (l) => `Chests pay ×${(1 + 0.5 * l).toFixed(1)}`, base: 1000, growth: 1.9,  max: 15 },
  { id: 'frenzy',     group: 'extra', name: 'Crystal frenzy', desc: (l) => `${8 + 2 * l} s of double damage`,       base: 1500, growth: 1.9,  max: 15 },
];
const BY_ID = Object.fromEntries(UPGRADES.map((u) => [u.id, u]));

export const WEAPONS = ['ball', 'drill', 'split', 'bomb', 'laser', 'magnet', 'quake'];
export const WEAPON_NAMES = { ball: 'Balls', bomb: 'Bombs', split: 'Splitters', drill: 'Drills', laser: 'The laser', magnet: 'Magnets', quake: 'The earthquake' };
export const BOMB_COST = 20, DRILL_COST = 20, SPLIT_COST = 6, MAGNET_COST = 15;
const COSTS = { ball: DROP_COST, bomb: BOMB_COST, split: SPLIT_COST, drill: DRILL_COST, magnet: MAGNET_COST };

/** Modifiers from outside the run: perks bought with core shards, achievements, the world and the daily rule. */
export const defaultMods = () => ({ dmg: 1, value: 1, crit: 0, recharge: 1, energy: 1, oreMul: 1, plainMul: 1, bombCost: BOMB_COST, drillCost: DRILL_COST, relicMul: 1 });

export class Economy {
  constructor(mods = defaultMods()) {
    this.coins = 30;
    this.earned = 0;
    this.spent = 0;
    this.balls = 0;
    this.mods = mods;
    this.level = Object.fromEntries(UPGRADES.map((u) => [u.id, 0]));
    this.value = new Float32Array(256); // coins per broken block near the surface, by material
    this.mul = 1;                       // damage multiplier right now (2 during a crystal frenzy)
    this.floor = 0;                     // floors open so far (the game keeps it up to date): shoring needs floor 1
    this.recompute();
  }

  cost(u) { return Math.round(u.base * u.growth ** this.level[u.id]); }
  /** Why an upgrade can't be bought yet ('' if only coins are missing, or nothing). */
  lockReason(u) {
    if (u.needsFloor && this.floor < u.needsFloor) return `Open floor ${u.needsFloor} first`;
    if (u.needs && this.level[u.needs] < 1) return `Unlock ${BY_ID[u.needs].name.replace('Unlock ', '')} first`;
    if (u.excl && this.level[u.excl] > 0) return 'You chose the other path';
    if (u.req && this.level[u.req[0]] < u.req[1]) return `Needs ${BY_ID[u.req[0]].name} level ${u.req[1]}`;
    return '';
  }
  locked(u) { return !!this.lockReason(u); }
  canBuy(u) { return !this.locked(u) && this.level[u.id] < u.max && this.coins >= this.cost(u); }
  has(weapon) { return weapon === 'ball' || this.level[weapon] > 0; }
  /** Coins per use of a weapon (the laser and the quake are free and recharge). */
  costOf(w) { return w === 'bomb' ? this.mods.bombCost : w === 'drill' ? this.mods.drillCost ?? DRILL_COST : COSTS[w] || 0; }

  buy(id) {
    const u = BY_ID[id];
    if (!u || !this.canBuy(u)) return false;
    const c = this.cost(u);
    this.coins -= c; this.spent += c;
    this.level[id]++;
    this.recompute();
    return true;
  }

  recompute() {
    const L = this.level, M = this.mods;
    this.capacity = 10 + 2 * L.capacity;
    this.damage = (1 + L.damage) * M.dmg;
    this.ballDmgMul = L.specHeavy ? 1.5 : 1;
    this.energy = 24 * 1.2 ** L.energy * M.energy * (L.specBouncy ? 1.4 : 1);
    this.drops = 1 + L.multi;
    this.radius = 3.5 + 0.5 * L.size;
    this.restitution = 0.45 + 0.05 * L.bounce + (L.specBouncy ? 0.15 : 0) - (L.specHeavy ? 0.08 : 0);
    this.crit = Math.min(0.3, 0.03 * L.crit + M.crit);  // capped: crits multiply with everything else
    this.autoRate = 0.5 * L.auto;
    // bombs
    this.bombRadius = (32 + 3.2 * L.bombRadius) * (L.specBig ? 1.25 : 1); // 2 blocks, up to 4 (5 with big bang)
    this.bombPower = 3 + 1.3 * L.bombPower;         // × damage (× 0.6–1.6 for the speed it lands at)
    this.cluster = L.cluster + (L.specCarpet ? 2 : 0);
    // splitters
    this.splitCount = 3 + L.splitCount + (L.specShrapnel ? 2 : 0);
    this.splitChain = L.specChain ? 1 : 0;
    // drills
    this.drillPower = 5 + 2.5 * L.drillPower;   // × damage
    this.drillFuel = (40 + 25 * L.drillLength) * (L.specDeep ? 2 : 1);
    this.drillRate = 14 + 4 * L.drillSpeed;
    // cannons
    this.cannons = L.cannon ? 1 + L.cannons : 0;
    this.cannonEvery = 2.5 * 0.86 ** L.cannonRate;
    this.cannonKick = 500 + 120 * L.cannonKick;
    this.twinDrill = !!L.specTwin;
    // laser
    this.laserPower = (1 + 0.6 * L.laserPower) * (L.specOver ? 1.6 : 1); // × damage, 12 burns per second
    this.laserTime = (2 + 0.6 * L.laserTime) * (L.specLong ? 1.6 : 1);
    this.laserRecharge = 20 * Math.max(0.5, 0.9 ** L.laserCharge * M.recharge); // recharge never more than twice as fast
    this.laserWidth = 1 + L.laserWidth;
    // magnets
    this.magnetRange = (100 + 25 * L.magnetRange) * (L.specField ? 1.6 : 1);
    this.magnetPay = (2 + 0.5 * L.magnetPay) * (L.specGold ? 1.5 : 1);
    // earthquake
    this.quakePower = 2 + L.quakePower;
    this.quakeRecharge = 60 * Math.max(0.5, 0.9 ** L.quakeCharge * M.recharge * (L.specSeismic ? 0.75 : 1));
    this.aftershock = !!L.specAfter;
    // robots
    this.miners = L.miners;
    this.minerPower = 2 + L.minerPower;
    this.minerRate = 1.5 + 0.5 * L.minerSpeed;
    // extras
    this.frenzyTime = 8 + 2 * L.frenzy;
    // shoring
    this.props = 1 + L.props;                      // props you can have standing at once
    this.propHeight = 6 + Math.floor(L.props / 2); // tallest prop, in blocks
    this.chestMul = (1 + 0.5 * L.treasure) * M.value;
    const ore = (1 + 0.15 * L.oreluck) * M.oreMul, all = (1 + 0.1 * L.prospector) * M.value;
    for (let i = 0; i < 256; i++) this.value[i] = VALUE[i] * all * (isOre(i) ? ore : M.plainMul);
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
