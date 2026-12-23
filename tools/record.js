// Re-record the TV loops from the live games.
//
//   node tools/record.js <game> [probe]     e.g.  node tools/record.js star-castle
//
// Each game runs on a faked clock, so frames are stepped one at a time and come out smooth
// however slowly the machine renders. A small script plays it; ffmpeg crops and encodes the
// result to assets/video/<slug>.mp4. "probe" dumps 8 spread-out frames without encoding, for
// tuning a script. Needs Playwright with Chromium, and ffmpeg.
//
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const FPS = 24, DT = 1000 / FPS;
const game = process.argv[2], probe = process.argv[3] === 'probe';
const OUT = path.join(__dirname, '..', 'assets', 'video');
const WORK = path.join(os.tmpdir(), 'arcade-record');

// slug, crop [w, h, x, y] of the 960x720 page, fit (blurred backdrop) or fill, frame range, colour lift
const ENCODE = {
  boxbattle: ['box-battle', [720, 720, 120, 0], 'fit', 0, 144],
  'bubble-trouble': ['deep-dive', [960, 720, 0, 0], 'fill', 46, 98],
  'star-castle': ['tacet', [960, 720, 0, 0], 'fill', 0, 144],
  silk: ['silk', [720, 540, 120, 90], 'fill', 0, 144, 'eq=gamma=1.25'],
  thunklings: ['thunklings', [720, 540, 120, 90], 'fill', 0, 144, 'eq=gamma=1.15'],
  airborne: ['airborne', [780, 585, 12, 68], 'fill', 0, 144],
  barrack: ['barrack', [960, 720, 0, 0], 'fill', 0, 144],
  'kettle-game': ['kettle-game', [960, 720, 0, 0], 'fill', 0, 144],
  'toy-store-shopping-spree': ['toy-store', [960, 720, 0, 0], 'fill', 0, 144],
};

function encode(dir) {
  const [slug, crop, mode, first, count, lift] = ENCODE[game];
  const pre = `crop=${crop.join(':')}` + (lift ? `,${lift}` : '');
  const filter = mode === 'fill'
    ? `${pre},scale=720:540:force_original_aspect_ratio=increase:flags=lanczos,crop=720:540,format=yuv420p`
    : `${pre},split[a][b];[a]scale=720:540:force_original_aspect_ratio=increase,crop=720:540,boxblur=24:2,eq=brightness=-0.12[bg];` +
      `[b]scale=720:540:force_original_aspect_ratio=decrease:flags=lanczos[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '24', '-start_number', String(first), '-i', path.join(dir, '%04d.jpg'),
    '-frames:v', String(count), '-filter_complex', filter, '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '29',
    '-movflags', '+faststart', '-an', path.join(OUT, `${slug}.mp4`)], { stdio: 'inherit' });
  console.log(`wrote assets/video/${slug}.mp4`);
}
let p, held = new Set();
const step = async (ms) => { for (let t = 0; t < ms - 0.5; t += 50) await p.clock.runFor(Math.min(50, Math.round(ms - t))); };
const down = async (k) => { if (!held.has(k)) { held.add(k); await p.keyboard.down(k); } };
const up = async (k) => { if (held.has(k)) { held.delete(k); await p.keyboard.up(k); } };
const only = async (...ks) => { for (const k of [...held]) if (!ks.includes(k)) await up(k); for (const k of ks) await down(k); };
const tap = async (k, ms = 80) => { await down(k); await step(ms); await up(k); };
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const G = {
  airborne: {
    async start() { await p.mouse.click(480, 430); await step(1500); },
    warm: 13000, len: 6,
    async tick(t) { // sweep the gun across the sky, firing in bursts
      const x = 560 + 240 * Math.sin(t / 900), y = 250 + 110 * Math.sin(t / 610);
      await p.mouse.move(x, y);
      if (Math.floor(t / 450) % 4 !== 3) { if (!this.f) { await p.mouse.down(); this.f = 1; } } else if (this.f) { await p.mouse.up(); this.f = 0; }
    },
  },
  barrack: {
    async start() { await tap('Enter'); await step(1500); await tap('Enter'); await step(1500); },
    warm: 500, len: 6,
    async tick(t) {
      const n = Math.floor(t / 1400), pts = [[250,230],[700,480],[470,300],[760,200],[220,500],[560,420]];
      const [x, y] = pts[n % pts.length]; this.x = (this.x ?? 480) + (x - (this.x ?? 480)) * 0.12; this.y = (this.y ?? 360) + (y - (this.y ?? 360)) * 0.12;
      await p.mouse.move(this.x, this.y);
      if (this.n !== n && t % 1400 > 600) { this.n = n; if (n % 2) await p.mouse.click(this.x, this.y, { button: 'right' }); await p.mouse.click(this.x, this.y); }
    },
  },
  'kettle-game': {
    async start() { await p.mouse.click(480, 360); await step(400); }, warm: 200, len: 6,
    async tick(t) { // walk over to the king, blow, and go again beside the last take
      const c = t % 3400;
      await only(...(c < 900 ? ['ArrowRight'] : c < 1300 ? ['ArrowUp'] : c < 1700 ? ['ArrowRight'] : []));
      const n = Math.floor(t / 3400); if (c > 1800 && this.n !== n) { this.n = n; await p.keyboard.press('x'); }
    },
  },
  silk: {
    gpu: true, // too heavy for the software renderer; 'metal' is macOS
    async start() { await tap('Enter'); await step(1500); }, warm: 6000, len: 6,
    async tick(t) { // hold a wall while the thread tightens, let go, take the other wall
      const c = Math.floor(t / 1500) % 2, h = t % 1500 < 1150;
      await only(...(h ? [c ? 'ArrowLeft' : 'ArrowRight'] : []));
    },
  },
  boxbattle: {
    async start() { await tap('Enter'); await step(1500); await tap('x'); await step(2500); },
    warm: 1500, len: 6,
    async tick(t) { // hop between the bells, striking
      const c = Math.floor(t / 700) % 6;
      await only([0, 1, 4].includes(c) ? 'ArrowRight' : 'ArrowLeft');
      const n = Math.floor(t / 233); if (this.n !== n) { this.n = n; await p.keyboard.press(n % 3 < 2 ? 'x' : 'c'); }
    },
  },
  'bubble-trouble': {
    async start() { await tap('Space'); await step(2500); },
    warm: 1500, len: 6,
    async tick(t) {
      const dirs = ['ArrowUp','ArrowRight','ArrowRight','ArrowUp','ArrowLeft','ArrowDown','ArrowRight','ArrowUp','ArrowLeft'];
      await only(dirs[Math.floor(t / 750) % dirs.length]);
      if (t % 500 < DT) await p.keyboard.press('Space');
    },
  },
  'star-castle': {
    async start() { await tap('x'); await step(1500); }, warm: 5000, len: 6,
    async tick(t) { // circle the castle, opening the wings and letting go
      const c = Math.floor(t / 700) % 4;
      await only([['ArrowLeft'], ['ArrowUp'], ['ArrowRight'], ['ArrowDown']][c][0], ...(t % 1800 < 1200 ? ['x'] : []));
    },
  },
  thunklings: {
    async start() { for (let i = 0; i < 20; i++) { await p.waitForTimeout(100); await step(50); } await tap('Enter'); await step(1500); },
    warm: 3000, len: 6,
    async tick(t) { // wander, jump, and dive back into the ground
      const c = Math.floor(t / 1600) % 4;
      await only(c === 0 || c === 3 ? 'd' : 'a');
      const n = Math.floor(t / 450); if (this.n !== n) { this.n = n; if (n % 3 !== 2) await p.keyboard.press('w'); }
    },
  },
  'toy-store-shopping-spree': {
    fakeLock: true,
    async start() { const bb = await p.getByText('Click to capture mouse').boundingBox(); await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await step(300); await p.mouse.down(); await p.mouse.up(); await step(800); },
    warm: 100, len: 6,
    async tick(t) { // a gentle walk up the aisle and back
      await only(...(t % 3000 < 450 ? ['w'] : t % 3000 >= 1500 && t % 3000 < 1950 ? ['s'] : []));
    },
  },
};

(async () => {
  if (!G[game]) throw new Error(`unknown game; one of: ${Object.keys(G).join(', ')}`);
  const b = await chromium.launch({ args: [...(G[game].gpu ? ['--use-angle=metal'] : ['--use-gl=swiftshader','--enable-unsafe-swiftshader']),'--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required'] });
  const g = G[game];
  p = await b.newPage({ viewport: { width: 960, height: 720 } });
  await p.clock.install();
  if (g.fakeLock) await p.addInitScript(() => { // headless pointer lock flings the camera; report a lock without real mouse deltas
    let el = null;
    Object.defineProperty(Document.prototype, 'pointerLockElement', { get: () => el, configurable: true });
    Element.prototype.requestPointerLock = function () { el = this; setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')), 0); return Promise.resolve(); };
    document.exitPointerLock = () => { el = null; };
    for (const k of ['movementX', 'movementY']) Object.defineProperty(MouseEvent.prototype, k, { get: () => 0, configurable: true });
  });
  await p.goto(`https://stevencasteel.github.io/${game}/`, { timeout: 60000 });
  await p.waitForTimeout(2500);
  await step(2000);
  await g.start();
  // warm-up: keep playing, no frames
  for (let t = 0; t < g.warm; t += 100) { await g.tick(t); await step(100); }
  const dir = path.join(WORK, game); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const total = probe ? 8 : g.len * FPS;
  for (let i = 0; i < total; i++) {
    const t = g.warm + i * (probe ? 900 : DT);
    if (probe) { for (let s = 0; s < 900; s += 100) { await g.tick(t + s); await step(100); } } else { await g.tick(t); await step(DT); }
    await p.screenshot({ path: `${dir}/${String(i).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 92, timeout: 60000 });
  }
  await b.close();
  if (probe) console.log(`probe frames in ${dir}`);
  else encode(dir);
})().catch(e => { console.log(game, 'ERR', e.message.split('\n')[0]); process.exit(1); });
