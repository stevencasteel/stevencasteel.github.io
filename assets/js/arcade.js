// Steven's Arcade. Every cartridge is a plain link to its game; this script adds the console:
// put a cartridge in, watch real gameplay on the TV, press Start.

const $ = (sel) => document.querySelector(sel);
const carts = [...document.querySelectorAll('[data-carts] .cart')];
const screen = $('[data-screen]');
const art = $('[data-art]');
const video = $('[data-video]');
const staticEl = $('.screen__static');
const slot = $('[data-slot]');
const tv = $('[data-tv]');
const pauseBtn = $('[data-pause]');
const soundBtn = $('[data-sound]');
const still = matchMedia('(prefers-reduced-motion: reduce)');

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

let current = 0;
let paused = still.matches;
let timers = [];
const later = (ms, fn) => timers.push(setTimeout(fn, ms));

/* ---------- sound: two tiny synthesized effects, only ever after a press ---------- */

let audio = null;
let soundOn = store.get('arcade:sound') !== 'off';

function tone(freq, start, length, type, gain) {
  const t = audio.currentTime + start;
  const osc = audio.createOscillator();
  const amp = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  amp.gain.setValueAtTime(gain, t);
  amp.gain.exponentialRampToValueAtTime(0.001, t + length);
  osc.connect(amp).connect(audio.destination);
  osc.start(t);
  osc.stop(t + length);
}

/** Safari only lets audio start inside a press, so this runs in the handler itself. */
function wakeAudio() {
  if (!soundOn) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume();
  } catch { soundOn = false; }
}

function play(name) {
  wakeAudio();
  if (!soundOn || !audio) return;
  try {
    if (name === 'insert') { tone(160, 0, 0.09, 'triangle', 0.22); tone(900, 0.07, 0.03, 'square', 0.04); }
    if (name === 'start') { tone(988, 0, 0.08, 'square', 0.06); tone(1319, 0.08, 0.28, 'square', 0.06); }
  } catch { soundOn = false; }
}

function paintSound() {
  soundBtn.setAttribute('aria-pressed', String(soundOn));
}

/* ---------- the TV ---------- */

function startVideo(slug) {
  if (paused) return;
  const src = `/assets/video/${slug}.mp4`;
  if (video.getAttribute('src') !== src) video.src = src;
  video.play().catch(() => {}); // autoplay refused (low-power mode): the cover art stays up
}

video.addEventListener('playing', () => screen.classList.add('is-playing'));
video.addEventListener('emptied', () => screen.classList.remove('is-playing'));

function paintPause() {
  pauseBtn.classList.toggle('is-paused', paused);
  pauseBtn.setAttribute('aria-label', paused ? 'Play preview' : 'Pause preview');
}

/* ---------- putting a cartridge in ---------- */

function fly(cart, from) {
  const to = slot.getBoundingClientRect();
  if (!from.width || !to.width || to.bottom < 0) return 0;
  const ghost = cart.cloneNode(true);
  ghost.classList.remove('is-in');
  ghost.classList.add('flying');
  ghost.removeAttribute('href');
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  document.body.append(ghost);
  const s = Math.min(1, to.width / from.width);
  const dx = to.left + (to.width - from.width * s) / 2 - from.left;
  const dy = to.top - from.top;
  const run = ghost.animate([
    { transform: 'translate(0, 0) scale(1)', clipPath: 'inset(0 0 0 0)' },
    { transform: `translate(${dx * 0.7}px, ${dy - 46}px) scale(${(1 + s) / 2}) rotate(-4deg)`, clipPath: 'inset(0 0 0 0)', offset: 0.65 },
    { transform: `translate(${dx}px, ${dy}px) scale(${s})`, clipPath: `inset(0 0 ${Math.max(0, 100 - (to.height / (from.height * s)) * 100)}% 0)` },
  ], { duration: 380, easing: 'cubic-bezier(0.4, 0, 0.3, 1)' });
  run.onfinish = run.oncancel = () => ghost.remove();
  return 380;
}

function insert(i, { quiet = false, animate = true } = {}) {
  if (i === current && !quiet) return;
  const old = carts[current];
  const cart = carts[i];
  const d = cart.dataset;
  const title = cart.querySelector('.cart__name').textContent;
  const from = cart.getBoundingClientRect();
  animate = animate && !still.matches;

  timers.forEach(clearTimeout);
  timers = [];
  document.querySelectorAll('.flying').forEach((n) => n.remove());

  old.classList.remove('is-in');
  old.removeAttribute('aria-current');
  cart.classList.add('is-in');
  cart.setAttribute('aria-current', 'true');
  current = i;

  if (animate && old !== cart) old.animate([{ translate: '0 -22px', opacity: 0.2 }, { translate: '0 0', opacity: 1 }], { duration: 260, easing: 'ease-out' });

  // the words change at once; the screen waits for the cartridge to land
  document.body.style.setProperty('--accent', cart.style.getPropertyValue('--c'));
  $('[data-genre]:not(.cart)').textContent = d.genre;
  $('[data-title]').textContent = title;
  $('[data-pitch]:not(.cart)').textContent = d.pitch;
  $('[data-keys]:not(.cart)').replaceChildren(...d.keys.split('|').map((part) => {
    const [caps, label] = part.split(':');
    const li = document.createElement('li');
    for (const c of caps.split(' ')) li.append(Object.assign(document.createElement('kbd'), { textContent: c }));
    li.append(Object.assign(document.createElement('span'), { textContent: label }));
    return li;
  }));
  $('[data-touch-note]').hidden = d.touch === '1';
  $('[data-note]:not(.cart)').textContent = d.note;
  $('[data-note]:not(.cart)').hidden = !d.note;
  for (const a of [$('[data-start]'), $('[data-screen-link]')]) a.href = cart.getAttribute('href');
  $('[data-start-name]').textContent = ` ${title}`;
  $('[data-source]:not(.cart)').href = d.source;
  $('[data-source-name]').textContent = ` code for ${title}`;

  video.pause();
  video.removeAttribute('src');
  video.load();
  screen.classList.remove('is-playing', 'is-starting');

  const travel = animate ? fly(cart, from) : 0;
  slot.classList.toggle('is-hidden', travel > 0);
  if (animate) staticEl.classList.add('is-on');

  later(travel, () => {
    slot.classList.remove('is-hidden');
    $('[data-slot-name]').textContent = title;
    art.src = `/assets/img/covers/${d.slug}-800.webp`;
    if (!quiet) play('insert');
    if (travel) {
      slot.animate([{ translate: '0 -12px' }, { translate: '0 0' }], { duration: 140, easing: 'ease-in' });
      tv.animate([{ translate: '0 0' }, { translate: '0 3px' }, { translate: '0 0' }], { duration: 120, delay: 120 });
    }
  });
  later(travel + (animate ? 160 : 0), () => {
    staticEl.classList.remove('is-on');
    startVideo(d.slug);
  });
}

/** A person chose this one: put it in, and make sure they can see the TV. */
function choose(i) {
  wakeAudio();
  const offscreen = tv.getBoundingClientRect().bottom < 160;
  insert(i, { animate: !offscreen });
  if (offscreen) scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' });
  history.replaceState(null, '', `#${carts[i].dataset.slug}`);
}

/* ---------- starting a game ---------- */

function launch(href) {
  store.set('arcade:last', carts[current].dataset.slug);
  carts.forEach((c, i) => c.toggleAttribute('data-last', i === current));
  play('start');
  if (still.matches) { location.assign(href); return; }
  screen.classList.add('is-starting');
  setTimeout(() => location.assign(href), 320);
}

const plainClick = (e) => e.button === 0 && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);

for (const link of [$('[data-start]'), $('[data-screen-link]')]) {
  link.addEventListener('click', (e) => {
    if (!plainClick(e)) return;
    e.preventDefault();
    launch(link.href);
  });
}

/* ---------- cartridges: click to insert, click again (or Enter) to play ---------- */

let pressed = false;
let wasIn = false;

carts.forEach((cart, i) => {
  cart.addEventListener('pointerdown', () => { pressed = true; wasIn = i === current; });
  cart.addEventListener('focus', () => { if (!pressed && i !== current) choose(i); });
  cart.addEventListener('click', (e) => {
    const byKeyboard = e.detail === 0;
    const already = byKeyboard ? true : wasIn;
    pressed = false;
    if (!plainClick(e)) return;
    e.preventDefault();
    if (already && i === current) launch(cart.href);
    else choose(i);
  });
});
addEventListener('pointerup', () => setTimeout(() => { pressed = false; }, 0));
addEventListener('pointercancel', () => { pressed = false; });

function move(step) {
  const next = Math.max(0, Math.min(carts.length - 1, current + step));
  if (next === current) return;
  choose(next);
  if (document.activeElement?.classList.contains('cart')) carts[next].focus();
}

const columns = () => carts.filter((c) => c.parentElement.offsetTop === carts[0].parentElement.offsetTop).length;

addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  const el = document.activeElement;
  const onShelf = el?.classList.contains('cart');
  const idle = !el || el === document.body;
  if (!onShelf && !idle) return;
  const row = onShelf && columns() < carts.length ? columns() : 0; // one long row: up/down just scroll
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row }[e.key];
  if (step) {
    if (idle && scrollY > innerHeight / 2) return; // reading further down: leave the keys alone
    e.preventDefault();
    move(step);
  } else if (e.key === 'Enter' && idle) {
    e.preventDefault();
    launch(carts[current].href);
  }
});

/* ---------- gamepad: d-pad or stick to browse, A or Start to play ---------- */

let polling = false;
let held = null; // the press that wakes a controller must not count as a command
function poll() {
  const pad = [...(navigator.getGamepads?.() ?? [])].find(Boolean);
  if (!pad) { polling = false; hint(false); return; }
  const now = {
    left: pad.buttons[14]?.pressed || pad.axes[0] < -0.6,
    right: pad.buttons[15]?.pressed || pad.axes[0] > 0.6,
    go: pad.buttons[0]?.pressed || pad.buttons[9]?.pressed,
  };
  if (held) {
    if (now.left && !held.left) move(-1);
    if (now.right && !held.right) move(1);
    if (now.go && !held.go) launch(carts[current].href);
  }
  held = now;
  requestAnimationFrame(poll);
}
addEventListener('gamepadconnected', () => {
  hint(true);
  if (!polling) { polling = true; held = null; requestAnimationFrame(poll); }
});

function hint(pad) {
  $('[data-hint]').textContent = pad ? 'Controller ready: d-pad to browse, A to play.' : 'Arrow keys to browse, Enter to play. Controllers work too.';
}

/* ---------- boot ---------- */

soundBtn.hidden = false;
paintSound();
soundBtn.addEventListener('click', () => {
  soundOn = !soundOn;
  store.set('arcade:sound', soundOn ? 'on' : 'off');
  paintSound();
  play('insert');
});

pauseBtn.hidden = false;
paintPause();
pauseBtn.addEventListener('click', () => {
  paused = !paused;
  paintPause();
  if (paused) video.pause();
  else startVideo(carts[current].dataset.slug);
});

still.addEventListener('change', () => {
  paused = still.matches;
  paintPause();
  if (paused) video.pause();
});

// the back button can restore the page mid "power on", with the preview stopped
addEventListener('pageshow', (e) => {
  screen.classList.remove('is-starting');
  if (e.persisted) startVideo(carts[current].dataset.slug);
});

hint(false);
const indexOf = (slug) => carts.findIndex((c) => c.dataset.slug === slug);
const last = indexOf(store.get('arcade:last'));
if (last >= 0) carts[last].setAttribute('data-last', '');
const linked = indexOf(location.hash.slice(1));
const first = linked >= 0 ? linked : Math.max(0, last);
carts[0].setAttribute('aria-current', 'true');
if (first !== 0) insert(first, { quiet: true, animate: false });
else {
  // let the first screenful paint before fetching any video
  const go = () => startVideo(carts[current].dataset.slug);
  if (document.readyState === 'complete') later(300, go);
  else addEventListener('load', () => later(300, go));
}
