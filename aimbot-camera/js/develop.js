// Ontwikkelen van foto's: WebGL2-kleurpipeline (looks, adjust, effects) en 2D-kaders.
export const ADJUST = [
  ['exposure', 'Exposure', -100], ['contrast', 'Contrast', -100], ['highlights', 'Highlights', -100], ['shadows', 'Shadows', -100], ['temp', 'Warmth', -100], ['tint', 'Tint', -100],
  ['saturation', 'Saturation', -100], ['vibrance', 'Vibrance', -100], ['fade', 'Fade', 0], ['clarity', 'Clarity', -100], ['sharpen', 'Sharpen', 0],
];
export const EFFECTS = [['grain', 'Grain', 0], ['vignette', 'Vignette', 0], ['glow', 'Glow', 0], ['leak', 'Light leak', 0], ['soft', 'Soft edges', 0], ['chroma', 'Fringe', 0]];
export const FRAMES = [['none', 'None'], ['film', 'Film'], ['white', 'White'], ['instant', 'Instant'], ['cinema', 'Cinema'], ['black', 'Black']];

// tone: kleur van schaduwen en hooglichten (rond 0), bw: zwart-wit
const L = (id, name, tone, adjust, effects, frame) => ({ id, name, tone, adjust, effects, frame });
export const LOOKS = [
  L('original', 'ORIGINAL', {}, {}, {}, 'none'),
  L('noir', 'NOIR', { bw: 1 }, { contrast: 28, shadows: -14, clarity: 22 }, { grain: 34, vignette: 30 }, 'film'),
  L('velvet', 'VELVET', { lo: [.030, -.012, .040], hi: [.022, -.004, .004] }, { exposure: -4, contrast: 14, saturation: -8, fade: 12 }, { grain: 14, vignette: 22, glow: 16 }, 'none'),
  L('sienna', 'SIENNA', { lo: [.034, .004, -.018], hi: [.030, .002, -.050] }, { exposure: -16, contrast: 6, highlights: -26, temp: 24, saturation: -30, fade: 16 }, { grain: 20, vignette: 18 }, 'film'),
  L('archive', 'ARCHIVE', { lo: [-.012, .030, .012], hi: [.020, .018, -.034] }, { exposure: 14, contrast: -8, shadows: 26, temp: 6, saturation: -30, fade: 30 }, { grain: 26, leak: 72 }, 'none'),
  L('clean', 'CLEAN', { lo: [.004, .002, .008], hi: [.012, .002, -.012] }, { exposure: -20, contrast: 5, highlights: -30, shadows: 6, saturation: -15, clarity: 14, fade: 7 }, { grain: 8, vignette: 8 }, 'film'),
  L('harbor', 'HARBOR', { lo: [-.022, .002, .036], hi: [-.014, .002, .018] }, { exposure: -16, contrast: 8, highlights: -16, temp: -18, saturation: -22, fade: 9 }, { grain: 10, vignette: 14 }, 'none'),
  L('dust', 'DUST', { lo: [.014, .008, -.004], hi: [.014, .008, -.022] }, { exposure: 16, contrast: 14, shadows: 12, saturation: -10, fade: 8 }, { grain: 24, glow: 10 }, 'white'),
  L('coast', 'COAST', { lo: [-.008, .006, .016], hi: [.020, .008, -.014] }, { exposure: 7, contrast: 8, shadows: 16, vibrance: 34, temp: 6 }, { glow: 8 }, 'none'),
  L('cinema', 'CINEMA', { lo: [-.030, .008, .034], hi: [.040, .008, -.034] }, { contrast: 18, highlights: -14, saturation: -8, fade: 5 }, { vignette: 24, glow: 18, grain: 10 }, 'cinema'),
];
export const lookById = (id) => LOOKS.find((l) => l.id === id) || LOOKS[0];
export const fromLook = (id) => { const l = lookById(id); return { look: l.id, amount: 100, adjust: { ...l.adjust }, effects: { ...l.effects }, frame: l.frame }; };
export const used = (o) => Object.values(o).some((v) => v);

const VS = '#version 300 es\nin vec2 p;out vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
const HEAD = '#version 300 es\nprecision highp float;in vec2 v;out vec4 o;';
const DOWN = HEAD + 'uniform sampler2D t;uniform vec2 px;void main(){vec3 c=vec3(0);for(int y=-1;y<=2;y++)for(int x=-1;x<=2;x++)c+=texture(t,v+(vec2(x,y)-.5)*px).rgb;c/=16.;float l=max(c.r,max(c.g,c.b));o=vec4(c,smoothstep(.70,1.,l));}';
const BLUR = HEAD + 'uniform sampler2D t;uniform vec2 d;void main(){vec4 s=vec4(0);float w=0.;for(int i=-10;i<=10;i++){float g=exp(-float(i*i)/40.);s+=texture(t,v+d*float(i))*g;w+=g;}o=s/w;}';
const MAIN = HEAD + `uniform sampler2D t,b;uniform vec2 sz;uniform float seed,amount,bw,exposure,contrast,highlights,shadows,temp,tint,saturation,vibrance,fade,clarity,sharpen,grain,vignette,glow,leak,soft,chroma;uniform vec3 lo,hi;
float Y(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
vec3 tl(vec3 c){return pow(max(c,0.),vec3(2.2));} vec3 ts(vec3 c){return pow(max(c,0.),vec3(1./2.2));}
void main(){vec2 px=1./sz,r=(v-.5)*vec2(1.,sz.y/sz.x);float rad=length(r)/length(vec2(.5,.5*sz.y/sz.x));
 vec3 src=texture(t,v).rgb,c=src;vec4 B=texture(b,v);
 if(chroma>0.){vec2 e=(v-.5)*rad*chroma*.012;c=vec3(texture(t,v+e).r,c.g,texture(t,v-e).b);}
 if(sharpen>0.){vec2 q=px*max(1.,sz.x/1400.);vec3 a=(texture(t,v+vec2(q.x,0)).rgb+texture(t,v-vec2(q.x,0)).rgb+texture(t,v+vec2(0,q.y)).rgb+texture(t,v-vec2(0,q.y)).rgb)*.25;c+=clamp(c-a,-.12,.12)*sharpen*1.8;}
 if(soft>0.)c=mix(c,B.rgb,smoothstep(.45,1.05,rad)*soft);
 float l0=Y(c),lb=Y(B.rgb);
 vec3 g=tl(c)*exp2(exposure*1.6);g*=vec3(1.+temp*.26,1.-tint*.13+temp*.02,1.-temp*.30)*vec3(1.+tint*.06,1.,1.+tint*.06);g=ts(g);
 float lm=mix(l0,lb,.65);
 g+=g*shadows*.75*(1.-smoothstep(.0,.55,lm))*(1.-g*.6)+max(shadows,0.)*.03*(1.-smoothstep(0.,.3,lm));
 g*=1.+highlights*.42*smoothstep(.42,1.,lm);
 g+=(l0-lb)*clarity*.85*smoothstep(.02,.25,lm)*(1.-smoothstep(.80,1.,lm));
 if(contrast!=0.){vec3 k=clamp(g,0.,1.);vec3 s=k*k*(3.-2.*k);g=contrast>0.?mix(g,mix(s,s*s*(3.-2.*s),.25),contrast*.95):mix(g,vec3(.47)+(g-.47)*.45,-contrast);}
 float y=Y(g);float mx=max(g.r,max(g.g,g.b)),mn=min(g.r,min(g.g,g.b));float st=(mx-mn)/max(mx,1e-3);
 g=mix(vec3(y),g,max(0.,1.+saturation+vibrance*(1.-st)*.9));
 if(bw>0.)g=vec3(dot(g,vec3(.34,.52,.14)));
 y=clamp(Y(g),0.,1.);g+=lo*(1.-smoothstep(0.,.75,y))+hi*smoothstep(.25,1.,y);
 g=g*(1.-fade*.24)+vec3(.105,.10,.115)*fade;
 g=1.-(1.-clamp(g,0.,1.))*(1.-vec3(1.,.72,.48)*B.a*glow*.75);
 if(leak>0.){float w=n(vec2(v.x*2.3+seed,v.y*3.))*.5+n(vec2(v.x*1.1-seed,2.))*.5;float a=smoothstep(.62+.22*w,1.08,v.y)+.35*smoothstep(.80,1.1,v.x)*w;vec3 k=mix(vec3(1.,.30,.08),vec3(1.,.72,.34),smoothstep(.3,1.,a));g=1.-(1.-g)*(1.-k*a*leak);}
 g*=1.-vignette*.85*smoothstep(.35,1.12,rad)*rad;
 g=mix(src,g,amount);
 if(grain>0.){vec2 q=v*sz*(1500./sz.x);float a=(n(q*.9+seed*7.)+n(q*1.7+seed*3.)-1.)*.75+(h(floor(q)+seed)-.5)*.35;float m=Y(g);g+=a*grain*amount*.30*(1.-.65*m)*smoothstep(-.05,.25,m);}
 o=vec4(clamp(g,0.,1.),1.);}`;

let G = null;
function gl() {
  if (G && !G.gl.isContextLost()) return G; if (G === false) return null;
  const cv = document.createElement('canvas'), g = cv.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false }); if (!g) { G = false; return null; }
  cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); G = null; });
  const prog = (fs) => { const p = g.createProgram(); for (const [t, s] of [[g.VERTEX_SHADER, VS], [g.FRAGMENT_SHADER, fs]]) { const h = g.createShader(t); g.shaderSource(h, s); g.compileShader(h); if (!g.getShaderParameter(h, g.COMPILE_STATUS) && !g.isContextLost()) throw new Error(g.getShaderInfoLog(h)); g.attachShader(p, h); } g.bindAttribLocation(p, 0, 'p'); g.linkProgram(p); const u = {}; for (let i = 0, n = g.getProgramParameter(p, g.ACTIVE_UNIFORMS) || 0; i < n; i++) { const a = g.getActiveUniform(p, i).name; u[a] = g.getUniformLocation(p, a); } return { p, u }; };
  try {
    const b = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, b); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    G = { cv, gl: g, down: prog(DOWN), blur: prog(BLUR), main: prog(MAIN), max: Math.min(8192, g.getParameter(g.MAX_TEXTURE_SIZE)) };
  } catch (e) { console.warn('develop: geen WebGL', e); G = false; return null; }
  return G;
}
export const canDevelop = () => !!gl();

/** Bron voorbereiden: uploadt één keer, rendert daarna vaak. */
export class Develop {
  constructor(src) { this.src = src; this.w = src.width; this.h = src.height; this.id = 0; }
  _up(c) {
    if (this.G === c) return; const g = c.gl; const tex = (w, h, d) => { const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); if (d) { g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, d); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false); } else g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, w, h, 0, g.RGBA, g.UNSIGNED_BYTE, null); for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v); return t; };
    this.G = c; this.t = tex(0, 0, this.src); const bw = 256, bh = Math.max(8, Math.round(256 * this.h / this.w)); const a = tex(bw, bh), b = tex(bw, bh), f = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, f); g.viewport(0, 0, bw, bh);
    const go = (p, s, d, set) => { g.useProgram(p.p); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, d, 0); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, s); g.uniform1i(p.u.t, 0); set(p.u); g.drawArrays(g.TRIANGLES, 0, 3); };
    go(c.down, this.t, a, (u) => g.uniform2f(u.px, .25 / bw, .25 / bh)); for (let i = 0; i < 2; i++) { go(c.blur, a, b, (u) => g.uniform2f(u.d, .9 / bw, 0)); go(c.blur, b, a, (u) => g.uniform2f(u.d, 0, .9 / bh)); }
    g.bindFramebuffer(g.FRAMEBUFFER, null); g.deleteFramebuffer(f); g.deleteTexture(b); this.b = a;
  }
  /** Kleur (zonder kader) op breedte w; geeft een canvas dat bij de volgende render wordt overschreven. */
  colour(edit, w) {
    const c = gl(); if (!c) return this.src; w = Math.min(w, this.w, c.max); const h = Math.round(w * this.h / this.w), g = c.gl; this._up(c); if (c.cv.width !== w || c.cv.height !== h) { c.cv.width = w; c.cv.height = h; }
    const p = c.main, u = p.u, look = lookById(edit.look); g.useProgram(p.p); g.viewport(0, 0, w, h); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, this.t); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, this.b); g.uniform1i(u.t, 0); g.uniform1i(u.b, 1); g.uniform2f(u.sz, w, h); g.uniform1f(u.seed, 3.7); g.uniform1f(u.amount, edit.amount / 100); g.uniform1f(u.bw, look.tone.bw || 0); g.uniform3fv(u.lo, look.tone.lo || [0, 0, 0]); g.uniform3fv(u.hi, look.tone.hi || [0, 0, 0]);
    for (const [k] of ADJUST) g.uniform1f(u[k], (edit.adjust[k] || 0) / 100); for (const [k] of EFFECTS) g.uniform1f(u[k], (edit.effects[k] || 0) / 100); g.drawArrays(g.TRIANGLES, 0, 3); return c.cv;
  }
  /** Volledig resultaat, met kader, op canvas `out`. */
  render(edit, w, out = document.createElement('canvas')) { w = Math.min(w, this.w); const img = this.colour(edit, w); return frame(img, w, Math.round(w * this.h / this.w), edit.frame, out); }
  free() { if (this.G && !this.G.gl.isContextLost()) { this.G.gl.deleteTexture(this.t); this.G.gl.deleteTexture(this.b); } this.G = null; }
}

const wob = (i, s) => { const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453; return x - Math.floor(x); };
const wn = (x, s) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return wob(i, s) * (1 - u) + wob(i + 1, s) * u; };
export function frame(img, w, h, kind, out) {
  const g = out.getContext('2d'); let W = w, H = h, x = 0, y = 0, iw = w, ih = h, bg = '#fff';
  if (kind === 'instant') { const m = Math.round(w * .06); W = w + 2 * m; H = h + m + Math.round(w * .22); x = m; y = m; bg = '#f6f4ee'; }
  else if (kind === 'white' || kind === 'black') { const m = Math.round(w * .045); W = w + 2 * m; H = h + 2 * m; x = m; y = m; bg = kind === 'white' ? '#fff' : '#050505'; }
  out.width = W; out.height = H; if (W !== w) { g.fillStyle = bg; g.fillRect(0, 0, W, H); }
  g.imageSmoothingQuality = 'high'; g.drawImage(img, x, y, iw, ih);
  if (kind === 'instant') { g.strokeStyle = 'rgba(0,0,0,.10)'; g.lineWidth = Math.max(1, w / 700); g.strokeRect(x, y, iw, ih); }
  if (kind === 'cinema') { const b = Math.round((h - w / (h > w ? 1 : 2.39)) / 2); g.fillStyle = '#000'; if (h > w) { const k = Math.round(h * .085); g.fillRect(0, 0, w, k); g.fillRect(0, h - k, w, k); } else if (b > 0) { g.fillRect(0, 0, w, b); g.fillRect(0, h - b, w, b); } }
  if (kind === 'film') { // witte rand met rafelige zwarte negatiefrand, zoals een uitgevijlde filmhouder
    const m = w * .0095, k = w * .0052, ring = (inset, amp, s, r) => { const p = new Path2D(), n = 90; const at = (t, e) => { const j = (wn(t * 17, s + e) - .5) * amp + (wn(t * 71, s + e + 9) - .5) * amp * .55; return inset + j; };
      const L = inset, c = r; for (let i = 0; i <= n; i++) { const t = i / n; const X = L + c + (w - 2 * L - 2 * c) * t; i ? p.lineTo(X, at(t, 0)) : p.moveTo(X, at(t, 0)); } for (let i = 0; i <= n; i++) { const t = i / n; p.lineTo(w - at(t, 1), L + c + (h - 2 * L - 2 * c) * t); } for (let i = 0; i <= n; i++) { const t = i / n; p.lineTo(w - L - c - (w - 2 * L - 2 * c) * t, h - at(t, 2)); } for (let i = 0; i <= n; i++) { const t = i / n; p.lineTo(at(t, 3), h - L - c - (h - 2 * L - 2 * c) * t); } p.closePath(); return p; };
    const inner = ring(m + k, w * .0042, 3, w * .010), mid = ring(m, w * .0022, 21, w * .004), all = new Path2D(); all.rect(-2, -2, w + 4, h + 4);
    const a = new Path2D(all); a.addPath(inner); g.fillStyle = '#0a0908'; g.fill(a, 'evenodd'); const b = new Path2D(all); b.addPath(mid); g.fillStyle = '#eceae4'; g.fill(b, 'evenodd');
  }
  return out;
}

export const toBlob = (c, type = 'image/jpeg', q = .94) => new Promise((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error('encode')), type, q));
export async function fromBlob(blob, maxSide = 4096) { // decodeert met EXIF-stand, begrensd zodat elke telefoon het aankan
  let img; try { img = await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { img = await new Promise((ok, no) => { const i = new Image(), u = URL.createObjectURL(blob); i.onload = () => { URL.revokeObjectURL(u); ok(i); }; i.onerror = () => { URL.revokeObjectURL(u); no(new Error('decode')); }; i.src = u; }); }
  const w = img.width || img.naturalWidth, h = img.height || img.naturalHeight; if (!w || !h) throw new Error('decode'); const k = Math.min(1, maxSide / Math.max(w, h), Math.sqrt(15e6 / (w * h))); const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height); img.close?.(); return c;
}
