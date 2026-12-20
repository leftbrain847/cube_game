// cube_runner — pure game simulation (no DOM, no three.js).
// Everything tunable lives in CONFIG so it can be reconfigured at any granularity.
// Coordinates: the ship flies toward +z. x is lateral (+x = right on screen).

export const CONFIG = {
  ship: {
    radius: 0.7,        // collision circle (forgiving vs. the ~1.9 wide model)
    maxLateral: 24,     // top sideways speed, units/s
    accel: 110,         // how fast steering reaches top sideways speed
    friction: 9,        // how fast sideways speed bleeds off with no input
    bankMax: 0.62       // radians of roll at full sideways speed
  },
  speed: { base: 36, perLevel: 5.5, rampInLevel: 6, max: 82 },
  field: {
    halfWidth: 72,      // cubes spawn within ±halfWidth of the ship
    viewAhead: 230,     // how far ahead the field is generated
    rowGap: 6,          // scatter row spacing
    cleanupBehind: 14,
    safeStart: 110,     // no cubes in the first stretch of a run
    lane: { width: 7.5, reach: 0.5, sweepMin: 14, sweepMax: 38 }, // hidden always-open lane; sweeps side to side, ignoring the ship
    blocker: { minRows: 4, maxRows: 7 } // every few rows a cube is dropped right on the ship's line: no flying straight
  },
  cube: { minHalf: 0.8, maxHalf: 1.5, wallHalf: 1.0 },
  level: { length: 2600 },             // distance units per level
  density: { base: 0.042, perLevel: 0.009, max: 0.11 }, // cubes per unit width per row
  patterns: {
    start: 0.42, end: 0.74,            // portion of a level that runs a pattern (from level 2 on)
    clear: 26,                         // empty run-in/run-out around a pattern
    walls: { gap: 14, gapWidth: 8.5, gapMin: 6.2, shrink: 0.4, reach: 0.55, spread: 42 },
    corridor: { rowGap: 3.2, width: 9.5, widthMin: 7.2, shrink: 0.35, amp: 16, reach: 0.5 }
  },
  scoring: { perUnit: 0.1, nearMiss: 25, nearMissMargin: 1.0, comboWindow: 1.6, comboMax: 5 }
};

// Small, fast, seedable RNG (mulberry32).
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const levelAt = (z, cfg = CONFIG) => Math.max(0, Math.floor(z / cfg.level.length));

export function speedAt(z, cfg = CONFIG) {
  const lv = levelAt(z, cfg);
  const frac = Math.max(0, z / cfg.level.length - lv);
  return Math.min(cfg.speed.max, cfg.speed.base + cfg.speed.perLevel * lv + cfg.speed.rampInLevel * frac);
}

// Which pattern (if any) runs at a given level. Level index 0 is "Level 1".
export function patternFor(level) {
  if (level === 0) return 'scatter';
  if (level === 1) return 'walls';
  if (level === 2) return 'corridor';
  return level % 2 ? 'walls' : 'corridor';
}

// Most lateral distance the ship can safely cover over dz at the speed found at z.
export function reachable(dz, z, share, cfg = CONFIG) {
  return cfg.ship.maxLateral * (dz / speedAt(z, cfg)) * share;
}

export function createState(seed = (Math.random() * 2 ** 32) >>> 0, cfg = CONFIG) {
  const rng = makeRng(seed), side = rng() < 0.5 ? -1 : 1;
  return {
    cfg, seed, rng,
    t: 0, px: 0, pz: 0, vx: 0, steer: 0,
    speed: cfg.speed.base, level: 0,
    distScore: 0, bonus: 0, nearMisses: 0, combo: 0, comboT: 0,
    alive: true, cubes: [], nextId: 1,
    genZ: cfg.field.safeStart,
    pat: null,          // active pattern generator state
    lane: side * 12,    // x of the guaranteed open lane in scatter rows
    laneTarget: side * 12,      // where the lane is sweeping toward
    blockIn: 2,         // rows until the next on-line blocker
    walls: []           // log of wall/corridor gaps (for tests and debugging)
  };
}

export const score = (s) => Math.floor(s.distScore + s.bonus);

function addCube(s, x, z, h, kind) {
  s.cubes.push({ id: s.nextId++, x, z, h, kind, tint: s.rng(), passed: false });
}

// ---- field generation -------------------------------------------------------

function scatterRow(s, z) {
  const { cfg, rng } = s;
  const lv = levelAt(z, cfg);
  const d = Math.min(cfg.density.max, cfg.density.base + cfg.density.perLevel * lv);
  const width = cfg.field.halfWidth * 2;
  const n = Math.round(d * width * (0.6 + rng() * 0.8));
  // sweep the open lane between random targets that never follow the ship
  const Ln = cfg.field.lane, reach = reachable(cfg.field.rowGap, z, Ln.reach, cfg);
  if (Math.abs(s.laneTarget - s.lane) < reach) {
    const side = rng() < 0.5 ? -1 : 1;
    s.laneTarget = s.lane + side * (Ln.sweepMin + rng() * (Ln.sweepMax - Ln.sweepMin));
  }
  s.lane += clamp(s.laneTarget - s.lane, -reach, reach);
  s.laneLog?.push({ z, x: s.lane });
  for (let i = 0; i < n; i++) {
    const h = cfg.cube.minHalf + rng() * (cfg.cube.maxHalf - cfg.cube.minHalf);
    const x = s.px - cfg.field.halfWidth + rng() * width;
    if (Math.abs(x - s.lane) < h + Ln.width / 2) continue;
    addCube(s, x, z + (rng() - 0.5) * cfg.field.rowGap * 0.8, h, 'scatter');
  }
  // blocker: a cube on the line the ship is flying right now (unless that is the open lane)
  if (--s.blockIn <= 0) {
    const B = cfg.field.blocker;
    s.blockIn = B.minRows + Math.floor(rng() * (B.maxRows - B.minRows + 1));
    const h = cfg.cube.minHalf + rng() * (cfg.cube.maxHalf - cfg.cube.minHalf);
    const x = s.px + (rng() - 0.5) * 0.8;
    if (Math.abs(x - s.lane) >= h + Ln.width / 2) addCube(s, x, z, h, 'scatter');
  }
}

// A solid row of wall cubes with one opening [gx - w/2, gx + w/2].
function wallRow(s, z, gx, w) {
  const { cfg } = s;
  const h = cfg.cube.wallHalf, step = h * 2;
  const lo = Math.min(gx, s.px) - cfg.field.halfWidth;
  const hi = Math.max(gx, s.px) + cfg.field.halfWidth;
  for (let x = Math.floor(lo / step) * step; x <= hi; x += step) {
    if (x + h > gx - w / 2 && x - h < gx + w / 2) continue; // keep the opening clear
    addCube(s, x, z, h, 'wall');
  }
  s.walls.push({ z, gx, w });
}

function patternBounds(level, cfg) {
  const L = cfg.level.length;
  return [level * L + cfg.patterns.start * L, level * L + cfg.patterns.end * L];
}

function genRow(s) {
  const { cfg, rng } = s;
  const z = s.genZ;
  const lv = levelAt(z, cfg);
  const kind = patternFor(lv);
  const [p0, p1] = patternBounds(lv, cfg);
  const P = cfg.patterns;

  if (kind !== 'scatter' && z >= p0 - P.clear && z < p1 + P.clear) {
    if (z < p0 || z >= p1) {
      // run-in / run-out: hold the open lane still, and hand it over to/from the pattern's gap so the
      // guaranteed path stays continuous across the switch (scatter lane -> first gap -> scatter lane)
      if (s.pat) { s.lane = s.laneTarget = s.pat.gx; s.pat = null; }
      s.genZ += cfg.field.rowGap; return;
    }

    if (!s.pat || s.pat.level !== lv) {
      s.pat = { level: lv, kind, anchor: s.lane, gx: s.lane, n: 0, phase: rng() * Math.PI * 2, z0: z };
    }
    const pat = s.pat;
    const tier = lv - 1;

    if (kind === 'walls') {
      const W = P.walls;
      const wFull = Math.max(W.gapMin, W.gapWidth - W.shrink * tier);
      const w = pat.n < 3 ? wFull + (3 - pat.n) * 6 : wFull; // first walls open wide
      if (pat.n > 0) {
        const maxShift = reachable(W.gap, z, W.reach, cfg);
        pat.gx = clamp(pat.gx + (rng() * 2 - 1) * maxShift, pat.anchor - W.spread, pat.anchor + W.spread);
      }
      wallRow(s, z, pat.gx, w);
      pat.n++;
      s.genZ += W.gap;
      return;
    }

    // corridor: tight rows whose opening follows a smooth, always-flyable wave
    const C = P.corridor;
    const w = Math.max(C.widthMin, C.width - C.shrink * tier);
    const slope = reachable(1, z, C.reach, cfg);           // max dx per dz
    const freq = slope / C.amp;                             // wave slope amp*freq <= slope
    const target = pat.anchor + C.amp * (Math.sin((z - pat.z0) * freq + pat.phase) - Math.sin(pat.phase));
    const lim = reachable(C.rowGap, z, C.reach, cfg);       // hard cap per row, always flyable
    if (pat.n > 0) pat.gx += clamp(target - pat.gx, -lim, lim);
    const wide = pat.n < 4 ? (4 - pat.n) * 4 : 0;
    wallRow(s, z, pat.gx, w + wide);
    pat.n++;
    s.genZ += C.rowGap;
    return;
  }

  scatterRow(s, z);
  s.genZ += cfg.field.rowGap;
}

export function fillField(s) {
  const lim = s.pz + s.cfg.field.viewAhead;
  while (s.genZ < lim) genRow(s);
}

// ---- collision --------------------------------------------------------------

export function hits(px, pz, r, c) {
  const dx = Math.max(Math.abs(px - c.x) - c.h, 0);
  const dz = Math.max(Math.abs(pz - c.z) - c.h, 0);
  return dx * dx + dz * dz < r * r;
}

// ---- step -------------------------------------------------------------------
// input.steer in [-1, 1]. Returns an array of events: {type:'level'|'near'|'crash', ...}

export function step(s, input, dtIn) {
  const ev = [];
  if (!s.alive) return ev;
  const { cfg } = s;
  const dtAll = Math.min(dtIn, 0.05);
  const subs = Math.max(1, Math.ceil(dtAll / (1 / 150)));
  const dt = dtAll / subs;
  const steer = clamp(input.steer || 0, -1, 1);
  s.steer = steer;

  for (let k = 0; k < subs && s.alive; k++) {
    s.t += dt;
    s.speed = speedAt(s.pz, cfg);
    const target = steer * cfg.ship.maxLateral;
    const rate = steer !== 0 ? cfg.ship.accel : cfg.ship.friction * cfg.ship.maxLateral;
    const dv = target - s.vx;
    s.vx += clamp(dv, -rate * dt, rate * dt);
    s.px += s.vx * dt;
    s.pz += s.speed * dt;
    s.distScore += s.speed * dt * cfg.scoring.perUnit;

    const lv = levelAt(s.pz, cfg);
    if (lv !== s.level) { s.level = lv; ev.push({ type: 'level', level: lv }); }

    if (s.comboT > 0) { s.comboT -= dt; if (s.comboT <= 0) s.combo = 0; }

    const r = cfg.ship.radius;
    for (const c of s.cubes) {
      if (c.z - c.h > s.pz + r) continue;
      if (!c.passed && c.z + c.h < s.pz - r) {
        c.passed = true;
        const gap = Math.abs(s.px - c.x) - c.h - r;
        if (gap < cfg.scoring.nearMissMargin && gap >= 0) {
          s.combo = Math.min(cfg.scoring.comboMax, s.combo + 1);
          s.comboT = cfg.scoring.comboWindow;
          const pts = cfg.scoring.nearMiss * s.combo;
          s.bonus += pts; s.nearMisses++;
          ev.push({ type: 'near', pts, combo: s.combo, x: c.x, z: c.z });
        }
        continue;
      }
      if (!c.passed && hits(s.px, s.pz, r, c)) {
        s.alive = false;
        ev.push({ type: 'crash', cube: c });
        break;
      }
    }
  }

  const behind = s.pz - cfg.field.cleanupBehind;
  if (s.cubes.length && s.cubes[0].z < behind) s.cubes = s.cubes.filter((c) => c.z >= behind);
  fillField(s);
  return ev;
}
