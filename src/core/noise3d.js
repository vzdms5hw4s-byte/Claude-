// Periodieke 3D-ruistextuur (RG = twee onafhankelijke fbm's van periodieke gradiëntruis, 3 octaven),
// genormaliseerd op standaardafwijking 0,35. Eén texture-fetch geeft drie octaven; herhalend in alle richtingen.
import * as THREE from 'three';

export function makeNoiseTexture(rng, N = 128) {
  const out = new Float32Array(N * N * N * 2);
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  for (let ch = 0; ch < 2; ch++) {
    let amp = 1;
    for (const P of [4, 8, 16]) {
      const g = new Float32Array(P * P * P * 3);
      for (let i = 0; i < P * P * P; i++) { const v = rng.onSphere(); g[i * 3] = v[0]; g[i * 3 + 1] = v[1]; g[i * 3 + 2] = v[2]; }
      const c = N / P;
      const fw = new Float32Array(c), fx = new Float32Array(c);
      for (let k = 0; k < c; k++) { fx[k] = (k + 0.5) / c; fw[k] = fade(fx[k]); }
      for (let z = 0; z < N; z++) {
        const kz = Math.floor(z / c), oz = z % c, z0 = kz % P, z1 = (kz + 1) % P, tz = fx[oz], wz = fw[oz];
        for (let y = 0; y < N; y++) {
          const ky = Math.floor(y / c), oy = y % c, y0 = ky % P, y1 = (ky + 1) % P, ty = fx[oy], wy = fw[oy];
          for (let x = 0; x < N; x++) {
            const kx = Math.floor(x / c), ox = x % c, x0 = kx % P, x1 = (kx + 1) % P, tx = fx[ox], wx = fw[ox];
            const dot = (ix, iy, iz, dx, dy, dz) => { const j = ((iz * P + iy) * P + ix) * 3; return g[j] * dx + g[j + 1] * dy + g[j + 2] * dz; };
            const n000 = dot(x0, y0, z0, tx, ty, tz), n100 = dot(x1, y0, z0, tx - 1, ty, tz);
            const n010 = dot(x0, y1, z0, tx, ty - 1, tz), n110 = dot(x1, y1, z0, tx - 1, ty - 1, tz);
            const n001 = dot(x0, y0, z1, tx, ty, tz - 1), n101 = dot(x1, y0, z1, tx - 1, ty, tz - 1);
            const n011 = dot(x0, y1, z1, tx, ty - 1, tz - 1), n111 = dot(x1, y1, z1, tx - 1, ty - 1, tz - 1);
            const a = n000 + (n100 - n000) * wx, b = n010 + (n110 - n010) * wx;
            const cc = n001 + (n101 - n001) * wx, d = n011 + (n111 - n011) * wx;
            const e = a + (b - a) * wy, f = cc + (d - cc) * wy;
            out[((z * N + y) * N + x) * 2 + ch] += amp * (e + (f - e) * wz);
          }
        }
      }
      amp *= 0.5;
    }
  }
  // normaliseer elk kanaal op standaardafwijking 0,35
  for (let ch = 0; ch < 2; ch++) {
    let s = 0, s2 = 0;
    const M = N * N * N;
    for (let i = 0; i < M; i++) { const v = out[i * 2 + ch]; s += v; s2 += v * v; }
    const mean = s / M, sd = Math.sqrt(s2 / M - mean * mean);
    for (let i = 0; i < M; i++) out[i * 2 + ch] = ((out[i * 2 + ch] - mean) / sd) * 0.35;
  }
  const half = new Uint16Array(out.length);
  for (let i = 0; i < out.length; i++) half[i] = THREE.DataUtils.toHalfFloat(out[i]);
  const tex = new THREE.Data3DTexture(half, N, N, N);
  tex.format = THREE.RGFormat;
  tex.type = THREE.HalfFloatType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return { tex, data: out };
}

// JS-kopie van texture(uNoise, p).rg (trilineair, herhalend) voor CPU-verdelingen die het GPU-ruisveld volgen.
export function sampleNoise(data, N, x, y, z, out = [0, 0]) {
  const u = x * N - 0.5, v = y * N - 0.5, w = z * N - 0.5;
  const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w);
  const fx = u - i, fy = v - j, fz = w - k;
  out[0] = 0; out[1] = 0;
  for (let c = 0; c < 8; c++) {
    const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
    const wt = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
    const ii = (((i + dx) % N) + N) % N, jj = (((j + dy) % N) + N) % N, kk = (((k + dz) % N) + N) % N;
    const idx = ((kk * N + jj) * N + ii) * 2;
    out[0] += wt * data[idx]; out[1] += wt * data[idx + 1];
  }
  return out;
}
