// Material table. One byte per pixel stores the id; 0 is air.
export const AIR = 0, GRASS = 1, TOPSOIL = 2, CLAY = 3, STONE = 4, DEEP = 5, MAGMA = 6;
export const COPPER = 10, SILVER = 11, GOLD = 12;
export const BEDROCK = 254;

const defs = [
  // id,      name,        hp,  value, hardness, color
  [GRASS,   'Grass',       1,   1,   1,  0x6f9a3c],
  [TOPSOIL, 'Topsoil',     1,   1,   1,  0x7a5233],
  [CLAY,    'Clay',        2,   2,   1,  0xa4623b],
  [STONE,   'Stone',       4,   5,   2,  0x7d8088],
  [DEEP,    'Deep rock',   8,   12,  3,  0x4b4f60],
  [MAGMA,   'Magma rock',  16,  30,  4,  0x6e2a1f],
  [COPPER,  'Copper ore',  3,   10,  1,  0xd9813f],
  [SILVER,  'Silver ore',  6,   35,  2,  0xd4dbe6],
  [GOLD,    'Gold ore',    10,  120, 3,  0xf5c533],
  [BEDROCK, 'Bedrock',     255, 0,   2,  0x1c1a22],
];

export const HP = new Uint8Array(256);
export const VALUE = new Float32Array(256);
export const HARDNESS = new Float32Array(256);
export const COLOR = new Uint32Array(256);
export const NAME = [];
for (const [id, name, hp, value, hard, color] of defs) {
  HP[id] = hp; VALUE[id] = value; HARDNESS[id] = hard; COLOR[id] = color; NAME[id] = name;
}
export const isOre = (id) => id >= COPPER && id <= GOLD;

// Layer names and approximate depth ranges, for the HUD and minimap.
export const LAYERS = [
  { name: 'Topsoil', from: 0, color: COLOR[TOPSOIL] },
  { name: 'Clay', from: 600, color: COLOR[CLAY] },
  { name: 'Stone', from: 1800, color: COLOR[STONE] },
  { name: 'Deep rock', from: 3200, color: COLOR[DEEP] },
  { name: 'Magma', from: 4600, color: COLOR[MAGMA] },
];
export function layerAt(depth) {
  let l = LAYERS[0];
  for (const x of LAYERS) if (depth >= x.from) l = x;
  return l;
}
