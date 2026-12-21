import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Tracker, toGray, app, mul, findPatch } from '../js/tracker.js';
import { compose, lightTip } from '../js/composer.js';
import { parseShot } from '../js/ai.js';

const scene = path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets/scene.jpg');
const load = (w, h, fmt) => execFileSync('ffmpeg', ['-v', 'error', '-i', scene, '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', fmt, '-'], { maxBuffer: 1 << 28 });
const SW = 768, SH = 1024, big = load(SW, SH, 'gray'); const W = 192, H = 256;

// virtuele telefoon: draait (yaw/pitch/roll, graden) in de scène; geeft beeld plus de echte homografie
const V = .74, F = SW * V / (2 * Math.tan(37 * Math.PI / 180));
function pose(yaw, pitch, roll) {
  const [a, b, c] = [yaw, pitch, roll].map((v) => v * Math.PI / 180); const Ry = [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)], Rx = [1, 0, 0, 0, Math.cos(b), -Math.sin(b), 0, Math.sin(b), Math.cos(b)], Rz = [Math.cos(c), -Math.sin(c), 0, Math.sin(c), Math.cos(c), 0, 0, 0, 1];
  const f = F * W / (SW * V); return mul([F, 0, SW / 2, 0, F, SH / 2, 0, 0, 1], mul(mul(Ry, mul(Rx, Rz)), [1 / f, 0, -W / 2 / f, 0, 1 / f, -H / 2 / f, 0, 0, 1])); // beeld → scène
}
const inv = (m) => { const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = c * h - b * i, C = b * f - c * e, D = a * A + d * B + g * C; return [A, B, C, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / D); };
let s = 5; const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647, noise = () => (rnd() + rnd() + rnd() - 1.5) * 2;
function shoot(P, { gain = 1, off = 0, sigma = 2.5 } = {}) {
  const o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (const [u, t] of [[-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25]]) { const q = app(P, x + u, y + t), ix = Math.min(SW - 1, Math.max(0, Math.round(q[0]))), iy = Math.min(SH - 1, Math.max(0, Math.round(q[1]))); v += big[iy * SW + ix] / 4; } o[y * W + x] = Math.min(255, Math.max(0, v * gain + off + noise() * sigma)); } return o;
}
function run(path, n, opt) {
  const P0 = pose(...path(0)), t = new Tracker(W, H), tgt = [.62, .55]; t.start(shoot(P0, opt), tgt); let worst = 0, lost = 0, ms = 0;
  for (let i = 1; i <= n; i++) { const P = pose(...path(i)), g = shoot(P, { ...opt, gain: 1 + .12 * Math.sin(i / 9), off: 5 * Math.sin(i / 5) }); const t0 = performance.now(); const r = t.update(g); ms += performance.now() - t0; if (!r.ok) lost++; const w = app(inv(P), ...app(P0, tgt[0] * W, tgt[1] * H)), m = t.map(...tgt); worst = Math.max(worst, Math.hypot(m[0] * W - w[0], m[1] * H - w[1])); }
  return { worst, lost, ms: ms / n };
}
const jit = (i, k) => .25 * Math.sin(i * 1.3 + k) + .18 * Math.sin(i * 2.9 + k * 2);

test('tracker: rustige hand blijft binnen 1 px', () => { const r = run((i) => [jit(i, 0), jit(i, 1), jit(i, 2) * .8], 60); assert.equal(r.lost, 0); assert.ok(r.worst < 1, `fout ${r.worst.toFixed(2)} px`); });
test('tracker: richten naar het doel (9° draaien + rollen) blijft binnen 2 px', () => { const r = run((i) => [Math.min(9, i * .3) + jit(i, 0), -Math.min(4, i * .13) + jit(i, 1), 2 * Math.sin(i / 14)], 70); assert.equal(r.lost, 0); assert.ok(r.worst < 2, `fout ${r.worst.toFixed(2)} px`); });
test('tracker: snelle zwaai (2°/beeld) heen en terug houdt het doel vast', () => { const r = run((i) => [9 * Math.sin(i / 4.5), 3 * Math.sin(i / 6), 0], 60); assert.ok(r.lost <= 1, `kwijt ${r.lost}`); assert.ok(r.worst < 4, `fout ${r.worst.toFixed(2)} px`); });
test('tracker: snel genoeg voor realtime', () => { const r = run((i) => [jit(i, 0), 0, 0], 20); assert.ok(r.ms < 25, `${r.ms.toFixed(1)} ms per beeld`); });
test('tracker: ander beeld meldt verlies in plaats van onzin', () => { const t = new Tracker(W, H); t.start(shoot(pose(0, 0, 0))); let r; for (let i = 0; i < 5; i++) r = t.update(Float32Array.from({ length: W * H }, () => 128 + noise() * 3)); assert.equal(r.ok, false); assert.ok(r.lost >= 4); });
test('tracker: vindt het doel terug na even wegkijken', () => {
  const t = new Tracker(W, H), P0 = pose(0, 0, 0), tgt = [.6, .5]; t.start(shoot(P0), tgt); for (let i = 0; i < 8; i++) t.update(Float32Array.from({ length: W * H }, () => 90 + noise() * 3));
  const P = pose(2.5, -1, 0); let r; for (let i = 0; i < 4; i++) r = t.update(shoot(P)); assert.equal(r.ok, true); const w = app(inv(P), ...app(P0, tgt[0] * W, tgt[1] * H)), m = t.map(...tgt); assert.ok(Math.hypot(m[0] * W - w[0], m[1] * H - w[1]) < 2);
});
test('tracker: egaal beeld crasht niet', () => { const t = new Tracker(W, H), g = new Float32Array(W * H).fill(90); assert.equal(t.start(g), 0); assert.equal(t.update(g).ok, false); });
test('findPatch vindt een uitsnede terug', () => { const g = shoot(pose(0, 0, 0)), pw = 40, ph = 50, p = new Float32Array(pw * ph); for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) p[y * pw + x] = g[(y + 77) * W + x + 61] * .9 + 7; const r = findPatch(g, W, H, p, pw, ph); assert.deepEqual([r.x, r.y], [61, 77]); assert.ok(r.score > .99); });

test('compose kadert een duidelijk onderwerp', () => {
  const w = 96, h = 128, d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, on = Math.hypot(x - 64, y - 48) < 11; d.set(on ? [230, 60, 30, 255] : [96, 120, 140, 255], i); }
  const c = compose(d, w, h); assert.ok(Math.abs(c.x - .667) < c.w / 2 - .08 && Math.abs(c.y - .375) < c.w / 2 - .06, JSON.stringify(c)); assert.ok(c.w < .6); assert.ok(c.x - c.w / 2 >= -.01 && c.x + c.w / 2 <= 1.01);
});
test('compose geeft altijd een geldige uitsnede', () => { for (const f of [0, 128, 255]) { const c = compose(new Uint8ClampedArray(96 * 128 * 4).fill(f), 96, 128); assert.ok(c.w > 0 && c.x >= c.w / 2 - .02 && c.y <= 1 - c.w / 2 + .02); } });
test('lichttip herkent gouden uur, donker en fel', () => { assert.match(lightTip(load(96, 128, 'rgba')), /golden hour/); assert.match(lightTip(new Uint8ClampedArray(4000).fill(12)), /low light/); assert.match(lightTip(new Uint8ClampedArray(4000).fill(252)), /highlights/); });

test('parseShot: normaal antwoord', () => assert.deepEqual(parseShot({ x: 60, y: 40, w: 40, label: 'Glass Office Facade', tip: 'beautiful light, hold the golden hour.' }), { x: .6, y: .4, w: .4, label: 'glass office facade', tip: 'beautiful light, hold the golden hour' }));
test('parseShot: klemt binnen beeld en accepteert tekstgetallen en 0..1', () => { assert.deepEqual(parseShot({ x: '98', y: 2, w: 50 }), { x: .75, y: .25, w: .5, label: '', tip: '' }); assert.equal(parseShot({ x: .6, y: .4, w: .4 }).x, .6); assert.equal(parseShot({ x: 50, y: 50, w: 4 }).w, .3); });
test('parseShot: weigert onzin en haalt markup weg', () => { for (const v of [null, 'x', {}, { x: 1, y: NaN, w: 3 }, { x: -5, y: 5, w: 40 }, []]) assert.equal(parseShot(v), null); assert.ok(!/[<>]/.test(parseShot({ x: 50, y: 50, w: 50, label: '<img onerror=1>' }).label)); });
