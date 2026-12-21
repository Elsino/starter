// The band's climax: band stability, tremors after the 2nd node (only while the player is active), shocks from
// nodes, blasts and quakes (they ripen rock, never finish it), slab impacts on an armed seal or an open gate
// (at most 15% of the pool per cave-in), slabs splashing into liquid, and buried cannons.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, clear } from './helpers.mjs';
import { Game, TREMOR_WARN, IMPACT_CAP, NODE_SHOCK } from '../src/core/game.js';
import { AIR, BEDROCK, STONE, NODE, SEAL, WATER, STONE_RUBBLE, STRAIN, FLOORS, GATES, floorQuota } from '../src/core/materials.js';
import { BW, BH, BLOCK, DT } from '../src/config.js';

const ROW = FLOORS[0].row;

/** A game whose first seal is armed (band 0 dug out, two of its nodes broken). */
function armed(seed = 20261220) {
  const g = newGame(seed);
  const [top, bot] = g.bandRows(0);
  clear(g, top, bot);
  for (const n of g.nodes[0].slice(0, 2)) g.field.breakBlock(n.bx, n.by, NODE);
  g.checkFloor();
  g.notices.length = 0; g.field.clearEvents();
  return g;
}

/** Steps the game `secs` seconds, keeping the player active if asked; returns the notices with their times. */
function play(g, secs, { active = false, types = null } = {}) {
  const out = [];
  for (let i = 0, n = Math.round(secs / DT); i < n; i++) {
    if (active) g.activeT = 60;
    g.step(DT);
    for (const m of g.notices) if (!types || types.includes(m.type)) out.push({ ...m, t: +g.time.toFixed(4) });
    g.notices.length = 0; g.field.clearEvents();
  }
  return out;
}

/** A closed box of air walled in bedrock (rows y0..y1, columns x0..x1), solid stone from row `rock` down. */
function arena(f, rock, y0 = 140, y1 = 175, x0 = 20, x1 = 100) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const wall = y === y0 || y === y1 || x === x0 || x === x1;
    f.setBlock(x, y, wall ? BEDROCK : y >= rock ? STONE : AIR, wall ? 65535 : y >= rock ? 100 : 0);
  }
  f.active.clear(); f.loose.clear(); f.watch.clear(); f.strain.fill(0); f.creakAt.fill(0); f.stamp.fill(0); f.ctl.clear();
  f.drops.length = 0; f.creaks.length = 0;
}
const dig = (f, xs, y0, y1 = y0) => { for (let y = y0; y <= y1; y++) for (const x of xs) f.breakBlock(x, y, f.block(x, y)); };
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test('band stability: 1 - 1.6 x (open - 0.30) - 0.15 x nodes broken, clamped to 0..1', () => {
  const g = newGame();
  g.checkFloor();
  assert.equal(g.stab[0], 1, 'an untouched band is steady');
  const [top, bot] = g.bandRows(0);
  clear(g, top, top + Math.round((bot - top) * 0.6));
  g.field.breakBlock(g.nodes[0][0].bx, g.nodes[0][0].by, NODE);
  g.checkFloor();
  const want = Math.max(0, Math.min(1, 1 - 1.6 * Math.max(0, g.floorPct - 0.3) - 0.15 * g.nodesBroken(0)));
  assert.ok(Math.abs(g.stab[0] - want) < 1e-12, `S ${g.stab[0]} = ${want}`);
  assert.ok(g.stab[0] < 1);
  // a less steady band makes its rock strain faster
  const by = top + 1, bx = 60;
  assert.ok(Math.abs(g.strainMul(bx, by) - (1 + 0.5 * by / BH) * (2 - g.stab[0])) < 1e-9);
});

test('tremors come only after the 2nd node, are seeded and repeatable, and warn 2 s ahead', () => {
  const runs = [0, 1].map(() => {
    const g = armed(7);
    assert.equal(g.tremorBand(), 0);
    return { g, notes: play(g, 120, { active: true, types: ['tremorWarn', 'tremor'] }) };
  });
  const [a, b] = runs;
  assert.deepEqual(a.notes.map((n) => [n.type, n.t]), b.notes.map((n) => [n.type, n.t]), 'the same seed and input: the same tremors');
  const warns = a.notes.filter((n) => n.type === 'tremorWarn'), hits = a.notes.filter((n) => n.type === 'tremor');
  assert.ok(hits.length >= 3, `${hits.length} tremors in 2 minutes`);
  for (let i = 0; i < hits.length; i++) {
    assert.ok(Math.abs(hits[i].t - warns[i].t - TREMOR_WARN) < 2 * DT, `tremor ${i} came ${hits[i].t - warns[i].t} s after its warning`);
    if (i) {
      const gap = warns[i].t - hits[i - 1].t, S = a.g.stab[0];
      assert.ok(gap >= (18 + 30 * S) * 0.8 - 0.1 && gap <= (18 + 30 * S) * 1.2 + 0.1, `gap ${gap} s for S ${S}`);
    }
  }
  assert.equal(a.g.stats.tremors, hits.length);
});

test('no tremors while the player is idle (activeT 0), before the 2nd node, or once the seal is broken', () => {
  const idle = armed(7);
  assert.equal(play(idle, 150, { types: ['tremorWarn', 'tremor'] }).length, 0, 'idle: never');
  const fresh = newGame(7);
  fresh.field.breakBlock(fresh.nodes[0][0].bx, fresh.nodes[0][0].by, NODE);
  assert.equal(play(fresh, 90, { active: true, types: ['tremorWarn', 'tremor'] }).length, 0, 'one node: never');
  const g = armed(7);
  assert.ok(play(g, 60, { active: true, types: ['tremor'] }).length > 0);
  g.field.hitBlock(60, ROW, g.seals[0].hp); g.step(DT);
  assert.equal(g.floor, 1);
  assert.equal(g.tremorBand(), -1);
  assert.equal(play(g, 90, { active: true, types: ['tremorWarn', 'tremor'] }).length, 0, 'the seal is broken: the band is quiet');
});

test('activeT runs down with game time', () => {
  const g = newGame();
  g.activeT = 1;
  for (let i = 0; i < 30; i++) g.step(DT);
  assert.ok(Math.abs(g.activeT - 0.5) < 1e-6);
  for (let i = 0; i < 60; i++) g.step(DT);
  assert.equal(g.activeT, 0);
});

test('a tremor is the last straw only for rock that already glowed; weapons stop at 254', () => {
  const g = newGame(5), f = g.field, R = 160;
  arena(f, R - 3);
  dig(f, [50, 51], R + 1);              // a 2-wide gap: stone holds it (over < 1), it never strains by itself
  dig(f, range(60, 69), R + 1);         // 10-wide gaps: over 1.125, they strain slowly
  dig(f, range(80, 89), R + 1);
  const run = (xs, v) => { for (const x of xs) { f.strain[R * BW + x] = v; f.creakAt[R * BW + x] = 1; } };
  f.tick = 1000;
  run([50, 51], 230); run(range(60, 69), 230); run(range(80, 89), 120);
  // a weapon's shock: 230 + 35 stops at 254
  f.shockRows(R - 3, R + 2, 35);
  assert.equal(f.strain[R * BW + 50], STRAIN.SHOCK_CAP);
  assert.equal(f.strain[R * BW + 60], STRAIN.SHOCK_CAP);
  assert.equal(f.strain[R * BW + 80], 155);
  // the stable ceiling never comes down, it eases off (25/s)
  for (let i = 0; i < 40; i++) { f.strainStep(null, () => 1); f.settle(); }
  assert.equal(f.drops.filter((d) => d.x < 55 * BLOCK).length, 0, 'never brought down by a weapon');
  assert.equal(f.block(50, R), STONE);
  assert.ok(f.strain[R * BW + 50] < STRAIN.SHOCK_CAP - 40, `it eases off (${f.strain[R * BW + 50]})`);
  // a tremor: the glowing over-span run fails, the faint one only strains more (a fresh copy of the arena: the
  // over-span runs above came down on their own meanwhile)
  arena(f, R - 3);
  dig(f, range(60, 69), R + 1); dig(f, range(80, 89), R + 1);
  run(range(60, 69), 230); run(range(80, 89), 120);
  f.shockRows(R - 3, R + 2, 35, STRAIN.FAIL);
  assert.equal(f.strain[R * BW + 60], STRAIN.FAIL);
  assert.equal(f.strain[R * BW + 80], 155);
  f.strainStep(null, () => 1);
  const d = f.drops.find((x) => x.x > 58 * BLOCK && x.x < 72 * BLOCK);
  assert.ok(d && d.tremor, 'the glowing run gave way, a tremor failure');
  assert.ok(!f.drops.some((x) => x.x > 75 * BLOCK), 'the faint one holds');
});

test('shocks only load rock that can hang; strainStep forgets what is not part of a structure', () => {
  const g = newGame(5), f = g.field, R = 160;
  arena(f, R - 3);
  dig(f, range(40, 60), R - 3, R - 1);     // a trench: its floor (row R) is open only above
  dig(f, [30], R, R + 3);                  // a shaft: its walls (29, 31) are open beside
  f.shock(50 * BLOCK + 8, R * BLOCK, 3, 60);
  assert.equal(f.strain[R * BW + 50], 0, 'a floor is never shocked');
  f.shock(30 * BLOCK + 8, (R + 1) * BLOCK + 8, 2, 60);
  assert.equal(f.strain[(R + 1) * BW + 31], 60, 'a wall face is shocked…');
  for (let i = 0; i < 4; i++) f.strainStep(null, () => 1);
  assert.equal(f.strain[(R + 1) * BW + 31], 0, '…and let go: it is not a ceiling or a fin');
});

test('a node breaking shakes its band (+40, never past 254); blasts and quakes shake what is around them', () => {
  const g = newGame(), f = g.field;
  // a little ceiling in band 0
  f.setBlock(70, 20, STONE, 20); f.setBlock(70, 21, AIR, 0);
  const nd = g.nodes[0][0], bots = g.stepBots;
  g.stepBots = (dt) => { g.stepBots = bots; f.breakBlock(nd.bx, nd.by, NODE); bots.call(g, dt); }; // broken during the step
  g.step(DT);
  assert.equal(f.strain[20 * BW + 70], NODE_SHOCK);
  // TNT shocks by 60 within 2.5x its radius, a bomb by 60 x its power over 4 + 4 x damage (at most 1.5x)
  const h = newGame(5), fh = h.field, R = 160;
  arena(fh, R - 3);
  dig(fh, [50, 51], R + 1, R + 3);
  dig(fh, [80, 81], R + 1, R + 3);
  fh.blasts.push(50 * BLOCK + 8, (R + 2) * BLOCK + 8, 16, 0);              // TNT (power 0)
  fh.blasts.push(80 * BLOCK + 8, (R + 2) * BLOCK + 8, 16, 4);              // a bomb of power 4
  h.step(DT);
  assert.equal(fh.strain[R * BW + 50], 60);
  assert.equal(fh.strain[R * BW + 80], 60 * Math.min(1.5, 4 / (4 + 4 * h.eco.damage)));
  fh.blasts.push(80 * BLOCK + 8, (R + 2) * BLOCK + 8, 16, 1e6);             // a huge bomb: 1.5x, and capped
  for (let i = 0; i < 4; i++) { fh.blasts.push(80 * BLOCK + 8, (R + 2) * BLOCK + 8, 16, 1e6); h.step(DT); }
  assert.equal(fh.strain[R * BW + 80], STRAIN.SHOCK_CAP);
  // a quake: +120 over its whole patch, its aftershock +60
  const q = newGame(5), fq = q.field;
  arena(fq, R - 3);
  dig(fq, [50, 51], R + 1);
  q.quake(1, { x0: 40 * BLOCK, y0: (R - 5) * BLOCK, x1: 60 * BLOCK, y1: (R + 5) * BLOCK });
  assert.equal(fq.strain[R * BW + 50], 120);
  q.quake(0.5, { x0: 40 * BLOCK, y0: (R - 5) * BLOCK, x1: 60 * BLOCK, y1: (R + 5) * BLOCK });
  assert.equal(fq.strain[R * BW + 51], 180);
});

/** Builds a 3-row stone slab over columns 40..59 resting 3 rows above floor row `row` (open under it) and drops
 *  it as a wild cave-in. Returns its cave-in id. */
function dropSlab(g, row, x0 = 40, x1 = 59) {
  const f = g.field;
  for (let y = row - 8; y < row; y++) for (let x = x0 - 2; x <= x1 + 2; x++) f.setBlock(x, y, AIR, 0);
  for (let y = row - 6; y <= row - 4; y++) for (let x = x0; x <= x1; x++) f.setBlock(x, y, STONE, 20);
  const s = f.classify((row - 4) * BW + 50);
  f.fail(s, true);
  return f.caveSeq;
}

test('a slab falling 3 rows onto an armed seal drains at most 15% of its pool, per cave-in', () => {
  const g = armed();
  const s = g.seals[0], f = g.field;
  dropSlab(g, ROW);
  const notes = play(g, 3, { types: ['sealHit'] });
  const lost = s.max - s.hp;
  assert.ok(notes.length > 0, 'it clanged');
  assert.ok(lost > 0, 'the impact hurt the seal');
  assert.ok(lost <= Math.floor(IMPACT_CAP * s.max), `lost ${lost} of ${s.max}`);
  for (let x = 40; x <= 59; x++) assert.equal(f.block(x, ROW), SEAL, 'the seal itself still stands');
  assert.equal(g.impactDealt.size, 0, 'the tally is forgotten once it has all landed');
  // the next cave-in can take its own 15%
  for (let y = ROW - 8; y < ROW; y++) for (let x = 38; x <= 61; x++) f.setBlock(x, y, AIR, 0);
  dropSlab(g, ROW);
  play(g, 3);
  assert.ok(s.max - s.hp > lost, 'a second cave-in hurt it too');
  assert.ok(s.max - s.hp <= 2 * Math.floor(IMPACT_CAP * s.max));
});

test('a seal that is not armed only flashes, and a slab that falls 1 row does nothing', () => {
  const g = newGame(), f = g.field;
  dropSlab(g, ROW);
  const notes = play(g, 3, { types: ['sealHit'] });
  assert.equal(notes.length, 0);
  assert.ok(!g.seals[0]);
  // one row: no impact on an armed seal either
  const h = armed(), fh = h.field, s = h.seals[0];
  for (let y = ROW - 8; y < ROW; y++) for (let x = 38; x <= 61; x++) fh.setBlock(x, y, AIR, 0);
  for (let y = ROW - 4; y <= ROW - 2; y++) for (let x = 40; x <= 59; x++) fh.setBlock(x, y, STONE, 20);
  fh.fail(fh.classify((ROW - 2) * BW + 50), true);
  play(h, 3);
  assert.equal(s.hp, s.max);
});

test('a slab falling onto an open boss gate hits its pool (capped too); a locked gate takes nothing', () => {
  for (const open of [false, true]) {
    const g = newGame(), f = g.field, row = GATES[0].row, gt = g.gates[0];
    f.gateOpen[0] = open;
    dropSlab(g, row);
    play(g, 3);
    if (open) assert.ok(gt.hp < gt.max && gt.max - gt.hp <= Math.floor(IMPACT_CAP * gt.max), `gate lost ${gt.max - gt.hp}`);
    else assert.equal(gt.hp, gt.max);
  }
});

test('a falling slab splashes into a pool once per cave-in', () => {
  const g = newGame(5), f = g.field, R = 160;
  arena(f, R - 3);
  dig(f, range(40, 59), R + 1, R + 8);
  for (let y = R + 5; y <= R + 8; y++) for (let x = 40; x <= 59; x++) f.setBlock(x, y, WATER, 8);
  f.active.clear();
  f.fail(f.classify(R * BW + 50), true);
  let splashes = 0;
  for (let i = 0; i < 60; i++) { f.settle(); splashes += f.splashAt.length / 2; f.splashAt.length = 0; }
  assert.equal(splashes, 1, 'one splash');
  assert.equal(f.splashed.size, 0, 'forgotten once the slab is down');
});

test('a buried cannon stops firing and starts again once dug out', () => {
  const g = newGame(), f = g.field;
  g.eco.coins = 1e9; g.eco.buy('cannon');
  assert.equal(g.toggleCannon(60 * BLOCK + 8, 8, 'ball'), 'placed');
  const c = g.cannons[0], bx = Math.floor(c.x / BLOCK), by = Math.floor(c.y / BLOCK);
  play(g, 3);
  assert.ok(c.fired > 0, 'it fires');
  f.setBlock(bx, by, STONE_RUBBLE, 5);
  f.setBlock(bx, by + 1, STONE, 50); // something to rest on
  const n1 = play(g, 1, { types: ['buried', 'unburied'] });
  assert.deepEqual(n1.map((n) => n.type), ['buried']);
  assert.ok(c.buried);
  const fired = c.fired;
  play(g, 8);
  assert.equal(c.fired, fired, 'buried: it holds fire');
  assert.equal(g.cannons.length, 1, 'and it is still there');
  const snap = JSON.parse(JSON.stringify(g.snapshot(), (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)));
  assert.equal(snap.cannons[0].b, 1);
  f.breakBlock(bx, by, STONE_RUBBLE);
  const n2 = play(g, 1, { types: ['buried', 'unburied'] });
  assert.deepEqual(n2.map((n) => n.type), ['unburied']);
  play(g, 4);
  assert.ok(c.fired > fired, 'dug out: it fires again');
  const h = new Game(20261220);
  h.restore(snap);
  assert.ok(h.cannons[0].buried, 'saved as buried');
});

test('a robot buried in rubble digs itself out first', () => {
  const g = newGame(7), f = g.field;
  g.eco.coins = 1e9; g.eco.buy('miners');
  g.stepBots(0);
  const r = g.bots[0], bx = 60, by = 26;
  for (let y = 18; y < by; y++) f.setBlock(bx, y, AIR, 0);
  f.setBlock(bx, by, STONE, 500);
  f.setBlock(bx, by - 1, STONE_RUBBLE, 500);
  r.x = (bx + 0.5) * BLOCK; r.y = by * BLOCK - 8; r.vy = 0; r.cool = 0;
  g.stepBots(DT);
  const c = f.chunkOf(bx, by - 1), d = f.chunkOf(bx, by);
  assert.ok(f.hp[c.ci][c.bi] < 500, 'it hit the rubble on top of it');
  assert.equal(f.hp[d.ci][d.bi], 500, 'not the rock under its feet');
});

test('the tremor clock is saved; an older save without it starts over', () => {
  const g = armed(7);
  play(g, 5, { active: true });
  assert.ok(g.tremor.t > 0 && g.tremor.band === 0);
  const snap = JSON.parse(JSON.stringify(g.snapshot(), (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)));
  const h = new Game(7);
  h.restore(snap);
  assert.deepEqual(h.tremor, g.tremor);
  delete snap.tremor;
  const o = new Game(7);
  o.restore(snap);
  assert.deepEqual(o.tremor, { band: -1, t: -1, warn: 0 });
  assert.ok(floorQuota(0) > 0);
});

test('a tremor never finishes glowing rock that is still in the fog', () => {
  const g = newGame(5), f = g.field, R = 160;
  arena(f, R - 3);
  dig(f, range(50, 59), R + 1);         // two over-span runs (10 wide: over 1.125)
  dig(f, range(70, 79), R + 1);
  for (const x of [...range(50, 59), ...range(70, 79)]) { f.strain[R * BW + x] = 230; f.creakAt[R * BW + x] = 1; f.seen[R * BW + x] = 1; }
  for (const x of range(70, 79)) f.seen[R * BW + x] = 0;   // never seen: the player could not see it glow
  f.tick = 1000;
  f.shockRows(R - 3, R + 2, 35, STRAIN.FAIL);
  assert.equal(f.strain[R * BW + 50], STRAIN.FAIL);
  assert.equal(f.strain[R * BW + 70], STRAIN.SHOCK_CAP);
  f.strainStep(null, () => 1);
  assert.ok(f.drops.some((x) => x.x < 62 * BLOCK), 'the seen run gave way');
  assert.ok(!f.drops.some((x) => x.x > 65 * BLOCK), 'the one in the fog holds');
});
