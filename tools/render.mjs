#!/usr/bin/env node
// Frame-voor-frame renderer: headless Chromium (WebGL2) → ffmpeg.
//
//   node tools/render.mjs                         eindrender 1920×1080 @ 60 fps → out/universe_1080p60.mp4
//   node tools/render.mjs --4k                    3840×2160
//   node tools/render.mjs --preview               960×540 @ 30 fps, snelle encoder
//   node tools/render.mjs --from 20 --to 40       alleen een deel
//   node tools/render.mjs --stills 2,5,9 --sheet out/sheet.png   testbeelden + contactsheet
//   node tools/render.mjs --determinism 12.5      controleer dat een frame bit-identiek is
//
// Opties: --samples N (sub-frame motion blur), --scale s (interne resolutie), --workers N,
//         --segment sec, --crf, --preset, --codec h264|hevc, --gpu | --headed (gebruik GPU),
//         --scene i (forceer één scène), --aspect 2.39 (letterbox; 0 = volledig beeld), --no-audio
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const n = argv[i + 1];
    if (n === undefined || n.startsWith('--')) o[k] = true;
    else { o[k] = n; i++; }
  }
  return o;
}

const A = parseArgs(process.argv.slice(2));
const opt = {
  width: 1920, height: 1080, fps: 60, from: 0, to: 180, samples: 1, scale: 1, workers: 1, segment: 5,
  crf: 17, preset: 'slow', codec: 'h264', out: null, audio: 'assets/audio/soundtrack.wav',
  outdir: 'out/stills', cols: 3,
};
if (A['4k']) { opt.width = 3840; opt.height = 2160; }
if (A.preview) { opt.width = 960; opt.height = 540; opt.fps = 30; opt.preset = 'veryfast'; opt.crf = 21; }
for (const k of ['width', 'height', 'fps', 'from', 'to', 'samples', 'scale', 'workers', 'segment', 'crf', 'cols']) if (A[k] !== undefined) opt[k] = parseFloat(A[k]);
for (const k of ['preset', 'codec', 'out', 'audio', 'outdir', 'sheet', 'stills', 'scene', 'aspect', 'determinism', 'label']) if (A[k] !== undefined) opt[k] = String(A[k]);
if (A['no-audio']) opt.audio = null;
opt.gpu = !!A.gpu; opt.headed = !!A.headed;
if (!opt.out) opt.out = `out/universe_${opt.height}p${opt.fps}${A.preview ? '_preview' : ''}.mp4`;

function browserArgs() {
  if (opt.gpu || opt.headed) return ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--use-angle=default'];
  return ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
}

async function openPage(server) {
  const browser = await chromium.launch({ headless: !opt.headed, args: browserArgs() });
  const page = await browser.newPage({ viewport: { width: 800, height: 450 }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`  [browser ${m.type()}]`, m.text().slice(0, 2000)); });
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
  const q = new URLSearchParams({ render: '1' });
  if (opt.scene !== undefined) q.set('scene', opt.scene);
  if (opt.aspect !== undefined) q.set('aspect', opt.aspect);
  let fail;
  const failed = new Promise((_, rej) => { fail = rej; });
  page.on('pageerror', (e) => fail(new Error('Paginafout: ' + e.message)));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html?${q}`);
  await Promise.race([page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 180000 }), failed]);
  const err = await page.evaluate(() => window.__error);
  if (err) throw new Error(err);
  return { browser, page };
}

async function setup(page, from, to) {
  return page.evaluate((o) => window.__setup(o), { width: opt.width, height: opt.height, scale: opt.scale, from, to });
}

function run(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: [input ? 'pipe' : 'ignore', 'inherit', 'inherit'] });
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exit ${code}`))));
  });
}

const fmtTime = (s) => `${Math.floor(s / 3600)}u${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m${String(Math.floor(s % 60)).padStart(2, '0')}s`;

// ------------------------------------------------------------------ stills
async function renderStills(server) {
  const times = opt.stills.split(',').map(Number);
  const dir = path.resolve(ROOT, opt.outdir);
  fs.mkdirSync(dir, { recursive: true });
  const { browser, page } = await openPage(server);
  const t0 = Date.now();
  const info = await setup(page, Math.min(...times), Math.max(...times));
  console.log(`setup ${((Date.now() - t0) / 1000).toFixed(1)} s`, JSON.stringify(info));
  const files = [];
  for (const t of times) {
    const s = Date.now();
    const url = await page.evaluate(([tt, o]) => window.__frame(tt, o), [t, { samples: opt.samples, fps: opt.fps, png: true }]);
    const ms = await page.evaluate(() => window.__ms());
    const file = path.join(dir, `${opt.label ? opt.label + '_' : ''}t${t.toFixed(2).padStart(7, '0')}.png`);
    fs.writeFileSync(file, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    files.push({ file, t });
    console.log(`t=${t.toFixed(2)}  gpu ${ms.toFixed(0)} ms  totaal ${Date.now() - s} ms  → ${path.relative(ROOT, file)}`);
  }
  await browser.close();
  if (opt.sheet) await makeSheet(files, path.resolve(ROOT, opt.sheet));
}

async function makeSheet(files, out) {
  const tmp = fs.mkdtempSync(path.join(path.dirname(out), '.sheet-'));
  const cols = Math.min(opt.cols, files.length);
  const rows = Math.ceil(files.length / cols);
  const tw = Math.round(Math.min(960, 2880 / cols));
  for (let i = 0; i < rows * cols; i++) {
    const f = files[i] || files[files.length - 1];
    const label = i < files.length ? `t=${f.t.toFixed(2)}s` : '';
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', f.file, '-vf',
      `scale=${tw}:-2,drawtext=font=Sans:text='${label}':x=8:y=8:fontsize=${Math.round(tw / 40)}:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=4`,
      path.join(tmp, `${String(i).padStart(3, '0')}.png`)]);
  }
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '1', '-i', path.join(tmp, '%03d.png'),
    '-vf', `tile=${cols}x${rows}:padding=4:color=0x202020`, '-frames:v', '1', out]);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`contactsheet → ${path.relative(ROOT, out)}`);
}

// ------------------------------------------------------------------ determinisme
async function checkDeterminism(server) {
  const t = parseFloat(opt.determinism);
  const hashes = [];
  for (let i = 0; i < 2; i++) {
    const { browser, page } = await openPage(server);
    await setup(page, t, t);
    const b64 = await page.evaluate(([tt, o]) => window.__frame(tt, o), [t, { samples: opt.samples, fps: opt.fps }]);
    hashes.push(crypto.createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex'));
    await browser.close();
  }
  console.log(`frame t=${t}: ${hashes[0].slice(0, 16)} / ${hashes[1].slice(0, 16)} → ${hashes[0] === hashes[1] ? 'IDENTIEK ✓' : 'VERSCHILLEND ✗'}`);
}

// ------------------------------------------------------------------ video
function sourceHash() {
  const h = crypto.createHash('sha256');
  const walk = (d) => {
    for (const f of fs.readdirSync(d).sort()) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p); else h.update(f).update(fs.readFileSync(p));
    }
  };
  walk(path.join(ROOT, 'src'));
  h.update(JSON.stringify([opt.width, opt.height, opt.fps, opt.samples, opt.scale, opt.crf, opt.preset, opt.codec, opt.scene, opt.aspect]));
  return h.digest('hex').slice(0, 12);
}

function encoderArgs(file) {
  const common = ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${opt.width}x${opt.height}`, '-framerate', String(opt.fps), '-i', '-'];
  const color = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
  if (opt.codec === 'hevc') {
    return [...common, '-vf', 'vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p10le', '-c:v', 'libx265', '-preset', opt.preset, '-crf', String(opt.crf),
      '-x265-params', `keyint=${opt.fps * 2}:log-level=error`, '-tag:v', 'hvc1', ...color, file];
  }
  return [...common, '-vf', 'vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', opt.preset, '-crf', String(opt.crf),
    '-tune', 'film', '-profile:v', 'high', '-g', String(opt.fps * 2), '-bf', '3', ...color, file];
}

async function renderVideo(server) {
  const f0 = Math.round(opt.from * opt.fps), f1 = Math.round(opt.to * opt.fps);
  const segFrames = Math.max(1, Math.round(opt.segment * opt.fps));
  const key = sourceHash();
  const cache = path.join(ROOT, 'out', 'cache', key);
  fs.mkdirSync(cache, { recursive: true });
  const segs = [];
  for (let a = f0, i = 0; a < f1; a += segFrames, i++) segs.push({ i: Math.floor(a / segFrames), a, b: Math.min(f1, a + segFrames) });
  const todo = segs.filter((s) => !fs.existsSync(path.join(cache, `seg_${String(s.i).padStart(5, '0')}.done`)));
  const total = todo.reduce((n, s) => n + (s.b - s.a), 0);
  console.log(`${opt.width}×${opt.height} @ ${opt.fps} fps, frames ${f0}–${f1 - 1}, ${segs.length} segmenten (${segs.length - todo.length} al klaar), cache ${key}, ${opt.workers} worker(s)`);
  let done = 0;
  const start = Date.now();
  let lastLog = 0;
  const queue = [...todo];
  async function worker(id) {
    const { browser, page } = await openPage(server);
    try {
      while (queue.length) {
        const s = queue.shift();
        const name = `seg_${String(s.i).padStart(5, '0')}`;
        const file = path.join(cache, `${name}.mp4`);
        await setup(page, s.a / opt.fps, (s.b - 1) / opt.fps);
        const ff = spawn('ffmpeg', encoderArgs(file), { stdio: ['pipe', 'inherit', 'inherit'] });
        const exited = new Promise((res, rej) => ff.on('exit', (c) => (c === 0 ? res() : rej(new Error('ffmpeg ' + c)))));
        for (let f = s.a; f < s.b; f++) {
          const b64 = await page.evaluate(([tt, o]) => window.__frame(tt, o), [f / opt.fps, { samples: opt.samples, fps: opt.fps }]);
          if (!ff.stdin.write(Buffer.from(b64, 'base64'))) await once(ff.stdin, 'drain');
          done++;
          const now = Date.now();
          if (now - lastLog > 10000) {
            lastLog = now;
            const el = (now - start) / 1000;
            const rate = done / el;
            console.log(`  ${done}/${total} frames (${((100 * done) / total).toFixed(1)}%)  ${rate.toFixed(2)} fps  ETA ${fmtTime((total - done) / rate)}`);
          }
        }
        ff.stdin.end();
        await exited;
        fs.writeFileSync(path.join(cache, `${name}.done`), '');
      }
    } finally {
      await browser.close();
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, opt.workers) }, (_, i) => worker(i)));
  // samenvoegen + audio
  const list = path.join(cache, 'list.txt');
  fs.writeFileSync(list, segs.map((s) => `file 'seg_${String(s.i).padStart(5, '0')}.mp4'`).join('\n'));
  const out = path.resolve(ROOT, opt.out);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const args = ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list];
  const audio = opt.audio && path.resolve(ROOT, opt.audio);
  if (audio && !fs.existsSync(audio) && opt.audio === 'assets/audio/soundtrack.wav') {
    console.log('  soundtrack genereren (tools/audio/generate.mjs)…');
    await run('node', [path.join(ROOT, 'tools/audio/generate.mjs')]);
  }
  if (audio && fs.existsSync(audio)) {
    args.push('-ss', String(f0 / opt.fps), '-t', String((f1 - f0) / opt.fps), '-i', audio, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '256k');
  } else if (opt.audio) console.log('  (geen soundtrack gevonden; video zonder audio)');
  args.push('-c:v', 'copy', '-movflags', '+faststart', out);
  await run('ffmpeg', args);
  console.log(`klaar in ${fmtTime((Date.now() - start) / 1000)} → ${path.relative(ROOT, out)}`);
}

const server = await startServer(0);
try {
  if (opt.stills) await renderStills(server);
  else if (opt.determinism) await checkDeterminism(server);
  else await renderVideo(server);
} finally {
  server.close();
}
