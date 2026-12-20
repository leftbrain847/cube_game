import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, createState, step, fillField, hits, speedAt, reachable, levelAt, patternFor, score } from '../game/sim.js';

const run = (s, steerFn, seconds, dt = 1 / 60) => {
  const events = [];
  for (let t = 0; t < seconds && s.alive; t += dt) events.push(...step(s, { steer: steerFn(s) }, dt));
  return events;
};

test('same seed gives the same field', () => {
  const a = createState(42), b = createState(42);
  fillField(a); fillField(b);
  assert.deepEqual(a.cubes.map((c) => [c.x, c.z, c.h]), b.cubes.map((c) => [c.x, c.z, c.h]));
});

test('no cubes inside the safe start stretch', () => {
  for (let seed = 1; seed < 30; seed++) {
    const s = createState(seed); fillField(s);
    assert.ok(s.cubes.every((c) => c.z - c.h > CONFIG.field.safeStart - CONFIG.field.rowGap));
  }
});

test('circle vs box collision', () => {
  const c = { x: 0, z: 10, h: 1 };
  assert.ok(hits(0, 10, 0.7, c));
  assert.ok(hits(1.5, 10, 0.7, c));
  assert.ok(!hits(1.8, 10, 0.7, c));
  assert.ok(!hits(1.6, 11.6, 0.7, c)); // corner: distance ~0.85 > 0.7
});

test('flying straight into a cube crashes; nothing happens after', () => {
  const s = createState(7);
  s.cubes.push({ id: -1, x: 0, z: 30, h: 1, kind: 'test', tint: 0, passed: false });
  const ev = run(s, () => 0, 5);
  assert.equal(s.alive, false);
  assert.ok(ev.some((e) => e.type === 'crash'));
  const pz = s.pz; step(s, { steer: 1 }, 0.1);
  assert.equal(s.pz, pz);
});

test('large frame time cannot tunnel through a thin cube', () => {
  const s = createState(3);
  s.pz = CONFIG.level.length * 12; s.genZ = 1e12; // deep enough that speedAt() is at max
  assert.equal(speedAt(s.pz), CONFIG.speed.max);
  s.cubes.push({ id: -1, x: 0, z: s.pz + 20, h: 0.8, kind: 'test', tint: 0, passed: false });
  for (let i = 0; i < 40 && s.alive; i++) step(s, { steer: 0 }, 0.25); // clamped to 0.05, substepped
  assert.equal(s.alive, false);
});

test('grazing a cube counts as a near miss with combo', () => {
  const s = createState(9);
  s.cubes.push({ id: -1, x: 2.2, z: 30, h: 1, kind: 'test', tint: 0, passed: false });
  s.cubes.push({ id: -2, x: -2.2, z: 34, h: 1, kind: 'test', tint: 0, passed: false });
  s.genZ = 1e9; // no generated field in this test
  const ev = run(s, () => 0, 2);
  const near = ev.filter((e) => e.type === 'near');
  assert.equal(s.alive, true);
  assert.equal(near.length, 2);
  assert.equal(near[1].combo, 2);
  assert.equal(s.bonus, CONFIG.scoring.nearMiss * 3);
});

test('steering moves the ship and is capped', () => {
  const s = createState(11); s.genZ = 1e9;
  run(s, () => 1, 2);
  assert.ok(s.px > 30);
  assert.ok(s.vx <= CONFIG.ship.maxLateral + 1e-9);
});

test('speed rises with level and is capped', () => {
  assert.ok(speedAt(0) < speedAt(CONFIG.level.length));
  assert.equal(speedAt(CONFIG.level.length * 40), CONFIG.speed.max);
});

test('level 1 is scatter, then walls and corridors alternate', () => {
  assert.equal(patternFor(0), 'scatter');
  assert.equal(patternFor(1), 'walls');
  assert.equal(patternFor(2), 'corridor');
  assert.ok(['walls', 'corridor'].includes(patternFor(7)));
});

// Fairness: every opening in walls/corridors must be reachable from the previous one
// and wide enough for the ship, at every level, for many seeds.
test('wall and corridor openings are always flyable', () => {
  const r = CONFIG.ship.radius;
  for (let seed = 1; seed <= 25; seed++) {
    const s = createState(seed);
    // Fly the generator through 8 levels without simulating collisions.
    for (s.pz = 0; s.pz < CONFIG.level.length * 8; s.pz += 50) fillField(s);
    assert.ok(s.walls.length > 50, 'patterns were generated');
    for (let i = 1; i < s.walls.length; i++) {
      const a = s.walls[i - 1], b = s.walls[i];
      assert.ok(b.w - 2 * r >= 4.5, `opening too tight: ${b.w}`);
      if (b.z - a.z > 40) continue; // different pattern
      const need = Math.abs(b.gx - a.gx);
      const can = reachable(b.z - a.z, b.z, 0.6);
      assert.ok(need <= can + 1e-9, `seed ${seed} z ${b.z}: shift ${need.toFixed(2)} > reach ${can.toFixed(2)}`);
    }
  }
});

// Autopilot check: a simple look-ahead pilot survives the whole first wall section,
// which proves the patterns are flyable with real steering dynamics, not just on paper.
test('a simple autopilot clears the walls and corridors of levels 2-5', () => {
  for (const lvl of [1, 2, 3, 4]) for (let seed = 1; seed <= 6; seed++) {
    const s = createState(seed);
    const L = CONFIG.level.length;
    const p0 = L * (lvl + CONFIG.patterns.start);
    s.pz = p0 - 120; s.genZ = p0 - 26; s.cubes = []; s.level = lvl;
    const pilot = (st) => {
      const ahead = st.walls.find((w) => w.z > st.pz + 1);
      if (!ahead || ahead.z - st.pz > 120) return 0;
      const d = ahead.gx - st.px;
      return Math.max(-1, Math.min(1, d / 1.5 - st.vx * 0.06));
    };
    run(s, pilot, (L * 0.32 + 110) / speedAt(s.pz));
    assert.ok(s.alive, `level ${lvl + 1} seed ${seed} crashed at z ${s.pz.toFixed(0)}`);
    assert.ok(levelAt(s.pz) === lvl);
  }
});

test('score combines distance and bonus', () => {
  const s = createState(1); s.distScore = 10.7; s.bonus = 50;
  assert.equal(score(s), 60);
});

test('scatter always keeps a flyable open lane', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const s = createState(seed); s.laneLog = [];
    for (s.pz = 0; s.pz < CONFIG.level.length * 0.9; s.pz += 30) fillField(s);
    const L = s.laneLog;
    assert.ok(L.length > 100);
    for (let i = 1; i < L.length; i++) {
      assert.ok(Math.abs(L[i].x - L[i - 1].x) <= reachable(L[i].z - L[i - 1].z, L[i].z, 0.5) + 1e-9);
    }
    for (const c of s.cubes) {
      if (c.kind !== 'scatter') continue;
      const row = L.reduce((a, b) => (Math.abs(b.z - c.z) < Math.abs(a.z - c.z) ? b : a));
      assert.ok(Math.abs(c.x - row.x) >= c.h + CONFIG.field.lane.width / 2 - 1e-9);
    }
  }
});

test('you cannot fly straight: no input crashes within a few seconds', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const s = createState(seed);
    const startSafe = CONFIG.field.safeStart / CONFIG.speed.base;
    let t = 0;
    while (s.alive && t < 30) { step(s, { steer: 0 }, 1 / 60); t += 1 / 60; }
    assert.equal(s.alive, false, `seed ${seed} survived 30s without steering`);
    assert.ok(t - startSafe < 8, `seed ${seed}: straight flight lasted ${(t - startSafe).toFixed(1)}s past the start`);
  }
});

test('the open lane hands over to the first wall gap and back (no unreachable switch)', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const s = createState(seed); s.laneLog = [];
    for (s.pz = 0; s.pz < CONFIG.level.length * 5; s.pz += 40) fillField(s);
    const L = CONFIG.level.length;
    for (let lv = 1; lv < 5; lv++) {
      const p0 = L * (lv + CONFIG.patterns.start), p1 = L * (lv + CONFIG.patterns.end);
      const before = s.laneLog.filter((r) => r.z < p0).at(-1);
      const walls = s.walls.filter((w) => w.z >= p0 && w.z < p1);
      const after = s.laneLog.find((r) => r.z >= p1);
      assert.equal(walls[0].gx, before.x, `seed ${seed} level ${lv + 1}: first gap starts on the lane`);
      const reach = reachable(after.z - walls.at(-1).z, after.z, 0.5);
      assert.ok(Math.abs(after.x - walls.at(-1).gx) <= reach + 1e-9, `seed ${seed} level ${lv + 1}: lane resumes from the last gap`);
    }
  }
});
