# Steven Casteel // Arcade

The root hub of **https://stevencasteel.github.io/**: a console-style library for every
browser game hosted under this account. Pick a cartridge, press play.

It keeps the BOX BATTLE terminal identity (void blacks, neumorphic depth, signal LEDs) and
works like a game console home screen. Selecting a title re-themes the whole page: full-bleed
key art crossfades in, the accent color follows the game, and a ripple runs through the
signal field.

## The library

| No. | Title | Path | Genre |
|----:|-------|------|-------|
| 01 | Box Battle | [`/boxbattle/`](https://stevencasteel.github.io/boxbattle/) | Action platformer |
| 02 | Clawd's Deep Dive | [`/bubble-trouble/`](https://stevencasteel.github.io/bubble-trouble/) | Maze arcade (unofficial fan game) |
| 03 | Star Castle | [`/star-castle/`](https://stevencasteel.github.io/star-castle/) | Vector shooter |
| 04 | Silk | [`/silk/`](https://stevencasteel.github.io/silk/) | 3D boss fight |
| 05 | Thunklings | [`/thunklings/`](https://stevencasteel.github.io/thunklings/) | Co-op arena platformer |
| 06 | Airborne! | [`/airborne/`](https://stevencasteel.github.io/airborne/) | Gun-pit defense |
| 07 | Barrack | [`/barrack/`](https://stevencasteel.github.io/barrack/) | Territory capture |
| 08 | Boiler King | [`/bomberman/`](https://stevencasteel.github.io/bomberman/) | Bomb-maze arena |
| 09 | Toy Store Shopping Spree | [`/toy-store-shopping-spree/`](https://stevencasteel.github.io/toy-store-shopping-spree/) | 3D exploration |

The page also has a Studio section (Technomancy Tavern, MIDImancy, Snot Shot) and an About
section. `client-intake/` is a separate utility page and is unchanged.

## How it works

Static files only. There is no build step, framework or CDN, and GitHub Pages serves the
repo as-is.

```
index.html            all content is in the HTML, so it works without JavaScript
404.html              "Signal lost" page for any missing URL on this host
assets/css/tokens.css design tokens + self-hosted variable fonts
assets/css/site.css   layout, components, states, responsive
assets/css/fx.css     boot sequence, CRT treatment, glitch, entrance staggers
assets/js/main.js     entry point; wires the modules below
assets/js/clock.js    the shared frame clock (everything time-based runs on it)
assets/js/library.js  console selection model: hover/focus/arrow keys, hero crossfade, attract mode
assets/js/field.js    ambient dot-matrix "signal field" canvas with accent ripples
assets/js/boot.js     once-per-session power-on sequence (skippable; off with reduced motion)
assets/js/sfx.js      synthesized UI sounds (off by default; toggle in the top bar)
assets/js/qa.js       deterministic QA bridge, loaded only with ?qa=1
assets/img/covers/    16:10 WebP key art, 800w (tiles) and 1600w (hero)
```

### Adding a game

1. Add `assets/img/covers/<slug>-800.webp` and `<slug>-1600.webp` at 16:10.
2. In `index.html`, copy one `<li class="shelf__item">` block and edit its `href`,
   `--tile-accent` and `data-*` attributes. The stage reads everything from those attributes.
3. Add a row to the Index table, an entry to the JSON-LD `ItemList`, and a URL to
   `sitemap.xml`. Update the title count ("9 titles", "/ 09").

## Quality loop (the Gauntlet)

`qa/` contains the harness used to rebuild this page. Each round, parallel builders worked
on disjoint files, a single gate verified the result, and a zero-context "Blind Critic"
scored screenshots and telemetry against `qa/RUBRIC.md`. The pass bar was a total of at least
85/100, every dimension at 70% or more, and zero console or page errors.

| Round | Hierarchy /20 | Interaction /20 | Clarity /15 | Responsive /15 | Performance /15 | A11y & SEO /15 | Total | Verdict |
|---|---|---|---|---|---|---|---|---|
| 0 (old page) | 8 | 4 | 6 | 8 | 14 | 7 | **47** | FAIL |
| 1 | 16 | 17 | 12 | 11 | 13 | 14 | **83** | FAIL |
| 2 | 16 | 16 | 13 | 13 | 14 | 14 | **86** | PASS |
| 3 | 16 | 17 | 12.5 | 13 | 14 | 14 | **86.5** | PASS |

Scorecards, telemetry and before/after screenshots are in `qa/rounds/`. The judge's open
defects for a future round are listed in `qa/rounds/round-3/SCORECARD.md`.

```bash
cd qa && npm install          # axe-core, html-validate, lighthouse
npx playwright install chromium   # if Playwright isn't already available
node qa/gate.mjs              # html-validate, JS syntax, JSON/XML, local asset references
node qa/capture.mjs --out qa/rounds/my-run   # screenshots 00–06 + telemetry.json
```

Open `/?qa=1` to get `window.__QA` (`state()`, `select(i)`, `skipBoot()`, `stepSim(s)`,
`restoreState({boot})`). In QA mode the clock is manual, so headless runs can capture exact
frames mid-animation.

Fonts: Big Shoulders Display and JetBrains Mono, both SIL OFL 1.1 (licenses in
`assets/fonts/`).
