// main.js — entry point (coordinator-owned). Wires the modules together in a fixed order
// and installs the QA bridge when the page is opened with ?qa=1.
//
// Module contract (see qa/CONTRACT.md): every module exports an init function and a
// *State() snapshot used by the QA bridge. Cross-module communication happens only through
// DOM CustomEvents on `document`: hub:select, hub:launch, hub:boot.

import { clock } from './clock.js';
import * as boot from './boot.js';
import * as library from './library.js';
import * as field from './field.js';
import * as sfx from './sfx.js';

const QA = new URLSearchParams(location.search).has('qa');
if (QA) {
  clock.setManual(true);
  document.documentElement.classList.add('is-qa');
}

function start(name, fn) {
  try { fn(); } catch (err) { console.error(`[hub] ${name} failed to start`, err); }
}

start('field', () => field.initField?.());
start('sfx', () => sfx.initSfx?.());
start('library', () => library.initLibrary?.());
start('boot', () => boot.initBoot?.());
start('clock-label', initClockLabel);

if (QA) {
  import('./qa.js')
    .then((m) => m.installQA({ clock, boot, library, field, sfx }))
    .catch((err) => console.error('[hub] QA bridge failed', err));
}

function initClockLabel() {
  const el = document.querySelector('[data-clock]');
  if (!el) return;
  const fmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
  const paint = () => {
    const d = new Date();
    el.textContent = fmt.format(d);
    el.dateTime = d.toISOString();
  };
  paint();
  setInterval(paint, 15000);
}
