// field.js — ambient "signal field" canvas behind the page (FX / Motion builder).
//
// grid   (default) a sparse dot matrix. The pointer gently lights and displaces nearby dots
//        (they spring back), and every hub:select emits an accent shock ring from the selected
//        tile that pushes the grid outward and leaves a short phosphor afterglow.
// static (data-field="static", the 404 page) low-alpha TV noise at ~15 fps with the
//        occasional faint red roll/tear bar.
//
// Cost model: typed arrays sized once per resize, no per-frame allocation, and the grid goes
// to sleep (draws nothing) as soon as nothing is moving. All time comes from clock.js, which
// also stops ticking while the tab is hidden. Reduced motion: one static frame, no updates.

import { clock } from './clock.js';

const MAX_DPR = 1.5;
const SPACING = 28;             // css px between dots
const BASE_ALPHA = 0.13;        // resting dot alpha (keeps text untouched)
const DOT = 1.5;                // css px
const POINTER_R = 150;          // pointer influence radius
const POINTER_PUSH = 950;       // spring force at the pointer centre (≈ 10 px displacement)
const SPRING = 95;
const DAMP = 11;
const RIPPLE_LIFE = 1.7;        // s
const RIPPLE_PUSH = 5200;
const MAX_RIPPLES = 4;
const NOISE_FPS = 15;
const NOISE_W = 320;
const NOISE_H = 200;
const NOISE_SCALE = 3;          // css px per noise texel
const NOISE_ALPHA = 0.075;

const NEUTRAL = 'rgb(200, 210, 224)';
const TEAR_CORE = 'rgb(239, 68, 68)';

let canvas = null;
let ctx = null;
let mode = 'off';
let reduced = false;
let off = null;               // clock unsubscribe
let W = 0, H = 0, dpr = 1;
let cols = 0, rows = 0, count = 0;
let bx, by, ox, oy, vx, vy, glow, hot;   // Float32Array per dot
let awake = false;
let accent = 'rgb(34, 197, 94)';
let lastPulseAt = null;
let pulses = 0;

const pointer = { x: -1e4, y: -1e4, on: 0, target: 0, moved: false };
const ripples = Array.from({ length: MAX_RIPPLES }, () => ({ live: false, x: 0, y: 0, age: 0, maxR: 1 }));

// static mode
let noise = null;              // offscreen canvas
let noisePattern = null;
let noiseAcc = 0;
let seed = 0x9e3779b9;
const bar = { live: false, y: 0, h: 0, speed: 0, next: 1.2, shift: 0 };

/* ----------------------------------------------------------------- utils */
function rand() {
  // xorshift32: deterministic, allocation-free
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
}

function readAccent() {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim();
  const p = raw.split(/[\s,/]+/).map(Number).filter((n) => Number.isFinite(n));
  if (p.length >= 3) accent = `rgb(${p[0]}, ${p[1]}, ${p[2]})`;
}

/* ---------------------------------------------------------------- sizing */
function resize() {
  if (!canvas) return;
  const r = canvas.getBoundingClientRect();
  W = Math.max(1, Math.round(r.width || document.documentElement.clientWidth || innerWidth));
  H = Math.max(1, Math.round(r.height || innerHeight));
  dpr = Math.min(MAX_DPR, Math.max(1, devicePixelRatio || 1));
  const cw = Math.round(W * dpr);
  const ch = Math.round(H * dpr);
  if (canvas.width !== cw) canvas.width = cw;
  if (canvas.height !== ch) canvas.height = ch;

  if (mode === 'grid') layoutGrid();
  draw(true);
}

function layoutGrid() {
  const c = Math.ceil(W / SPACING) + 1;
  const r = Math.ceil(H / SPACING) + 1;
  if (c !== cols || r !== rows || !bx) {
    cols = c; rows = r; count = c * r;
    bx = new Float32Array(count); by = new Float32Array(count);
    ox = new Float32Array(count); oy = new Float32Array(count);
    vx = new Float32Array(count); vy = new Float32Array(count);
    glow = new Float32Array(count); hot = new Float32Array(count);
  }
  const x0 = (W - (cols - 1) * SPACING) / 2;
  const y0 = (H - (rows - 1) * SPACING) / 2;
  for (let j = 0, i = 0; j < rows; j++) {
    for (let k = 0; k < cols; k++, i++) {
      bx[i] = x0 + k * SPACING;
      by[i] = y0 + j * SPACING;
    }
  }
}

/* ------------------------------------------------------------------ grid */
function stepGrid(dt) {
  // ease pointer presence
  const pk = 1 - Math.exp(-dt * (pointer.target > pointer.on ? 10 : 4));
  pointer.on += (pointer.target - pointer.on) * pk;
  if (Math.abs(pointer.target - pointer.on) < 0.002) pointer.on = pointer.target;

  let live = 0;
  for (const rp of ripples) {
    if (!rp.live) continue;
    rp.age += dt;
    if (rp.age >= RIPPLE_LIFE) { rp.live = false; continue; }
    const k = rp.age / RIPPLE_LIFE;
    rp.r = rp.maxR * (1 - (1 - k) ** 3);
    rp.w = 34 + rp.r * 0.05;
    rp.fade = (1 - k) * (1 - k);
    live++;
  }

  const px = pointer.x, py = pointer.y, pOn = pointer.on;
  const pr2 = POINTER_R * POINTER_R;
  const glowDecay = Math.exp(-dt * 6.5);
  const hotDecay = Math.exp(-dt * 3.2);
  let motion = 0;

  for (let i = 0; i < count; i++) {
    const x = bx[i], y = by[i];
    let fx = 0, fy = 0;

    // pointer lens
    const h0 = hot[i];
    let h = h0 * hotDecay;
    if (pOn > 0) {
      const dx = x - px, dy = y - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < pr2) {
        const d = Math.sqrt(d2) + 0.001;
        const f = (1 - d / POINTER_R) ** 2 * pOn;
        fx += (dx / d) * f * POINTER_PUSH;
        fy += (dy / d) * f * POINTER_PUSH;
        if (f > h) h = f;
      }
    }
    if (h < 0.004) h = 0;
    hot[i] = h;

    // shock rings
    const g0 = glow[i];
    let g = g0 * glowDecay;
    if (live) {
      for (let r = 0; r < MAX_RIPPLES; r++) {
        const rp = ripples[r];
        if (!rp.live) continue;
        const dx = x - rp.x, dy = y - rp.y;
        const d = Math.sqrt(dx * dx + dy * dy) + 0.001;
        const band = (d - rp.r) / rp.w;
        if (band > -1 && band < 1) {
          const b = (1 - band * band) * rp.fade;
          fx += (dx / d) * b * RIPPLE_PUSH;
          fy += (dy / d) * b * RIPPLE_PUSH;
          if (b > g) g = b;
        }
      }
    }
    if (g < 0.004) g = 0;
    glow[i] = g;

    // damped spring back to the lattice
    let ux = vx[i] + (fx - SPRING * ox[i] - DAMP * vx[i]) * dt;
    let uy = vy[i] + (fy - SPRING * oy[i] - DAMP * vy[i]) * dt;
    let nx = ox[i] + ux * dt;
    let ny = oy[i] + uy * dt;
    if (Math.abs(nx) < 0.01 && Math.abs(ux) < 0.05) { nx = 0; ux = 0; }
    if (Math.abs(ny) < 0.01 && Math.abs(uy) < 0.05) { ny = 0; uy = 0; }
    vx[i] = ux; vy[i] = uy; ox[i] = nx; oy[i] = ny;
    motion += Math.abs(ux) + Math.abs(uy) + (Math.abs(g - g0) + Math.abs(h - h0)) * 60;
  }

  // Sleep once the lattice is at rest and nothing is feeding it energy.
  const changing = live > 0 || pointer.moved || motion > 0.05 || pointer.on !== pointer.target;
  pointer.moved = false;
  return changing;
}

function drawGrid() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const s = Math.max(1, Math.round(DOT * dpr));
  const half = s / 2;

  // pass 1: neutral dots (pointer brightens them)
  ctx.fillStyle = NEUTRAL;
  let accentDots = 0;
  for (let i = 0; i < count; i++) {
    if (glow[i] > 0.05) { accentDots++; continue; }
    const h = hot[i];
    ctx.globalAlpha = BASE_ALPHA + h * 0.5;
    const sz = h > 0.15 ? s + 1 : s;
    const x = ((bx[i] + ox[i]) * dpr - half) | 0;
    const y = ((by[i] + oy[i]) * dpr - half) | 0;
    ctx.fillRect(x, y, sz, sz);
  }

  // pass 2: dots caught in a shock ring, in the selected title's accent
  if (accentDots) {
    ctx.fillStyle = accent;
    for (let i = 0; i < count; i++) {
      const g = glow[i];
      if (g <= 0.05) continue;
      ctx.globalAlpha = Math.min(0.85, BASE_ALPHA + g * 0.7 + hot[i] * 0.3);
      const sz = s + (g > 0.55 ? 2 : g > 0.2 ? 1 : 0);
      const x = ((bx[i] + ox[i]) * dpr - sz / 2) | 0;
      const y = ((by[i] + oy[i]) * dpr - sz / 2) | 0;
      ctx.fillRect(x, y, sz, sz);
    }
    // a hairline of the ring itself, very faint, so the wave reads between dots
    ctx.strokeStyle = accent;
    ctx.lineWidth = dpr;
    for (const rp of ripples) {
      if (!rp.live || rp.r < 4) continue;
      ctx.globalAlpha = 0.16 * rp.fade;
      ctx.beginPath();
      ctx.arc(rp.x * dpr, rp.y * dpr, rp.r * dpr, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function emitRipple(x, y) {
  let slot = ripples.find((r) => !r.live);
  if (!slot) slot = ripples.reduce((a, b) => (a.age > b.age ? a : b));
  slot.live = true;
  slot.x = x;
  slot.y = y;
  slot.age = 0;
  slot.r = 0;
  slot.w = 34;
  slot.fade = 1;
  const fx = Math.max(x, W - x);
  const fy = Math.max(y, H - y);
  slot.maxR = Math.sqrt(fx * fx + fy * fy) + 80;
  lastPulseAt = +clock.now.toFixed(3);
  pulses++;
  wake();
}

function onSelect(e) {
  const d = e.detail || {};
  if (Array.isArray(d.accentRgb) && d.accentRgb.length >= 3) {
    accent = `rgb(${d.accentRgb[0] | 0}, ${d.accentRgb[1] | 0}, ${d.accentRgb[2] | 0})`;
  } else {
    readAccent();
  }
  if (d.source === 'init' || reduced || mode !== 'grid') return;

  let x = NaN, y = NaN;
  const tiles = document.querySelectorAll('[data-tile]');
  let tile = Number.isInteger(d.index) ? tiles[d.index] : null;
  if (!tile && d.slug) tile = [...tiles].find((t) => t.dataset.slug === d.slug) || null;
  if (tile) {
    const r = tile.getBoundingClientRect();
    if (r.width > 0 && r.bottom > -H * 0.5 && r.top < H * 1.5) { x = r.left + r.width / 2; y = r.top + r.height / 2; }
  }
  if (!Number.isFinite(x)) {
    const stage = document.querySelector('[data-stage]');
    const r = stage?.getBoundingClientRect();
    if (r && r.height > 0) { x = r.left + Math.min(r.width * 0.15, 240); y = r.top + r.height / 2; }
    else { x = W * 0.2; y = H * 0.5; }
  }
  emitRipple(x, Math.max(-H * 0.5, Math.min(H * 1.5, y)));
}

function onPointerMove(e) {
  if (e.pointerType === 'touch') return; // touch scrolls; don't smear the grid
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  pointer.target = 1;
  pointer.moved = true;
  wake();
}

function onPointerLeave() {
  pointer.target = 0;
  wake();
}

/* ---------------------------------------------------------------- static */
function buildNoise() {
  if (noise) return;
  noise = document.createElement('canvas');
  noise.width = NOISE_W;
  noise.height = NOISE_H;
  const nctx = noise.getContext('2d');
  const img = nctx.createImageData(NOISE_W, NOISE_H);
  const px = new Uint32Array(img.data.buffer);
  for (let i = 0; i < px.length; i++) {
    const v = (rand() * rand() * 255 * 1.6) | 0; // skewed dark: sparse bright grains
    const c = v > 255 ? 255 : v;
    px[i] = 0xff000000 | (c << 16) | (c << 8) | c;
  }
  nctx.putImageData(img, 0, 0);
  noisePattern = ctx.createPattern(noise, 'repeat');
}

function stepStatic(dt) {
  noiseAcc += dt;
  if (bar.live) {
    bar.y += bar.speed * dt;
    if (bar.y > H + bar.h) { bar.live = false; bar.next = 1.6 + rand() * 3.2; }
  } else {
    bar.next -= dt;
    if (bar.next <= 0) {
      bar.live = true;
      bar.h = 26 + rand() * 70;
      bar.y = -bar.h;
      bar.speed = 220 + rand() * 260;
    }
  }
  if (noiseAcc < 1 / NOISE_FPS) return false;
  noiseAcc %= 1 / NOISE_FPS;
  return true;
}

function drawStatic(animated) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!noisePattern) return;
  const s = NOISE_SCALE * dpr;
  const offX = (rand() * NOISE_W) | 0;
  const offY = (rand() * NOISE_H) | 0;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = noisePattern;
  ctx.globalAlpha = NOISE_ALPHA;
  ctx.setTransform(s, 0, 0, s, -offX * s, -offY * s);
  ctx.fillRect(offX, offY, canvas.width / s + 1, canvas.height / s + 1);

  if (animated && bar.live) {
    const y0 = Math.round(bar.y * dpr);
    const h = Math.round(bar.h * dpr);
    // the band itself: brighter, horizontally torn noise
    const shift = ((rand() - 0.5) * 24 * dpr) | 0;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.rect(0, y0, canvas.width, h);
    ctx.clip();
    ctx.setTransform(s, 0, 0, s, -offX * s + shift, -offY * s);
    ctx.globalAlpha = NOISE_ALPHA * 1.9;
    ctx.fillRect(offX - 10, offY, canvas.width / s + 20, canvas.height / s + 1);
    ctx.restore();
    // faint red cast + a hot leading edge
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = TEAR_CORE;
    ctx.globalAlpha = 0.045;
    ctx.fillRect(0, y0, canvas.width, h);
    ctx.globalAlpha = 0.16;
    ctx.fillRect(0, y0 + h - Math.max(1, dpr | 0), canvas.width, Math.max(1, dpr | 0));
  }
  ctx.globalAlpha = 1;
}

/* ------------------------------------------------------------ main loop */
function draw(force) {
  if (!ctx) return;
  if (mode === 'static') drawStatic(!reduced);
  else if (mode === 'grid' && (force || awake)) drawGrid();
}

function tick(dt) {
  if (reduced || !ctx) return;
  if (mode === 'static') {
    if (stepStatic(dt)) drawStatic(true);
    return;
  }
  if (!awake) return;
  const changing = stepGrid(dt);
  drawGrid();
  if (!changing) awake = false;
}

function wake() {
  if (reduced || mode !== 'grid') return;
  awake = true;
}

function start() {
  if (!off && !reduced && ctx) off = clock.subscribe(tick);
}

function stop() {
  if (off) { off(); off = null; }
}

function resetMotion() {
  for (const rp of ripples) rp.live = false;
  if (ox) { ox.fill(0); oy.fill(0); vx.fill(0); vy.fill(0); glow.fill(0); hot.fill(0); }
  pointer.on = pointer.target = 0;
  awake = false;
}

/* --------------------------------------------------------------- exports */
export function initField() {
  canvas = document.querySelector('[data-field]');
  if (!canvas || typeof canvas.getContext !== 'function') return;
  ctx = canvas.getContext('2d');
  if (!ctx) return;
  mode = canvas.dataset.field === 'static' ? 'static' : 'grid';

  let mq = null;
  try { mq = matchMedia('(prefers-reduced-motion: reduce)'); } catch { /* ignore */ }
  reduced = !!mq?.matches;
  mq?.addEventListener?.('change', (e) => {
    reduced = e.matches;
    if (reduced) { stop(); resetMotion(); } else start();
    draw(true);
  });

  if (mode === 'static') buildNoise();
  else {
    readAccent();
    addEventListener('pointermove', onPointerMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onPointerLeave, { passive: true });
    addEventListener('blur', onPointerLeave);
    document.addEventListener('hub:select', onSelect);
  }

  resize();
  addEventListener('resize', resize, { passive: true });
  start();
}

export function fieldState() {
  return {
    mode,
    running: !!off && !reduced,
    awake,
    ripples: ripples.reduce((n, r) => n + (r.live ? 1 : 0), 0),
    pulses,
    lastPulseAt,
    reducedMotion: reduced,
    cols,
    rows,
    dpr,
  };
}
