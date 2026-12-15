# Builder Contract — stevencasteel.github.io "Arcade" hub

The hub is a **console-style game library** for Steven Casteel's browser games. Think
PS5/Switch home screen crossed with Teenage Engineering hardware craft and Linear-grade
motion polish, wearing the BOX BATTLE terminal identity (void blacks, neumorphic depth,
signal LEDs). Rubric and benchmarks: `qa/RUBRIC.md`. Baseline scored **47/100**: see
`qa/rounds/round-0-baseline/SCORECARD.md` for what the judge hated.

## Non-negotiables (every builder)
- **Only edit files you own** (table below). If you need a markup change in a
  coordinator-owned file, do not make it — describe the exact change in your final report.
- No frameworks, no bundler, no CDN, no third-party requests. Vanilla ES modules + CSS.
- Zero console errors / page errors. Modules must no-op gracefully when their DOM is absent
  (404.html loads the same `main.js` but has no shelf/stage/boot).
- `prefers-reduced-motion: reduce` ⇒ **no infinite or decorative animation runs at all**
  (telemetry counts running infinite animations; it must be 0), no boot, no attract mode,
  no ripples; selection changes still work, instantly.
- Never animate the hero image (`.stage__img.is-active` on first paint) or `h1` from
  opacity 0 at load — it is the LCP element.
- Text: nothing under 11px on desktop or 12px on mobile; body/pitch ≥ 14px; contrast ≥ 4.5:1.
- Tap targets ≥ 44×44 px on touch/mobile (`@media (pointer: coarse)` and ≤ 760px).
- Don't run the full capture (`qa/capture.mjs`) or Lighthouse; the coordinator runs the single
  verification gate. You MAY preview: serve the repo on **your assigned port** with
  `python3 -m http.server <port> --directory /home/user/stevencasteel.github.io` and screenshot
  with Playwright (`require('playwright')` works globally; `chromium.launch()` needs no options).
  Kill your server when done. Put scratch files under `/tmp/claude-0/s/443292926132/scratchpad/<your-name>/`.

## File ownership
| Owner | Files |
|---|---|
| Coordinator | `index.html`, `404.html`, `assets/css/tokens.css`, `assets/js/main.js`, `assets/js/clock.js`, `assets/js/qa.js`, `qa/*` (except `qa/tools/`) |
| **Visual** (port 4201) | `assets/css/site.css` |
| **Interaction** (port 4202) | `assets/js/library.js`, `assets/js/sfx.js` |
| **FX / Motion** (port 4203) | `assets/js/field.js`, `assets/js/boot.js`, `assets/css/fx.css` |
| **Brand / SEO** (port 4204) | `assets/img/mark.svg`, `favicon.svg`, `favicon-32.png`, `favicon.ico`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `site.webmanifest`, `robots.txt`, `sitemap.xml`, `assets/og.jpg`, `qa/tools/*` |

CSS load order: `tokens.css` → `site.css` → `fx.css`. Tokens (`--void`, `--surface-*`,
`--text-*`, `--accent`, `--accent-rgb`, `--step-*`, `--space-*`, `--ease-*`, `--dur-*`, `--z-*`,
fonts `--font-display` = Big Shoulders Display (variable 100–900), `--font-mono` = JetBrains Mono
(variable 100–800)) are defined in `tokens.css`. Use them; don't redefine them.

## DOM contract (index.html)
- `html.js` set pre-paint. `html.is-booting` set pre-paint when the boot should run
  (first visit per session, motion allowed). `html.is-qa` when `?qa=1`.
- Stage `section.stage[data-stage]` (id `library`). State classes set by library.js:
  `.is-switching` (≈450 ms after each selection change, not on init), `.is-attract` (attract
  mode running).
  - `.stage__art` > two `img.stage__img[data-stage-img]` (crossfade layers; the visible one has
    `.is-active`) + `.stage__scrim`.
  - `.stage__content`: `h1.stage__intro`, `p.stage__kicker` (`[data-stage-index]`,
    `[data-stage-note]` — `hidden` when empty), `h2.stage__title[data-stage-title]`,
    `p.stage__pitch[data-stage-pitch]`, `dl.stage__meta` with `dd[data-meta=genre|inputs|stack|updated]`,
    `.stage__actions` with `a.btn.btn--play[data-stage-play]` and `a.btn.btn--ghost[data-stage-source]`,
    `.stage__attract[data-attract]` (library.js sets `--attract-progress` 0..1 on it).
  - `.shelf#shelf` inside the stage: `.shelf__head` (label, `.shelf__hint` with `kbd`s,
    `.shelf__nav` arrow buttons `[data-shelf-prev]`/`[data-shelf-next]`), `ul.shelf__track[data-shelf]`
    of `li.shelf__item` > `a.tile[data-tile]`.
  - Tile: `style="--tile-accent:#hex"`, data attributes `slug title accent pitch genre inputs
    stack updated note source hero`. Children: `img.tile__img`, `.tile__num`, `.tile__led`,
    `.tile__body` > `.tile__title` + `.tile__genre`. Selected tile: `.is-selected` +
    `aria-current="true"` (exactly one).
- Sections below: `section.index.section#index` (table `.index-table`, rows carry
  `--row-accent`, cells carry `data-label` for the mobile card layout), `section.studio#studio`
  (`.studio__grid` > `article.card` / `.card--feature`, `--card-accent`), `section.about#about`
  (`.about__grid`, `.about__bio`, `nav.about__links` > `ul.linklist` > `a.linklist__item`).
  Common: `.section__head` (`.section__num`, `.section__title`, `.section__desc`).
- `footer.footer > .footer__bar`, `header.topbar` (`.brand`, `nav.topnav`, `.topbar__tools`:
  `.status-pill` with `time[data-clock]`, `button.sfx-toggle[data-sfx-toggle]` with
  `[data-sfx-label]`, `a.btn--portfolio`).
- Boot overlay `div.boot[data-boot][hidden]` > `.boot__panel` > `.boot__brand`, `ol.boot__log[data-boot-log]`,
  `.boot__meter > .boot__meter-fill[data-boot-meter]`, `.boot__skip`.
- `canvas.field[data-field]` fixed behind everything (`data-field="static"` on the 404 page).
- 404 page: `body.page-404`, `main.lost` > `.lost__screen` (`.lost__code[data-glitch]`,
  `h1.lost__title`, `.lost__text` with `code.lost__path`, `.lost__actions`) + `nav.lost__suggest`
  > `ul.lost__list` > `a` with `--tile-accent` and `.lost__num`.
- Shared primitives: `.btn` (`--play`, `--ghost`, `--sm`, `--play-sm`, `.btn__icon`, `.btn__kbd`),
  `.led` (`--accent`, `--red`), `.label` (+ `.label__num`), `kbd`, `.chip`, `.skip-link`, `.sr-only`.

## JS module contract
All modules are ES modules imported statically by `main.js`, which calls the init functions in
this order: `initField`, `initSfx`, `initLibrary`, `initBoot`. **All timing goes through
`clock.js`** (`clock.subscribe((dt, now) => …)`, seconds) — no `setTimeout`/`setInterval`/own
rAF loops for animation or timers, so the QA bridge can step time deterministically. (CSS
transitions/animations are fine: the bridge advances Web Animations too.)

| Module | Exports |
|---|---|
| `library.js` | `initLibrary()`, `select(index, {source, instant})`, `getSelection() → {index, slug, title, accent, hero}`, `attractState() → {enabled, active, idleFor, progress}`, `resetIdle()` |
| `sfx.js` | `initSfx()`, `sfxState() → {enabled, context, played}`, `setSfx(bool)` |
| `field.js` | `initField()`, `fieldState() → {mode, running, ripples, lastPulseAt, reducedMotion}` |
| `boot.js` | `initBoot()`, `startBoot({force})`, `skipBoot()`, `bootState() → {shown, active, phase, t, done}` (must set `window.__hubBootOwner = true` when it loads) |

Events on `document` (CustomEvent `detail`):
- `hub:select` `{index, slug, accent, accentRgb:[r,g,b], source}` — source ∈ `init|pointer|keyboard|attract|qa`.
- `hub:launch` `{slug, href}` — user activated a tile/Play (before navigation).
- `hub:boot` `{phase}` — `start|log|reveal|done|skipped`.

Root variables written by library.js on every selection: `--accent`, `--accent-rgb` (on
`document.documentElement`). `--accent` is a registered `<color>` property, so
`transition: --accent var(--dur-3)` interpolates.

Storage keys: `sessionStorage['hub:booted']`, `localStorage['hub:sfx']`.
