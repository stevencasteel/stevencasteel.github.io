#!/usr/bin/env node
// Gauntlet capture harness: serves the site locally, drives a headless browser through a
// fixed scenario list, and writes numbered screenshots + telemetry.json for the Blind Critic.
//
//   node qa/capture.mjs --out qa/rounds/round-1 [--no-lighthouse]
//
// Requires Playwright with Chromium (`npx playwright install chromium` on a fresh machine).
// When the page exposes the ?qa=1 bridge (window.__QA) scenarios are driven deterministically
// (skipBoot / stepSim / select / restoreState); otherwise generic fallbacks are used, so the
// same harness can score any version of the site.

import http from 'node:http';
import zlib from 'node:zlib';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argVal = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const OUT = path.resolve(argVal('--out', path.join(ROOT, 'qa/rounds/latest')));
const PORT = Number(argVal('--port', 4173));
const LIVE = 'https://stevencasteel.github.io';
const NO_LH = args.includes('--no-lighthouse');
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.CHROME_PATH || findChrome();

function findChrome() {
  const cands = ['/opt/pw-browsers/chromium-1243/chrome-linux64/chrome'];
  try { cands.unshift(chromium.executablePath()); } catch {}
  return cands.find((p) => p && fs.existsSync(p));
}

// ---------- static server that mimics GitHub Pages (dir index + 404.html) ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain',
  '.xml': 'application/xml' };
function serve() {
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, BASE);
    let p = path.join(ROOT, decodeURIComponent(url.pathname));
    if (!p.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    try {
      let st = await fsp.stat(p);
      if (st.isDirectory()) { p = path.join(p, 'index.html'); st = await fsp.stat(p); }
      const type = MIME[path.extname(p)] || 'application/octet-stream';
      // GitHub Pages serves text assets gzip-compressed; mirror that so byte counts are honest.
      if (/gzip/.test(req.headers['accept-encoding'] || '') && /text|javascript|json|svg|xml|manifest/.test(type)) {
        const body = zlib.gzipSync(await fsp.readFile(p), { level: 6 });
        res.writeHead(200, { 'content-type': type, 'content-encoding': 'gzip', 'content-length': body.length, vary: 'accept-encoding' });
        res.end(body);
      } else {
        res.writeHead(200, { 'content-type': type, 'content-length': st.size });
        fs.createReadStream(p).pipe(res);
      }
    } catch {
      const nf = path.join(ROOT, '404.html');
      if (fs.existsSync(nf)) { res.writeHead(404, { 'content-type': MIME['.html'] }); fs.createReadStream(nf).pipe(res); }
      else res.writeHead(404, { 'content-type': 'text/plain' }).end('404');
    }
  });
  return new Promise((r) => srv.listen(PORT, '127.0.0.1', () => r(srv)));
}

// ---------- helpers ----------
const telemetry = {
  round: path.basename(OUT), capturedAt: new Date().toISOString(),
  commit: (() => { try { return execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim(); } catch { return null; } })(),
  qaBridge: false,
  errors: { consoleErrors: 0, pageErrors: 0, failedRequests: 0, details: [] },
  scenarios: {}, layout: {}, a11y: {}, interaction: {}, reducedMotion: {}, noJs: {}, perf: {}, links: {}, images: {}, seo: {},
};
function track(page, label) {
  page.on('console', (m) => {
    if (m.type() === 'error' && /does-not-exist/.test(m.location()?.url || '') && /status of 404/.test(m.text())) return; // the deliberate 404 document
    if (m.type() === 'error') { telemetry.errors.consoleErrors++; telemetry.errors.details.push({ label, kind: 'console', text: m.text().slice(0, 300) }); }
  });
  page.on('pageerror', (e) => { telemetry.errors.pageErrors++; telemetry.errors.details.push({ label, kind: 'pageerror', text: String(e.message).slice(0, 300) }); });
  page.on('requestfailed', (r) => {
    if (!r.url().startsWith(BASE)) return; // only our own origin counts as a site defect
    if (page.__intercepting && r.isNavigationRequest()) return; // navigation we aborted on purpose
    telemetry.errors.failedRequests++; telemetry.errors.details.push({ label, kind: 'requestfailed', text: r.url() });
  });
  page.on('response', (r) => {
    const u = r.url();
    if (u.startsWith(BASE) && r.status() >= 400 && !/does-not-exist/.test(u)) {
      telemetry.errors.failedRequests++; telemetry.errors.details.push({ label, kind: `http${r.status()}`, text: u });
    }
  });
}
async function waitQA(page) {
  if (!page.url().includes('qa=1')) return;
  await page.waitForFunction(() => document.documentElement.dataset.qa === 'ready', null, { timeout: 4000 }).catch(() => {});
}
const hasQA = (page) => page.evaluate(() => typeof window.__QA === 'object' && window.__QA !== null);
const qa = (page, fn, ...a) => page.evaluate(([fn, a]) => window.__QA && window.__QA[fn] ? window.__QA[fn](...a) : null, [fn, a]);
async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts?.ready;
    const imgs = [...document.images].filter((i) => i.loading !== 'lazy' || i.getBoundingClientRect().top < innerHeight * 1.5);
    await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 4000); }))));
  });
}
async function qaState(page) { return (await hasQA(page)) ? qa(page, 'state') : null; }
async function shot(page, name, opts = {}) {
  await page.screenshot({ path: path.join(OUT, `${name}.png`), ...opts });
  telemetry.scenarios[name] = { ...(telemetry.scenarios[name] || {}), viewport: page.viewportSize(), url: page.url().replace(BASE, ''), qaState: await qaState(page) };
}
async function layoutProbe(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    const overflowX = de.scrollWidth > de.clientWidth + 1;
    let smallText = 0; const smallSamples = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    while (walker.nextNode()) {
      const n = walker.currentNode; const el = n.parentElement;
      if (!el || seen.has(el) || !n.textContent.trim()) continue; seen.add(el);
      const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      if (cs.visibility === 'hidden' || cs.display === 'none' || r.width === 0 || r.height === 0 || +cs.opacity === 0) continue;
      if (el.closest('[aria-hidden="true"], .sr-only, .visually-hidden')) continue;
      const fsz = parseFloat(cs.fontSize);
      if (fsz < 11) { smallText++; if (smallSamples.length < 6) smallSamples.push({ text: n.textContent.trim().slice(0, 40), px: fsz }); }
    }
    const targets = [...document.querySelectorAll('a[href], button, [role="button"], input, select, summary')]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; });
    const smallTargets = targets.filter((e) => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; })
      .map((e) => ({ tag: e.tagName.toLowerCase(), text: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) }));
    const brokenImages = [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute('src')).map((i) => i.getAttribute('src'));
    return { overflowX, scrollWidth: de.scrollWidth, clientWidth: de.clientWidth, docHeight: de.scrollHeight, smallTextCount: smallText, smallTextSamples: smallSamples,
      interactiveCount: targets.length, smallTapTargetCount: smallTargets.length, smallTapTargetSamples: smallTargets.slice(0, 8), brokenImages };
  });
}
async function runAxe(page) {
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  return page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ['violations'] });
    return { violationCount: r.violations.length, violations: r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, sample: v.nodes[0]?.target?.join(' ') })) };
  });
}
async function newPage(browser, label, ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, ...ctxOpts });
  const page = await ctx.newPage(); track(page, label); return { ctx, page };
}
async function open(page, url) {
  await page.goto(BASE + url, { waitUntil: 'load' });
  await waitQA(page);
  telemetry.qaBridge = telemetry.qaBridge || (await hasQA(page));
  if (await hasQA(page)) { await qa(page, 'restoreState'); await qa(page, 'skipBoot'); await qa(page, 'stepSim', 2); }
  else await page.waitForTimeout(1200);
  await settle(page);
}

// ---------- scenarios ----------
async function main() {
  await fsp.mkdir(OUT, { recursive: true });
  for (const f of await fsp.readdir(OUT)) if (/\.(png|json)$/.test(f)) await fsp.unlink(path.join(OUT, f));
  const srv = await serve();
  const browser = await chromium.launch();
  try {
    // 00 — desktop first impression
    {
      const { ctx, page } = await newPage(browser, '00');
      await open(page, '/?qa=1');
      await shot(page, '00_desktop_1440_initial');
      telemetry.layout.desktop1440 = await layoutProbe(page);
      telemetry.a11y.axeDesktop = await runAxe(page);
      telemetry.seo = await page.evaluate(() => ({
        title: document.title,
        description: document.querySelector('meta[name="description"]')?.content || null,
        canonical: document.querySelector('link[rel="canonical"]')?.href || null,
        ogImage: document.querySelector('meta[property="og:image"]')?.content || null,
        twitterCard: document.querySelector('meta[name="twitter:card"]')?.content || null,
        jsonLdBlocks: document.querySelectorAll('script[type="application/ld+json"]').length,
        favicon: [...document.querySelectorAll('link[rel~="icon"]')].map((l) => l.getAttribute('href')),
        manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href') || null,
        lang: document.documentElement.lang || null,
        h1Count: document.querySelectorAll('h1').length,
        landmarks: { header: !!document.querySelector('header'), main: !!document.querySelector('main'), nav: !!document.querySelector('nav'), footer: !!document.querySelector('footer') },
        skipLink: !!document.querySelector('a[href^="#"][class*="skip"]'),
      }));
      for (const f of ['robots.txt', 'sitemap.xml', '404.html', 'site.webmanifest']) telemetry.seo[f] = fs.existsSync(path.join(ROOT, f));
      // collect links for link check
      telemetry.links.raw = await page.evaluate(() => [...new Set([...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')))]);
      const imgs = await page.evaluate(() => [...document.querySelectorAll('img')].filter((i) => !(i.getAttribute('src') || '').startsWith('data:'))
        .map((i) => ({ src: i.currentSrc || '(not requested yet: lazy, off-screen)', loading: i.loading, naturalW: i.naturalWidth, slotW: Math.round(i.getBoundingClientRect().width), alt: i.getAttribute('alt') })));
      telemetry.images.inventory = imgs.map((i) => ({ ...i, src: i.src.replace(BASE, '') }));
      telemetry.images.nonModern = imgs.filter((i) => /\.(png|jpe?g)(\?|$)/i.test(i.src) && !/icon/.test(i.src)).length;
      telemetry.images.missingAlt = imgs.filter((i) => i.alt === null).length;
      await ctx.close();
    }
    // 01 — keyboard selection (focus-driven re-theme)
    {
      const { ctx, page } = await newPage(browser, '01');
      await open(page, '/?qa=1');
      const before = await qaState(page);
      const firstTile = await page.$('[data-tile], .tile, .neo-btn-large');
      if (firstTile) await firstTile.focus();
      for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowRight'); if (await hasQA(page)) await qa(page, 'stepSim', 0.25); else await page.waitForTimeout(250); }
      if (await hasQA(page)) await qa(page, 'stepSim', 1.0); else await page.waitForTimeout(600);
      await settle(page);
      const active = await page.evaluate(() => { const a = document.activeElement; return a ? { tag: a.tagName.toLowerCase(), text: (a.getAttribute('aria-label') || a.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80), href: a.getAttribute('href'), focusVisible: a.matches(':focus-visible') } : null; });
      const after = await qaState(page);
      telemetry.interaction.keyboard = { pressed: 'focus first tile, ArrowRight x3', activeElement: active,
        selectionBefore: before?.selected?.slug ?? null, selectionAfter: after?.selected?.slug ?? null,
        accentBefore: before?.selected?.accent ?? null, accentAfter: after?.selected?.accent ?? null,
        selectionChanged: !!(before && after && before.selected?.slug !== after.selected?.slug) };
      await shot(page, '01_desktop_keyboard_select');
      // Enter launches? (intercept navigation)
      let navigatedTo = null; page.__intercepting = true;
      await page.route('**/*', (route) => { const u = route.request().url(); if (route.request().isNavigationRequest() && !u.includes('?qa=1')) { navigatedTo = u.replace(BASE, ''); return route.fulfill({ status: 204, body: '' }); } return route.continue(); });
      await page.keyboard.press('Enter').catch(() => {});
      await page.waitForTimeout(400);
      telemetry.interaction.keyboard.enterNavigatesTo = navigatedTo;
      // hover check on a different tile
      const tiles = await page.$$('[data-tile]');
      if (tiles.length > 5 && (await hasQA(page))) {
        await tiles[5].hover(); await qa(page, 'stepSim', 0.6);
        telemetry.interaction.hover = { hoveredIndex: 5, selectedAfterHover: (await qaState(page))?.selected?.slug ?? null };
      }
      if (await hasQA(page)) {
        // attract mode: idle → auto-cycle → any key interrupts
        await page.mouse.move(5, 5);
        await qa(page, 'restoreState');
        const a0 = (await qaState(page))?.attract;
        await qa(page, 'stepSim', 31);
        const a1 = await qaState(page);
        await qa(page, 'stepSim', 6.2);
        const a2 = await qaState(page);
        await page.keyboard.press('Shift');
        await qa(page, 'stepSim', 0.2);
        const a3 = await qaState(page);
        telemetry.interaction.attract = {
          idleSecondsBeforeStart: 31, activeAfterIdle: !!a1?.attract?.active, selectedWhileIdle: [a0 && 'box-battle', a1?.selected?.slug, a2?.selected?.slug],
          activeAfterKeypress: !!a3?.attract?.active, interruptedByInput: !!a1?.attract?.active && !a3?.attract?.active,
        };
        // motion timing: what the selection transitions are actually declared as
        // a title the visitor picked must never be taken over by attract mode
        await qa(page, 'restoreState');
        const t = await page.$$('[data-tile]');
        if (t[2]) { await t[2].focus(); await qa(page, 'stepSim', 0.3); await page.evaluate(() => document.activeElement.blur()); }
        await qa(page, 'stepSim', 45);
        const a4 = await qaState(page);
        telemetry.interaction.attract.afterUserPick = { picked: 'star-castle', selectedAfter45sIdle: a4?.selected?.slug, attractActive: !!a4?.attract?.active };
        telemetry.interaction.motionTiming = await page.evaluate(() => {
          const ms = (v) => Math.round(parseFloat(v) * (String(v).includes('ms') ? 1 : 1000));
          const pick = (sel, prop) => { const e = document.querySelector(sel); if (!e) return null; const cs = getComputedStyle(e);
            const props = cs.transitionProperty.split(','), durs = cs.transitionDuration.split(','), eas = cs.transitionTimingFunction.split(/,(?![^(]*\))/);
            const i = props.findIndex((p) => p.trim() === prop || p.trim() === 'all');
            return i < 0 ? null : { property: props[i].trim(), durationMs: ms(durs[i % durs.length]), easing: eas[i % eas.length].trim() }; };
          return { heroCrossfade: pick('.stage__img', 'opacity'), tileTransform: pick('[data-tile]', 'transform'), rootAccent: pick(':root', '--accent') };
        });
      }
      await ctx.close();
    }
    // 02 — library / index section (desktop, scrolled)
    {
      const { ctx, page } = await newPage(browser, '02');
      await open(page, '/?qa=1');
      let target = null;
      for (const sel of ['#index', '#library-index', '[data-section="index"]']) { target = await page.$(sel); if (target) break; }
      if (target) await target.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
      else await page.evaluate(() => window.scrollTo(0, innerHeight));
      if (await hasQA(page)) await qa(page, 'stepSim', 1.0); else await page.waitForTimeout(500);
      await settle(page);
      await shot(page, '02_desktop_index');
      await ctx.close();
    }
    // 03 — motion peak: boot / power-on mid-sequence (deterministic when bridge exists)
    {
      const { ctx, page } = await newPage(browser, '03');
      await page.goto(BASE + '/?qa=1', { waitUntil: 'load' });
      await waitQA(page);
      if (await hasQA(page)) { await qa(page, 'restoreState', { boot: true }); await qa(page, 'stepSim', 0.7); }
      else await page.waitForTimeout(300);
      await page.evaluate(async () => { await document.fonts?.ready; });
      await shot(page, '03_desktop_boot_sequence');
      telemetry.scenarios['03_desktop_boot_sequence'].note = 'Captured mid power-on/boot sequence (t≈0.7s of simulated time).';
      await ctx.close();
    }
    // 04/05 — mobile 390
    {
      const { ctx, page } = await newPage(browser, '04', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await open(page, '/?qa=1');
      await shot(page, '04_mobile_390_top');
      telemetry.layout.mobile390 = await layoutProbe(page);
      telemetry.a11y.axeMobile = await runAxe(page);
      let lib = null; // try in priority order (a selector list would match in document order)
      for (const sel of ['#shelf', '.shelf', '[data-section="library"]', '#library']) { lib = await page.$(sel); if (lib) break; }
      if (lib) await lib.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
      else await page.evaluate(() => window.scrollTo(0, innerHeight * 0.9));
      if (await hasQA(page)) await qa(page, 'stepSim', 1.0); else await page.waitForTimeout(500);
      await settle(page);
      await shot(page, '05_mobile_390_library');
      await ctx.close();
    }
    // tablet + wide overflow probes
    for (const [w, h, key] of [[768, 1024, 'tablet768'], [1920, 1080, 'wide1920'], [1280, 720, 'laptop1280x720']]) {
      const { ctx, page } = await newPage(browser, key, { viewport: { width: w, height: h } });
      await open(page, '/?qa=1');
      telemetry.layout[key] = await layoutProbe(page);
      await ctx.close();
    }
    // 06 — 404 page
    {
      const { ctx, page } = await newPage(browser, '06');
      const resp = await page.goto(BASE + '/does-not-exist/?qa=1', { waitUntil: 'load' });
      await waitQA(page);
      if (await hasQA(page)) { await qa(page, 'skipBoot'); await qa(page, 'stepSim', 1.5); } else await page.waitForTimeout(800);
      await settle(page);
      await shot(page, '06_404_page');
      telemetry.scenarios['06_404_page'].httpStatus = resp?.status();
      telemetry.layout.page404 = await layoutProbe(page);
      await ctx.close();
    }
    // reduced motion
    {
      const { ctx, page } = await newPage(browser, 'reducedMotion', { reducedMotion: 'reduce' });
      await page.goto(BASE + '/?qa=1', { waitUntil: 'load' });
      await waitQA(page);
      if (await hasQA(page)) { await qa(page, 'stepSim', 20); await qa(page, 'select', 3); await qa(page, 'stepSim', 1); }
      await page.waitForTimeout(1500);
      telemetry.reducedMotion = await page.evaluate(() => ({
        prefersReduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
        runningAnimations: document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getComputedTiming?.().iterations === Infinity)).length,
        totalAnimations: document.getAnimations().length,
        bootOverlayVisible: !!document.querySelector('[data-boot]:not([hidden])') && getComputedStyle(document.querySelector('[data-boot]')).display !== 'none',
        bridgeState: window.__QA?.state?.() ?? null,
      }));
      await ctx.close();
    }
    // no-JS render
    {
      const { ctx, page } = await newPage(browser, 'noJs', { javaScriptEnabled: false });
      await page.goto(BASE + '/', { waitUntil: 'load' });
      telemetry.noJs = await page.evaluate(() => {
        const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && +cs.opacity > 0; };
        const links = [...document.querySelectorAll('a[href]')].filter(vis);
        return { visibleLinks: links.length, projectLinks: links.filter((a) => /^\/[a-z0-9-]+\/$/.test(a.getAttribute('href'))).map((a) => a.getAttribute('href')).filter((v, i, s) => s.indexOf(v) === i), textLength: document.body.innerText.length };
      });
      await page.screenshot({ path: path.join(OUT, 'x_nojs_desktop.png') });
      await ctx.close();
    }
    // frame timing (real-time, best effort under software rendering)
    {
      const { ctx, page } = await newPage(browser, 'frames');
      await page.goto(BASE + '/', { waitUntil: 'load' });
      await page.waitForTimeout(2500);
      telemetry.perf.frameTiming = await page.evaluate(() => new Promise((res) => {
        const t = []; let last = performance.now(); const end = last + 2000;
        const f = (now) => { t.push(now - last); last = now; if (now < end) requestAnimationFrame(f); else { t.sort((a, b) => a - b); res({ frames: t.length, medianMs: +t[t.length >> 1].toFixed(1), p95Ms: +t[Math.floor(t.length * 0.95)].toFixed(1), note: 'headless software rendering; relative only' }); } };
        requestAnimationFrame(f);
      }));
      // page weight on cold load
      const sizes = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => ({ n: e.name, b: e.encodedBodySize || e.transferSize || 0, t: e.initiatorType })));
      const nav = await page.evaluate(() => performance.getEntriesByType('navigation')[0]?.encodedBodySize || 0);
      telemetry.perf.coldLoad = { requests: sizes.length + 1, bytes: nav + sizes.reduce((s, e) => s + e.b, 0),
        byType: sizes.reduce((m, e) => { m[e.t] = (m[e.t] || 0) + e.b; return m; }, {}),
        thirdParty: sizes.filter((e) => !e.n.startsWith(BASE) && !e.n.startsWith('data:')).map((e) => e.n) };
      await ctx.close();
    }
  } finally { await browser.close(); }

  // link check: own-origin assets + project pages (live host)
  const raw = telemetry.links.raw || []; delete telemetry.links.raw;
  const results = [];
  for (const href of raw) {
    if (href.startsWith('#') || href.startsWith('mailto:')) continue;
    let url = href;
    if (href.startsWith('/')) url = (fs.existsSync(path.join(ROOT, href.split('?')[0])) || href === '/') ? BASE + href : LIVE + href;
    else if (!/^https?:/.test(href)) url = BASE + '/' + href;
    let code = 0;
    const gh = url.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/?$/);
    if (url.startsWith(BASE)) { // own origin: execSync would block our in-process server, so check the file
      const fp = path.join(ROOT, decodeURIComponent(new URL(url).pathname));
      code = fs.existsSync(fp) && (fs.statSync(fp).isFile() || fs.existsSync(path.join(fp, 'index.html'))) ? 200 : 404;
    } else if (gh) { // repo pages: verify through git (the sandbox proxy blocks github.com HTML)
      try { execSync(`git ls-remote --exit-code https://github.com/${gh[1]}/${gh[2]}.git HEAD`, { stdio: 'ignore', timeout: 15000 }); code = 200; } catch { code = 404; }
    } else {
      try { code = Number(execSync(`curl -s -o /dev/null -L --noproxy 127.0.0.1 --max-time 12 -w '%{http_code}' ${JSON.stringify(url)}`).toString().trim()); } catch { code = 0; }
    }
    // 403 from the sandbox egress proxy means "host not allowlisted here", not a broken link
    if (!code || (code === 403 && !url.startsWith(BASE) && !url.startsWith(LIVE))) results.push({ href, status: 'unverified', note: 'host not reachable from the QA sandbox' });
    else results.push({ href, status: code });
  }
  telemetry.links.checked = results;
  telemetry.links.broken = results.filter((r) => typeof r.status === 'number' && r.status >= 400).map((r) => r.href);
  telemetry.links.unverified = results.filter((r) => r.status === 'unverified').map((r) => r.href);

  // Lighthouse (desktop preset), best-effort
  if (!NO_LH && CHROME) {
    try {
      const { default: lighthouse } = await import('lighthouse');
      const chromeLauncher = await import('chrome-launcher');
      const { default: desktop } = await import('lighthouse/core/config/desktop-config.js');
      const chrome = await chromeLauncher.launch({ chromePath: CHROME, chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'] });
      const r = await lighthouse(BASE + '/', { port: chrome.port, output: 'json', logLevel: 'error' }, desktop);
      const lhr = r.lhr; const a = lhr.audits;
      telemetry.perf.lighthouse = {
        preset: 'desktop', note: 'containerized CPU; treat perf as a floor',
        performance: Math.round(lhr.categories.performance.score * 100), accessibility: Math.round(lhr.categories.accessibility.score * 100),
        bestPractices: Math.round(lhr.categories['best-practices'].score * 100), seo: Math.round(lhr.categories.seo.score * 100),
        lcpMs: Math.round(a['largest-contentful-paint'].numericValue), cls: +a['cumulative-layout-shift'].numericValue.toFixed(3),
        tbtMs: Math.round(a['total-blocking-time'].numericValue), fcpMs: Math.round(a['first-contentful-paint'].numericValue),
        totalByteWeight: a['total-byte-weight'].numericValue,
        failingAudits: Object.values(a).filter((x) => x.score !== null && x.score < 0.9 && x.scoreDisplayMode === 'binary').map((x) => x.id).slice(0, 20),
      };
      await chrome.kill();
    } catch (e) { telemetry.perf.lighthouse = { error: String(e.message).slice(0, 200) }; }
  }
  srv.close();
  telemetry.errors.details = telemetry.errors.details.slice(0, 40);
  await fsp.writeFile(path.join(OUT, 'telemetry.json'), JSON.stringify(telemetry, null, 2));
  const e = telemetry.errors;
  console.log(`captured → ${path.relative(ROOT, OUT)} | console=${e.consoleErrors} page=${e.pageErrors} failedReq=${e.failedRequests} | axe(desktop)=${telemetry.a11y.axeDesktop?.violationCount} | LH=${JSON.stringify(telemetry.perf.lighthouse && { p: telemetry.perf.lighthouse.performance, a: telemetry.perf.lighthouse.accessibility, bp: telemetry.perf.lighthouse.bestPractices, seo: telemetry.perf.lighthouse.seo })}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
