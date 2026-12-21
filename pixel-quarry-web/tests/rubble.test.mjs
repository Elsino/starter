// Rubble tiers and slab plumbing: a falling slab carries its cave-in's flags, lands as the rubble of its own rock,
// and rubble heaps slide into slopes of about 45-60 degrees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame } from './helpers.mjs';
import { Game } from '../src/core/game.js';
import { looseFlags, looseFell, LOOSE_WILD, rubbleHp } from '../src/core/field.js';
import {
  AIR, BEDROCK, GRASS, TOPSOIL, CLAY, STONE, DEEP, MAGMA, GOLD, WATER, RUBBLE, CLAY_RUBBLE, STONE_RUBBLE, DEEP_RUBBLE, MAGMA_RUBBLE,
  RUBBLE_OF, FALLS, HP, VALUE, HARDNESS, STRAIN, isRubble, blockHp,
} from '../src/core/materials.js';
import { BW, BLOCK } from '../src/config.js';

const X0 = 20, X1 = 100, Y0 = 140, Y1 = 175;

/** A game with a closed box of air walled in bedrock (walls that never cave in): rows Y0..Y1, columns X0..X1. */
function box(seed = 5) {
  const g = newGame(seed), f = g.field;
  for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
    const wall = y === Y0 || y === Y1 || x === X0 || x === X1;
    f.setBlock(x, y, wall ? BEDROCK : AIR, wall ? 65535 : 0);
  }
  f.active.clear(); f.loose.clear(); f.watch.clear(); f.strain.fill(0);
  return g;
}

/** Runs the 20 Hz physics (cave-ins plus settle) until nothing moves. */
function settleAll(g, max = 3000) {
  const f = g.field;
  for (let t = 0; t < max; t++) {
    f.strainStep(g.rand); f.settle();
    if (!f.active.size && !f.watch.size && !f.loose.size) return t;
  }
  return max;
}

/** Column heights of the heap on the box floor. */
function heights(f) {
  const h = [];
  for (let x = X0 + 1; x < X1; x++) { let c = 0; for (let y = Y1 - 1; y > Y0 && f.block(x, y) !== AIR; y--) c++; h.push(c); }
  return h;
}

test('the rubble tiers: ids, falling, tier table, and never more value per hit than the host rock', () => {
  for (const [host, rub] of [[GRASS, RUBBLE], [TOPSOIL, RUBBLE], [CLAY, CLAY_RUBBLE], [STONE, STONE_RUBBLE], [DEEP, DEEP_RUBBLE], [MAGMA, MAGMA_RUBBLE]]) {
    assert.equal(RUBBLE_OF[host], rub);
    assert.ok(isRubble(rub) && FALLS[rub], `rubble ${rub} falls`);
    assert.ok(rub < 128, 'fits the fog encoding');
    assert.ok(VALUE[rub] / HP[rub] <= VALUE[host] / HP[host] + 1e-9, `rubble ${rub} pays at most what its host pays per hit`);
  }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  assert.deepEqual([CLAY_RUBBLE, STONE_RUBBLE, DEEP_RUBBLE, MAGMA_RUBBLE].map((id) => [HP[id], r3(VALUE[id]), HARDNESS[id]]),
    [[1, 0.15, 1], [2, 0.375, 1], [7, 0.9, 2], [15, 2.25, 2]]);
  assert.equal(HP[RUBBLE], 1); assert.ok(Math.abs(VALUE[RUBBLE] - 0.1) < 1e-6);
  assert.ok(!isRubble(STONE) && !isRubble(GOLD) && !isRubble(16) && !isRubble(21));
});

test('a slab block lands as the rubble of its own rock: packed when wild, loose when controlled; finds land whole', () => {
  const g = box(), f = g.field;
  const cases = [[GRASS, RUBBLE], [TOPSOIL, RUBBLE], [CLAY, CLAY_RUBBLE], [STONE, STONE_RUBBLE], [DEEP, DEEP_RUBBLE], [MAGMA, MAGMA_RUBBLE], [GOLD, GOLD]];
  cases.forEach(([id], i) => {
    for (const [j, wild] of [[0, true], [1, false]]) {
      const x = X0 + 2 + i * 4 + j * 2, y = Y0 + 3;
      f.setBlock(x, y, id, blockHp(id, y * BLOCK + 8) - 1);
      f.loose.set(y * BW + x, looseFlags(7, wild)); f.active.add(y * BW + x);
    }
  });
  settleAll(g);
  const yl = Y1 - 1, yc = yl * BLOCK + BLOCK / 2;
  cases.forEach(([id, rub], i) => {
    for (const [j, wild] of [[0, true], [1, false]]) {
      const x = X0 + 2 + i * 4 + j * 2, c = f.chunkOf(x, yl);
      assert.equal(f.block(x, yl), rub, `${id} lands as ${rub}`);
      const hp = f.hp[c.ci][c.bi];
      if (id === GOLD) assert.equal(hp, blockHp(GOLD, (Y0 + 3) * BLOCK + 8) - 1, 'a find keeps its health');
      else {
        const want = wild ? Math.min(blockHp(id, yc), blockHp(rub, yc) * STRAIN.PACKED) : blockHp(rub, yc) * STRAIN.LOOSE;
        assert.equal(hp, Math.max(1, Math.round(want)), `${rub} health (${wild ? 'wild' : 'controlled'})`);
        assert.equal(hp, rubbleHp(id, rub, yc, wild));
        assert.ok(hp <= blockHp(id, yc), 'never tougher than the rock it came from');
      }
      assert.equal(f.block(x, Y0 + 3), AIR);
    }
  });
  assert.equal(f.loose.size, 0);
});

test('a falling slab block carries its cave-in id and flags and counts the rows it fell', () => {
  const g = box(), f = g.field, x = 40, y = Y0 + 2;
  f.setBlock(x, y, STONE, 50);
  f.loose.set(y * BW + x, looseFlags(201, true)); f.active.add(y * BW + x);
  let seen = 0;
  for (let t = 0; t < 200 && f.loose.size; t++) {
    f.settle();
    for (const [k, v] of f.loose) {
      const rows = ((k / BW) | 0) - y;
      assert.equal(looseFell(v), rows, 'fell counts the rows fallen');
      assert.equal(v & 255, 201); assert.ok(v & LOOSE_WILD);
      seen = Math.max(seen, rows);
    }
  }
  assert.equal(seen, Y1 - 1 - y);
  assert.equal(f.block(x, Y1 - 1), STONE_RUBBLE);
  assert.equal(looseFell(looseFlags(1, true, false, 500)), 63, 'fell is capped at 63');
});

test('a ceiling that strains past FAIL caves in and leaves rubble of the ceiling rock', () => {
  const g = box(), f = g.field;
  // solid stone, with a 21-wide gap dug out of row 161: row 160 hangs over it, strains and falls in
  for (let y = Y0 + 1; y < Y1; y++) for (let x = X0 + 1; x < X1; x++) f.setBlock(x, y, STONE, 100);
  for (let x = 30; x <= 50; x++) f.breakBlock(x, 161, STONE);
  for (let t = 0; t < 400 && !f.loose.size; t++) f.strainStep(g.rand);
  assert.ok(f.loose.size >= 5, 'a slab broke loose');
  const ids = new Set([...f.loose.values()].map((v) => v & 255));
  assert.equal(ids.size, 1, 'one cave-in, one id');
  for (const v of f.loose.values()) assert.ok(v & LOOSE_WILD, 'nobody hit it: a wild cave-in');
  settleAll(g);
  let rubble = 0;
  for (let y = Y0 + 1; y < Y1; y++) for (let x = 30; x <= 50; x++) {
    const id = f.block(x, y);
    assert.ok(id === AIR || id === STONE || id === STONE_RUBBLE, `only stone and its rubble (${id})`);
    if (id === STONE_RUBBLE) {
      rubble++;
      const c = f.chunkOf(x, y);
      // wild: packed for the row it landed on (the heap climbs above the gap as the shaft caves in upward)
      const hp = f.hp[c.ci][c.bi];
      assert.ok(hp >= rubbleHp(STONE, STONE_RUBBLE, Y0 * BLOCK, true) && hp <= rubbleHp(STONE, STONE_RUBBLE, y * BLOCK + BLOCK, true), `wild: packed (${hp} at ${x},${y})`);
    }
  }
  assert.ok(rubble >= 5, `the slab landed as stone rubble (${rubble})`);
});

test('rubble poured on one spot slides into a heap of about 45-60 degrees, the same way every time', () => {
  const pour = (flip) => {
    const g = box(), f = g.field, cx = 60;
    f.flip = flip;
    let n = 0;
    for (let t = 0; t < 6000; t++) {
      if (t % 3 === 0 && n < 120 && f.block(cx, Y0 + 1) === AIR) { f.setBlock(cx, Y0 + 1, STONE_RUBBLE, 4); f.active.add((Y0 + 1) * BW + cx); n++; }
      f.settle();
      if (n >= 120 && !f.active.size) break;
    }
    return heights(f);
  };
  for (const flip of [1, 2, 3, 4]) {
    const h = pour(flip), top = Math.max(...h), width = h.filter((v) => v > 0).length;
    assert.equal(h.reduce((a, b) => a + b, 0), 120, 'no rubble lost');
    const angle = (Math.atan(top / (width / 2)) * 180) / Math.PI;
    assert.ok(angle >= 42 && angle <= 62, `heap angle ${angle.toFixed(1)} (heights ${h.filter((v) => v).join(',')})`);
    for (let i = 1; i < h.length; i++) assert.ok(Math.abs(h[i] - h[i - 1]) <= 5, 'no sheer cliffs');
    assert.deepEqual(pour(flip), h, 'the same seed gives the same heap');
  }
});

test('rubble tumbles off a step into water, sand never does', () => {
  for (const [id, into] of [[STONE_RUBBLE, true], [7, false]]) {
    const g = box(), f = g.field, x = 50, y = Y1 - 2;
    f.setBlock(x, y + 1, STONE, 100);           // a step
    f.setBlock(x + 1, y + 1, WATER, 8);          // water beside its foot
    f.setBlock(x - 1, y + 1, STONE, 100); f.setBlock(x - 1, y, STONE, 100); // walled on the left
    f.setBlock(x, y, id, 2);
    f.active.add(y * BW + x);
    for (let t = 0; t < 40; t++) { f.active.add(y * BW + x); f.settle(); if (f.block(x, y) !== id) break; }
    assert.equal(f.block(x + 1, y + 1) === id, into, `${id} ${into ? 'tumbles' : 'stays'}`);
  }
});

test('falling slab blocks survive a save', () => {
  const g = box(11), f = g.field, x = 70;
  for (let i = 0; i < 3; i++) { f.setBlock(x + i, Y0 + 2, CLAY, 9); f.loose.set((Y0 + 2) * BW + x + i, looseFlags(33 + i, i !== 1, i === 1, i)); f.active.add((Y0 + 2) * BW + x + i); }
  const snap = JSON.parse(JSON.stringify(g.snapshot(), (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)));
  for (const c of snap.chunks) { c.mat = Uint8Array.from(c.mat); c.hp = Uint16Array.from(c.hp); c.wear = Uint8Array.from(c.wear); }
  assert.deepEqual(snap.loose, [...f.loose]);
  const h = new Game(11);
  h.restore(snap); h.generateAll();
  assert.deepEqual([...h.field.loose], [...f.loose]);
  { const o = new Game(11); o.restore({ ...snap, caveSeq: 77 }); assert.equal(o.field.caveSeq, 77, 'the cave-in counter comes back'); }
  for (let t = 0; t < 200 && h.field.loose.size; t++) h.field.settle();
  const yl = Y1 - 1, hpAt = (i) => { const c = h.field.chunkOf(x + i, yl); return h.field.hp[c.ci][c.bi]; };
  for (let i = 0; i < 3; i++) assert.equal(h.field.block(x + i, yl), CLAY_RUBBLE);
  const yc = yl * BLOCK + 8, packed = rubbleHp(CLAY, CLAY_RUBBLE, yc, true), loose = rubbleHp(CLAY, CLAY_RUBBLE, yc, false);
  assert.deepEqual([hpAt(0), hpAt(1), hpAt(2)], [packed, loose, packed]);
  // a save from before slabs were saved (no loose) and junk entries both load
  const old = { ...snap }; delete old.loose;
  assert.doesNotThrow(() => { const o = new Game(11); o.restore(old); });
  assert.doesNotThrow(() => { const o = new Game(11); o.restore({ ...snap, loose: [null, [1.5, 2], ['a', 1], [-1, 3], 7] }); assert.equal(o.field.loose.size, 0); });
});

test('a slab block broken in mid-air leaves nothing behind, and what falls into its place stays itself', () => {
  const g = box(), f = g.field, y = Y0 + 2;
  for (let x = 30; x <= 34; x++) { f.setBlock(x, y, STONE, 50); f.loose.set(y * BW + x, looseFlags(9, true)); f.active.add(y * BW + x); }
  f.setBlock(32, y - 1, WATER, 6); f.active.add((y - 1) * BW + 32);
  for (let t = 0; t < 3; t++) f.settle();
  for (const x of [31, 32]) { const k = [...f.loose.keys()].find((k) => k % BW === x); f.breakBlock(x, (k / BW) | 0, STONE); }
  settleAll(g);
  const count = {};
  for (let yy = Y0 + 1; yy < Y1; yy++) for (let x = X0 + 1; x < X1; x++) { const id = f.block(x, yy); if (id) count[id] = (count[id] || 0) + 1; }
  assert.deepEqual(count, { [STONE_RUBBLE]: 3, [WATER]: 1 }, 'three slab blocks land, the water stays water, no rubble out of thin air');
  assert.equal(f.loose.size, 0);
});
