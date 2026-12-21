// Material table. One byte per pixel stores the id; 0 is air. Every pixel of a block has the same id.
export const AIR = 0, GRASS = 1, TOPSOIL = 2, CLAY = 3, STONE = 4, DEEP = 5, MAGMA = 6;
export const SAND = 7, GRAVEL = 8;            // fall when nothing holds them up
export const RUBBLE = 9;                      // what a cave-in leaves: loose broken rock, quick to dig out again
// rubble keeps the toughness of the rock it broke from, so a deep cave-in costs real rework (RUBBLE is the soil tier)
export const CLAY_RUBBLE = 17, STONE_RUBBLE = 18, DEEP_RUBBLE = 19, MAGMA_RUBBLE = 20;
export const COPPER = 10, SILVER = 11, GOLD = 12, DIAMOND = 13;
export const WATER = 15, LAVA = 16;           // liquids: they flow, balls pass through them
export const TNT = 21, CHEST = 22, CRYSTAL = 23;
export const FOSSIL = 24;                     // holds a relic for the museum
export const GATE = 25;                       // armoured slab between layers: one shared health pool
export const SEAL = 26;                       // sealed floor: unbreakable until it arms (floor above dug out), then one shared health pool
export const NODE = 27;                       // stability node: break 2 of the 3 on a floor (plus a share of its rock) to open it
export const CORE = 30;
export const BEDROCK = 254;

// hp: hits to break at ball damage 1 near the surface (grows with depth, see blockHp)
// value: coins near the surface (grows with depth, see depthValue)
// hardness: ball energy used per hit
const defs = [
  // id,      name,               hp,  value, hardness, color
  [GRASS,   'Grass',              1,   0.4,  1,  0x4c7a24],
  [TOPSOIL, 'Topsoil',            1,   0.4,  1,  0x7a4a28],
  [CLAY,    'Clay',               3,   1,    1,  0xa85a34],
  [STONE,   'Upper mantle rock',  8,   2.5,  2,  0x6a7488],
  [DEEP,    'Lower mantle rock',  24,  6,    3,  0x24504a],
  [MAGMA,   'Molten iron',        50,  15,   4,  0x8c3a1c],
  [SAND,    'Sand',               1,   0.3,  1,  0xd8b878],
  [GRAVEL,  'Gravel',             2,   0.6,  1,  0x8a8378],
  [RUBBLE,  'Rubble',             1,   0.1,  1,  0x5e544b],
  // tiered rubble: the host rock's colour darkened 35 percent; never more value per hit than the host rock
  [CLAY_RUBBLE,  'Clay rubble',   1,   0.15,  1, 0x6d3a22],
  [STONE_RUBBLE, 'Upper mantle rubble', 2,   0.375, 1, 0x454b58],
  [DEEP_RUBBLE,  'Lower mantle rubble', 7,   0.9,   2, 0x173430],
  [MAGMA_RUBBLE, 'Iron slag',     15,  2.25,  2, 0x5b2612],
  [WATER,   'Water',              1,   0,    0,  0x2f7fd0],
  [LAVA,    'Lava',               1,   0,    0,  0xff5a10],
  [FOSSIL,  'Fossil',             8,   3,    1,  0xd8cfb8],
  [GATE,    'Gate armour',        1,   0,    3,  0x4a5060],
  [SEAL,    'Sealed floor',       1,   0,    2,  0x2a3a5a],
  [NODE,    'Stability node',     10,  4,    2,  0x3ee8d0],
  [COPPER,  'Copper ore',         4,   8,    1,  0xd9813f],
  [SILVER,  'Silver ore',         12,  25,   2,  0xd4dbe6],
  [GOLD,    'Gold ore',           30,  70,   3,  0xf5c533],
  [DIAMOND, 'Diamond',            60,  220,  4,  0x7ff0f0],
  [TNT,     'TNT block',          1,   0,    1,  0xe0412f],
  [CHEST,   'Treasure chest',     4,   0,    1,  0xa8702a],
  [CRYSTAL, 'Power crystal',      6,   0,    1,  0xc77dff],
  [CORE,    'Inner core iron',    100, 40,   5,  0xffcf4a],
  [BEDROCK, 'Bedrock',            255, 0,    2,  0x1c1a22],
];

export const HP = new Uint8Array(256);
export const VALUE = new Float32Array(256);
export const HARDNESS = new Float32Array(256);
export const COLOR = new Uint32Array(256);
export const NAME = [];
for (const [id, name, hp, value, hard, color] of defs) {
  HP[id] = hp; VALUE[id] = value; HARDNESS[id] = hard; COLOR[id] = color; NAME[id] = name;
}
export const isOre = (id) => id >= COPPER && id <= DIAMOND;
export const isFluid = (id) => id === WATER || id === LAVA;
/** Rubble of every tier: what a cave-in leaves. It falls, and slides off steep heaps. */
export const isRubble = (id) => id === RUBBLE || (id >= CLAY_RUBBLE && id <= MAGMA_RUBBLE);
export const FALLS = new Uint8Array(256); FALLS[SAND] = 1; FALLS[GRAVEL] = 1;
for (let id = 0; id < 256; id++) if (isRubble(id)) FALLS[id] = 1;
/** The rubble a falling slab of rock turns into when it lands (0: it does not turn into rubble). */
export const RUBBLE_OF = new Uint8Array(256);
RUBBLE_OF[GRASS] = RUBBLE; RUBBLE_OF[TOPSOIL] = RUBBLE; RUBBLE_OF[CLAY] = CLAY_RUBBLE;
RUBBLE_OF[STONE] = STONE_RUBBLE; RUBBLE_OF[DEEP] = DEEP_RUBBLE; RUBBLE_OF[MAGMA] = MAGMA_RUBBLE;
/** Cave-ins: how many blocks of gap a ceiling of this rock spans while held at both ends (a fin of it stands
 *  about 1.5x this tall). 0 = never falls: ores, finds, nodes, seals, gates and bedrock are supports. */
export const SPAN = new Uint8Array(256);
SPAN[GRASS] = 2; SPAN[TOPSOIL] = 2; SPAN[CLAY] = 3; SPAN[STONE] = 4; SPAN[DEEP] = 5; SPAN[MAGMA] = 4;
/** Strain (0..255 per block) of rock that hangs over more than it can hold. It CREAKs at 90, GROANs at 170, is
 *  CRITical at 220 and fails at 255. Rates are per second: it grows BASE + SLOPE x (overload - 1), at most
 *  CAP_RATE (so CREAK to FAIL takes at least 2.75 s); rock that holds (overload <= 1) eases off DECAY a second
 *  (PROP_DECAY under a pit prop) and never fails. A hit on groaning rock, or on the rock up to REACH rows over it,
 *  adds TAP and tags it controlled for CTL_TICKS (20 Hz ticks). Shocks stop at SHOCK_CAP: they ripen a ceiling but
 *  never bring it down. HOLD scales what a ceiling can hold (its capacity in blocks of SPAN), FIN what a fin can.
 *  The rubble of a wild cave-in is PACKED (x its tier's health), a demolition's LOOSE. */
export const STRAIN = {
  CREAK: 90, GROAN: 170, CRIT: 220, FAIL: 255, CAP_RATE: 60, BASE: 5, SLOPE: 20, DECAY: 25, PROP_DECAY: 40,
  SHOCK_CAP: 254, TAP: 25, CTL_TICKS: 30, WARN: 2.75, REACH: 10, HOLD: 2, FIN: 0.85, PACKED: 2, LOOSE: 0.6,
};
/** 1 for anything a ball bounces off or a block can rest on. */
export const SOLID = new Uint8Array(256).fill(1); SOLID[AIR] = 0; SOLID[WATER] = 0; SOLID[LAVA] = 0;

/** Health of a block of material `id` at depth y: 1 hit at the top, tougher deeper down. */
export function blockHp(id, y) {
  if (id === BEDROCK) return 65535;
  const d = Math.max(0, y) / 5000;
  return Math.max(1, Math.min(65000, Math.round(HP[id] * (1 + 52 * d ** 1.6) * WORLD.hpMul)));
}
/** Settings of the current world: later worlds (after a rebirth) and some daily challenges have tougher rock. */
export const WORLD = { hpMul: 1 };
/** Reward multiplier for depth: deeper blocks pay more. */
export const depthValue = (y) => 1 + 18 * (Math.max(0, y) / 5000) ** 1.5;

// ── Real Earth depths ────────────────────────────────────────────────────────
// The field is a slice from sea level down to the center of the Earth.
// Real figures (mean values): radius 6,371 km; continental crust ~35 km;
// mantle down to ~2,890 km; liquid outer core to ~5,150 km; solid inner core to the center.
// Each game layer is mapped onto its real layer, so the km readout speeds up deeper down.
export const EARTH_KM = 6371;
export const SEA_LEVEL_Y = 150;
const ANCHORS = [ // [field y, km below sea level]
  [SEA_LEVEL_Y, 0], [1800, 35], [3200, 660], [4600, 2890], [4880, 5150], [5000, EARTH_KM],
];

/** km below sea level at field row y (negative above sea level). */
export function kmAt(y) {
  if (y <= ANCHORS[0][0]) return ((y - ANCHORS[0][0]) * 35) / (ANCHORS[1][0] - ANCHORS[0][0]);
  for (let i = 1; i < ANCHORS.length; i++) {
    const [y1, k1] = ANCHORS[i];
    if (y <= y1) { const [y0, k0] = ANCHORS[i - 1]; return k0 + ((y - y0) / (y1 - y0)) * (k1 - k0); }
  }
  return EARTH_KM;
}

export const LAYERS = [
  { name: 'Crust', from: 0, km: 0, color: COLOR[TOPSOIL] },
  { name: 'Upper mantle', from: 1800, km: 35, color: COLOR[STONE] },
  { name: 'Lower mantle', from: 3200, km: 660, color: COLOR[DEEP] },
  { name: 'Outer core', from: 4600, km: 2890, color: COLOR[MAGMA] },
  { name: 'Inner core', from: 4880, km: 5150, color: COLOR[CORE] },
];
export const CENTER_Y = 5000;
// Boss gates: two rows of armour blocks across the whole field where a real layer begins.
// Every hit on any of its blocks drains one shared health pool; at zero the whole gate shatters.
export const GATES = [
  { row: 112, name: 'Mantle Gate', layer: 'Upper mantle' },
  { row: 200, name: 'Deep Gate', layer: 'Lower mantle' },
  { row: 287, name: 'Core Gate', layer: 'Outer core' },
];
export const gateAtRow = (by) => GATES.findIndex((g) => by === g.row || by === g.row + 1);

// Floors: the field is split into bands by sealed floors (one row of SEAL) and the three boss gates.
// A floor opens once most of the band above it has been dug out, so you clear side to side, not
// just straight down. FLOORS lists every barrier from the top: { row, gate (index into GATES or -1) }.
export const SEAL_ROWS = [32, 54, 76, 96, 134, 156, 178, 222, 244, 266];
export const FLOORS = [...SEAL_ROWS.map((row) => ({ row, gate: -1 })), ...GATES.map((g, i) => ({ row: g.row, gate: i }))]
  .sort((a, b) => a.row - b.row);
export const FLOOR_QUOTA = 0.4;   // typical share of a band that must be open (dug out, or cave) to open its floor
/** Share of band k that must be open: a little less near the top, a little more deep down. */
export const floorQuota = (k) => (k < 4 ? 0.35 : k < 9 ? 0.4 : 0.45);
// Stability nodes: three per floor, one in each third of the field, a few rows above the barrier.
// Breaking two of them (and digging out the quota) opens the floor, so one straight shaft is never enough.
export const NODES_PER_FLOOR = 3, NODES_NEEDED = 2;
// Once a floor's quota and nodes are done its seal ARMS: like a boss gate, every hit on any of its blocks drains
// one shared health pool of SEAL_SHARE x the health of all the rock its band began with, and at zero it shatters.
export const SEAL_SHARE = 0.25;
// Clearing more of a band than needed pays extra: a bonus at each of these shares.
export const BAND_BONUS = [0.65, 0.9];
/** The band a block row belongs to: 0 above the first floor, k between floor k-1 and floor k. */
export function bandOfRow(by) { let k = 0; while (k < FLOORS.length && by >= FLOORS[k].row) k++; return k; }
export function layerAt(depth) {
  let l = LAYERS[0];
  for (const x of LAYERS) if (depth >= x.from) l = x;
  return l;
}

/** Finds a magnet can sense through the fog of war. */
export const FINDS = new Uint8Array(256);
for (const id of [COPPER, SILVER, GOLD, DIAMOND, TNT, CHEST, CRYSTAL, FOSSIL]) FINDS[id] = 1;
/** Blocks the fog of war draws as plain rock until you dig near them: finds, caves, liquids, sand and gravel. */
export const HIDDEN = new Uint8Array(256);
for (const id of [AIR, WATER, LAVA, SAND, GRAVEL]) HIDDEN[id] = 1;
for (let id = 0; id < 256; id++) if (FINDS[id]) HIDDEN[id] = 1;

