// Volgt een stilstaande scène door bewegend camerabeeld: hoekpunten + piramidale Lucas-Kanade +
// robuuste homografie. Verankerd aan een sleutelbeeld, dus geen drift zolang dat in beeld is.
const LEVELS = 3, R = 4, MAXP = 110;

export function toGray(rgba, w, h, out = new Float32Array(w * h)) {
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = rgba[j] * 0.299 + rgba[j + 1] * 0.587 + rgba[j + 2] * 0.114;
  return out;
}

function half(s) { // blur [1 2 1]² en halveren
  const w = s.w >> 1, h = s.h >> 1, d = new Float32Array(w * h), a = s.d, W = s.w;
  for (let y = 0; y < h; y++) {
    const y1 = y * 2, y0 = Math.max(0, y1 - 1), y2 = Math.min(s.h - 1, y1 + 1);
    for (let x = 0; x < w; x++) {
      const x1 = x * 2, x0 = Math.max(0, x1 - 1), x2 = Math.min(W - 1, x1 + 1);
      d[y * w + x] = (a[y0 * W + x0] + a[y0 * W + x2] + a[y2 * W + x0] + a[y2 * W + x2] + 2 * (a[y0 * W + x1] + a[y2 * W + x1] + a[y1 * W + x0] + a[y1 * W + x2]) + 4 * a[y1 * W + x1]) / 16;
    }
  }
  return { w, h, d };
}
function pyramid(gray, w, h) {
  const p = [{ w, h, d: Float32Array.from(gray) }];
  for (let i = 1; i < LEVELS; i++) p.push(half(p[i - 1]));
  return p;
}
function bil(s, x, y) {
  const w = s.w, h = s.h; x = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x; y = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y;
  const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, i = iy * w + ix, d = s.d;
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + w] * (1 - fx) + d[i + w + 1] * fx) * fy;
}

export function corners(img, max = MAXP, bias = null) { // beste hoek per rastercel (kleinste eigenwaarde)
  const { w, h, d } = img, nx = 9, ny = Math.round(9 * h / w), m = R + 3, cells = new Map();
  for (let y = m; y < h - m; y += 1) for (let x = m; x < w - m; x += 1) {
    let a = 0, b = 0, c = 0;
    for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) {
      const i = (y + v) * w + x + u, gx = d[i + 1] - d[i - 1], gy = d[i + w] - d[i - w]; a += gx * gx; b += gx * gy; c += gy * gy;
    }
    const e = (a + c) / 2 - Math.sqrt((a - c) * (a - c) / 4 + b * b); if (e < 250) continue;
    const k = Math.floor(x / w * nx) + nx * Math.floor(y / h * ny), o = cells.get(k) || []; // twee per cel, op afstand
    const near = o.findIndex((q) => Math.hypot(q.x - x, q.y - y) < 8);
    if (near >= 0) { if (o[near].e < e) o[near] = { x, y, e }; } else if (o.length < 2) o.push({ x, y, e }); else { const lo = o[0].e < o[1].e ? 0 : 1; if (o[lo].e < e) o[lo] = { x, y, e }; }
    cells.set(k, o);
  }
  let all = [...cells.values()].flat();
  if (bias) for (const p of all) p.e *= 1 + 3 * Math.exp(-((p.x - bias[0]) ** 2 + (p.y - bias[1]) ** 2) / (2 * (w * 0.2) ** 2));
  return all.sort((p, q) => q.e - p.e).slice(0, max).map((p) => [p.x, p.y]);
}

function lk(A, B, px, py, gx, gy) { // inverse-compositional, met helderheidscorrectie; null als het niet past
  let vx = gx - px, vy = gy - py; const n = (2 * R + 1) ** 2, T = new Float32Array(n), X = new Float32Array(n), Y = new Float32Array(n);
  let err = 0;
  for (let l = LEVELS - 1; l >= 0; l--) {
    const s = 1 / (1 << l), a = A[l], b = B[l], cx = px * s, cy = py * s; let a11 = 0, a12 = 0, a22 = 0, mt = 0, mx = 0, my = 0;
    for (let v = -R, k = 0; v <= R; v++) for (let u = -R; u <= R; u++, k++) {
      const x = cx + u, y = cy + v; T[k] = bil(a, x, y); X[k] = (bil(a, x + 1, y) - bil(a, x - 1, y)) / 2; Y[k] = (bil(a, x, y + 1) - bil(a, x, y - 1)) / 2; mt += T[k]; mx += X[k]; my += Y[k];
    }
    mt /= n; mx /= n; my /= n;
    for (let k = 0; k < n; k++) { X[k] -= mx; Y[k] -= my; a11 += X[k] * X[k]; a12 += X[k] * Y[k]; a22 += Y[k] * Y[k]; }
    const det = a11 * a22 - a12 * a12; if (det < 1e-3 * n) { if (l) continue; return null; }
    let dx = vx * s, dy = vy * s;
    for (let it = 0; it < 12; it++) {
      let mb = 0; const I = lk.buf; for (let v = -R, k = 0; v <= R; v++) for (let u = -R; u <= R; u++, k++) { I[k] = bil(b, cx + u + dx, cy + v + dy); mb += I[k]; } mb /= n;
      let b1 = 0, b2 = 0; err = 0; for (let k = 0; k < n; k++) { const e = I[k] - mb - (T[k] - mt); err += Math.abs(e); b1 += e * X[k]; b2 += e * Y[k]; }
      const ux = (a22 * b1 - a12 * b2) / det, uy = (a11 * b2 - a12 * b1) / det; dx -= ux; dy -= uy; if (ux * ux + uy * uy < 4e-4) break;
    }
    vx = dx / s; vy = dy / s;
  }
  const x = px + vx, y = py + vy; if (!(x > 1 && y > 1 && x < B[0].w - 2 && y < B[0].h - 2) || err / n > 17) return null;
  return [x, y];
}
lk.buf = new Float32Array((2 * R + 1) ** 2);

export const I3 = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const mul = (a, b) => { const o = Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6]; return o; };
export const app = (H, x, y) => { const z = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / z, (H[3] * x + H[4] * y + H[5]) / z]; };

function solve(M, b, n) {
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    if (Math.abs(M[p][i]) < 1e-12) return null; [M[i], M[p]] = [M[p], M[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) { const f = M[r][i] / M[i][i]; for (let c = i; c < n; c++) M[r][c] -= f * M[i][c]; b[r] -= f * b[i]; }
  }
  const x = Array(n); for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= M[i][c] * x[c]; x[i] = s / M[i][i]; } return x;
}

function fit(src, dst, w, h, thr) { // RANSAC-similariteit → herwogen homografie
  const n = src.length; if (n < 8) return null; let best = null, bc = 0, sd = 1234567; const rnd = () => (sd = (sd * 48271) % 2147483647) / 2147483647;
  for (let k = 0; k < 140; k++) {
    const i = rnd() * n | 0, j = rnd() * n | 0; const ax = src[j][0] - src[i][0], ay = src[j][1] - src[i][1], q = ax * ax + ay * ay; if (q < 400) continue;
    const bx = dst[j][0] - dst[i][0], by = dst[j][1] - dst[i][1], a = (ax * bx + ay * by) / q, b = (ax * by - ay * bx) / q; if (Math.abs(a - 1) > .6 || Math.abs(b) > .6) continue;
    const tx = dst[i][0] - a * src[i][0] + b * src[i][1], ty = dst[i][1] - b * src[i][0] - a * src[i][1]; let c = 0;
    for (let m = 0; m < n; m++) { const ex = a * src[m][0] - b * src[m][1] + tx - dst[m][0], ey = b * src[m][0] + a * src[m][1] + ty - dst[m][1]; if (ex * ex + ey * ey < thr * thr) c++; }
    if (c > bc) { bc = c; best = [a, -b, tx, b, a, ty, 0, 0, 1]; }
  }
  if (!best || bc < 7) return null;
  // genormaliseerde coördinaten; projectieve termen licht geregulariseerd
  const S = w / 2, cx = w / 2, cy = h / 2, N = [1 / S, 0, -cx / S, 0, 1 / S, -cy / S, 0, 0, 1], Ni = [S, 0, cx, 0, S, cy, 0, 0, 1]; let H = best, inl = 0;
  for (let it = 0; it < 6; it++) {
    const M = Array.from({ length: 8 }, () => Array(8).fill(0)), v = Array(8).fill(0); inl = 0; const lim = it < 2 ? thr : Math.max(1.6, thr * .5);
    for (let m = 0; m < n; m++) {
      const p = app(H, src[m][0], src[m][1]), e2 = (p[0] - dst[m][0]) ** 2 + (p[1] - dst[m][1]) ** 2; if (!(e2 < lim * lim)) continue; inl++; const W = (1 - e2 / (lim * lim)) ** 2;
      const x = (src[m][0] - cx) / S, y = (src[m][1] - cy) / S, X = (dst[m][0] - cx) / S, Y = (dst[m][1] - cy) / S;
      for (const [r, t] of [[[x, y, 1, 0, 0, 0, -x * X, -y * X], X], [[0, 0, 0, x, y, 1, -x * Y, -y * Y], Y]]) for (let a = 0; a < 8; a++) { if (!r[a]) continue; v[a] += W * r[a] * t; for (let b = 0; b < 8; b++) M[a][b] += W * r[a] * r[b]; }
    }
    if (inl < 8) return it ? { H, inl } : null; M[6][6] += .02 * inl * .1; M[7][7] += .02 * inl * .1; const x = solve(M, v, 8); if (!x) break; H = mul(Ni, mul([...x, 1], N)); const z = H[8]; H = H.map((q) => q / z);
  }
  return { H, inl };
}

function coarse(A, B) { // grove verschuiving op het kleinste niveau, voor snelle bewegingen
  const a = A[LEVELS - 1], b = B[LEVELS - 1], S = Math.round(a.w * .24); let best = 1e9, bx = 0, by = 0;
  const cost = (dx, dy) => { let s = 0, n = 0; for (let y = Math.max(0, -dy); y < a.h - Math.max(0, dy); y += 2) for (let x = Math.max(0, -dx); x < a.w - Math.max(0, dx); x += 2) { s += Math.abs(a.d[y * a.w + x] - b.d[(y + dy) * a.w + x + dx]); n++; } return s / n; };
  const zero = cost(0, 0); for (let dy = -S; dy <= S; dy++) for (let dx = -S; dx <= S; dx++) { const c = cost(dx, dy) + .05 * Math.hypot(dx, dy); if (c < best) { best = c; bx = dx; by = dy; } }
  return best < zero * .93 ? [bx * 4, by * 4] : [0, 0];
}

export class Tracker {
  constructor(w, h) { this.w = w; this.h = h; this.ready = false; }
  start(gray, focus = null) { // focus: [x, y] genormaliseerd
    this.focus = focus && [focus[0] * this.w, focus[1] * this.h]; this.prev = null; this.base = I3(); this.lost = 0; this.moved = 0; this._key(pyramid(gray, this.w, this.h)); this.H = I3(); this.prev = this.key; this.ready = true; return this.kp.length;
  }
  _key(p, focus = this.focus) { this.key = p; this.kp = corners(p[0], MAXP, focus); this.kH = I3(); }
  /** Verwerk een nieuw beeld. Geeft {ok, quality}; daarna geeft map() posities van het startbeeld in dit beeld. */
  update(gray) {
    const cur = pyramid(gray, this.w, this.h), A = this.prev, m = 3; let dH = null;
    const pp = corners(A[0], 90); const c = coarse(A, cur);
    const run = (P, pts, pred, thr) => { const s = [], d = []; for (const p of pts) { const g = pred(p); if (g[0] < m || g[1] < m || g[0] > this.w - m || g[1] > this.h - m) continue; const q = lk(P, cur, p[0], p[1], g[0], g[1]); if (q) { s.push(p); d.push(q); } } const f = fit(s, d, this.w, this.h, thr); return f && { ...f, n: s.length }; };
    dH = run(A, pp, (p) => [p[0] + c[0], p[1] + c[1]], 3); if (!dH && (c[0] || c[1])) dH = run(A, pp, (p) => p, 3);
    const good = dH && dH.inl >= Math.max(8, dH.n * .4);
    let guess = good ? mul(dH.H, this.kH) : this.kH; // sleutelbeeld → nu
    if (!good && this.lost > 1) { const r = coarse(this.key, cur); guess = [1, 0, r[0], 0, 1, r[1], 0, 0, 1]; } // kwijt: zoek het sleutelbeeld terug
    const k = run(this.key, this.kp, (p) => app(guess, p[0], p[1]), good ? 3 : 4); const anchored = k && k.inl >= Math.max(10, k.n * .5) && (good || k.inl >= 16);
    let q = 0;
    if (anchored) { this.kH = k.H; q = Math.min(1, k.inl / 35); } else if (good) { this.kH = guess; q = Math.min(.7, dH.inl / 50); }
    if (anchored || good) { this.lost = 0; this.H = mul(this.kH, this.base); const z = this.H[8]; this.H = this.H.map((v) => v / z);
      const vis = this.kp.filter((p) => { const a = app(this.kH, p[0], p[1]); return a[0] > 6 && a[1] > 6 && a[0] < this.w - 6 && a[1] < this.h - 6; }).length;
      if (vis < Math.max(26, this.kp.length * .42) || (!anchored && ++this.moved > 5)) { this.base = this.H; this.moved = 0; this._key(cur, null); } // nieuw sleutelbeeld als het oude uit beeld raakt
      else if (anchored) this.moved = 0;
    } else this.lost++;
    this.prev = cur; this.quality = q; return { ok: this.lost === 0, quality: q, lost: this.lost };
  }
  /** Positie (0..1) in het startbeeld → positie (0..1) in het huidige beeld. */
  map(x, y) { const p = app(this.H, x * this.w, y * this.h); return [p[0] / this.w, p[1] / this.h]; }
  /** Plaatselijke schaal rond een punt. */
  scaleAt(x, y, e = .08) { const a = this.map(x - e, y), b = this.map(x + e, y), c = this.map(x, y - e), d = this.map(x, y + e), r = this.h / this.w; return (Math.hypot(b[0] - a[0], (b[1] - a[1]) * r) + Math.hypot((d[0] - c[0]) / r, d[1] - c[1])) / (4 * e); }
}

/** Zoek een patroon (grijs, zw×zh) in een groter beeld via genormaliseerde kruiscorrelatie. */
export function findPatch(img, w, h, pat, pw, ph) {
  let best = -1, bx = 0, by = 0, mp = 0, sp = 0; const n = pw * ph; for (let i = 0; i < n; i++) mp += pat[i]; mp /= n; for (let i = 0; i < n; i++) sp += (pat[i] - mp) ** 2;
  if (sp < n * 4) return { score: 0, x: 0, y: 0 };
  for (let y = 0; y <= h - ph; y++) for (let x = 0; x <= w - pw; x++) {
    let m = 0, s = 0, c = 0; for (let v = 0; v < ph; v++) for (let u = 0; u < pw; u++) { const a = img[(y + v) * w + x + u]; m += a; s += a * a; c += a * (pat[v * pw + u] - mp); }
    s -= m * m / n; const r = c / Math.sqrt(Math.max(1e-6, s * sp)); if (r > best) { best = r; bx = x; by = y; }
  }
  return { score: best, x: bx, y: by };
}
