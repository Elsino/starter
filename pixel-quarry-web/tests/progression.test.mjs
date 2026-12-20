import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, clear } from './helpers.mjs';
import { FLOORS, NODE, SEAL, GATE, floorQuota, NODES_NEEDED } from '../src/core/materials.js';

test('every floor has three stability nodes inside its band', () => {
  const g = newGame();
  FLOORS.forEach((fl, k) => {
    const [top, bot] = g.bandRows(k);
    assert.equal(g.nodes[k].length, 3);
    for (const n of g.nodes[k]) {
      assert.equal(g.field.block(n.bx, n.by), NODE, `node of floor ${k} is generated`);
      assert.ok(n.by >= top && n.by < bot, `node row ${n.by} in band ${top}-${bot}`);
    }
    const xs = g.nodes[k].map((n) => n.bx).sort((a, b) => a - b);
    assert.ok(xs[1] - xs[0] > 15 && xs[2] - xs[1] > 15, 'nodes are spread across the field');
  });
});

test('a floor needs the quota AND two nodes', () => {
  const g = newGame();
  const [top, bot] = g.bandRows(0);
  clear(g, top, bot);                       // everything dug out except the nodes
  g.checkFloor();
  assert.equal(g.floor, 0, 'still sealed while every node stands');
  assert.ok(g.floorPct >= floorQuota(0));
  g.field.breakBlock(g.nodes[0][0].bx, g.nodes[0][0].by, NODE);
  g.checkFloor();
  assert.equal(g.floor, 0, 'one node is not enough');
  g.field.breakBlock(g.nodes[0][1].bx, g.nodes[0][1].by, NODE);
  g.checkFloor();
  // two nodes and the quota arm the seal: it does not open by itself, it has to be broken
  assert.equal(g.floor, 0, 'the seal arms, the floor is not open yet');
  assert.equal(g.field.block(60, FLOORS[0].row), SEAL, 'the seal is still there');
  assert.ok(g.floorNeeds().armed, 'armed');
  for (let i = 0; i < 100000 && g.floor === 0; i++) { g.field.hitBlock(60, FLOORS[0].row, 50); g.step(1 / 60); }
  assert.ok(g.floor >= 1, 'breaking the armed seal opens the floor');
  assert.notEqual(g.field.block(60, FLOORS[0].row), SEAL, 'the seal is gone');
});

test('two nodes without the quota do not open a floor', () => {
  const g = newGame();
  for (const n of g.nodes[0].slice(0, NODES_NEEDED)) g.field.breakBlock(n.bx, n.by, NODE);
  g.checkFloor();
  assert.equal(g.floor, 0);
});

test('seals and locked gates cannot be damaged', () => {
  const g = newGame();
  assert.equal(g.field.hitBlock(60, FLOORS[0].row, 1e6), 0);
  assert.equal(g.field.block(60, FLOORS[0].row), SEAL);
  const gate = FLOORS.find((f) => f.gate === 0);
  g.field.hitBlock(60, gate.row, 1e6);
  g.step(1 / 60);
  assert.equal(g.gates[0].hp, g.gates[0].max, 'gate health untouched while locked');
  assert.equal(g.field.block(60, gate.row), GATE);
});

test('clearing more of a band pays the bonus once', () => {
  const g = newGame();
  const [top, bot] = g.bandRows(0);
  clear(g, top, bot);
  const before = g.eco.coins;
  g.checkFloor(); g.checkFloor();
  const paid = g.stats.bandBonus[0];
  assert.equal(paid, 2, 'both the 65% and 90% bonuses');
  const after = g.eco.coins;
  g.checkFloor();
  assert.ok(after > before);
  assert.equal(g.eco.coins, after, 'not paid twice');
});
