# Round 0 (baseline: original single-file "Central Portal") — Blind Critic verdict

| # | Dimension | Score | % |
|---|-----------|-------|---|
| 1 | Visual Hierarchy & Aesthetic Craft | 8 / 20 | 40% |
| 2 | Interaction Design & Motion Polish | 4 / 20 | 20% |
| 3 | Information Clarity & User Flow | 6 / 15 | 40% |
| 4 | Responsiveness & Edge-Case Resilience | 8 / 15 | 53% |
| 5 | Performance & Asset Hygiene | 14 / 15 | 93% |
| 6 | Accessibility, SEO & Runtime Stability | 7 / 15 | 47% |
| | **Total** | **47 / 100** | **FAIL (1/6 dims ≥ 70%)** |

Top 5 defects (judge's ranking):
1. No console-style selection model: arrow keys do nothing, no hero/accent re-theme (`interaction.keyboard.selectionChanged: false`).
2. Illegible micro-type: 7–10px labels, dark-gray pitches on near-black (`layout.*.smallTextSamples`).
3. Zero information scent: jargon copy, no genre/controls/play affordance, only 2 projects.
4. Unstyled default 404 (`seo.404.html: false`).
5. Missing landmarks, skip link, SEO metadata, favicon, robots/sitemap; infinite flicker under reduced motion.
