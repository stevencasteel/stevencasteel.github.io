# Gauntlet Rubric — stevencasteel.github.io (Game Library Hub)

The hub is the front door to a library of browser games and experiments. It is
judged as a **web app / portfolio hub** against three real-world references. Score only
what visibly rendered in the screenshots or is proven by `telemetry.json`. Code that
exists but did not render earns nothing.

## Reference benchmarks (what "best-in-class" means here)

1. **PlayStation 5 Home / Nintendo Switch HOME menu** (the console game library)
   - Focus-driven selection: one title is "selected" at a time and the whole screen reacts
     (full-bleed hero art of the focused title crossfades behind the UI; accent color follows it).
   - Tiles are cover art first, text second; every title is readable at a glance.
   - Unmistakable focus state (scale + ring + glow), D-pad/arrow navigation, Enter to launch.
   - Instant "what is this / how do I play it" read: title, genre, input method, one primary action.
2. **Teenage Engineering (teenage.engineering)** (hardware-grade interface craft)
   - Feels *manufactured*, not templated: numbered modules, precise mono micro-labels,
     a restrained palette with one loud accent, deliberate grid and spacing rhythm.
   - Every label is legible at its size; no decorative text below ~11px on desktop.
3. **Linear (linear.app)** (motion and typographic polish)
   - Crisp type hierarchy (one display face, one workhorse face), purposeful gradients/glows.
   - Transitions are fast (120–300 ms), eased, interruptible; nothing janky or blocking.
   - Keyboard-first, respects `prefers-reduced-motion`, zero layout shift.

## Scoring (100 points, 6 dimensions)

| # | Dimension | Max | Pass floor (70%) |
|---|-----------|-----|------------------|
| 1 | Visual Hierarchy & Aesthetic Craft | 20 | 14 |
| 2 | Interaction Design & Motion Polish | 20 | 14 |
| 3 | Information Clarity & User Flow | 15 | 10.5 |
| 4 | Responsiveness & Edge-Case Resilience | 15 | 10.5 |
| 5 | Performance & Asset Hygiene | 15 | 10.5 |
| 6 | Accessibility, SEO & Runtime Stability | 15 | 10.5 |

**PASS** requires: total ≥ 85 **and** every dimension ≥ 70% of its max **and**
`consoleErrors == 0` and `pageErrors == 0` in telemetry.

### 1. Visual Hierarchy & Aesthetic Craft (/20)
- Bespoke identity that is clearly *this* creator's arcade/terminal world, not a template.
- Clear focal point on every screen; display type has presence; spacing rhythm is consistent.
- Cover art is shown large and well cropped; per-title accent color is used with restraint.
- Contrast and figure-ground: text never sits on busy art without a scrim.
- Deductions: generic card grid, tiny or illegible labels, muddy contrast, empty dead space,
  inconsistent radii/borders, clashing accents, decorative noise that hurts reading.

### 2. Interaction Design & Motion Polish (/20)
- Selection model is obvious: focus/hover state is unmistakable (ring/scale/glow/LED).
- Selecting a title visibly re-themes the page (hero art + accent) — the console feel.
- Keyboard navigation proven in telemetry (arrow keys move focus, Enter launches).
- Motion is purposeful (boot/intro, crossfades, micro-interactions), skippable, and
  disabled or reduced under `prefers-reduced-motion` (telemetry must show this).
- Deductions: dead hovers, invisible focus, motion that blocks content, gratuitous flicker.

### 3. Information Clarity & User Flow (/15)
- In under 3 seconds a visitor knows: whose site this is, what is here, and how to play one.
- Every live project is listed with name, one-line pitch, genre, controls/platform hint.
- Primary CTA (play) is obvious; secondary paths (source, main portfolio, GitHub) are findable.
- Deductions: truncated/clipped copy, mystery-meat labels, missing projects, jargon-only text.

### 4. Responsiveness & Edge-Case Resilience (/15)
- Clean layouts at 390px mobile, 768px tablet, 1440px desktop; no horizontal overflow
  (telemetry `overflowX` must be false at every size).
- Touch-friendly targets (≥ 44px) on mobile; nothing relies on hover alone.
- Works with JavaScript disabled (all project links present) and has a styled 404 page.
- Missing/slow images degrade gracefully (no broken-image icons).

### 5. Performance & Asset Hygiene (/15)
- Lighthouse performance ≥ 90 (desktop) is excellent; LCP < 2.5 s, CLS < 0.1.
- Images are modern formats (WebP/AVIF), sized for their slots, lazy-loaded below the fold.
- Total page weight on first load is lean (target < 1 MB); fonts self-hosted, `font-display: swap`.
- No third-party runtime dependencies; no failed network requests.

### 6. Accessibility, SEO & Runtime Stability (/15)
- 0 console errors and 0 page errors (hard gate).
- axe-core: 0 serious/critical violations (ideally 0 total).
- Visible focus indicators, semantic landmarks, alt text, sufficient contrast, skip link.
- SEO: title, meta description, canonical, Open Graph/Twitter image, JSON-LD, favicon,
  sitemap/robots. Lighthouse accessibility, best-practices and SEO ≥ 95 is excellent.

## Judge output format

1. Per-dimension score with 1–3 sentence justification grounded in specific screenshots
   (cite file names) or telemetry keys.
2. Total, PASS/FAIL against the bar above.
3. If FAIL (or even on PASS): ranked **Top 5 highest-leverage concrete defects**, each with
   what is wrong, where it is visible (screenshot/telemetry key), and what "fixed" looks like.
