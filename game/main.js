// cube_runner — rendering, input, audio and UI. Game rules live in sim.js.
import * as THREE from '../vendor/three.module.min.js';
import { CONFIG, createState, step, fillField, score, patternFor } from './sim.js';

// ---- look: one palette per level, cycling -----------------------------------
const PALETTES = [
  { name: 'Paper',  skyTop: '#f3cfae', sky: '#fbf6ee', ground: '#ece5d7', cube: '#ff5a36', ship: '#1b1b22', trim: '#ff5a36', ink: '#1b1b22', glow: 0,    light: 1 },
  { name: 'Lagoon', skyTop: '#0d6f7f', sky: '#a6e6e2', ground: '#d6f2ee', cube: '#0b3d4a', ship: '#ffffff', trim: '#ffcf3f', ink: '#08323d', glow: 0,    light: 1 },
  { name: 'Dusk',   skyTop: '#22163d', sky: '#f2906a', ground: '#43305e', cube: '#ffd166', ship: '#ffffff', trim: '#ff6b6b', ink: '#fff4e6', glow: 0.12, light: 0.85 },
  { name: 'Sun',    skyTop: '#ffb703', sky: '#fff1c1', ground: '#ffe39a', cube: '#2b2d42', ship: '#2b2d42', trim: '#e63946', ink: '#2b2d42', glow: 0,    light: 1 },
  { name: 'Night',  skyTop: '#020308', sky: '#18203d', ground: '#0c1020', cube: '#36cfff', ship: '#ffffff', trim: '#ff3d81', ink: '#e8f6ff', glow: 0.55, light: 0.55 },
  { name: 'Rose',   skyTop: '#ff5c8a', sky: '#ffd9e2', ground: '#ffe6ec', cube: '#5a0f35', ship: '#5a0f35', trim: '#ffffff', ink: '#4a0c2c', glow: 0,    light: 1 }
];
const palFor = (lv) => PALETTES[lv % PALETTES.length];
const COLOR_KEYS = ['skyTop', 'sky', 'ground', 'cube', 'ship', 'trim', 'ink'];

const VIEW = { hfov: 74, vfovMin: 52, vfovMax: 76, camHeight: 3.1, camBack: 5.2, lookAhead: 24.8, lookY: -2.35, fogNear: 60, fogFar: 220 };

// ---- persistence (best score, settings) -------------------------------------
const STORE_KEY = 'cube_runner.v1';
const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; } })();
const prefs = { best: saved.best | 0, ctrl: saved.ctrl === 'tilt' ? 'tilt' : 'touch', muted: !!saved.muted };
function persist() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(prefs)); } catch {}
}
window.claude?.hot?.snapshot?.(() => ({ ...prefs }));
if (window.claude?.hot?.data?.best > prefs.best) Object.assign(prefs, window.claude.hot.data);

// ---- DOM --------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const ui = {
  canvas: $('gl'), hud: $('hud'), score: $('score'), lvl: $('lvl'), combo: $('combo'), toast: $('toast'),
  sideL: $('sideL'), sideR: $('sideR'), flash: $('flash'),
  startOv: $('startOv'), pauseOv: $('pauseOv'), overOv: $('overOv'),
  play: $('playBtn'), again: $('againBtn'), menu: $('menuBtn'), resume: $('resumeBtn'), quit: $('quitBtn'), pause: $('pauseBtn'),
  sound: $('soundBtn'), ctrlRow: $('ctrlRow'), ctrlHint: $('ctrlHint'), bestStart: $('bestStart'),
  final: $('finalScore'), newBest: $('newBest'), stLvl: $('stLvl'), stNear: $('stNear'), stBest: $('stBest')
};

// ---- three.js scene ---------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 400);
scene.fog = new THREE.Fog(0xffffff, VIEW.fogNear, VIEW.fogFar);

const col = {}; for (const k of COLOR_KEYS) col[k] = new THREE.Color(palFor(0)[k]);
let glow = palFor(0).glow, lightK = palFor(0).light;
const from = {}, to = {}; let palT = 1, palFrom = palFor(0), palTo = palFor(0);
for (const k of COLOR_KEYS) { from[k] = col[k].clone(); to[k] = col[k].clone(); }

// sky: vertical gradient drawn to a tiny canvas
const skyCanvas = document.createElement('canvas'); skyCanvas.width = 2; skyCanvas.height = 256;
const skyCtx = skyCanvas.getContext('2d');
const skyTex = new THREE.CanvasTexture(skyCanvas); skyTex.colorSpace = THREE.SRGBColorSpace;
scene.background = skyTex;
function drawSky() {
  const g = skyCtx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#' + col.skyTop.getHexString());
  g.addColorStop(0.62, '#' + col.sky.getHexString());
  g.addColorStop(1, '#' + col.sky.getHexString());
  skyCtx.fillStyle = g; skyCtx.fillRect(0, 0, 2, 256); skyTex.needsUpdate = true;
}

const hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1.4); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(-0.6, 1, 0.45); scene.add(sun); scene.add(sun.target);

// ground: tinted plane with a faint grid so speed reads even in empty stretches
const TILE = 8;
const gridCanvas = document.createElement('canvas'); gridCanvas.width = gridCanvas.height = 256;
{ const g = gridCanvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(0,0,0,.045)'; g.fillRect(0, 0, 256, 2); g.fillRect(0, 0, 2, 256); }
const gridTex = new THREE.CanvasTexture(gridCanvas);
gridTex.wrapS = gridTex.wrapT = THREE.RepeatWrapping; gridTex.colorSpace = THREE.SRGBColorSpace;
gridTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
const GROUND = 640; gridTex.repeat.set(GROUND / TILE, GROUND / TILE);
const groundMat = new THREE.MeshBasicMaterial({ map: gridTex, color: col.ground });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(GROUND, GROUND), groundMat);
ground.rotation.x = -Math.PI / 2; scene.add(ground);

// cubes + their contact shadows, both instanced
const MAX = 2600;
const cubeMat = new THREE.MeshLambertMaterial({ color: col.cube, flatShading: true });
const cubes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), cubeMat, MAX);
cubes.instanceMatrix.setUsage(THREE.DynamicDrawUsage); cubes.frustumCulled = false;
cubes.setColorAt(0, new THREE.Color(1, 1, 1)); scene.add(cubes);
const shadowGeo = new THREE.PlaneGeometry(1, 1); shadowGeo.rotateX(-Math.PI / 2);
const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.16, depthWrite: false });
const shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, MAX);
shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage); shadows.frustumCulled = false; shadows.renderOrder = 1; scene.add(shadows);

// ship: low-poly arrowhead pointing toward -z (into the screen)
function shipGeometry() {
  const N = [0, 0.32, -1.75], L = [-1.0, 0.1, 0.65], R = [1.0, 0.1, 0.65], T = [0, 0.52, 0.45], B = [0, 0.02, 0.55];
  const tris = [N, L, T, N, T, R, N, B, L, N, R, B, T, L, B, T, B, R];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  g.computeVertexNormals(); return g;
}
const ship = new THREE.Group();
const shipMat = new THREE.MeshLambertMaterial({ color: col.ship, flatShading: true, side: THREE.DoubleSide });
const hull = new THREE.Mesh(shipGeometry(), shipMat); ship.add(hull);
const trimMat = new THREE.MeshBasicMaterial({ color: col.trim });
const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.9), trimMat); fin.position.set(0, 0.58, 0.2); ship.add(fin);
const flame = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.8, 6), new THREE.MeshBasicMaterial({ color: col.trim, transparent: true, opacity: 0.85, fog: false }));
flame.rotation.x = Math.PI / 2; flame.position.set(0, 0.26, 0.95); ship.add(flame);
ship.scale.setScalar(0.78); scene.add(ship);
function radialTex(stops) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [o, colr] of stops) r.addColorStop(o, colr);
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const shipShadow = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ map: radialTex([[0, 'rgba(0,0,0,.34)'], [0.55, 'rgba(0,0,0,.14)'], [1, 'rgba(0,0,0,0)']]), transparent: true, depthWrite: false }));
shipShadow.scale.set(0.9, 1, 1.25); scene.add(shipShadow);
// low sun (or moon) sitting just above the horizon, tinted per level
const sunDisc = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex([[0, 'rgba(255,255,255,1)'], [0.32, 'rgba(255,255,255,.95)'], [0.36, 'rgba(255,255,255,.35)'], [1, 'rgba(255,255,255,0)']]), fog: false, depthWrite: false, transparent: true }));
sunDisc.scale.set(150, 150, 1); sunDisc.renderOrder = -1; scene.add(sunDisc);

// crash debris
const DEBRIS = 56;
const debrisMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
const debris = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.32), debrisMat, DEBRIS);
debris.frustumCulled = false; debris.count = 0; debris.setColorAt(0, new THREE.Color()); scene.add(debris);
let bits = [];

// ---- audio (WebAudio, synthesized, no files) --------------------------------
const sfx = {
  ctx: null, master: null, eng: null, engF: null, wind: null, windG: null,
  init() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    try {
      const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
      const c = this.ctx = new A();
      this.master = c.createGain(); this.master.gain.value = prefs.muted ? 0 : 0.9; this.master.connect(c.destination);
      // engine: two detuned saws through a lowpass
      this.engF = c.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.frequency.value = 400;
      this.eng = c.createGain(); this.eng.gain.value = 0; this.engF.connect(this.eng); this.eng.connect(this.master);
      for (const d of [0, 7]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 52; o.detune.value = d; o.connect(this.engF); o.start(); (this.oscs ||= []).push(o); }
      // wind: looped noise through a bandpass, louder when banking
      const n = c.createBufferSource(); n.buffer = this.noise(2); n.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.8;
      this.windG = c.createGain(); this.windG.gain.value = 0; n.connect(bp); bp.connect(this.windG); this.windG.connect(this.master); n.start();
      this.wind = bp;
    } catch { this.ctx = null; }
  },
  noise(sec) {
    const c = this.ctx, b = c.createBuffer(1, c.sampleRate * sec, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b;
  },
  setMuted(m) { if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.02); },
  run(on, speed = 0, lat = 0) {
    if (!this.ctx) return; const t = this.ctx.currentTime;
    this.eng.gain.setTargetAtTime(on ? 0.05 : 0, t, 0.08);
    this.engF.frequency.setTargetAtTime(260 + speed * 9, t, 0.1);
    for (const o of this.oscs) o.frequency.setTargetAtTime(40 + speed * 0.55, t, 0.15);
    this.windG.gain.setTargetAtTime(on ? 0.015 + Math.abs(lat) * 0.06 : 0, t, 0.08);
    this.wind.frequency.setTargetAtTime(700 + speed * 12, t, 0.1);
  },
  blip(f0, f1, dur, type = 'sine', vol = 0.12, at = 0) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime + at;
    const o = c.createOscillator(), g = c.createGain(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  },
  near(combo) { const f = 660 * Math.pow(1.122, combo - 1); this.blip(f, f * 1.5, 0.12, 'triangle', 0.1); },
  level() { [523, 659, 784, 1047].forEach((f, i) => this.blip(f, f, 0.16, 'triangle', 0.09, i * 0.08)); },
  crash() {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
    const n = c.createBufferSource(); n.buffer = this.noise(1);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(120, t + 0.8);
    const g = c.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    n.connect(f); f.connect(g); g.connect(this.master); n.start(t); n.stop(t + 1);
    this.blip(140, 38, 0.5, 'sine', 0.4);
  }
};

// ---- input ------------------------------------------------------------------
const input = { keys: new Set(), pointers: new Map(), tilt: 0, tiltZero: null, tiltSeen: false };
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowleft', 'arrowright', 'a', 'd'].includes(k)) { input.keys.add(k); e.preventDefault(); }
  if ((k === ' ' || k === 'enter') && (mode === 'menu' || mode === 'over') && document.activeElement?.tagName !== 'BUTTON') { e.preventDefault(); startRun(); }
  if ((k === 'p' || k === 'escape') && mode === 'play') pauseRun();
  else if ((k === 'p' || k === 'escape') && mode === 'paused') resumeRun();
});
addEventListener('keyup', (e) => input.keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => { input.keys.clear(); input.pointers.clear(); if (mode === 'play') pauseRun(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play') pauseRun(); });

function onPointer(e) {
  if (mode !== 'play' || e.target.closest('button')) return;
  if (e.type === 'pointerup' || e.type === 'pointercancel') { input.pointers.delete(e.pointerId); return; }
  if (e.type === 'pointermove' && !input.pointers.has(e.pointerId)) return;
  input.pointers.set(e.pointerId, e.clientX < innerWidth / 2 ? -1 : 1);
  e.preventDefault();
}
for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) addEventListener(t, onPointer, { passive: false });

function onTilt(e) {
  if (e.gamma == null) return;
  const ang = (screen.orientation?.angle ?? window.orientation ?? 0) | 0;
  const raw = ang === 90 ? e.beta : ang === -90 || ang === 270 ? -e.beta : ang === 180 ? -e.gamma : e.gamma;
  input.tiltSeen = true;
  if (input.tiltZero == null) input.tiltZero = raw;
  input.tilt = raw - input.tiltZero;
}
async function enableTilt() {
  try {
    const DOE = window.DeviceOrientationEvent;
    if (DOE?.requestPermission) { const r = await DOE.requestPermission(); if (r !== 'granted') throw 0; }
    if (!DOE) throw 0;
    addEventListener('deviceorientation', onTilt);
    return true;
  } catch { return false; }
}

function steerNow() {
  let s = 0;
  if (input.keys.has('arrowleft') || input.keys.has('a')) s -= 1;
  if (input.keys.has('arrowright') || input.keys.has('d')) s += 1;
  let p = 0; for (const v of input.pointers.values()) p += v;
  if (p) s += Math.sign(p);
  if (!s && prefs.ctrl === 'tilt' && input.tiltSeen) {
    const t = input.tilt / 20;
    s = Math.abs(t) < 0.08 ? 0 : Math.max(-1, Math.min(1, t));
  }
  ui.sideL.classList.toggle('on', [...input.pointers.values()].includes(-1));
  ui.sideR.classList.toggle('on', [...input.pointers.values()].includes(1));
  return Math.max(-1, Math.min(1, s));
}

// ---- game flow --------------------------------------------------------------
let mode = 'menu';        // menu | play | paused | dying | over
let S = null;             // sim state for the current run (or the attract demo)
let camX = 0, shake = 0, dieT = 0, comboShown = 0;

function newDemo() { S = createState(); fillField(S); camX = 0; setPalette(0, true); }

function demoPilot(s) {
  // attract mode: steer away from the nearest cube in our lane
  let threat = null, best = 1e9;
  for (const c of s.cubes) {
    const dz = c.z - s.pz; if (dz < 0 || dz > 42) continue;
    const dx = c.x - s.px; if (Math.abs(dx) > c.h + 2.4) continue;
    if (dz < best) { best = dz; threat = c; }
  }
  if (!threat) return Math.max(-1, Math.min(1, -s.vx * 0.05));
  return threat.x > s.px ? -1 : 1;
}

function startRun() {
  sfx.init();
  S = createState(); fillField(S);
  camX = 0; shake = 0; bits = []; debris.count = 0; comboShown = 0;
  input.pointers.clear(); input.tiltZero = null;
  setPalette(0, true);
  ship.visible = shipShadow.visible = true;
  ui.startOv.hidden = ui.overOv.hidden = ui.pauseOv.hidden = true; ui.hud.hidden = false;
  ui.lvl.textContent = 'Level 1'; ui.combo.textContent = '';
  mode = 'play';
  toast('Go', 'Level 1 · ' + palFor(0).name, 1100);
}
function pauseRun() { mode = 'paused'; ui.pauseOv.hidden = false; sfx.run(false); ui.resume.focus({ preventScroll: true }); }
function resumeRun() { input.pointers.clear(); mode = 'play'; ui.pauseOv.hidden = true; last = performance.now(); }
function toMenu() {
  mode = 'menu'; ui.hud.hidden = true; ui.overOv.hidden = ui.pauseOv.hidden = true; ui.startOv.hidden = false;
  showBest(); sfx.run(false); newDemo(); ship.visible = shipShadow.visible = true;
}
function showBest() { ui.bestStart.textContent = prefs.best ? 'Best ' + prefs.best.toLocaleString() : ''; }

function crash(ev) {
  mode = 'dying'; dieT = 0; shake = 1; sfx.run(false); sfx.crash();
  try { navigator.vibrate?.([60, 40, 90]); } catch {}
  ui.flash.style.transition = 'none'; ui.flash.style.opacity = 0.75;
  requestAnimationFrame(() => { ui.flash.style.transition = 'opacity .6s'; ui.flash.style.opacity = 0; });
  ship.visible = shipShadow.visible = false;
  bits = [];
  for (let i = 0; i < DEBRIS; i++) {
    const a = Math.random() * Math.PI * 2, up = 3 + Math.random() * 7, out = 2 + Math.random() * 7;
    bits.push({ x: S.px, y: 0.9, z: -S.pz, vx: Math.cos(a) * out + S.vx * 0.3, vy: up, vz: Math.sin(a) * out - S.speed * 0.35,
      rx: Math.random() * 6, ry: Math.random() * 6, s: 0.3 + Math.random() * 0.5, c: i % 3 ? col.ship : col.trim });
  }
}

function gameOver() {
  mode = 'over';
  const sc = score(S), isBest = sc > prefs.best;
  if (isBest) { prefs.best = sc; persist(); }
  ui.final.textContent = sc.toLocaleString();
  ui.newBest.innerHTML = isBest && sc > 0 ? '<span class="nb">New best</span>' : '';
  ui.stLvl.textContent = S.level + 1; ui.stNear.textContent = S.nearMisses; ui.stBest.textContent = prefs.best.toLocaleString();
  ui.hud.hidden = true; ui.overOv.hidden = false; ui.again.focus({ preventScroll: true });
}

let toastTimer = 0;
function toast(big, small, ms = 1400) {
  ui.toast.replaceChildren(document.createTextNode(big));
  if (small) { const s = document.createElement('small'); s.textContent = small; ui.toast.append(s); }
  ui.toast.classList.add('on'); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('on'), ms);
}
const v3 = new THREE.Vector3();
function popAtShip(text) {
  v3.set(S.px, 1.9, -S.pz).project(camera);
  const el = document.createElement('div'); el.className = 'pop'; el.textContent = text;
  el.style.left = ((v3.x + 1) / 2 * innerWidth) + 'px'; el.style.top = ((1 - v3.y) / 2 * innerHeight - 30) + 'px';
  ui.hud.append(el); setTimeout(() => el.remove(), 850);
}

// ---- palette transitions ----------------------------------------------------
function setPalette(lv, instant) {
  palFrom = { glow, light: lightK }; palTo = palFor(lv);
  for (const k of COLOR_KEYS) { from[k].copy(col[k]); to[k].set(palTo[k]); }
  palT = instant ? 1 : 0;
  applyPalette(instant ? 1 : 0);
}
function applyPalette(t) {
  const e = t * t * (3 - 2 * t);
  for (const k of COLOR_KEYS) col[k].lerpColors(from[k], to[k], e);
  glow = palFrom.glow + (palTo.glow - palFrom.glow) * e;
  lightK = palFrom.light + (palTo.light - palFrom.light) * e;
  drawSky();
  scene.fog.color.copy(col.sky);
  groundMat.color.copy(col.ground);
  cubeMat.color.copy(col.cube);
  cubeMat.emissive.copy(col.cube).multiplyScalar(glow);
  shipMat.color.copy(col.ship); trimMat.color.copy(col.trim); flame.material.color.copy(col.trim);
  sunDisc.material.color.copy(col.sky).lerp(WHITE, 0.55); sunDisc.material.opacity = glow > 0.3 ? 0.35 : 0.9;
  hemi.intensity = 1.4 * lightK; sun.intensity = 2.2 * lightK;
  shadowMat.opacity = 0.16 * (glow > 0.3 ? 0.4 : 1);
  const r = document.documentElement.style;
  const ink = '#' + col.ink.getHexString(), sky = '#' + col.sky.getHexString();
  r.setProperty('--ink', ink); r.setProperty('--sky', sky); r.setProperty('--accent', '#' + col.trim.getHexString());
  const dark = col.sky.getHSL({}).l < 0.4;
  r.setProperty('--card', dark ? 'rgba(14,16,30,.86)' : 'rgba(255,255,255,.88)');
  r.setProperty('--cardInk', dark ? '#f2f4ff' : '#1b1b22');
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', sky);
}

// ---- per-frame drawing ------------------------------------------------------
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), tmpC = new THREE.Color();
const UP = new THREE.Vector3(), WHITE = new THREE.Color(1, 1, 1);

function drawWorld(dt) {
  const s = S;
  // cubes
  let n = 0;
  q.identity();
  for (const c of s.cubes) {
    if (n >= MAX) break;
    const size = c.h * 2;
    pos.set(c.x, c.h, -c.z); scl.set(size, size, size);
    m4.compose(pos, q, scl); cubes.setMatrixAt(n, m4);
    const k = c.kind === 'wall' ? 0.9 + c.tint * 0.06 : 0.8 + c.tint * 0.2;
    cubes.setColorAt(n, tmpC.setScalar(k));
    pos.set(c.x + size * 0.28, 0.012, -c.z + size * 0.18); scl.set(size * 1.25, 1, size * 1.3);
    m4.compose(pos, q, scl); shadows.setMatrixAt(n, m4);
    n++;
  }
  cubes.count = shadows.count = n;
  cubes.instanceMatrix.needsUpdate = shadows.instanceMatrix.needsUpdate = true;
  if (cubes.instanceColor) cubes.instanceColor.needsUpdate = true;

  // ship
  const lat = s.vx / CONFIG.ship.maxLateral;
  const bob = Math.sin(s.t * 7) * 0.05;
  ship.position.set(s.px, 0.75 + bob, -s.pz);
  ship.rotation.set(-0.04, -lat * 0.14, -lat * CONFIG.ship.bankMax);
  flame.scale.set(1, 0.75 + Math.random() * 0.5 + (s.speed - CONFIG.speed.base) / 90, 1);
  shipShadow.position.set(s.px + 0.15, 0.02, -s.pz + 0.1);

  // camera follows with a little lag and banks with the turn
  camX += (s.px - camX) * Math.min(1, dt * 12);
  const sx = shake > 0 ? (Math.random() - 0.5) * shake * 0.8 : 0, sy = shake > 0 ? (Math.random() - 0.5) * shake * 0.5 : 0;
  camera.position.set(camX + lat * 0.5 + sx, VIEW.camHeight + sy, -s.pz + VIEW.camBack);
  const roll = lat * 0.2;
  UP.set(Math.sin(roll), Math.cos(roll), 0); camera.up.copy(UP);
  camera.lookAt(camX + lat * 2.2, VIEW.lookY, -s.pz - VIEW.lookAhead);

  // ground + light follow the ship; the grid texture scrolls
  ground.position.set(s.px, 0, -s.pz);
  gridTex.offset.set((s.px / TILE) % 1, (-s.pz / TILE) % 1);
  gridTex.offset.y = (s.pz / TILE) % 1;
  sunDisc.position.set(camX + 60, 26, -s.pz - 360);
  sun.target.position.set(s.px, 0, -s.pz); sun.position.set(s.px - 6, 10, -s.pz + 4.5);
}

function drawDebris(dt) {
  if (!bits.length) { debris.count = 0; return; }
  for (let i = 0; i < bits.length; i++) {
    const b = bits[i];
    b.vy -= 22 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (b.y < 0.15) { b.y = 0.15; b.vy *= -0.35; b.vx *= 0.7; b.vz *= 0.7; }
    b.rx += dt * 8; b.ry += dt * 6;
    pos.set(b.x, b.y, b.z); q.setFromEuler(new THREE.Euler(b.rx, b.ry, 0)); scl.setScalar(b.s);
    m4.compose(pos, q, scl); debris.setMatrixAt(i, m4); debris.setColorAt(i, b.c);
  }
  q.identity();
  debris.count = bits.length; debris.instanceMatrix.needsUpdate = true; debris.instanceColor.needsUpdate = true;
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const v = 2 * Math.atan(Math.tan((VIEW.hfov * Math.PI) / 360) / camera.aspect) * 180 / Math.PI;
  camera.fov = Math.max(VIEW.vfovMin, Math.min(VIEW.vfovMax, v));
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

// ---- main loop --------------------------------------------------------------
let last = performance.now();
function tick(dt) {
  if (palT < 1) { palT = Math.min(1, palT + dt / 1.6); applyPalette(palT); }
  if (shake > 0) shake = Math.max(0, shake - dt * 2.2);

  if (mode === 'menu') {
    step(S, { steer: demoPilot(S) }, dt * 0.85);
    if (!S.alive) newDemo();
  } else if (mode === 'play') {
    const evs = step(S, { steer: steerNow() }, dt);
    sfx.run(true, S.speed, S.vx / CONFIG.ship.maxLateral);
    for (const e of evs) {
      if (e.type === 'near') { sfx.near(e.combo); popAtShip('+' + e.pts); }
      else if (e.type === 'level') {
        setPalette(e.level); sfx.level();
        const pat = patternFor(e.level);
        ui.lvl.textContent = 'Level ' + (e.level + 1);
        toast('Level ' + (e.level + 1), palFor(e.level).name + (pat === 'walls' ? ' · wall slalom ahead' : pat === 'corridor' ? ' · corridor ahead' : ''), 1800);
      } else if (e.type === 'crash') crash(e);
    }
    ui.score.textContent = score(S).toLocaleString();
    const combo = S.combo > 1 ? '×' + S.combo : '';
    if (combo !== comboShown) { ui.combo.textContent = combo; comboShown = combo; }
  } else if (mode === 'dying') {
    dieT += dt;
    if (dieT > 1.25) gameOver();
  }
  if (mode !== 'paused') { drawWorld(dt); drawDebris(dt); }
  renderer.render(scene, camera);
}
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
  tick(dt);
  requestAnimationFrame(frame);
}

// ---- wiring -----------------------------------------------------------------
function syncCtrl() {
  for (const b of ui.ctrlRow.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.c === prefs.ctrl));
  ui.ctrlHint.textContent = prefs.ctrl === 'tilt'
    ? 'Tilt your phone to steer; it zeroes at the start of each run. Touch still works too.'
    : 'Hold the left or right side of the screen. Keys: ← → or A D.';
}
ui.ctrlRow.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.c === 'tilt') {
    const ok = await enableTilt();
    if (ok) {
      prefs.ctrl = 'tilt'; syncCtrl();
      setTimeout(() => { if (!input.tiltSeen && prefs.ctrl === 'tilt') { prefs.ctrl = 'touch'; syncCtrl(); ui.ctrlHint.textContent = 'Tilt isn\u2019t available in this browser view, so touch steering is on.'; persist(); } }, 1500);
    } else { prefs.ctrl = 'touch'; syncCtrl(); ui.ctrlHint.textContent = 'Tilt wasn\u2019t allowed here, so touch steering is on.'; }
  } else { prefs.ctrl = 'touch'; syncCtrl(); }
  persist();
});
function syncSound() { ui.sound.setAttribute('aria-pressed', String(!prefs.muted)); ui.sound.textContent = prefs.muted ? 'Sound off' : 'Sound on'; }
ui.sound.addEventListener('click', () => { prefs.muted = !prefs.muted; syncSound(); sfx.init(); sfx.setMuted(prefs.muted); persist(); });
ui.play.addEventListener('click', startRun);
ui.again.addEventListener('click', startRun);
ui.menu.addEventListener('click', toMenu);
ui.pause.addEventListener('click', pauseRun);
ui.resume.addEventListener('click', resumeRun);
ui.quit.addEventListener('click', () => { ui.pauseOv.hidden = true; S.alive = false; crash({}); });

syncCtrl(); syncSound(); showBest();
if (prefs.ctrl === 'tilt') { prefs.ctrl = 'touch'; syncCtrl(); } // tilt needs a fresh permission tap each visit
resize(); newDemo();
ui.play.disabled = false; ui.play.textContent = 'Play';

// test hook: headless checks drive the clock by hand
window.__cube = {
  advance(sec, fps = 60) { for (let t = 0; t < sec; t += 1 / fps) tick(1 / fps); },
  start: startRun, mode: () => mode, state: () => S, steer: (v) => { input.keys.clear(); if (v < 0) input.keys.add('arrowleft'); if (v > 0) input.keys.add('arrowright'); }
};
if (!window.__TEST) requestAnimationFrame((t) => { last = t; frame(t); });
