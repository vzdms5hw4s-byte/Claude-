// Ondertitel-laag: tekent subtiele Nederlandse teksten in een 2D-canvas (deterministisch op t).
import * as THREE from 'three';
import { smoothstep, ease, clamp } from './math.js';

const KICKER_FONT = (px) => `500 ${px}px Inter`;
const TITLE_FONT = (px) => `italic 400 ${px}px "Cormorant Garamond"`;
const END_FONT = (px) => `200 ${px}px Inter`;
const END_SUB_FONT = (px) => `italic 300 ${px}px "Cormorant Garamond"`;
const CREDIT_FONT = (px) => `300 ${px}px Inter`;

// Splitst "10^{−32} SECONDE" in segmenten {text, sup}
function segments(str) {
  const out = [];
  const re = /\^\{([^}]*)\}/g;
  let last = 0, m;
  while ((m = re.exec(str))) {
    if (m.index > last) out.push({ text: str.slice(last, m.index), sup: false });
    out.push({ text: m[1], sup: true });
    last = re.lastIndex;
  }
  if (last < str.length) out.push({ text: str.slice(last), sup: false });
  return out;
}

export async function loadFonts() {
  const faces = [
    ['Inter', 'assets/fonts/inter-latin-200-normal.woff2', { weight: '200' }],
    ['Inter', 'assets/fonts/inter-latin-300-normal.woff2', { weight: '300' }],
    ['Inter', 'assets/fonts/inter-latin-400-normal.woff2', { weight: '400' }],
    ['Inter', 'assets/fonts/inter-latin-500-normal.woff2', { weight: '500' }],
    ['Cormorant Garamond', 'assets/fonts/cormorant-garamond-latin-300-italic.woff2', { weight: '300', style: 'italic' }],
    ['Cormorant Garamond', 'assets/fonts/cormorant-garamond-latin-400-italic.woff2', { weight: '400', style: 'italic' }],
    ['Cormorant Garamond', 'assets/fonts/cormorant-garamond-latin-300-normal.woff2', { weight: '300' }],
    ['Cormorant Garamond', 'assets/fonts/cormorant-garamond-latin-500-normal.woff2', { weight: '500' }],
  ];
  await Promise.all(faces.map(async ([family, url, desc]) => {
    const f = new FontFace(family, `url(${url})`, desc);
    await f.load();
    document.fonts.add(f);
  }));
  await document.fonts.ready;
}

export class CaptionLayer {
  constructor(captions) {
    this.captions = captions;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.premultiplyAlpha = true;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.wasEmpty = false;
    this.enabled = true;
  }
  setSize(w, h, active) {
    this.canvas.width = w;
    this.canvas.height = h;
    this.w = w; this.h = h; this.active = active;
    this.s = active.h / 803; // ontwerp-eenheid: 2,39:1 op 1080p
    this.wasEmpty = false;
    this.texture.dispose();
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.premultiplyAlpha = true;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
  }
  update(t) {
    const ctx = this.ctx;
    const vis = this.enabled ? this.captions.filter((c) => t > c.start && t < c.end) : [];
    if (vis.length === 0) {
      if (!this.wasEmpty) { ctx.clearRect(0, 0, this.w, this.h); this.texture.needsUpdate = true; this.wasEmpty = true; }
      return;
    }
    this.wasEmpty = false;
    ctx.clearRect(0, 0, this.w, this.h);
    for (const c of vis) {
      if (c.style === 'end') this.drawEnd(c, t);
      else this.drawLower(c, t);
    }
    this.texture.needsUpdate = true;
  }
  drawSegments(str, x, y, px, font, spacingEm, align = 'left') {
    const ctx = this.ctx;
    const segs = segments(str);
    ctx.letterSpacing = `${(spacingEm * px).toFixed(2)}px`;
    let total = 0;
    const widths = segs.map((sg) => {
      ctx.font = font(sg.sup ? px * 0.66 : px);
      const w = ctx.measureText(sg.text).width;
      total += w;
      return w;
    });
    let cx = align === 'center' ? x - total / 2 + (spacingEm * px) / 2 : x;
    segs.forEach((sg, i) => {
      ctx.font = font(sg.sup ? px * 0.66 : px);
      ctx.fillText(sg.text, cx, sg.sup ? y - px * 0.42 : y);
      cx += widths[i];
    });
    return total;
  }
  drawLower(c, t) {
    const ctx = this.ctx, s = this.s, A = this.active;
    const fin = 1.0, fout = 1.1;
    const a1 = smoothstep(c.start, c.start + fin, t) * (1 - smoothstep(c.end - fout, c.end, t));
    const a2 = smoothstep(c.start + 0.35, c.start + 0.35 + fin, t) * (1 - smoothstep(c.end - fout + 0.1, c.end, t));
    if (a1 <= 0 && a2 <= 0) return;
    const x0 = A.x + A.w * 0.062;
    const yBase = A.y + A.h * 0.865;
    const kpx = Math.round(16.5 * s * 10) / 10;
    const tpx = Math.round(41 * s * 10) / 10;
    const rise1 = (1 - ease.outCubic(clamp((t - c.start) / 1.6))) * 7 * s;
    const rise2 = (1 - ease.outCubic(clamp((t - c.start - 0.35) / 1.8))) * 9 * s;
    ctx.save();
    // subtiel donker verloop achter de tekst voor leesbaarheid
    const ga = Math.max(a1, a2) * 0.16;
    const gx = x0 + 260 * s, gy = yBase - tpx * 0.55;
    const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, 560 * s);
    grad.addColorStop(0, `rgba(0,0,0,${ga})`);
    grad.addColorStop(0.45, `rgba(0,0,0,${ga * 0.6})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.setTransform(1, 0, 0, 0.3, 0, gy * (1 - 0.3));
    ctx.fillRect(gx - 580 * s, gy - 580 * s, 1160 * s, 1160 * s);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 14 * s;
    // kicker met haarlijn
    ctx.globalAlpha = a1;
    ctx.fillStyle = 'rgba(240, 235, 225, 0.94)';
    const ky = yBase - tpx * 1.12 + rise1;
    const lineW = 34 * s * (0.4 + 0.6 * ease.outCubic(clamp((t - c.start) / 1.4)));
    ctx.fillRect(x0, ky - kpx * 0.36, lineW, Math.max(1, 1.1 * s));
    const spacing = 0.3 + 0.08 * (1 - ease.outCubic(clamp((t - c.start) / 2.2)));
    this.drawSegments(c.kicker, x0 + 48 * s, ky, kpx, KICKER_FONT, spacing);
    // titel
    ctx.globalAlpha = a2;
    ctx.fillStyle = 'rgba(248, 244, 236, 0.96)';
    ctx.letterSpacing = `${(0.01 * tpx).toFixed(2)}px`;
    ctx.font = TITLE_FONT(tpx);
    ctx.fillText(c.title, x0 + 48 * s, yBase + rise2);
    ctx.restore();
  }
  drawEnd(c, t) {
    const ctx = this.ctx, s = this.s, A = this.active;
    const a1 = smoothstep(c.start, c.start + 1.6, t) * (1 - smoothstep(c.end - 0.6, c.end, t));
    const a2 = smoothstep(c.start + 0.9, c.start + 2.4, t) * (1 - smoothstep(c.end - 0.6, c.end, t));
    const a3 = smoothstep(c.start + 1.8, c.start + 3.0, t) * (1 - smoothstep(c.end - 0.6, c.end, t));
    const cx = A.x + A.w / 2, cy = A.y + A.h * 0.47;
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 20 * s;
    const px = 46 * s;
    const sp = 0.42 + 0.12 * (1 - ease.outCubic(clamp((t - c.start) / 4.5)));
    ctx.globalAlpha = a1;
    ctx.fillStyle = 'rgba(246, 242, 234, 0.97)';
    this.drawSegments(c.kicker, cx, cy, px, END_FONT, sp, 'center');
    ctx.globalAlpha = a2;
    ctx.fillStyle = 'rgba(230, 222, 208, 0.9)';
    ctx.letterSpacing = '0px';
    ctx.font = END_SUB_FONT(30 * s);
    ctx.textAlign = 'center';
    ctx.fillText(c.title, cx, cy + 58 * s);
    // dunne lijn
    ctx.globalAlpha = a2 * 0.7;
    const lw = 120 * s * ease.outCubic(clamp((t - c.start - 0.9) / 2.0));
    ctx.fillRect(cx - lw / 2, cy + 22 * s, lw, Math.max(1, s));
    if (c.credits) {
      ctx.globalAlpha = a3 * 0.75;
      ctx.fillStyle = 'rgba(214, 208, 196, 0.85)';
      ctx.font = CREDIT_FONT(11 * s);
      ctx.letterSpacing = `${(0.12 * 11 * s).toFixed(2)}px`;
      ctx.fillText(c.credits, cx, A.y + A.h * 0.93);
    }
    ctx.restore();
  }
}
