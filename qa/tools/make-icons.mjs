#!/usr/bin/env node
// Brand mark + icon generator for stevencasteel.github.io
//   node qa/tools/make-icons.mjs
// Writes: assets/img/mark.svg (36px topbar mark), favicon.svg (16-unit grid),
//         favicon-32.png, favicon.ico (16+32), apple-touch-icon.png (180),
//         icon-192.png, icon-512.png (maskable-safe).
// The mark: a cartridge shell (rounded square, chamfered top-right corner) carrying a
// pixel "SC" monogram and a row of three signal LEDs (green / yellow / red).
// Each SVG is grid-fitted to its own size so edges land on whole pixels.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = (p) => path.join(ROOT, p);

// ---- geometry -----------------------------------------------------------------------
// 5x8 pixel glyphs, 2-unit strokes, notched corners so the S never reads as a 5.
const GLYPH_S = ['.####', '#####', '##...', '####.', '.####', '...##', '#####', '####.'];
const GLYPH_C = ['.####', '#####', '##...', '##...', '##...', '##...', '#####', '.####'];
const LEDS = ['#22c55e', '#eab308', '#ef4444'];
const n = (v) => String(+v.toFixed(3));

function glyphPath(rows, ox, oy, u) {
  let d = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      if (row[x] !== '#') { x++; continue; }
      let w = 0; while (row[x + w] === '#') w++;
      d += `M${n(ox + x * u)} ${n(oy + y * u)}h${n(w * u)}v${n(u)}h${n(-w * u)}z`;
      x += w;
    }
  });
  return d;
}

// Shell outline: corner radius r, chamfer ch on the top-right corner, inset i (for strokes).
function shellPath(s, r, ch, i = 0) {
  const a = i, b = s - i, rr = r - i, cc = ch - i * (2 - Math.SQRT2);
  return `M${n(a + rr)} ${n(a)}H${n(b - cc)}L${n(b)} ${n(a + cc)}V${n(b - rr)}` +
    `A${n(rr)} ${n(rr)} 0 0 1 ${n(b - rr)} ${n(b)}H${n(a + rr)}` +
    `A${n(rr)} ${n(rr)} 0 0 1 ${n(a)} ${n(b - rr)}V${n(a + rr)}` +
    `A${n(rr)} ${n(rr)} 0 0 1 ${n(a + rr)} ${n(a)}Z`;
}

// spec: s = viewBox size, u = pixel unit, r/ch = shell radius/chamfer, (lx, ly) = monogram
// origin, ledY = LED row, bw = bezel stroke width, rich = glow + sheen (large raster icons).
function markSVG({ s, u, r, ch, lx, ly, ledY, bw, rich = false, size }) {
  const dim = size ? ` width="${size}" height="${size}"` : '';
  const led = (c, i) => `<rect x="${n(lx + i * 3 * u)}" y="${n(ledY)}" width="${n(2 * u)}" height="${n(2 * u)}" rx="${n(u * 0.5)}" fill="${c}"/>`;
  const leds = LEDS.map(led).join('\n  ');
  // speaker grille beside the LEDs (large raster icons only; it would be noise at 16px)
  const grille = [0, 1, 2].map((k) => `<rect x="${n(lx + 9.5 * u + k * u)}" y="${n(ledY + 0.25 * u)}" width="${n(0.5 * u)}" height="${n(1.5 * u)}" rx="${n(0.25 * u)}"/>`).join('');
  const glow = rich ? `
    <filter id="b" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="${n(u * 0.9)}"/></filter>
    <linearGradient id="h" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".07"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>` : '';
  const richLayers = rich ? `
  <path fill="url(#h)" d="${shellPath(s, r, ch)}"/>
  <path fill="#eef1f6" opacity=".22" filter="url(#b)" d="${glyphPath(GLYPH_S, lx, ly, u) + glyphPath(GLYPH_C, lx + 7 * u, ly, u)}"/>
  <g filter="url(#b)" opacity=".85">${LEDS.map(led).join('')}</g>
  <g fill="#fff" fill-opacity=".16">${grille}</g>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}"${dim}>
  <defs>
    <linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="#1d222c"/><stop offset="1" stop-color="#0c0e12"/></linearGradient>${glow}
  </defs>
  <path fill="url(#g)" d="${shellPath(s, r, ch)}"/>
  <path fill="none" stroke="#22c55e" stroke-opacity=".55" stroke-width="${n(bw)}" d="${shellPath(s, r, ch, bw / 2)}"/>${richLayers}
  <path fill="#eef1f6" shape-rendering="crispEdges" d="${glyphPath(GLYPH_S, lx, ly, u) + glyphPath(GLYPH_C, lx + 7 * u, ly, u)}"/>
  ${leds}
</svg>
`;
}

// Topbar mark: 36px box, 2px pixel unit.
const MARK = { s: 36, u: 2, r: 7, ch: 8, lx: 6, ly: 6, ledY: 26, bw: 1 };
// Favicon: 16-unit grid (1px at 16, 2px at 32).
const FAV = { s: 16, u: 1, r: 3, ch: 3, lx: 2, ly: 2, ledY: 12, bw: 0.5 };

const markSvg = markSVG({ ...MARK, size: 36 });
const favSvg = markSVG({ ...FAV });
fs.writeFileSync(out('assets/img/mark.svg'), markSvg);
fs.writeFileSync(out('favicon.svg'), favSvg);

// ---- rasterize ----------------------------------------------------------------------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-icons-'));
const uri = (svg) => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function shot(html, w, h, file, transparent) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<!doctype html><html><body style="margin:0;width:${w}px;height:${h}px;overflow:hidden;${transparent ? 'background:transparent' : 'background:#07080b'}">${html}</body></html>`);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await page.screenshot({ path: file, omitBackground: !!transparent, clip: { x: 0, y: 0, width: w, height: h } });
  return file;
}

// Tab sizes: plain favicon, transparent outside the shell.
const f16 = await shot(`<img src="${uri(favSvg)}" width="16" height="16" style="display:block">`, 16, 16, path.join(TMP, 'f16.png'), true);
const f32 = await shot(`<img src="${uri(favSvg)}" width="32" height="32" style="display:block">`, 32, 32, path.join(TMP, 'f32.png'), true);

// Home-screen sizes: opaque void plate, shell centered on whole-pixel units, soft glow.
async function appIcon(size, unit, file) {
  const plate = 16 * unit, off = (size - plate) / 2;
  const svg = markSVG({ ...FAV, rich: true, bw: 0.25 });
  const html = `<div style="position:absolute;inset:0;background:radial-gradient(60% 55% at 50% 46%, rgba(34,197,94,.13), rgba(34,197,94,0) 70%), radial-gradient(120% 90% at 50% 0%, #10141b, #07080b 70%)"></div>
  <img src="${uri(svg)}" width="${plate}" height="${plate}" style="position:absolute;left:${off}px;top:${off}px;filter:drop-shadow(0 ${unit * 0.75}px ${unit * 1.5}px rgba(0,0,0,.7))">`;
  return shot(html, size, size, file, false);
}
const a180 = await appIcon(180, 8, path.join(TMP, 'a180.png'));
const a192 = await appIcon(192, 8, path.join(TMP, 'a192.png'));
const a512 = await appIcon(512, 20, path.join(TMP, 'a512.png')); // shell fits the 40% safe circle
await browser.close();

// ---- encode (Pillow) ------------------------------------------------------------------
const py = `
import sys
from PIL import Image
tmp, root = sys.argv[1], sys.argv[2]
def save_png(src, dst, mode):
    im = Image.open(src).convert(mode)
    im.save(dst, optimize=True)
save_png(tmp + '/f32.png', root + '/favicon-32.png', 'RGBA')
for s, name in ((180, 'apple-touch-icon.png'), (192, 'icon-192.png'), (512, 'icon-512.png')):
    save_png(tmp + '/a%d.png' % s, root + '/' + name, 'RGB')
i16 = Image.open(tmp + '/f16.png').convert('RGBA')
i32 = Image.open(tmp + '/f32.png').convert('RGBA')
i32.save(root + '/favicon.ico', format='ICO', sizes=[(16, 16), (32, 32)], append_images=[i16])
`;
execFileSync('python3', ['-c', py, TMP, ROOT], { stdio: 'inherit' });
fs.rmSync(TMP, { recursive: true, force: true });

for (const f of ['assets/img/mark.svg', 'favicon.svg', 'favicon-32.png', 'favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'])
  console.log(`${f.padEnd(24)} ${fs.statSync(out(f)).size} B`);
