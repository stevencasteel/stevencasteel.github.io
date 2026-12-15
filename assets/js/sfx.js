// sfx.js — tactile UI sound (Interaction builder). Off by default.
//
// Everything is synthesized with Web Audio (no files): a pentatonic "move" blip whose
// pitch follows the tile index (so sweeping the shelf plays a melody), a launch arpeggio
// with a filtered-noise whoosh, and a two-note chirp confirming the toggle. The
// AudioContext is only ever created or resumed inside/after a user gesture.

const KEY = 'hub:sfx';
const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext || null) : null;
const MASTER = 0.12;
const MOVE_GAP_MS = 35;
const PENTA = [0, 2, 4, 7, 9];      // major pentatonic degrees (semitones)
const BASE_HZ = 392;                // G4
const GESTURES = ['pointerdown', 'pointerup', 'keydown', 'click', 'touchend'];

let ready = false;
let enabled = false;
let ctx = null;
let bus = null;
let noise = null;
let played = 0;
let lastMove = -Infinity;
let gestureSeen = false;
let armed = false;
let toggle = null;
let label = null;

export function initSfx() {
  if (ready) return;
  toggle = document.querySelector('[data-sfx-toggle]');
  if (!toggle) return; // no switch on this page (404): stay silent
  ready = true;
  label = toggle.querySelector('[data-sfx-label]') || document.querySelector('[data-sfx-label]');

  if (!AC) {
    enabled = false;
    paint();
    toggle.disabled = true;
    toggle.title = 'Sound is not supported in this browser';
    return;
  }

  enabled = readPref() === '1';
  paint();
  toggle.addEventListener('click', () => setSfx(!enabled));
  document.addEventListener('hub:select', onSelect);
  document.addEventListener('hub:launch', onLaunch);
  document.addEventListener('visibilitychange', onVisibility);
  addEventListener('pointerdown', markGesture, { capture: true, passive: true });
  addEventListener('keydown', markGesture, { capture: true, passive: true });
  if (enabled) arm();
}

export function sfxState() {
  return { enabled, context: ctx ? ctx.state : null, played };
}

export function setSfx(on) {
  const want = !!on && !!AC && ready;
  enabled = want;
  writePref(want ? '1' : '0');
  paint();
  if (want) {
    if (hasActivation() && ensureContext()) play('toggle');
    else arm();
  } else if (ctx && ctx.state === 'running') {
    ctx.suspend().catch(() => {});
  }
  return sfxState();
}

/* ---- UI + persistence ---- */

function paint() {
  if (!toggle) return;
  toggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  if (label) label.textContent = enabled ? 'On' : 'Off';
}

function readPref() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

function writePref(v) {
  try { localStorage.setItem(KEY, v); } catch { /* storage blocked */ }
}

/* ---- gesture gating ---- */

function markGesture() {
  gestureSeen = true;
}

function hasActivation() {
  const ua = navigator.userActivation;
  return ua ? ua.hasBeenActive || ua.isActive : gestureSeen;
}

// Stored "on": wait for the first real gesture before touching Web Audio.
function arm() {
  if (armed || ctx) return;
  armed = true;
  for (const type of GESTURES) addEventListener(type, onGesture, { capture: true, passive: true });
}

function disarm() {
  if (!armed) return;
  armed = false;
  for (const type of GESTURES) removeEventListener(type, onGesture, { capture: true });
}

function onGesture() {
  const ua = navigator.userActivation;
  if (ua && !ua.isActive) return; // not an activation-granting event yet (e.g. touch pointerdown)
  gestureSeen = true;
  disarm();
  if (enabled) ensureContext();
}

function ensureContext() {
  if (!AC) return null;
  if (!ctx) {
    try {
      ctx = new AC({ latencyHint: 'interactive' });
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 5200;
      lowpass.Q.value = 0.4;
      const master = ctx.createGain();
      master.gain.value = MASTER;
      lowpass.connect(master);
      master.connect(ctx.destination);
      bus = lowpass;
    } catch {
      ctx = null;
      bus = null;
      return null;
    }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function onVisibility() {
  if (!ctx) return;
  if (document.hidden) { if (ctx.state === 'running') ctx.suspend().catch(() => {}); }
  else if (enabled && hasActivation() && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

/* ---- event hooks ---- */

function onSelect(e) {
  const d = e.detail || {};
  if (d.source !== 'pointer' && d.source !== 'keyboard') return;
  const now = performance.now();
  if (now - lastMove < MOVE_GAP_MS) return;
  if (play('move', d.index | 0)) lastMove = now;
}

function onLaunch() {
  play('launch');
}

/* ---- synthesis ---- */

function canPlay() {
  if (!enabled || !ctx || !bus || ctx.state === 'closed') return false;
  if (ctx.state === 'running') return true;
  if (!hasActivation()) return false;
  ctx.resume().catch(() => {});
  return true;
}

function play(kind, index = 0) {
  if (!canPlay()) return false;
  try {
    const t = ctx.currentTime + 0.004;
    if (kind === 'move') {
      blip(noteHz(index), t, 0.038, 0.55);
    } else if (kind === 'launch') {
      const root = noteHz(5);
      blip(root, t, 0.07, 0.42);
      blip(root * 1.5, t + 0.055, 0.07, 0.42);
      blip(root * 2, t + 0.11, 0.11, 0.48);
      whoosh(t, 0.18);
    } else if (kind === 'toggle') {
      blip(noteHz(3), t, 0.05, 0.5);
      blip(noteHz(6), t + 0.065, 0.07, 0.5);
    } else {
      return false;
    }
    played++;
    return true;
  } catch {
    return false;
  }
}

function noteHz(i) {
  const n = Math.max(0, i | 0);
  const semis = Math.floor(n / PENTA.length) * 12 + PENTA[n % PENTA.length];
  return BASE_HZ * Math.pow(2, semis / 12);
}

// Crisp square/triangle blip with a tiny downward pitch flick.
function blip(freq, t, dur, peak) {
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(peak, t + 0.003);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  env.connect(bus);

  const tri = ctx.createOscillator();
  tri.type = 'triangle';
  tri.frequency.setValueAtTime(freq, t);
  tri.frequency.exponentialRampToValueAtTime(freq * 0.985, t + dur);
  tri.connect(env);

  const sq = ctx.createOscillator();
  sq.type = 'square';
  sq.frequency.setValueAtTime(freq, t);
  sq.frequency.exponentialRampToValueAtTime(freq * 0.985, t + dur);
  const sqGain = ctx.createGain();
  sqGain.gain.value = 0.28;
  sq.connect(sqGain);
  sqGain.connect(env);

  const end = t + dur + 0.02;
  tri.start(t); sq.start(t);
  tri.stop(end); sq.stop(end);
  tri.onended = () => { env.disconnect(); sqGain.disconnect(); };
}

// Band-passed noise sweeping upward: the "cartridge in" whoosh.
function whoosh(t, dur) {
  if (!noise) {
    const len = Math.ceil(ctx.sampleRate * 0.3);
    noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.Q.value = 1.1;
  band.frequency.setValueAtTime(500, t);
  band.frequency.exponentialRampToValueAtTime(4200, t + dur);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(0.32, t + dur * 0.3);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(band);
  band.connect(env);
  env.connect(bus);
  src.start(t);
  src.stop(t + dur + 0.02);
  src.onended = () => { band.disconnect(); env.disconnect(); };
}
