// clock.js — the one shared frame clock (coordinator-owned).
//
// Every time-based behaviour (field simulation, boot timeline, attract-mode timer, any
// scripted tween) subscribes here instead of using its own requestAnimationFrame or
// setTimeout. That lets the QA bridge switch the clock to manual mode and advance the
// whole page deterministically with fixed 1/60 s ticks: stepSim(seconds).
//
//   import { clock } from './clock.js';
//   const off = clock.subscribe((dt, now) => { ... });   // dt, now in seconds
//
// In real-time mode dt is clamped to 0.1 s and the loop idles while the tab is hidden.

const subs = new Set();
const FIXED = 1 / 60;
let raf = 0;
let last = 0;

export const clock = {
  now: 0,
  manual: false,
  frame: 0,

  subscribe(fn) {
    subs.add(fn);
    ensureRunning();
    return () => subs.delete(fn);
  },

  /** Advance simulated time by `seconds` in fixed ticks (manual/QA mode). */
  step(seconds) {
    const n = Math.max(1, Math.round(seconds / FIXED));
    for (let i = 0; i < n; i++) tick(FIXED);
  },

  setManual(on) {
    this.manual = !!on;
    if (!on) { last = performance.now(); ensureRunning(); }
  },
};

function tick(dt) {
  clock.now += dt;
  clock.frame++;
  for (const fn of subs) {
    try { fn(dt, clock.now); } catch (err) { console.warn('[clock] subscriber failed', err); subs.delete(fn); }
  }
}

function loop(t) {
  raf = 0;
  if (clock.manual || document.hidden || subs.size === 0) return;
  const dt = Math.min((t - last) / 1000, 0.1);
  last = t;
  if (dt > 0) tick(dt);
  raf = requestAnimationFrame(loop);
}

function ensureRunning() {
  if (raf || clock.manual || document.hidden || subs.size === 0) return;
  last = performance.now();
  raf = requestAnimationFrame(loop);
}

document.addEventListener('visibilitychange', ensureRunning);
