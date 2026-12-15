// boot.js — once-per-session CRT power-on sequence (FX / Motion builder).
//
// Timeline (seconds, all driven by the shared clock so ?qa=1 can step it exactly):
//   0.00–0.35  power   a phosphor line sweeps across the tube and blooms into the panel
//   0.32–1.45  log     terminal lines type in, nine cartridge slots light, meter fills
//   1.45–1.80  reveal  the panel collapses back into the line and the screen splits open
//                      (html.is-revealing for 0.8 s lets fx.css stagger the stage in)
//   done       html.is-booting removed, overlay hidden, sessionStorage['hub:booted'] = '1'
//
// Any keydown / pointerdown / wheel / touchstart while booting jumps to a 0.2 s reveal.
// Everything visual is expressed as CSS custom properties written on the overlay, so the
// stylesheet (fx.css) owns the look and this file only owns time.

import { clock } from './clock.js';

window.__hubBootOwner = true;

const root = document.documentElement;
const STORE_KEY = 'hub:booted';

const LOG_START = 0.3;      // first keystroke (overlaps the tail of the power-on bloom)
const CPS = 150;            // typing speed, characters per second (fast terminal output)
const LEAD = 0.04;          // dotted leaders draw in this long
const GAP = 0.012;          // beat between lines
const READY_PAUSE = 0.03;
const METER_END = 1.36;     // the load meter tops out just before the reveal
const REVEAL_AT = 1.45;
const REVEAL_DUR = 0.35;
const SKIP_DUR = 0.2;
const REVEALING_FOR = 0.8;  // html.is-revealing lifetime (stage stagger)
const SPLIT_FROM = 0.38;    // fraction of the reveal at which the screen starts to split
const SKIP_POINTER = ['pointerdown', 'wheel', 'touchstart'];

const state = {
  shown: false,
  active: false,
  phase: 'idle',
  t: 0,
  done: false,
  skipped: false,
};

let els = null;            // cached overlay nodes
let lines = [];            // [{li, key, dots, val, text, value, t0, tKey, tLead, ready, typed, stage}]
let slots = [];            // [{el, at, on}]
let off = null;            // clock unsubscribe
let revealAt = REVEAL_AT;  // when the reveal starts (moves earlier on skip)
let revealDur = REVEAL_DUR;
let revealFrom = { sx: 1, sy: 1, br: 1, o: 1 };
let revealingSince = -1;   // boot-time is-revealing was added (-1 = not yet)
let logEnd = 1.37;
let lastTc = '';
let lastPct = '';
let lastSlotCount = -1;
let listening = false;
let cursorAt = null;
let blinkFrom = 0;

/* ------------------------------------------------------------------ helpers */
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const seg = (t, a, b) => clamp01((t - a) / (b - a));
const outCubic = (x) => 1 - (1 - x) ** 3;
const inCubic = (x) => x * x * x;
const inOutCubic = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const outBack = (x) => { const c = 1.9; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };
const lerp = (a, b, k) => a + (b - a) * k;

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
  if (meter) meter.before(bay); else panel.append(bay);

  els = { boot, panel, log, fill, meter, beam, crt, tc, count, pct, row, total: n, titles: tiles.length || 9 };
  return els;
}

function buildLog() {
  const { log, row, total, titles } = els;
  const cursor = el('span', 'boot__cursor');
  lines = [];
  const spec = [
    ['> POWER', 'OK'],
    ['> MOUNTING LIBRARY', `${String(titles).padStart(2, '0')} TITLES`],
    ['> STUDIO LINK', 'TECHNOMANCY TAVERN'],
    ['> AUDIO BUS', 'STANDBY'],
    ['> SIGNAL', 'LOCKED'],
    ['READY. PICK A CARTRIDGE.', null],
  ];
  if (log) log.textContent = '';
  let t = LOG_START;
  for (const [text, value] of spec) {
    const ready = value == null;
    const li = el('li', ready ? 'boot__line boot__line--ready' : 'boot__line');
    const key = el('span', 'boot__key');
    li.append(key);
    let dots = null;
    let val = null;
    if (!ready) {
      dots = el('span', 'boot__dots');
      val = el('span', 'boot__val', value);
      li.append(dots, val);
    }
    if (log) log.append(li);
    if (ready) t += READY_PAUSE;
    const t0 = t;
    const tKey = t0 + text.length / CPS;
    const tLead = ready ? tKey : tKey + LEAD;
    lines.push({ li, key, dots, val, text, value, t0, tKey, tLead, ready, typed: -1, stage: 0 });
    t = ready ? tKey : tLead + GAP;
  }
  logEnd = t;
  els.cursor = cursor;

  // Cartridge slots light one by one while "MOUNTING LIBRARY" types.
  const mount = lines[1];
  slots = [...row.children].map((pip, i) => ({ el: pip, at: lerp(mount.t0, mount.tLead, (i + 1) / (total + 1)), on: false }));
  for (const s of slots) s.el.classList.remove('is-on');
  lastSlotCount = -1;
  cursorAt = null;
  blinkFrom = 0;
  lastTc = '';
  lastPct = '';
}

/* --------------------------------------------------------------- timeline */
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
  s.setProperty('--boot-progress', v.progress.toFixed(4));
}

const V = { sx: 1, sy: 0.004, br: 1, o: 0, beamSx: 0, beamO: 0, split: 0, flash: 0, roll: 0, progress: 0 };

function computeVisual(t) {
  // Power-on: line sweeps across, then blooms vertically with a phosphor overshoot.
  V.beamSx = outCubic(seg(t, 0, 0.12));
  V.beamO = seg(t, 0, 0.02) * (1 - seg(t, 0.17, 0.32));
  V.sx = lerp(0.18, 1, outCubic(seg(t, 0.03, 0.15)));
  V.sy = lerp(0.004, 1, outBack(seg(t, 0.1, 0.3)));
  V.o = seg(t, 0.05, 0.09);
  V.br = 1 + 2.8 * (1 - outCubic(seg(t, 0.07, 0.42)));
  V.flash = Math.sin(Math.PI * seg(t, 0.07, 0.34)) ** 2 * 0.7;
  V.split = 0;
  V.roll = (t * 0.55) % 1;
  V.progress = Math.round(seg(t, LOG_START, Math.max(logEnd, METER_END)) * 50) / 50; // stepped like a real loader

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
    if (!state.skipped) V.progress = 1;
  }
  return V;
}

function typeLog(t) {
  let cursorHost = null;
  let typing = false;
  for (const ln of lines) {
    if (t < ln.t0) break;
    if (ln.stage === 0) { ln.stage = 1; ln.li.classList.add('is-on'); }
    const n = Math.min(ln.text.length, Math.floor((t - ln.t0) * CPS + 1e-6));
    if (n !== ln.typed) { ln.typed = n; ln.key.textContent = ln.text.slice(0, n); }
    cursorHost = ln.key;
    typing = n < ln.text.length;
    if (!ln.ready) {
      const lead = seg(t, ln.tKey, ln.tLead);
      ln.li.style.setProperty('--lead', lead.toFixed(3));
      if (t >= ln.tLead && ln.stage < 2) { ln.stage = 2; ln.li.classList.add('is-done'); }
      if (ln.stage === 2) cursorHost = ln.val; // parks after the value until the next line starts
    } else if (n >= ln.text.length && ln.stage < 2) {
      ln.stage = 2;
      ln.li.classList.add('is-done');
    }
    if (ln.ready && ln.stage === 2) cursorHost = ln.key;
  }
  const cur = els.cursor;
  if (cursorHost !== cursorAt) { cursorAt = cursorHost; blinkFrom = t; }
  if (cursorHost && cur.parentNode !== cursorHost) cursorHost.append(cur);
  if (cursorHost && cur.parentNode === cursorHost && cur !== cursorHost.lastChild) cursorHost.append(cur);
  if (!cursorHost && cur.parentNode) cur.remove();
  // Solid while typing, 2.4 Hz blink while idle (phase restarts whenever it moves).
  cur.classList.toggle('is-off', !typing && ((t - blinkFrom) * 2.4) % 1 > 0.55);

  // Slots + readouts.
  let lit = 0;
  for (const s of slots) {
    if (!s.on && t >= s.at) { s.on = true; s.el.classList.add('is-on'); }
    if (s.on) lit++;
  }
  if (lit !== lastSlotCount) {
    lastSlotCount = lit;
    els.count.textContent = `${String(lit).padStart(2, '0')}/${String(slots.length).padStart(2, '0')}`;
  }
  const pct = `LOAD ${String(Math.round(V.progress * 100)).padStart(3, '0')}%`;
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

function tick(dt) {
  // A long first frame slows the boot down instead of skipping the power-on.
  state.t += Math.min(dt, 0.05);
  const t = state.t;

  if (state.active) {
    if (t >= revealAt) setPhase('reveal');
    else if (t >= LOG_START) setPhase('log');
    computeVisual(t);
    setVars(V);
    typeLog(t);

    const u = (t - revealAt) / revealDur;
    if (revealingSince < 0 && t >= revealAt && u >= SPLIT_FROM) {
      revealingSince = t;
      root.classList.add('is-revealing');
    }
    if (u >= 1) finish();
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
  // Fast reveal from wherever the tube currently is.
  computeVisual(state.t);
  revealFrom = { sx: V.sx, sy: V.sy, br: V.br, o: V.o };
  revealAt = state.t;
  revealDur = SKIP_DUR;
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
  state.t = 0;
  state.shown = true;
  state.active = true;
  state.done = false;
  state.skipped = false;
  state.phase = 'idle';
  revealAt = REVEAL_AT;
  revealDur = REVEAL_DUR;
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

export function bootState() {
  return {
    shown: state.shown,
    active: state.active,
    phase: state.phase,
    t: +state.t.toFixed(3),
    done: state.done,
    skipped: state.skipped,
  };
}
