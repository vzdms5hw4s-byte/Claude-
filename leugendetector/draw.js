// Alles wat op de canvassen komt: het gezicht over de camera, het net in de cirkel en de geluidsband.
import { voiceFloor } from './signals.js';

export const COLORS = { '': '#62c9f0', lie: '#ff5a5f', truth: '#45d49a', unsure: '#f0b750' };
const INK = '#f1f7fc', still = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Een deel van de 478 gezichtspunten: genoeg om het gezicht te herkennen, rustig genoeg om te lezen.
const POINTS = [
  10, 297, 284, 389, 454, 361, 397, 379, 400, 152, 176, 150, 172, 132, 234, 162, 54, 67,
  33, 160, 158, 133, 153, 144, 263, 387, 385, 362, 380, 373, 468, 473,
  70, 63, 105, 66, 107, 300, 293, 334, 296, 336, 151, 9,
  168, 6, 197, 195, 4, 1, 98, 327, 2, 129, 358, 50, 280, 205, 425, 117, 346,
  61, 39, 0, 269, 291, 405, 17, 181, 13, 14, 78, 308,
];
let edges = null, box = null, seen = 0;

function fit(canvas) {
  const r = Math.min(devicePixelRatio || 1, 2), w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) { canvas.width = Math.round(w * r); canvas.height = Math.round(h * r); }
  const c = canvas.getContext('2d');
  c.setTransform(r, 0, 0, r, 0, 0);
  c.clearRect(0, 0, w, h);
  return [c, w, h];
}

function tag(c, text, x, y, w, fill) {
  c.font = '700 15px "Helvetica Neue", Helvetica, Arial, sans-serif';
  const tw = c.measureText(text).width + 18;
  x = Math.max(8, Math.min(w - tw - 8, x));
  c.fillStyle = fill;
  c.beginPath();
  if (c.roundRect) c.roundRect(x, y, tw, 28, 5); else c.rect(x, y, tw, 28);
  c.fill();
  c.fillStyle = '#03101f';
  c.textBaseline = 'middle';
  c.fillText(text, x + 9, y + 15);
}

export function drawFace(canvas, video, face, { t, tone, mirrored, label }) {
  const [c, w, h] = fit(canvas);
  if (!face) { if (t - seen > 300) box = null; return; }
  seen = t;
  const vw = video.videoWidth, vh = video.videoHeight, k = Math.max(w / vw, h / vh);
  const ox = (w - vw * k) / 2, oy = (h - vh * k) / 2;
  const pts = POINTS.map((i) => { const x = face[i].x * vw * k + ox; return [mirrored ? w - x : x, face[i].y * vh * k + oy]; });
  c.fillStyle = COLORS[tone];
  for (const [x, y] of pts) { c.beginPath(); c.arc(x, y, 1.6, 0, 7); c.fill(); }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = (Math.max(...ys) - Math.min(...ys)) * 0.14;
  const now = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  box = box ? box.map((v, i) => v + (now[i] - v) * 0.35) : now;
  const [l, u, r, d] = box, s = Math.min(26, (r - l) / 5);
  c.strokeStyle = COLORS[tone];
  c.lineWidth = 3;
  c.beginPath();
  for (const [x, y, dx, dy] of [[l, u, s, s], [r, u, -s, s], [l, d, s, -s], [r, d, -s, -s]]) { c.moveTo(x + dx, y); c.lineTo(x, y); c.lineTo(x, y + dy); }
  c.stroke();
  if (label) tag(c, label.text, l, Math.max(52, u - 34), w, COLORS[label.tone]);
}

export function drawMesh(canvas, video, face, { t, tone, mirrored, progress, yaw }) {
  const [c, w, h] = fit(canvas), r = Math.min(w, h) / 2 - 3, spin = still ? 0 : t / 2600;
  c.translate(w / 2, h / 2);
  c.strokeStyle = COLORS[tone];
  c.lineWidth = 1;
  c.globalAlpha = 0.45;
  for (let i = 0; i < 3; i++) { c.beginPath(); c.arc(0, 0, r - 5, spin + i * 2.1, spin + i * 2.1 + 1.3); c.stroke(); }
  c.globalAlpha = 1;
  if (progress > 0) { c.lineWidth = 3; c.beginPath(); c.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.min(1, progress)); c.stroke(); }
  if (!face) return;
  const ratio = video.videoWidth / video.videoHeight;
  if (!edges && Math.abs(yaw) < 25) edges = triangulate(POINTS.map((i) => [face[i].x * ratio, face[i].y]));
  if (!edges) return;
  const raw = POINTS.map((i) => [face[i].x * ratio * (mirrored ? -1 : 1), face[i].y]);
  const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const k = (r - 9) / Math.max(...raw.map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
  const pts = raw.map((p) => [(p[0] - cx) * k, (p[1] - cy) * k]);
  c.globalAlpha = 0.5;
  c.lineWidth = 0.8;
  c.beginPath();
  for (const [a, b] of edges) { c.moveTo(...pts[a]); c.lineTo(...pts[b]); }
  c.stroke();
  c.globalAlpha = 1;
  c.fillStyle = INK;
  for (const [x, y] of pts) { c.beginPath(); c.arc(x, y, r > 80 ? 2 : 1.2, 0, 7); c.fill(); }
}

// from en to in ms. answer krijgt een vlak, micro-expressies een streepje.
export function drawWave(canvas, env, { from, to, answer, micro, tone }) {
  const [c, w, h] = fit(canvas), x = (t) => ((t - from) / (to - from)) * w, mid = h / 2, bars = Math.floor(w / 3);
  if (!w) return;
  if (answer) {
    c.fillStyle = COLORS[tone];
    c.globalAlpha = 0.22;
    c.fillRect(x(answer.from), 0, Math.max(3, x(answer.to) - x(answer.from)), h);
    c.globalAlpha = 1;
    c.fillRect(x(answer.asked) - 1, 0, 2, h);
  }
  const peak = new Float32Array(bars);
  for (const e of env) { const i = Math.floor((x(e.t) / w) * bars); if (i >= 0 && i < bars) peak[i] = Math.max(peak[i], e.rms); }
  // Schaalt mee, zodat ook een zachte microfoon zichtbaar iets hoort.
  const top = Math.max(4 * voiceFloor(env), ...peak);
  c.fillStyle = '#4fa3c4';
  peak.forEach((v, i) => { if (!v) return; const a = Math.max(1, (v / top) ** 0.7 * (h / 2 - 4)); c.fillRect((i * w) / bars, mid - a, 2, a * 2); });
  c.fillStyle = COLORS.unsure;
  for (const m of micro ?? []) c.fillRect(x(m.t) - 1, 0, 2, h);
}

// Driehoeken tussen de punten (Delaunay). Eén keer berekend, daarna beweegt het net mee.
function triangulate(p) {
  const found = new Set();
  for (let a = 0; a < p.length; a++) for (let b = a + 1; b < p.length; b++) for (let d = b + 1; d < p.length; d++) {
    const [ax, ay] = p[a], [bx, by] = p[b], [cx, cy] = p[d];
    const area = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(area) < 1e-9) continue;
    const A = ax * ax + ay * ay, B = bx * bx + by * by, C = cx * cx + cy * cy;
    const x = (A * (by - cy) + B * (cy - ay) + C * (ay - by)) / area, y = (A * (cx - bx) + B * (ax - cx) + C * (bx - ax)) / area;
    const r = (ax - x) ** 2 + (ay - y) ** 2 - 1e-10;
    if (p.some((q, i) => i !== a && i !== b && i !== d && (q[0] - x) ** 2 + (q[1] - y) ** 2 < r)) continue;
    found.add(`${a},${b}`).add(`${b},${d}`).add(`${a},${d}`);
  }
  return [...found].map((s) => s.split(',').map(Number));
}
