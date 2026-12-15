// qa.js — deterministic QA bridge (coordinator-owned). Loaded only with ?qa=1.
//
//   window.__QA.state()               → JSON snapshot of every module
//   window.__QA.select(i)             → select tile i (as if focused)
//   window.__QA.skipBoot()            → end the boot sequence immediately
//   window.__QA.stepSim(seconds)      → advance the shared clock AND all Web Animations
//   window.__QA.restoreState({boot})  → clean slate: tile 0, top of page, idle timer reset;
//                                       with {boot:true} the boot sequence is restarted
//
// In QA mode the clock is manual: nothing time-based moves unless stepSim() is called, so a
// headless browser on software rendering can capture exact mid-animation frames.

export function installQA({ clock, boot, library, field, sfx }) {
  const errors = [];
  addEventListener('error', (e) => errors.push(String(e.message)));
  addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));

  const advanceAnimations = (ms) => {
    for (const a of document.getAnimations()) {
      try {
        if (a.playState === 'finished') continue;
        // scroll-/view-driven animations follow scroll position, not time: leave them live
        if (a.timeline && a.timeline !== document.timeline) continue;
        a.pause();
        const end = a.effect?.getComputedTiming?.().endTime;
        const t = (Number(a.currentTime) || 0) + ms;
        if (Number.isFinite(end) && t >= end) { a.currentTime = end; a.finish(); }
        else a.currentTime = t;
      } catch { /* animation removed mid-iteration */ }
    }
  };

  window.__QA = {
    version: 1,
    state() {
      const tiles = document.querySelectorAll('[data-tile]');
      return {
        selected: library.getSelection?.() ?? null,
        tiles: tiles.length,
        attract: library.attractState?.() ?? null,
        boot: boot.bootState?.() ?? null,
        sfx: sfx.sfxState?.() ?? null,
        field: field.fieldState?.() ?? null,
        clock: { now: +clock.now.toFixed(3), frame: clock.frame, manual: clock.manual },
        rootAccent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
        reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
        scrollY: Math.round(scrollY),
        activeElement: document.activeElement?.closest('[data-tile]')?.dataset.slug ?? document.activeElement?.tagName.toLowerCase() ?? null,
        runtimeErrors: errors.slice(0, 10),
      };
    },
    select(i) { library.select?.(i, { source: 'qa' }); return this.state().selected; },
    skipBoot() { boot.skipBoot?.(); return boot.bootState?.() ?? null; },
    stepSim(seconds = 1 / 60) {
      clock.step(seconds);
      advanceAnimations(seconds * 1000);
      return +clock.now.toFixed(3);
    },
    restoreState(opts = {}) {
      try { sessionStorage.removeItem('hub:booted'); } catch { /* ignore */ }
      library.select?.(0, { source: 'qa', instant: true });
      library.resetIdle?.({ forgetPick: true });
      document.activeElement?.blur?.();
      scrollTo({ top: 0, behavior: 'instant' });
      if (opts.boot) boot.startBoot?.({ force: true });
      else boot.skipBoot?.();
      return this.state();
    },
  };
  document.documentElement.dataset.qa = 'ready';
}
