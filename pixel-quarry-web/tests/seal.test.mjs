// The breakable seal: after the quota and 2 nodes a seal arms and becomes one shared health pool, like a gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, clear } from './helpers.mjs';
import { Game } from '../src/core/game.js';
import { FLOORS, NODE, SEAL, AIR, SEAL_SHARE, blockHp } from '../src/core/materials.js';
import { BLOCK, W } from '../src/config.js';

const ROW = FLOORS[0].row;

/** A game whose first seal is armed: band 0 dug out and two of its nodes broken. */
function armed(seed) {
  const g = newGame(seed);
  const [top, bot] = g.bandRows(0);
  clear(g, top, bot);
  for (const n of g.nodes[0].slice(0, 2)) g.field.breakBlock(n.bx, n.by, NODE);
  g.checkFloor();
  g.notices.length = 0; g.field.clearEvents();
  return g;
}

test('an armed seal has a pool of SEAL_SHARE x the health of the rock its band began with, and says so once', () => {
  const g = newGame();
  const [top, bot] = g.bandRows(0);
  clear(g, top, bot);
  for (const n of g.nodes[0].slice(0, 2)) g.field.breakBlock(n.bx, n.by, NODE);
  g.checkFloor();
  const s = g.seals[0];
  assert.ok(s, 'armed');
  // the band's rock as the world made it (caves and pockets left out), whatever has been dug since
  let sum = 0;
  const mask = g.bandMask(0);
  for (let bx = 1, i = 0; bx < 124; bx++) {
    const col = g.gen.column(bx * BLOCK).slice();
    for (let by = Math.max(top, g.surfRow[bx]); by < bot; by++, i++) if (mask[i]) sum += blockHp(g.gen.blockAt(bx * BLOCK + 8, by * BLOCK + 8, col), by * BLOCK + 8);
  }
  assert.equal(g.bandHp(0), sum);
  assert.equal(s.max, Math.round(SEAL_SHARE * sum));
  assert.equal(s.hp, s.max);
  assert.equal(g.notices.filter((n) => n.type === 'sealArmed').length, 1);
  g.checkFloor(); g.checkFloor();
  assert.equal(g.notices.filter((n) => n.type === 'sealArmed').length, 1, 'armed only once');
  assert.equal(g.floor, 0);
});

test('hits on an armed seal drain the pool; it opens at zero and pays the floor bonus', () => {
  const g = armed();
  const s = g.seals[0];
  assert.equal(g.field.hitBlock(10, ROW, 7), 0, 'the block does not break');
  assert.equal(g.field.hitBlock(90, ROW, 5), 0);
  g.step(1 / 60);
  assert.equal(s.hp, s.max - 12, 'hits anywhere on the row share one pool');
  assert.ok(g.field.wear[g.field.chunkOf(50, ROW).ci][g.field.chunkOf(50, ROW).bi] > 0, 'the whole row shows cracks');
  assert.equal(g.field.block(50, ROW), SEAL);
  g.notices.length = 0;
  g.field.hitBlock(40, ROW, s.hp);
  g.step(1 / 60);
  assert.equal(g.floor, 1, 'broken: the next floor is the current one');
  for (let bx = 1; bx < 124; bx++) assert.notEqual(g.field.block(bx, ROW), SEAL);
  assert.ok(g.notices.some((n) => n.type === 'floor'), 'floor notice (and bonus)');
  assert.ok(!g.floorNeeds().armed, 'the next floor starts unarmed');
});

test('an unarmed seal takes no damage, and needs both the quota and the nodes', () => {
  const g = newGame();
  for (const n of g.nodes[0].slice(0, 2)) g.field.breakBlock(n.bx, n.by, NODE);
  g.checkFloor();
  assert.ok(!g.seals[0], 'nodes alone do not arm it');
  g.field.hitBlock(60, ROW, 1e6); g.step(1 / 60);
  assert.equal(g.field.block(60, ROW), SEAL);
  assert.equal(g.field.sealHits.length, 0);
});

test('the quota latches: a band refilled below the quota still counts as dug out', () => {
  const g = newGame();
  const [top, bot] = g.bandRows(0);
  clear(g, top, bot);
  g.checkFloor();
  assert.ok(g.quotaMet(0));
  // refill the band (as rubble from cave-ins would) and break the nodes afterwards
  for (let by = top; by < bot; by++) for (let bx = 1; bx < 124; bx++) if (g.field.block(bx, by) === AIR && by >= g.surfRow[bx]) g.field.setBlock(bx, by, 9, 1);
  for (const n of g.nodes[0].slice(0, 2)) g.field.breakBlock(n.bx, n.by, NODE);
  g.checkFloor();
  assert.ok(g.floorPct < g.floorNeeds().quota, 'the band really is below its quota now');
  assert.ok(g.floorNeeds().ready && g.floorNeeds().quotaMet);
  assert.ok(g.floorNeeds().armed, 'the seal arms anyway');
});

test('the laser burns an armed seal twice as hard', () => {
  const g = armed();
  g.eco.coins = 1e9; g.eco.buy('laser');
  const s = g.seals[0], before = s.hp;
  const bx = 60;
  const l = { x: bx, w: 1, t: 1, acc: 0, hy: new Float32Array(1) };
  // clear the column above the seal so the beam reaches it
  for (let by = 0; by < ROW; by++) { const id = g.field.block(bx, by); if (id && id !== SEAL && id !== 254) g.field.breakBlock(bx, by, id); }
  g.burn(l); g.step(1 / 60);
  const dealt = before - s.hp, plain = Math.max(1, Math.round(g.eco.damage * g.eco.laserPower * g.eco.mul));
  assert.equal(dealt, Math.max(1, Math.round(g.eco.damage * g.eco.laserPower * g.eco.mul * 2)));
  assert.ok(dealt > plain || plain === 1);
});

test('a robot standing on an armed seal digs into it instead of turning away', () => {
  const g = armed(7);
  g.eco.coins = 1e9; g.eco.buy('miners');
  g.stepBots(0); // spawns the robot
  const s = g.seals[0], r = g.bots[0], bx = 60;
  for (let by = 0; by < ROW; by++) { const id = g.field.block(bx, by); if (id && id !== SEAL && id !== 254) g.field.breakBlock(bx, by, id); }
  r.x = (bx + 0.5) * BLOCK; r.y = ROW * BLOCK - 8; r.vy = 0; r.cool = 0;
  for (let i = 0; i < 60 * 10; i++) { r.x = (bx + 0.5) * BLOCK; r.y = ROW * BLOCK - 8; g.step(1 / 60); }
  assert.ok(s.hp < s.max, 'the robot drained the seal');
});

test('an explosion on an armed seal drains it', () => {
  const g = armed();
  const s = g.seals[0];
  g.field.explode(60 * BLOCK + 8, ROW * BLOCK - 4, 40, 20, () => {});
  g.step(1 / 60);
  assert.ok(s.hp < s.max);
  assert.equal(g.field.block(60, ROW), SEAL);
});

test('an armed seal keeps its health through a save, and an old save arms on the next floor check', () => {
  const g = armed(99);
  const s = g.seals[0];
  g.field.hitBlock(60, ROW, Math.floor(s.max / 3)); g.step(1 / 60);
  const snap = g.snapshot();
  assert.equal(snap.version, 3);
  assert.equal(snap.seals[0], s.hp);
  const h = new Game(99);
  h.restore(JSON.parse(JSON.stringify(snap, (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v))));
  h.generateAll();
  assert.equal(h.seals[0].hp, s.hp);
  assert.ok(h.field.sealLive[ROW]);
  h.field.hitBlock(10, ROW, 3); h.step(1 / 60);
  assert.equal(h.seals[0].hp, s.hp - 3);
  // a v2 save: no seals, no quota latch. The floor check re-arms it at full health
  const old = JSON.parse(JSON.stringify(snap, (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)));
  old.version = 2; delete old.seals; delete old.stats.quotaMet;
  const o = new Game(99);
  o.restore(old);
  o.generateAll();
  assert.ok(!o.seals[0]);
  o.checkFloor();
  assert.ok(o.seals[0] && o.seals[0].hp === o.seals[0].max, 'armed at full health');
  assert.equal(o.floor, 0);
});

test('a restored armed seal shows its cracks on chunks generated after the load', () => {
  const g = armed();
  const s = g.seals[0];
  g.field.hitBlock(60, ROW, Math.floor(s.max / 2)); g.step(1 / 60);
  const h = new Game(20261220);
  h.restore(structuredClone(g.snapshot()));
  while (h.generate(5) > 0); // the browser generates the field a few chunks at a time
  for (let bx = 1; bx < 124; bx++) {
    const c = h.field.chunkOf(bx, ROW);
    assert.equal(h.field.wear[c.ci][c.bi], s.wear, `cracks at bx ${bx}`);
  }
});
