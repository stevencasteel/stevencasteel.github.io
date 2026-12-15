#!/usr/bin/env node
// Social card generator for stevencasteel.github.io
//   node qa/tools/make-og.mjs [--png out.png]
// Renders qa/tools/og.html (1200x630) through a throwaway local server (so fonts and covers
// load exactly as on the site), then encodes assets/og.jpg with Pillow: progressive JPEG,
// highest quality that stays within the size budget.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'assets/og.jpg');
const BUDGET = 220 * 1024;
const W = 1200, H = 630;

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const p = path.normalize(path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const failed = [];
page.on('requestfailed', (r) => failed.push(r.url()));
page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
await page.goto(`${base}/qa/tools/og.html`, { waitUntil: 'networkidle' });
await page.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all([...document.images].map((i) => i.decode()));
});
const fontsOk = await page.evaluate(() =>
  document.fonts.check('900 100px "Big Shoulders Display"') && document.fonts.check('700 20px "JetBrains Mono"'));
if (failed.length || !fontsOk) {
  console.error('Render problems:', { failed, fontsOk });
  await browser.close(); server.close(); process.exit(1);
}
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-og-')), 'og.png');
await page.screenshot({ path: tmp, clip: { x: 0, y: 0, width: W, height: H } });
await browser.close();
server.close();

const pngArg = process.argv.indexOf('--png');
if (pngArg > -1 && process.argv[pngArg + 1]) fs.copyFileSync(tmp, path.resolve(process.argv[pngArg + 1]));

const py = `
import io, sys
from PIL import Image
src, dst, budget = sys.argv[1], sys.argv[2], int(sys.argv[3])
im = Image.open(src).convert('RGB')
for q in range(90, 59, -2):
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=q, optimize=True, progressive=True, subsampling='4:2:0')
    if buf.tell() <= budget:
        break
open(dst, 'wb').write(buf.getvalue())
print('assets/og.jpg  %dx%d  q=%d  %d B' % (im.width, im.height, q, buf.tell()))
`;
execFileSync('python3', ['-c', py, tmp, OUT, String(BUDGET)], { stdio: 'inherit' });
fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
