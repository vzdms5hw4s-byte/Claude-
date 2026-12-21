// Compositie-engine op het toestel zelf: vindt zonder AI een sterke uitsnede en leest het licht.
const lin = (v) => Math.pow(v / 255, 2.2);

function blur(src, w, h, r) { // twee keer box ≈ gauss
  let a = src, b; for (let k = 0; k < 2; k++) {
    b = new Float32Array(w * h); for (let y = 0; y < h; y++) { let s = 0; for (let x = -r; x <= r; x++) s += a[y * w + Math.min(w - 1, Math.max(0, x))]; for (let x = 0; x < w; x++) { b[y * w + x] = s / (2 * r + 1); s += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)]; } }
    a = new Float32Array(w * h); for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += b[Math.min(h - 1, Math.max(0, y)) * w + x]; for (let y = 0; y < h; y++) { a[y * w + x] = s / (2 * r + 1); s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x]; } }
  } return a;
}

export function saliency(rgba, w, h) {
  const n = w * h, L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  for (let i = 0; i < n; i++) { const r = lin(rgba[i * 4]), g = lin(rgba[i * 4 + 1]), b = lin(rgba[i * 4 + 2]); const x = Math.cbrt(.41 * r + .54 * g + .05 * b), y = Math.cbrt(.21 * r + .68 * g + .11 * b), z = Math.cbrt(.09 * r + .28 * g + .63 * b); L[i] = .21 * x + .79 * y; A[i] = 1.98 * x - 2.43 * y + .45 * z; B[i] = .026 * x + .78 * y - .81 * z; }
  const S = new Float32Array(n); const mean = (c) => c.reduce((s, v) => s + v, 0) / n; const mL = mean(L), mA = mean(A), mB = mean(B);
  for (const [r1, r2, k] of [[1, 7, 1], [2, 14, 1.2]]) { const p = [L, A, B].map((c) => [blur(c, w, h, r1), blur(c, w, h, r2)]); for (let i = 0; i < n; i++) S[i] += k * Math.hypot(p[0][0][i] - p[0][1][i], 2.6 * (p[1][0][i] - p[1][1][i]), 2.6 * (p[2][0][i] - p[2][1][i])); }
  const g = [L, A, B].map((c) => blur(c, w, h, 2)); for (let i = 0; i < n; i++) S[i] += .35 * Math.hypot((g[0][i] - mL) * .6, 2.6 * (g[1][i] - mA), 2.6 * (g[2][i] - mB));
  const out = blur(S, w, h, 1); let mx = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = x / w - .5, v = y / h - .5; out[y * w + x] *= Math.exp(-(u * u + v * v) * 1.6); mx = Math.max(mx, out[y * w + x]); } for (let i = 0; i < n; i++) out[i] = Math.pow(out[i] / (mx || 1), 1.25); return out;
}

/** Beste uitsnede: {x, y} = midden, w = breedte (alles 0..1; hoogte is ook w omdat de verhouding gelijk blijft). */
export function compose(rgba, w, h, { min = .34, max = .72 } = {}) {
  const S = saliency(rgba, w, h), W = w + 1, I = new Float64Array(W * (h + 1)), IX = new Float64Array(W * (h + 1)), IY = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) { let a = 0, b = 0, c = 0; for (let x = 0; x < w; x++) { const s = S[y * w + x]; a += s; b += s * x; c += s * y; const k = (y + 1) * W + x + 1; I[k] = I[k - W] + a; IX[k] = IX[k - W] + b; IY[k] = IY[k - W] + c; } }
  const q = (J, x0, y0, x1, y1) => J[y1 * W + x1] - J[y0 * W + x1] - J[y1 * W + x0] + J[y0 * W + x0]; const tot = q(I, 0, 0, w, h) || 1; let best = null;
  for (let f = min; f <= max + 1e-6; f += .055) {
    const bw = Math.round(f * w), bh = Math.round(f * h), st = Math.max(1, Math.round(w / 48)); const mg = Math.max(1, Math.round(bw * .07));
    for (let y = 0; y + bh <= h; y += st) for (let x = 0; x + bw <= w; x += st) {
      const m = q(I, x, y, x + bw, y + bh); if (m <= 0) continue; const inside = m / tot, dens = inside / (f * f);
      const cx = (q(IX, x, y, x + bw, y + bh) / m - x) / bw, cy = (q(IY, x, y, x + bw, y + bh) / m - y) / bh;
      const third = Math.max(...[[1 / 3, 1 / 3], [2 / 3, 1 / 3], [1 / 3, 2 / 3], [2 / 3, 2 / 3], [.5, .5], [.5, 2 / 3]].map(([a, b]) => Math.exp(-((cx - a) ** 2 + (cy - b) ** 2) / .012)));
      const rim = (m - q(I, x + mg, y + mg, x + bw - mg, y + bh - mg)) / m; // niets belangrijks door de rand snijden
      const s = Math.pow(dens, .55) * Math.pow(inside, .42) * (.72 + .28 * third) * (1 - .9 * rim);
      if (!best || s > best.s) best = { s, x: (x + bw / 2) / w, y: (y + bh / 2) / h, w: f };
    }
  }
  return best ? { x: best.x, y: best.y, w: best.w } : { x: .5, y: .5, w: .5 };
}

/** Korte, eerlijke lichttip uit gemeten helderheid, contrast en kleurwarmte. */
export function lightTip(rgba) {
  const n = rgba.length / 4; let s = 0, s2 = 0, hot = 0, dark = 0, warm = 0, cool = 0, lit = 0;
  for (let i = 0; i < rgba.length; i += 4) { const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], y = (r * .3 + g * .59 + b * .11) / 255; s += y; s2 += y * y; if (y > .96) hot++; if (y < .06) dark++; if (y > .25) { lit++; if (r > g * 1.06 && g > b * 1.12) warm++; if (b > r * 1.12) cool++; } }
  const m = s / n, sd = Math.sqrt(Math.max(0, s2 / n - m * m)), wr = warm / Math.max(1, lit), cr = cool / Math.max(1, lit);
  if (m < .16) return 'low light, hold extra still'; if (hot / n > .16) return 'bright highlights, tilt away a little';
  if (wr > .16 && cr > .10 || wr > .42 && sd > .17) return 'beautiful light, hold the golden hour'; if (sd > .27) return 'strong contrast, great shadows'; if (sd < .10) return 'soft and even, keep it simple';
  if (cr > .45) return 'cool tones, nice and calm'; return 'good light, hold it right there';
}
