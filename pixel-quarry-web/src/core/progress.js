// Things that last beyond one dig: relics for the museum, achievements, perks bought with
// core shards after a rebirth, daily challenge rules and the fun facts for each real layer.
import { defaultMods, BOMB_COST, DRILL_COST } from './economy.js';

// Relics hide in fossil blocks. Each layer has its own; the first find of each goes into the museum.
export const RELICS = [
  { id: 'trilobite', name: 'Trilobite',      layer: 0, icon: 'trilobite', desc: 'A sea creature from 500 million years ago.' },
  { id: 'ammonite',  name: 'Ammonite',       layer: 0, icon: 'spiral',    desc: 'A coiled shell, cousin of the octopus.' },
  { id: 'tooth',     name: 'Shark tooth',    layer: 0, icon: 'tooth',     desc: 'Sharks lose thousands of teeth in a lifetime.' },
  { id: 'coin',      name: 'Old coin',       layer: 0, icon: 'coin',      desc: 'Someone lost this a very long time ago.' },
  { id: 'arrow',     name: 'Arrowhead',      layer: 0, icon: 'arrow',     desc: 'Chipped from flint by a careful hand.' },
  { id: 'claw',      name: 'Dinosaur claw',  layer: 0, icon: 'claw',      desc: 'Curved, sharp and as long as your hand.' },
  { id: 'meteor',    name: 'Meteorite',      layer: 1, icon: 'meteor',    desc: 'Iron from space, buried by time.' },
  { id: 'gear',      name: 'Ancient gear',   layer: 1, icon: 'gear',      desc: 'Bronze teeth, worn smooth. Who made it?' },
  { id: 'geode',     name: 'Glowing geode',  layer: 1, icon: 'geode',     desc: 'Hollow stone lined with tiny crystals.' },
  { id: 'bit',       name: 'Lost drill bit', layer: 1, icon: 'bit',       desc: 'Another digger got this far before you.' },
  { id: 'sapphire',  name: 'Star sapphire',  layer: 2, icon: 'star',      desc: 'A six-rayed star shines inside it.' },
  { id: 'moon',      name: 'Moon rock',      layer: 2, icon: 'moon',      desc: 'Grey, light and strangely cold.' },
  { id: 'idol',      name: 'Bronze idol',    layer: 2, icon: 'idol',      desc: 'A small figure with a knowing smile.' },
  { id: 'heart',     name: 'Iron heart',     layer: 3, icon: 'heart',     desc: 'It still feels warm. And it beats.' },
  { id: 'crown',     name: 'Molten crown',   layer: 3, icon: 'crown',     desc: 'Gold that melted and set again, over and over.' },
  { id: 'pearl',     name: 'Core pearl',     layer: 4, icon: 'pearl',     desc: 'Squeezed together by the weight of the whole planet.' },
];
export const relicLayer = (y) => (y < 1800 ? 0 : y < 3200 ? 1 : y < 4600 ? 2 : y < 4880 ? 3 : 4);

// Perks bought with core shards. They last through every rebirth.
export const PERKS = [
  { id: 'power',   name: 'Core power',    desc: (l) => `+${10 * l}% damage`,                 max: 25 },
  { id: 'rich',    name: 'Rich start',    desc: (l) => `Start with ${startCoins(l).toLocaleString('en-US')} coins`, max: 12 },
  { id: 'lucky',   name: 'Lucky strikes', desc: (l) => `+${2 * l}% critical hit chance`,    max: 10 },
  { id: 'pockets', name: 'Deep pockets',  desc: (l) => `+${15 * l}% coins from everything`, max: 25 },
  { id: 'charge',  name: 'Quick charge',  desc: (l) => `Laser and quake recharge ${Math.round((1 - 0.92 ** l) * 100)}% faster`, max: 10 },
];
export const perkCost = (l) => 1 + l;
export const startCoins = (l) => (l ? Math.round(150 * 2.2 ** l) : 30);

/** Core shards for reaching the center: more for a faster dig and in later worlds. */
export function shardsFor(seconds, world) {
  const mins = Math.max(10, seconds / 60);
  return Math.round((5 + 120 / mins * 3) * (1 + 0.25 * (world - 1)));
}

// Expeditions: after reaching the center you pick one of three worlds to dig next. Each changes the
// terrain (gen: see Generator) or the rules (hp, value, drill cost, relic pay), so a new world plays differently.
export const EXPEDITIONS = [
  { id: 'fractured', name: 'Fractured Earth', desc: 'Far more caves and TNT: chain reactions everywhere.', gen: { cave: 0.07, tnt: 2.5 } },
  { id: 'iron', name: 'Iron Planet', desc: 'Rock is 40% tougher and pays 40% more. Drills cost half.', hp: 1.4, value: 1.4, drillHalf: true },
  { id: 'crystal', name: 'Crystal Depths', desc: 'Ore veins twice as wide, and power crystals three times as common.', gen: { ore: 2, crystal: 3 } },
  { id: 'volcanic', name: 'Volcanic World', desc: 'Big lava pockets from the upper mantle down. Everything pays 25% more.', gen: { lava: 1 }, value: 1.25 },
  { id: 'ancient', name: 'Ancient Earth', desc: 'Three times as many fossils, and relics pay double.', gen: { fossil: 3 }, relicMul: 2 },
];
export const expedition = (id) => EXPEDITIONS.find((e) => e.id === id) || null;
/** Three different expeditions to choose from (seeded, so the offer doesn't change on a reload). */
export function expeditionChoices(seed) {
  const list = [...EXPEDITIONS];
  let h = seed >>> 0;
  for (let i = list.length - 1; i > 0; i--) { h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0; const j = h % (i + 1); [list[i], list[j]] = [list[j], list[i]]; }
  return list.slice(0, 3);
}

// Daily challenges: everyone gets the same world on the same day, with one twist, and ten minutes.
export const DAILY_RULES = [
  { id: 'glass', name: 'Glass balls', desc: 'Balls hit twice as hard but break after half as many hits.' },
  { id: 'bombs', name: 'Bomb day',    desc: 'Bombs are unlocked from the start and cost half.' },
  { id: 'gold',  name: 'Gold rush',   desc: 'Ore pays triple, plain rock pays half.' },
  { id: 'heavy', name: 'Heavy rock',  desc: 'Rock is 50% tougher, and everything pays 50% more.' },
  { id: 'rich',  name: 'Head start',  desc: 'Start with 2,000 coins.' },
];
export const DAILY_SECONDS = 600;
export const dayKey = (d = new Date()) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
export const dailyRule = (key) => DAILY_RULES[key % DAILY_RULES.length];

/** Economy modifiers for this run, from perks, achievements, the world number and a daily rule. */
export function makeMods(meta, rule) {
  const m = defaultMods(), p = meta.perks || {}, ach = Object.keys(meta.ach || {}).length, w = meta.world || 1;
  m.dmg = 1 + 0.1 * (p.power || 0);
  m.value = (1 + 0.15 * (p.pockets || 0)) * (1 + 0.01 * ach) * (1 + 0.25 * (w - 1));
  m.crit = 0.02 * (p.lucky || 0);
  m.recharge = 0.92 ** (p.charge || 0);
  const ex = expedition(meta.expedition);
  if (ex && (meta.world || 1) > 1) {
    m.value *= ex.value || 1;
    m.relicMul = ex.relicMul || 1;
    if (ex.drillHalf) m.drillCost = Math.round(DRILL_COST / 2);
  }
  if (rule) { // a daily challenge ignores your perks, so the day is fair
    Object.assign(m, defaultMods());
    if (rule.id === 'glass') { m.dmg = 2; m.energy = 0.5; }
    if (rule.id === 'bombs') m.bombCost = Math.round(BOMB_COST / 2);
    if (rule.id === 'gold') { m.oreMul = 3; m.plainMul = 0.5; }
    if (rule.id === 'heavy') m.value = 1.5;
  }
  return m;
}

// Achievements: each one adds 1% to all coins, for good.
const A = (id, name, desc, test) => ({ id, name, desc, test });
export const ACHIEVEMENTS = [
  A('dig100', 'First steps', 'Break 100 blocks', (g) => g.field.mined >= 100),
  A('dig1k', 'Quarry worker', 'Break 1,000 blocks', (g) => g.field.mined >= 1000),
  A('dig10k', 'Mountain mover', 'Break 10,000 blocks', (g) => g.field.mined >= 10000),
  A('copper', 'Shiny', 'Find copper ore', (g) => g.stats.oreKinds[10] > 0),
  A('silver', 'Silver lining', 'Find silver ore', (g) => g.stats.oreKinds[11] > 0),
  A('gold', 'Gold fever', 'Find gold ore', (g) => g.stats.oreKinds[12] > 0),
  A('diamond', 'Hard as diamond', 'Find a diamond', (g) => g.stats.oreKinds[13] > 0),
  A('chest5', 'Treasure hunter', 'Open 5 chests in one dig', (g) => g.stats.chests >= 5),
  A('combo100', 'Chain reaction', 'Reach a combo of 100', (g) => g.stats.bestCombo >= 100),
  A('combo1k', 'Avalanche', 'Reach a combo of 1,000', (g) => g.stats.bestCombo >= 1000),
  A('mantle', 'Through the crust', 'Reach the upper mantle', (g) => g.field.deepest >= 1800),
  A('lower', 'Under pressure', 'Reach the lower mantle', (g) => g.field.deepest >= 3200),
  A('outer', 'Liquid metal', 'Reach the outer core', (g) => g.field.deepest >= 4600),
  A('gate1', 'Gatecrasher', 'Break a boss gate', (g) => g.stats.gates >= 1),
  A('gate3', 'No door can stop me', 'Break all three gates in one dig', (g) => g.stats.gates >= 3),
  A('critter', 'Bat catcher', 'Pop a cave critter', (g) => g.stats.critters >= 1),
  A('critter25', 'Cave keeper', 'Pop 25 critters in one dig', (g) => g.stats.critters >= 25),
  A('relic1', 'Curator', 'Find a relic', (g, m) => Object.keys(m.relics || {}).length >= 1),
  A('relic8', 'Museum wing', 'Find 8 different relics', (g, m) => Object.keys(m.relics || {}).length >= 8),
  A('relicAll', 'Complete collection', 'Find every relic', (g, m) => Object.keys(m.relics || {}).length >= RELICS.length),
  A('splash', 'Making waves', 'Let a flooded cave pour out', (g) => g.stats.flowed >= 50),
  A('quake', 'Shake it', 'Set off an earthquake', (g) => g.stats.quakes >= 1),
  A('robots', 'Robot army', 'Own 5 auto-miners', (g) => g.eco.miners >= 5),
  A('goal10', 'Goal getter', 'Finish 10 goals in one dig', (g) => g.stats.goals >= 10),
  A('core', 'Journey to the center', 'Reach the center of the Earth', (g) => !!g.wonAt),
  A('fast', 'Speed digger', 'Reach the center in under 45 minutes', (g) => g.wonAt > 0 && g.wonAt < 45 * 60),
  A('rebirth', 'Born again', 'Start a new world', (g, m) => (m.world || 1) >= 2),
];

// Shown once, the first time you break into each real layer.
export const LAYER_FACTS = {
  'Upper mantle': 'Mantle rock is solid, yet it flows like very slow toffee: a few centimetres a year. That slow flow moves the continents.',
  'Lower mantle': 'The pressure here is over a million times the air pressure you feel at the beach. Minerals squeeze into forms found nowhere else.',
  'Outer core': 'A sea of liquid iron and nickel at 4,000 to 5,000 °C. Its swirling makes the Earth’s magnetic field, the one your compass feels.',
  'Inner core': 'A ball of solid iron about as hot as the surface of the Sun. It stays solid only because the whole planet presses down on it.',
};
