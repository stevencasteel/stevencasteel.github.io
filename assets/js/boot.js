// boot.js — once-per-session CRT power-on sequence (FX / Motion builder).
//
// Timeline (seconds of boot time, all driven by the shared clock so ?qa=1 can step it):
//   0.00–0.18  power   a phosphor line sweeps across the tube and blooms into the panel
//   0.12–0.84  log     five checks type in over dim "queued" rows; one LOAD meter drives
//                      everything else: cartridge slot k lights when progress >= k/9, the
//                      slot count and LOAD % read the same number
//   ≈0.84      READY   held until the real milestones resolve (document.fonts.ready and the
//                      active hero image's decode()), but never later than 0.923; at that
//                      instant the meter hits 100%, slot 09/09 lights and READY stamps
//   +0.04      reveal  the panel collapses into the phosphor line and the screen splits open
//                      (0.26 s, squeezed so the overlay is gone by CAP = 1.2 s at the latest;
//                      html.is-revealing then lives 0.66 s for the stage stagger)
//   done       html.is-booting removed, overlay hidden, sessionStorage['hub:booted'] = '1'
//
// Any keydown / pointerdown / wheel / touchstart while booting jumps to a 0.2 s reveal.
// Everything visual is expressed as CSS custom properties and classes on the overlay, so
// the stylesheet (fx.css) owns the look and this file only owns time.

import { clock } from './clock.js';

window.__hubBootOwner = true;

const root = document.documentElement;
const STORE_KEY = 'hub:booted';

const CAP = 1.2;            // hard ceiling: the overlay is gone by this boot time, always
const LOG_START = 0.12;     // first keystroke (overlaps the tail of the power-on bloom)
const CPS = 150;            // typing speed, characters per second (fast terminal output)
const LEAD = 0.032;         // dotted leaders draw in this long, then the value stamps
const GAP = 0.028;          // beat between lines (the cursor waits on the next row)
const VERIFY = 0.09;        // last check -> READY: the meter tops out while milestones verify
const READY_BEAT = 0.04;    // READY is on screen this long before the tube collapses
const REVEAL_DUR = 0.26;
const REVEAL_MIN = 0.22;    // a held READY squeezes the reveal down to this, never the cap
const END_BY = CAP - 1 / 60; // plan to end a frame early so a late tick still lands <= CAP
const READY_LATEST = END_BY - READY_BEAT - REVEAL_MIN;
const SKIP_DUR = 0.2;
const REVEALING_FOR = 0.66; // html.is-revealing lifetime (longest fx.css stagger + margin)
const SPLIT_FROM = 0.38;    // fraction of the reveal at which the screen starts to split
const EASE_P = 1.4;         // the loader accelerates as it warms up (slots light faster)
const HOLD_P = 0.97;        // the meter waits here until READY: the last slot is READY
const SKIP_POINTER = ['pointerdown', 'wheel', 'touchstart'];

const state = {
  shown: false,
  active: false,
  phase: 'idle',
  t: 0,
  done: false,
  skipped: false,
  endedAt: -1,
};

let els = null;            // cached overlay nodes
let lines = [];            // [{li, key, typedEl, ghost, dots, val, text, t0, tKey, tLead, ready, typed, stage}]
let slots = [];            // [{el, on, busy}]
let off = null;            // clock unsubscribe
let readyNominal = 0.84;   // when READY stamps if the milestones are already in
let readyAt = -1;          // when READY actually stamped (-1 = not yet)
let revealAt = Infinity;   // when the reveal starts (set by READY or by a skip)
let revealDur = REVEAL_DUR;
let revealFrom = { sx: 1, sy: 1, br: 1, o: 1 };
let revealingSince = -1;   // boot-time is-revealing was added (-1 = not yet)
let frozenP = -1;          // progress at the moment of a skip (the meter stops, honestly)
let lastTc = '';
let lastPct = '';
let lastLit = -1;
let listening = false;
let cursorSpot = null;
let blinkFrom = 0;
let runId = 0;
let gate = { fonts: false, hero: false, open: false };

/* ------------------------------------------------------------------ helpers */
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const seg = (t, a, b) => clamp01((t - a) / (b - a));
const outCubic = (x) => 1 - (1 - x) ** 3;
const inCubic = (x) => x * x * x;
const inOutCubic = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const outBack = (x) => { const c = 1.9; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };
const lerp = (a, b, k) => a + (b - a) * k;
const pad2 = (n) => String(n).padStart(2, '0');

function emit(phase) {
  try { document.dispatchEvent(new CustomEvent('hub:boot', { detail: { phase } })); } catch { /* old engines */ }
}

function reducedMotion() {
  try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/* ------------------------------------------------- real milestones (READY gate)
   READY waits for the two things the first real frame needs: the webfonts and the
   decoded hero art. Both are promises that resolve on their own schedule; the timeline
   only reads the flags, so a slow network holds READY up to READY_LATEST and no longer. */
function armGate() {
  const id = ++runId;
  gate = { fonts: false, hero: false, open: false };
  const mark = (k) => () => {
    if (id !== runId) return;
    gate[k] = true;
    gate.open = gate.fonts && gate.hero;
  };
  let fonts = null;
  try { fonts = document.fonts?.ready; } catch { /* no FontFaceSet */ }
  Promise.resolve(fonts).then(mark('fonts'), mark('fonts'));
  const img = document.querySelector('.stage__img.is-active') || document.querySelector('[data-stage-img]');
  let hero = null;
  try { hero = img && typeof img.decode === 'function' ? img.decode() : null; } catch { /* detached */ }
  Promise.resolve(hero).then(mark('hero'), mark('hero')); // a broken image must not hold the boot
}

/* ------------------------------------------------------------- DOM set-up */
function grab() {
  if (els) return els;
  const boot = document.querySelector('[data-boot]');
  if (!boot) return null;
  const panel = boot.querySelector('.boot__panel') || boot;
  const log = boot.querySelector('[data-boot-log]');
  const fill = boot.querySelector('[data-boot-meter]');
  const meter = fill ? fill.parentElement : null;

  // Decorative chrome that only exists while booting (all inside the aria-hidden overlay).
  const beam = el('div', 'boot__beam');
  const crt = el('div', 'boot__crt');
  boot.append(beam, crt);

  const hdr = el('div', 'boot__hdr');
  hdr.append(el('span', 'boot__hdr-led'), el('span', 'boot__hdr-id', 'CH 01 · SYSTEM BOOT'), el('span', 'boot__hdr-rule'));
  const tc = el('span', 'boot__tc', 'T+0.000');
  hdr.append(tc);
  panel.prepend(hdr);

  const tiles = [...document.querySelectorAll('[data-tile]')];
  const bay = el('div', 'boot__slots');
  const row = el('span', 'boot__slots-row');
  const count = el('span', 'boot__slots-count');
  const pct = el('span', 'boot__pct', 'LOAD 000%');
  const n = Math.max(1, Math.min(tiles.length || 9, 16));
  for (let i = 0; i < n; i++) {
    const pip = el('i', 'boot__slot');
    const c = tiles[i]?.dataset.accent;
    if (c && /^#[0-9a-f]{3,8}$/i.test(c)) pip.style.setProperty('--c', c);
    row.append(pip);
  }
  bay.append(el('span', 'boot__slots-label', 'SLOTS'), row, count, pct);
  if (meter) {
    meter.before(bay);
    meter.style.setProperty('--segs', String(n)); // the meter is drawn as one bay per slot
  } else panel.append(bay);

  els = { boot, panel, log, fill, meter, beam, crt, tc, count, pct, row, total: n, titles: tiles.length || 9 };
  return els;
}

function audioLabel() {
  try { return localStorage.getItem('hub:sfx') === '1' ? 'ARMED' : 'STANDBY'; } catch { return 'STANDBY'; }
}

function buildLog() {
  const { log, row, titles } = els;
  els.cursor = els.cursor || el('span', 'boot__cursor');
  lines = [];
  const spec = [
    ['> POWER', 'OK'],
    ['> LIBRARY', `${pad2(titles)} TITLES`],
    ['> STUDIO LINK', 'TECHNOMANCY TAVERN'],
    ['> AUDIO BUS', audioLabel()],
    ['> VIDEO SIGNAL', 'LOCKED'],
    ['READY. PICK A CARTRIDGE.', null],
  ];
  if (log) log.textContent = '';
  let t = LOG_START;
  for (const [text, value] of spec) {
    const ready = value == null;
    const li = el('li', ready ? 'boot__line boot__line--ready' : 'boot__line');
    // Every row is laid out from the first frame as a dim "queued" ghost, so the panel
    // never reflows and never shows a dead band; typing brightens it left -> right.
    const key = el('span', 'boot__key');
    const typedEl = el('span', 'boot__typed');
    const ghost = el('span', 'boot__ghost', text);
    key.append(typedEl, ghost);
    li.append(key);
    let dots = null;
    let val = null;
    if (!ready) {
      dots = el('span', 'boot__dots');
      val = el('span', 'boot__val', value);
      li.append(dots, val);
    }
    if (log) log.append(li);
    if (ready) {
      t = t - GAP + VERIFY;
      readyNominal = t;
    }
    const t0 = t;
    const tKey = ready ? t0 : t0 + text.length / CPS;
    const tLead = ready ? t0 : tKey + LEAD;
    lines.push({ li, key, typedEl, ghost, dots, val, text, t0, tKey, tLead, ready, typed: 0, stage: 0 });
    t = tLead + GAP;
  }

  slots = [...row.children].map((pip) => {
    pip.classList.remove('is-on', 'is-busy');
    return { el: pip, on: false, busy: false };
  });
  lastLit = -1;
  cursorSpot = null;
  blinkFrom = 0;
  lastTc = '';
  lastPct = '';
}

/* --------------------------------------------------------------- timeline */
// One number drives the meter, the LOAD readout, the slot pips and the slot count.
// It eases in (the loader warms up), stops just short of the last slot, and only reaches
// 1 at the instant READY stamps, so all four complete on the same frame.
function progressAt(t) {
  if (frozenP >= 0) return frozenP;
  if (readyAt >= 0 && t >= readyAt) return 1;
  const p = Math.min(seg(t, LOG_START, readyNominal) ** EASE_P, HOLD_P);
  return Math.floor(p * 100 + 1e-6) / 100;
}

function setVars(v) {
  const s = els.boot.style;
  s.setProperty('--boot-sx', v.sx.toFixed(4));
  s.setProperty('--boot-sy', v.sy.toFixed(4));
  s.setProperty('--boot-br', v.br.toFixed(3));
  s.setProperty('--boot-o', v.o.toFixed(3));
  s.setProperty('--beam-sx', v.beamSx.toFixed(4));
  s.setProperty('--beam-o', v.beamO.toFixed(3));
  s.setProperty('--boot-split', v.split.toFixed(4));
  s.setProperty('--boot-flash', v.flash.toFixed(3));
  s.setProperty('--boot-roll', v.roll.toFixed(4));
  s.setProperty('--boot-progress', v.progress.toFixed(2));
}

const V = { sx: 1, sy: 0.004, br: 1, o: 0, beamSx: 0, beamO: 0, split: 0, flash: 0, roll: 0, progress: 0 };

function computeVisual(t) {
  // Power-on: line sweeps across, then blooms vertically with a phosphor overshoot.
  V.beamSx = outCubic(seg(t, 0, 0.07));
  V.beamO = seg(t, 0, 0.015) * (1 - seg(t, 0.1, 0.2));
  V.sx = lerp(0.18, 1, outCubic(seg(t, 0.02, 0.1)));
  V.sy = lerp(0.004, 1, outBack(seg(t, 0.06, 0.18)));
  V.o = seg(t, 0.03, 0.055);
  V.br = 1 + 2.8 * (1 - outCubic(seg(t, 0.04, 0.3)));
  V.flash = Math.sin(Math.PI * seg(t, 0.04, 0.22)) ** 2 * 0.7;
  V.split = 0;
  V.roll = (t * 0.55) % 1;
  V.progress = progressAt(t);

  if (t >= revealAt) {
    // Reveal: collapse into the phosphor line, then the screen splits open from it.
    const u = seg(t, revealAt, revealAt + revealDur);
    const c = inCubic(seg(u, 0, 0.42));
    V.sy = lerp(revealFrom.sy, 0.004, c);
    V.sx = lerp(revealFrom.sx, 1.06, c);
    V.br = lerp(revealFrom.br, 3.4, c);
    V.o = revealFrom.o * (1 - seg(u, 0.4, 0.52));
    V.beamSx = 1;
    V.beamO = seg(u, 0.22, 0.4) * (1 - seg(u, 0.55, 1));
    V.flash = Math.sin(Math.PI * seg(u, 0.28, 0.8)) * 0.55;
    V.split = inOutCubic(seg(u, SPLIT_FROM, 1));
  }
  return V;
}

function setTyped(ln, n) {
  if (n === ln.typed) return;
  ln.typed = n;
  ln.typedEl.textContent = ln.text.slice(0, n);
  ln.ghost.textContent = ln.text.slice(n);
}

function typeLog(t) {
  // The cursor is a terminal block: it sits on the next character cell (over the ghost
  // text), and once a row resolves it drops to the start of the next row, so it never
  // parks after a right-aligned value and never leaves the panel's text column.
  let host = null;
  let before = null;
  let typing = false;
  let prevDone = true;
  for (const ln of lines) {
    if (ln.ready) {
      if (readyAt >= 0 && t >= readyAt) {
        if (ln.stage < 2) {
          ln.stage = 2;
          setTyped(ln, ln.text.length);
          ln.li.classList.add('is-on', 'is-done');
        }
        host = ln.key; before = null;
      } else if (prevDone) { host = ln.key; before = ln.ghost; }
      break;
    }
    if (t < ln.t0) {
      if (prevDone) { host = ln.key; before = ln.ghost; }
      break;
    }
    if (ln.stage === 0) { ln.stage = 1; ln.li.classList.add('is-on'); }
    const n = Math.min(ln.text.length, Math.floor((t - ln.t0) * CPS + 1e-6));
    setTyped(ln, n);
    host = ln.key;
    before = ln.ghost;
    typing = n < ln.text.length;
    ln.li.style.setProperty('--lead', seg(t, ln.tKey, ln.tLead).toFixed(3));
    if (t >= ln.tLead) {
      if (ln.stage < 2) { ln.stage = 2; ln.li.classList.add('is-done'); }
      prevDone = true;
    } else {
      prevDone = false;
      break;
    }
  }

  const cur = els.cursor;
  const spot = before || host;
  if (spot !== cursorSpot) { cursorSpot = spot; blinkFrom = t; }
  if (host && (cur.parentNode !== host || cur.nextSibling !== before)) host.insertBefore(cur, before);
  if (!host && cur.parentNode) cur.remove();
  // Solid while typing, 2.4 Hz blink while idle (phase restarts whenever it moves).
  cur.classList.toggle('is-off', !typing && ((t - blinkFrom) * 2.4) % 1 > 0.55);

  // Slots + readouts, all from the one progress value.
  const total = slots.length;
  const p = V.progress;
  const lit = Math.min(total, Math.floor(p * total + 1e-6));
  if (lit !== lastLit) {
    lastLit = lit;
    slots.forEach((s, i) => {
      const on = i < lit;
      const busy = i === lit && p < 1 && frozenP < 0; // the bay currently mounting
      if (on !== s.on) { s.on = on; s.el.classList.toggle('is-on', on); }
      if (busy !== s.busy) { s.busy = busy; s.el.classList.toggle('is-busy', busy); }
    });
    els.count.textContent = `${pad2(lit)}/${pad2(total)}`;
  }
  const pct = `LOAD ${String(Math.round(p * 100)).padStart(3, '0')}%`;
  if (pct !== lastPct) { lastPct = pct; els.pct.textContent = pct; }
  const tc = `T+${t.toFixed(3)}`;
  if (tc !== lastTc) { lastTc = tc; els.tc.textContent = tc; }
}

function setPhase(phase) {
  if (state.phase === phase) return;
  state.phase = phase;
  if (els) els.boot.dataset.phase = phase;
  if (phase === 'log' || phase === 'reveal') emit(phase);
}

function scheduleReveal(at, dur) {
  revealAt = at;
  revealDur = dur;
}

function tick(dt) {
  // A long first frame slows the boot down instead of skipping the power-on.
  state.t += Math.min(dt, 0.05);
  const t = state.t;

  if (state.active) {
    // READY: on time if the fonts and hero art are in, otherwise as soon as they are,
    // and unconditionally at READY_LATEST so the overlay is always gone by CAP.
    if (readyAt < 0 && !state.skipped && t >= readyNominal && (gate.open || t >= READY_LATEST)) {
      readyAt = t;
      const at = readyAt + READY_BEAT;
      scheduleReveal(at, Math.max(0.12, Math.min(REVEAL_DUR, END_BY - at)));
    }
    if (t >= revealAt) setPhase('reveal');
    else if (t >= LOG_START) setPhase('log');
    computeVisual(t);
    setVars(V);
    typeLog(t);

    const u = (t - revealAt) / revealDur;
    if (revealingSince < 0 && u >= SPLIT_FROM) {
      revealingSince = t;
      root.classList.add('is-revealing');
    }
    if (u >= 1 - 1e-6) finish();
  }

  if (!state.active && revealingSince >= 0 && t - revealingSince >= REVEALING_FOR) {
    root.classList.remove('is-revealing');
    revealingSince = -1;
  }
  if (!state.active && revealingSince < 0) stopClock();
}

function startClock() {
  if (!off) off = clock.subscribe(tick);
}
function stopClock() {
  if (off) { off(); off = null; }
}

function onInput() {
  if (!state.active || state.phase === 'reveal') return;
  state.skipped = true;
  emit('skipped');
  // Fast reveal from wherever the tube currently is; the meter stops where it was.
  computeVisual(state.t);
  frozenP = V.progress;
  revealFrom = { sx: V.sx, sy: V.sy, br: V.br, o: V.o };
  scheduleReveal(state.t, SKIP_DUR);
  setPhase('reveal');
}

// The key that wakes the screen should not also act on the page underneath (Enter would
// launch a game, arrows would move the selection). Tab and modified keys pass through.
function onKey(e) {
  if (!state.active || state.phase === 'reveal') return;
  onInput();
  if (e.key === 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
  e.stopImmediatePropagation();
  const k = e.key || '';
  if (k === 'Enter' || k === ' ' || k.startsWith('Arrow')) e.preventDefault();
}

function listen(on) {
  if (on === listening) return;
  listening = on;
  const method = on ? 'addEventListener' : 'removeEventListener';
  window[method]('keydown', onKey, { capture: true });
  for (const type of SKIP_POINTER) window[method](type, onInput, { capture: true, passive: true });
}

function finish() {
  state.active = false;
  state.done = true;
  state.endedAt = state.t;
  setPhase('done');
  listen(false);
  root.classList.remove('is-booting');
  if (els) {
    els.boot.hidden = true;
    delete els.boot.dataset.phase;
  }
  try { sessionStorage.setItem(STORE_KEY, '1'); } catch { /* storage blocked */ }
  emit('done');
}

/* ---------------------------------------------------------------- exports */
function run() {
  if (!grab()) { root.classList.remove('is-booting'); state.done = true; state.phase = 'done'; return; }
  stopClock();
  root.classList.remove('is-revealing');
  buildLog();
  armGate();
  state.t = 0;
  state.shown = true;
  state.active = true;
  state.done = false;
  state.skipped = false;
  state.endedAt = -1;
  state.phase = 'idle';
  readyAt = -1;
  frozenP = -1;
  scheduleReveal(Infinity, REVEAL_DUR);
  revealFrom = { sx: 1, sy: 1, br: 1, o: 1 };
  revealingSince = -1;
  root.classList.add('is-booting');
  els.boot.hidden = false;
  setPhase('power');
  computeVisual(0);
  setVars(V);
  typeLog(0);
  listen(true);
  startClock();
  emit('start');
}

export function initBoot() {
  try {
    if (!root.classList.contains('is-booting') || reducedMotion()) {
      root.classList.remove('is-booting');
      state.done = true;
      state.phase = 'done';
      return;
    }
    run();
  } catch (err) {
    // Fail open: never leave the page hidden behind the overlay.
    root.classList.remove('is-booting', 'is-revealing');
    const boot = document.querySelector('[data-boot]');
    if (boot) boot.hidden = true;
    state.active = false;
    state.done = true;
    state.phase = 'done';
    throw err;
  }
}

export function startBoot({ force = false } = {}) {
  if (reducedMotion()) return bootState();
  if (!force) {
    let seen = false;
    try { seen = sessionStorage.getItem(STORE_KEY) === '1'; } catch { /* ignore */ }
    if (seen || state.active) return bootState();
  }
  run();
  return bootState();
}

export function skipBoot() {
  if (state.active) {
    state.skipped = true;
    emit('skipped');
    finish();
  }
  root.classList.remove('is-revealing');
  revealingSince = -1;
  stopClock();
  return bootState();
}

// total: when the overlay is (or was) gone, in boot seconds — the actual end once done,
// the scheduled end once READY/skip has fixed it, else the on-time plan. Never above cap.
export function bootState() {
  const planned = Number.isFinite(revealAt) ? revealAt + revealDur : readyNominal + READY_BEAT + REVEAL_DUR;
  const total = state.endedAt >= 0 ? state.endedAt : planned;
  return {
    shown: state.shown,
    active: state.active,
    phase: state.phase,
    t: +state.t.toFixed(3),
    done: state.done,
    skipped: state.skipped,
    total: +total.toFixed(3),
    cap: CAP,
    progress: state.shown ? V.progress : 0,
    readyAt: readyAt >= 0 ? +readyAt.toFixed(3) : null,
    milestones: { fonts: gate.fonts, hero: gate.hero },
  };
}
