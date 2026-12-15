#!/usr/bin/env node
// Unified verification gate (the coordinator runs this once after every builder wave).
//   node qa/gate.mjs
// 1. html-validate on every page   2. syntax-check every JS module   3. JSON/XML well-formed
// 4. every root-absolute asset reference in HTML/CSS/JS resolves to a file in the repo
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['.git', 'node_modules', 'qa', 'client-intake']);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  SKIP.has(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk(ROOT);
const rel = (f) => path.relative(ROOT, f);
let failures = 0;
const fail = (msg) => { failures++; console.log('  ✗ ' + msg); };
const ok = (msg) => console.log('  ✓ ' + msg);

console.log('HTML validation');
const html = files.filter((f) => f.endsWith('.html'));
try {
  execFileSync(path.join(ROOT, 'qa/node_modules/.bin/html-validate'), ['--config', path.join(ROOT, 'qa/htmlvalidate.json'), ...html], { stdio: 'pipe' });
  ok(`${html.length} pages valid`);
} catch (e) { fail('html-validate:\n' + (e.stdout?.toString() || e.message)); }

console.log('JavaScript syntax');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
for (const f of files.filter((f) => f.endsWith('.js'))) {
  const t = path.join(tmp, path.basename(f, '.js') + '.mjs');
  fs.copyFileSync(f, t);
  try { execFileSync(process.execPath, ['--check', t], { stdio: 'pipe' }); ok(rel(f)); }
  catch (e) { fail(`${rel(f)}: ${e.stderr?.toString().split('\n').slice(0, 5).join(' ')}`); }
}

console.log('Data files');
for (const f of files.filter((f) => /\.(json|webmanifest)$/.test(f))) {
  try { JSON.parse(fs.readFileSync(f, 'utf8')); ok(rel(f)); } catch (e) { fail(`${rel(f)}: ${e.message}`); }
}
for (const f of files.filter((f) => f.endsWith('.xml') || f.endsWith('.svg'))) {
  const s = fs.readFileSync(f, 'utf8');
  const opens = (s.match(/<[a-zA-Z][^>]*[^/]>/g) || []).length; const closes = (s.match(/<\/[a-zA-Z]/g) || []).length;
  if (!s.trim().startsWith('<')) fail(`${rel(f)}: not XML`); else if (Math.abs(opens - closes) > 0) fail(`${rel(f)}: ${opens} open vs ${closes} close tags`); else ok(rel(f));
}
for (const f of files.filter((f) => f.endsWith('.json') && f.includes('ld'))) ok(rel(f));

console.log('Asset references');
const refRe = /(?:src|href|content|poster)=["'](\/[^"'#?]*)|url\(["']?(\/[^)"'#?]+)|(?:import|from)\s*\(?\s*["'](\.{0,2}\/[^"']+)["']|["'](\/assets\/[^"'#?\s]+)["']/g;
let refs = 0;
for (const f of files.filter((f) => /\.(html|css|js|webmanifest)$/.test(f))) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/(?:imagesrcset|srcset)=["']([^"']+)["']/g)) {
    for (const part of m[1].split(',')) {
      const u = part.trim().split(/\s+/)[0];
      if (!u.startsWith('/')) continue;
      refs++;
      if (!fs.existsSync(path.join(ROOT, u))) fail(`${rel(f)} → ${u} (missing, srcset)`);
    }
  }
  for (const m of s.matchAll(refRe)) {
    let r = m[1] || m[2] || m[3] || m[4];
    if (!r || r === '/' || r.startsWith('//')) continue;
    // project pages live in other repos on the same host; only check our own assets
    if (m[1] && /^\/[a-z0-9-]+\/$/.test(r)) continue;
    if (r.includes('${')) continue;
    const abs = r.startsWith('/') ? path.join(ROOT, r) : path.resolve(path.dirname(f), r);
    refs++;
    if (!fs.existsSync(abs)) fail(`${rel(f)} → ${r} (missing)`);
  }
}
ok(`${refs} local references checked`);

console.log(failures ? `\nGATE FAILED (${failures})` : '\nGATE GREEN');
process.exit(failures ? 1 : 0);
