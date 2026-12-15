// library.js — the console selection model (Interaction builder).
//
// One title is "selected" at a time and the whole stage reacts: tile state, stage copy
// (with a short decode scramble on the title), hero-art crossfade, root accent theme, a
// clock-timed `.is-switching` pulse on the stage and a `hub:select` event for the FX/SFX
// modules. Mouse hover, keyboard focus, arrow keys, Home/End, the shelf arrows and an
// idle "attract mode" all drive the same select(). Every timer runs on the shared clock
// (clock.js) so the QA bridge can step it deterministically.

import { clock } from './clock.js';
import { sfxState } from './sfx.js';

const IDLE_BEFORE_ATTRACT = 30; // s without input before attract mode starts
const ATTRACT_SLOT = 6;         // s per title while attracting
const HOVER_INTENT = 0.09;      // s a mouse must rest on a tile before it re-themes the page
const SWITCH_DUR = 0.45;        // s of `.is-switching` on the stage after a change
const SCRAMBLE_DUR = 0.28;      // s for the title decode
const SCRAMBLE_RATE = 30;       // glyph refreshes per second
const LAUNCH_DELAY = 0.14;      // s between the launch sound and navigation
const PRELOAD_DELAY = 0.5;      // s a selection must settle before neighbours preload
const GLYPHS_EDGE = '▓▒░█';     // the decode "cursor"
const GLYPHS = '<>/\\#01';      // narrow glyphs for the not-yet-decoded tail

const root = document.documentElement;
const SEL_TILE = 'a[data-tile]';

let ready = false;
let tiles = [];
let catalog = [];
let current = -1;
const el = {};

let reduced = false;
let stageVisible = true;
let bootActive = false;
let engaged = false;      // user has shown intent (hover/focus/keys) → OK to preload heroes
const preloaded = new Set();

// clock-driven work
let unsub = null;
let scr = null;           // title scramble in flight
let switchT = 0;          // remaining `.is-switching` time
let preloadIn = 0;        // countdown to neighbour preload
let launch = null;        // pending delayed navigation {href, t}
let heroToken = 0;

// attract mode
let idleFor = 0;
let attractActive = false;
let slotT = 0;
let progress = 0;
let progressWritten = -1;

// pointer bookkeeping (ignore synthetic hovers caused by content moving under a still cursor)
let lastX = null;
let lastY = null;
let pointerStale = false;  // wheel/keys/scroll happened since the pointer last really moved
let pointerFocus = false;

/* ----------------------------------------------------------------------------------------
   Public API
   ---------------------------------------------------------------------------------------- */

export function initLibrary() {
  if (ready) return;
  const track = document.querySelector('[data-shelf]');
  if (!track) return; // 404 page and friends: nothing to drive
  tiles = [...track.querySelectorAll(SEL_TILE)];
  if (!tiles.length) return;
  ready = true;

  el.track = track;
  el.shelf = track.closest('.shelf') || track.parentElement;
  el.stage = document.querySelector('[data-stage]');
  el.title = document.querySelector('[data-stage-title]');
  el.pitch = document.querySelector('[data-stage-pitch]');
  el.index = document.querySelector('[data-stage-index]');
  el.note = document.querySelector('[data-stage-note]');
  el.play = document.querySelector('[data-stage-play]');
  el.source = document.querySelector('[data-stage-source]');
  el.attract = document.querySelector('[data-attract]');
  el.prev = document.querySelector('[data-shelf-prev]');
  el.next = document.querySelector('[data-shelf-next]');
  el.heroes = [...document.querySelectorAll('img[data-stage-img]')];
  el.meta = {};
  for (const dd of document.querySelectorAll('[data-meta]')) el.meta[dd.dataset.meta] = dd;

  catalog = tiles.map((a, index) => {
    const d = a.dataset;
    const accent = (d.accent || readTileAccent(a) || '#22c55e').trim();
    return {
      index, el: a, accent, rgb: hexToRgb(accent),
      slug: d.slug || '', title: d.title || a.textContent.trim(),
      pitch: d.pitch || '', genre: d.genre || '', inputs: d.inputs || '', stack: d.stack || '',
      updated: d.updated || '', note: d.note || '', source: d.source || '', hero: d.hero || '', heroSm: d.heroSm || '',
      href: a.getAttribute('href') || '',
    };
  });

  const activeHero = el.heroes.find((i) => i.classList.contains('is-active'));
  if (activeHero) preloaded.add(activeHero.getAttribute('src'));

  // reduced motion (live)
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  reduced = mq.matches;
  const onMotionPref = () => {
    reduced = mq.matches;
    if (reduced) { finishScramble(); exitAttract(); idleFor = 0; }
    wake();
  };
  if (mq.addEventListener) mq.addEventListener('change', onMotionPref);
  else if (mq.addListener) mq.addListener(onMotionPref);

  // stage on screen?
  if (el.stage && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      stageVisible = e.isIntersecting && (e.intersectionRatio >= 0.15 || e.intersectionRect.height >= innerHeight * 0.4);
      if (!stageVisible) { exitAttract(); idleFor = 0; }
      wake();
    }, { threshold: [0, 0.15, 0.3, 0.6] });
    io.observe(el.stage);
  }

  // input model
  track.addEventListener('pointerover', onTileHover);
  track.addEventListener('pointermove', onTileHover);
  track.addEventListener('pointerleave', () => { hoverPending = null; });
  track.addEventListener('focusin', onTileFocus);
  track.addEventListener('scroll', onTrackScroll, { passive: true });
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('click', onClick);
  el.shelf?.addEventListener('focusin', engage);
  el.prev?.addEventListener('click', () => pageShelf(-1));
  el.next?.addEventListener('click', () => pageShelf(1));

  // anything the user does resets the attract timer
  const opts = { capture: true, passive: true };
  addEventListener('pointermove', onPointerMove, opts);
  addEventListener('pointerdown', onPointerDown, opts);
  addEventListener('keydown', onAnyKey, opts);
  addEventListener('wheel', onWheel, opts);
  addEventListener('touchstart', resetIdle, opts);
  addEventListener('scroll', onPageScroll, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  addEventListener('pageshow', (e) => { if (e.persisted) { launch = null; resetIdle(); } });

  // boot sequence pauses the idle clock
  document.addEventListener('hub:boot', (e) => {
    const phase = e.detail?.phase;
    if (phase === 'start') bootActive = true;
    else if (phase === 'done' || phase === 'skipped') { bootActive = false; resetIdle(); }
  });

  // shelf arrow state
  if ('ResizeObserver' in window) new ResizeObserver(updateNav).observe(track);
  addEventListener('resize', updateNav, { passive: true });
  addEventListener('load', updateNav, { once: true });
  updateNav();

  let start = tiles.findIndex((t) => t.classList.contains('is-selected'));
  if (start < 0) start = 0;
  render(start, 'init', true);
  wake();
}

/** Select title `index`. Returns the new selection snapshot. */
export function select(index, { source = 'pointer', instant = false } = {}) {
  if (!ready) return null;
  let i = Math.round(Number(index));
  if (!Number.isFinite(i)) return getSelection();
  i = Math.max(0, Math.min(catalog.length - 1, i));
  const forced = source === 'qa' && instant;
  if (i === current && !forced) return getSelection();
  render(i, source, instant);
  return getSelection();
}

export function getSelection() {
  if (!ready || current < 0) return null;
  const c = catalog[current];
  const shown = el.heroes.find((l) => l.classList.contains('is-active'));
  return { index: current, slug: c.slug, title: c.title, accent: c.accent, hero: (shown && (shown.currentSrc || shown.getAttribute('src')) || c.hero).replace(location.origin, '') };
}

export function attractState() {
  return {
    enabled: attractAllowed(),
    active: attractActive,
    idleFor: +idleFor.toFixed(3),
    progress: +progress.toFixed(3),
  };
}

/** Reset the idle timer and leave attract mode. */
export function resetIdle(opts = {}) {
  idleFor = 0;
  if (opts.forgetPick) userPicked = false; // QA: start from a fresh visit
  if (attractActive) exitAttract();
  if (!unsub && ready) wake();
}

/* ----------------------------------------------------------------------------------------
   Rendering a selection
   ---------------------------------------------------------------------------------------- */

function render(i, source, instant) {
  const item = catalog[i];
  const prev = current;
  const isInit = source === 'init';
  const animate = !instant && !isInit && !reduced;
  current = i;

  // 0. read layout for the shelf scroll before any writes
  const scrollTarget = (source === 'pointer' || (isInit && i === 0)) ? null : trackTargetFor(i);

  // 1. tiles: exactly one selected
  if (isInit || instant || prev < 0) {
    for (const t of tiles) if (t !== item.el) clearSelected(t);
  } else if (tiles[prev]) clearSelected(tiles[prev]);
  item.el.classList.add('is-selected');
  item.el.setAttribute('aria-current', 'true');

  // 2. stage copy
  setText(el.pitch, item.pitch);
  for (const key of ['genre', 'updated']) setText(el.meta[key], item[key]);
  for (const key of ['inputs', 'stack']) setTokens(el.meta[key], item[key]);
  setText(el.index, String(i + 1).padStart(2, '0'));
  if (el.note) {
    setText(el.note, item.note);
    el.note.hidden = !item.note;
  }
  if (el.play) {
    if (item.href) setAttr(el.play, 'href', item.href);
    // Accessible name = visible "Play now" + a visually hidden title (keeps label-in-name valid).
    const playName = el.play.querySelector('[data-stage-play-name]');
    if (playName) setText(playName, `: ${item.title}`);
    else setAttr(el.play, 'aria-label', `Play now: ${item.title}`);
  }
  if (el.source) {
    if (item.source) {
      setAttr(el.source, 'href', item.source);
      setAttr(el.source, 'aria-label', `Source: ${item.title} on GitHub`);
    }
    el.source.hidden = !item.source;
  }

  // switching pulse: drop the class first so the title measurement below doubles as the
  // style flush that lets CSS animations keyed on it restart cleanly
  const pulse = !instant && !isInit && el.stage;
  let needFlush = false;
  if (el.stage && el.stage.classList.contains('is-switching')) {
    el.stage.classList.remove('is-switching');
    needFlush = !!pulse;
    if (!pulse) switchT = 0;
  }

  if (animate) {
    startScramble(item.title);
    needFlush = false; // startScramble measured the title → layout already flushed
  } else {
    finishScramble();
    setText(el.title, item.title);
  }

  // 3. hero crossfade
  showHero(heroUrl(item), !animate);

  // 4. root theme
  root.style.setProperty('--accent', item.accent);
  root.style.setProperty('--accent-rgb', item.rgb.join(' '));

  // 5. stage pulse
  if (pulse) {
    if (needFlush) void el.stage.offsetWidth;
    el.stage.classList.add('is-switching');
    switchT = SWITCH_DUR;
  }

  // 6. keep the tile in view inside the shelf (horizontal only)
  if (scrollTarget !== null) scrollTrack(scrollTarget, !instant && !reduced && !clock.manual);

  // preload neighbours once the user has shown intent
  if (source === 'pointer' || source === 'keyboard' || source === 'attract') engaged = true;
  // a title the visitor chose is never taken away from them by the screensaver
  if (source === 'pointer' || source === 'keyboard') userPicked = true;
  if (engaged) preloadIn = PRELOAD_DELAY;

  // 7. tell the world
  document.dispatchEvent(new CustomEvent('hub:select', {
    detail: { index: i, slug: item.slug, accent: item.accent, accentRgb: item.rgb.slice(), source },
  }));
  wake();
}

function clearSelected(t) {
  t.classList.remove('is-selected');
  t.removeAttribute('aria-current');
}

/* ---- title decode scramble ---- */

function startScramble(text) {
  const title = el.title;
  if (!title) return;
  finishScramble();
  // measure the final layout so the scramble can't reflow the copy below it
  setText(title, text);
  const h = title.offsetHeight;
  const cs = getComputedStyle(title);
  let lh = parseFloat(cs.lineHeight);
  if (!Number.isFinite(lh)) lh = parseFloat(cs.fontSize) * 1.2 || h;
  if (h > 0) title.style.height = `${h}px`;
  if (h < lh * 1.5) title.style.whiteSpace = 'nowrap';
  title.setAttribute('aria-label', text);
  scr = { text, chars: Array.from(text), t: 0, key: -1 };
  paintScramble();
}

function paintScramble() {
  const s = scr;
  const p = Math.min(1, s.t / SCRAMBLE_DUR);
  const step = Math.floor(s.t * SCRAMBLE_RATE);
  if (step === s.key) return;
  s.key = step;
  const n = s.chars.length;
  const resolved = Math.floor(n * p);
  let out = '';
  for (let i = 0; i < n; i++) {
    const ch = s.chars[i];
    if (i < resolved || /\s/.test(ch)) { out += ch; continue; }
    const h = hash(i, step);
    out += i - resolved < 2 ? GLYPHS_EDGE[h % GLYPHS_EDGE.length] : GLYPHS[h % GLYPHS.length];
  }
  setText(el.title, out);
}

function finishScramble() {
  if (!scr) return;
  const title = el.title;
  setText(title, scr.text);
  title.style.height = '';
  title.style.whiteSpace = '';
  title.removeAttribute('aria-label');
  scr = null;
}

function hash(a, b) {
  let h = Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 7, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 13;
  return h >>> 0;
}

/* ---- hero crossfade ---- */

function showHero(url, instant) {
  const layers = el.heroes;
  if (!url || !layers.length) return;
  preloaded.add(url);
  const token = ++heroToken;
  const active = layers.find((l) => l.classList.contains('is-active')) || layers[0];
  if (active.getAttribute('src') === url) {
    for (const l of layers) if (l !== active) l.classList.remove('is-active');
    active.classList.add('is-active');
    return;
  }
  const next = layers.find((l) => l !== active);
  if (!next) { active.removeAttribute('srcset'); active.src = url; return; }
  // the first layer ships with a srcset for the initial paint; from now on we pick the size
  next.removeAttribute('srcset');
  next.removeAttribute('sizes');
  if (next.getAttribute('src') !== url) next.src = url;
  const swap = () => {
    if (token !== heroToken) return; // a newer selection won the race
    next.classList.add('is-active');
    active.classList.remove('is-active');
    // QA's manual clock can't advance a real-time crossfade that starts between steps,
    // and instant/reduced swaps shouldn't animate at all.
    if (instant || clock.manual) settleAnimations(layers);
  };
  let decoded;
  try { decoded = typeof next.decode === 'function' ? next.decode() : Promise.resolve(); }
  catch { decoded = Promise.resolve(); }
  decoded.then(swap, swap);
}

function settleAnimations(nodes) {
  for (const n of nodes) {
    if (typeof n.getAnimations !== 'function') continue;
    for (const a of n.getAnimations()) {
      try {
        if (Number.isFinite(a.effect?.getComputedTiming?.().endTime)) a.finish();
      } catch { /* not finishable */ }
    }
  }
}

function preloadNeighbours() {
  if (current < 0 || document.hidden) return;
  for (const j of [current + 1, current - 1]) {
    const url = catalog[j] && heroUrl(catalog[j]);
    if (!url || preloaded.has(url)) continue;
    preloaded.add(url);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    if (typeof img.decode === 'function') img.decode().catch(() => {});
  }
}

function engage() {
  if (engaged) return;
  engaged = true;
  preloadIn = PRELOAD_DELAY;
  wake();
}

/* ---- shelf scrolling ---- */

function trackTargetFor(i) {
  const track = el.track;
  const tile = tiles[i];
  if (!track || !tile) return null;
  const max = track.scrollWidth - track.clientWidth;
  if (max <= 1) return null;
  const tr = track.getBoundingClientRect();
  const r = tile.getBoundingClientRect();
  if (!tr.width || !r.width) return null;
  const margin = Math.min(72, r.width * 0.35, tr.width * 0.08);
  let delta = 0;
  if (r.width + margin * 2 >= tr.width) delta = (r.left + r.right) / 2 - (tr.left + tr.right) / 2;
  else if (r.left < tr.left + margin) delta = r.left - (tr.left + margin);
  else if (r.right > tr.right - margin) delta = r.right - (tr.right - margin);
  const left = Math.max(0, Math.min(max, track.scrollLeft + delta));
  return Math.abs(left - track.scrollLeft) < 1 ? null : left;
}

function scrollTrack(left, smooth) {
  const track = el.track;
  pointerStale = true;
  try { track.scrollTo({ left, behavior: smooth ? 'smooth' : 'instant' }); }
  catch { track.scrollLeft = left; }
}

function pageShelf(dir) {
  const track = el.track;
  engage();
  const max = track.scrollWidth - track.clientWidth;
  const left = Math.max(0, Math.min(max, track.scrollLeft + dir * track.clientWidth * 0.8));
  scrollTrack(left, !reduced && !clock.manual);
}

function updateNav() {
  const track = el.track;
  if (!track || (!el.prev && !el.next)) return;
  const max = track.scrollWidth - track.clientWidth;
  const x = track.scrollLeft;
  setDisabled(el.prev, x <= 1, el.next);
  setDisabled(el.next, x >= max - 1, el.prev);
}

function setDisabled(btn, off, sibling) {
  if (!btn || btn.disabled === off) return;
  // don't strand keyboard focus on a button that is about to be disabled
  if (off && document.activeElement === btn && sibling && !sibling.disabled) sibling.focus({ preventScroll: true });
  btn.disabled = off;
}

function onTrackScroll() {
  pointerStale = true;
  updateNav();
}

/* ----------------------------------------------------------------------------------------
   Input
   ---------------------------------------------------------------------------------------- */

function tileIndex(node) {
  const t = node && node.closest ? node.closest(SEL_TILE) : null;
  return t ? tiles.indexOf(t) : -1;
}

/** Records the pointer position; true when the pointer actually moved. */
function notePointer(e) {
  if (e.clientX === lastX && e.clientY === lastY) return false;
  lastX = e.clientX; lastY = e.clientY;
  pointerStale = false;
  resetIdle();
  return true;
}

function onTileHover(e) {
  if (e.pointerType !== 'mouse') return;
  // content scrolled under a resting cursor produces boundary events too: not a hover
  if (!notePointer(e) && pointerStale) return;
  engage();
  const i = tileIndex(e.target);
  // hover intent: sweeping the cursor across the row shouldn't strobe the whole theme
  if (i < 0 || i === current) { hoverPending = null; return; }
  if (!hoverPending || hoverPending.i !== i) hoverPending = { i, t: 0 };
  wake();
}
let hoverPending = null;

function onTileFocus(e) {
  const i = tileIndex(e.target);
  if (i < 0) return;
  engage();
  if (i !== current) select(i, { source: pointerFocus ? 'pointer' : 'keyboard' });
  else {
    const left = trackTargetFor(i);
    if (left !== null) scrollTrack(left, !reduced && !clock.manual);
  }
}

function focusTile(i) {
  const t = tiles[i];
  if (!t) return;
  pointerFocus = false;
  t.focus({ preventScroll: true });
  if (document.activeElement !== t) select(i, { source: 'keyboard' });
}

const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End']);

function onKeyDown(e) {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
  if (!NAV_KEYS.has(e.key)) return;
  const target = e.target;
  const onTile = tileIndex(target) >= 0;
  if (!onTile) {
    // console feel: arrows with nothing focused drive the shelf
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (!isNeutral(target) || !stageVisible) return;
  }
  e.preventDefault();
  const last = catalog.length - 1;
  const base = current < 0 ? 0 : current;
  let next = base;
  if (e.key === 'ArrowRight') next = Math.min(last, base + 1);
  else if (e.key === 'ArrowLeft') next = Math.max(0, base - 1);
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = last;
  focusTile(next);
}

function isNeutral(node) {
  if (!node || node === document || node === document.body || node === root) return true;
  if (node.isContentEditable) return false;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName)) return false;
  return node === el.shelf || node === el.track || node === el.stage;
}

function onClick(e) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest ? e.target.closest('a[data-tile], a[data-stage-play]') : null;
  if (!a || !a.href) return;
  if (launch) { e.preventDefault(); return; } // already on its way
  const slug = a.hasAttribute('data-tile') ? (a.dataset.slug || '') : (catalog[current]?.slug || '');
  const href = a.href;
  document.dispatchEvent(new CustomEvent('hub:launch', { detail: { slug, href } }));
  const target = (a.getAttribute('target') || '').toLowerCase();
  if ((target && target !== '_self') || a.hasAttribute('download')) return;
  const s = sfxState();
  // only hold navigation when a sound is actually playing; QA's manual clock never holds it
  if (!s || !s.enabled || !s.context || s.context === 'closed' || clock.manual || document.hidden) return;
  e.preventDefault();
  launch = { href, t: 0 };
  wake();
}

function onPointerMove(e) {
  notePointer(e);
}

function onPointerDown() {
  pointerFocus = true;
  resetIdle();
}

function onAnyKey() {
  pointerFocus = false;
  pointerStale = true;
  resetIdle();
}

function onWheel() {
  pointerStale = true;
  resetIdle();
}

function onPageScroll() {
  pointerStale = true;
  resetIdle();
}

function onVisibility() {
  if (document.hidden) {
    if (launch) { const { href } = launch; launch = null; location.assign(href); return; }
    exitAttract();
  }
  idleFor = 0;
  wake();
}

/* ----------------------------------------------------------------------------------------
   Clock
   ---------------------------------------------------------------------------------------- */

// Attract mode only runs on desktop-class layouts: on phones/tablets the stage height
// follows the title, so unprompted auto-cycling would shift the layout.
const attractMQ = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse), (max-width: 760px)') : null;

let userPicked = false;

function attractAllowed() {
  return ready && !userPicked && !reduced && catalog.length > 1 && !!el.stage && !(attractMQ && attractMQ.matches);
}

function attractEligible() {
  return attractAllowed() && stageVisible && !document.hidden;
}

function wake() {
  if (!unsub && ready) unsub = clock.subscribe(tick);
}

function tick(dt) {
  if (scr) {
    scr.t += dt;
    if (scr.t >= SCRAMBLE_DUR) finishScramble();
    else paintScramble();
  }

  if (switchT > 0) {
    switchT -= dt;
    if (switchT <= 0) { switchT = 0; el.stage?.classList.remove('is-switching'); }
  }

  if (preloadIn > 0) {
    preloadIn -= dt;
    if (preloadIn <= 0) { preloadIn = 0; preloadNeighbours(); }
  }

  if (hoverPending) {
    hoverPending.t += dt;
    if (hoverPending.t >= HOVER_INTENT) {
      const { i } = hoverPending; hoverPending = null;
      if (i !== current) select(i, { source: 'pointer' });
    }
  }

  if (launch) {
    launch.t += dt;
    if (launch.t >= LAUNCH_DELAY) { const { href } = launch; launch = null; location.assign(href); }
  }

  const eligible = attractEligible();
  if (!eligible) {
    if (attractActive) exitAttract();
    idleFor = 0;
  } else if (bootActive || root.classList.contains('is-booting')) {
    idleFor = 0;
  } else {
    idleFor += dt;
    if (!attractActive && idleFor >= IDLE_BEFORE_ATTRACT) enterAttract();
    if (attractActive) {
      slotT += dt;
      if (slotT >= ATTRACT_SLOT) {
        slotT -= ATTRACT_SLOT;
        render((current + 1) % catalog.length, 'attract', false);
      }
      writeProgress(slotT / ATTRACT_SLOT);
    }
  }

  if (!scr && switchT <= 0 && preloadIn <= 0 && !launch && !hoverPending && !eligible && unsub) {
    unsub();
    unsub = null;
  }
}

function enterAttract() {
  attractActive = true;
  slotT = 0;
  el.stage?.classList.add('is-attract');
  // a parked keyboard focus ring would contradict the cycling selection
  const a = document.activeElement;
  if (a && tileIndex(a) >= 0) a.blur();
  engage();
  writeProgress(0);
}

function exitAttract() {
  if (!attractActive) return;
  attractActive = false;
  slotT = 0;
  el.stage?.classList.remove('is-attract');
  writeProgress(0);
}

function writeProgress(p) {
  progress = Math.max(0, Math.min(1, p));
  const v = Math.round(progress * 1000) / 1000;
  if (v === progressWritten || !el.attract) return;
  progressWritten = v;
  el.attract.style.setProperty('--attract-progress', String(v));
}

/* ----------------------------------------------------------------------------------------
   Helpers
   ---------------------------------------------------------------------------------------- */

/** Pick the hero size for this screen: 800w on small/low-density screens, 1600w otherwise. */
function heroUrl(item) {
  const px = innerWidth * (window.devicePixelRatio || 1);
  return item.heroSm && px <= 900 ? item.heroSm : item.hero;
}

/** Render "A · B · C" as non-wrapping token spans (CSS draws the separators). */
function setTokens(node, value) {
  if (!node) return;
  const parts = String(value || '').split(/\s*·\s*/).filter(Boolean);
  const now = [...node.querySelectorAll('.tok')].map((t) => t.textContent);
  if (now.length === parts.length && now.every((t, i) => t === parts[i])) return;
  node.replaceChildren(...parts.map((t) => {
    const span = document.createElement('span');
    span.className = 'tok';
    span.textContent = t;
    return span;
  }));
}

function setText(node, value) {
  if (node && node.textContent !== value) node.textContent = value;
}

function setAttr(node, name, value) {
  if (node && node.getAttribute(name) !== value) node.setAttribute(name, value);
}

function readTileAccent(a) {
  return a.style.getPropertyValue('--tile-accent');
}

function hexToRgb(hex) {
  let h = String(hex).trim().replace(/^#/, '');
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
  if (h.length === 8) h = h.slice(0, 6);
  const n = parseInt(h, 16);
  if (h.length !== 6 || !Number.isFinite(n)) return [34, 197, 94];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
