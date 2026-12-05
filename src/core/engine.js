// Engine: rendert één frame als pure functie van de tijd t.
// Scènes → HDR-doelen → overgang → (sub-frame-accumulatie) → bloom/streep → eindcompositie.
import * as THREE from 'three';
import { DEFAULT_ASPECT, FPS, SHUTTER_ANGLE, DURATION } from './config.js';
import { makeTarget } from './fullscreen.js';
import { Bloom, Streak, Compositor, FinalPass, blendGrades } from './post.js';
import { CaptionLayer } from './captions.js';
import { smoothstep } from './math.js';
import { SCENES, TRANSITIONS } from '../scenes/index.js';
import { CAPTIONS } from '../captions.js';

export class Engine {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    const r = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: !!opts.preserve,
      powerPreference: 'high-performance',
    });
    r.autoClear = false;
    r.setPixelRatio(1);
    r.outputColorSpace = THREE.LinearSRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    this.renderer = r;
    const gl = r.getContext();
    this.gl = gl;
    this.floatBlend = !!gl.getExtension('EXT_float_blend');
    this.maxPointSize = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];
    this.aspect = opts.aspect ?? DEFAULT_ASPECT;
    this.scale = opts.scale ?? 1;
    this.instances = new Map(); // index → scene-instantie
    this.loading = new Map();
    this.bloom = new Bloom(7);
    this.streak = new Streak();
    this.comp = new Compositor();
    this.final = new FinalPass();
    this.captions = new CaptionLayer(CAPTIONS);
    this.textures = new Map();
    this.onlyScene = opts.onlyScene ?? null; // debug: forceer één scène
    this.stats = { lastMs: 0 };
  }

  // ------------------------------------------------------------ grootte
  setSize(outW, outH, scale = this.scale) {
    this.outW = outW; this.outH = outH; this.scale = scale;
    this.renderer.setSize(outW, outH, false);
    let aw = outW, ah = outH;
    if (this.aspect > 0) {
      if (outW / outH < this.aspect) ah = Math.round(outW / this.aspect / 2) * 2;
      else aw = Math.round((outH * this.aspect) / 2) * 2;
    }
    this.active = { x: Math.round((outW - aw) / 2), y: Math.round((outH - ah) / 2), w: aw, h: ah };
    this.rw = Math.max(2, Math.round(aw * scale));
    this.rh = Math.max(2, Math.round(ah * scale));
    const f = this.floatBlend;
    [this.rtA, this.rtB, this.rtMain, this.rtAccum].forEach((t) => t?.dispose());
    this.rtA = makeTarget(this.rw, this.rh, { float: f, depth: true });
    this.rtB = makeTarget(this.rw, this.rh, { float: f, depth: true });
    this.rtMain = makeTarget(this.rw, this.rh, { float: f, depth: true });
    this.rtAccum = makeTarget(this.rw, this.rh, { float: f });
    this.bloom.setSize(this.rw, this.rh);
    this.streak.setSize(this.rw, this.rh);
    this.captions.setSize(outW, outH, this.active);
    const u = this.final.pass.material.uniforms;
    u.uOutRes.value.set(outW, outH);
    u.uActive.value.set(this.active.x, this.active.y, this.active.w, this.active.h);
    u.uBloomNorm.value = this.bloom.norm;
    for (const inst of this.instances.values()) inst.resize(this.rw, this.rh);
  }

  // ------------------------------------------------------------ assets
  loadTexture(url, { srgb = false, repeat = false, anisotropy = 8 } = {}) {
    if (this.textures.has(url)) return this.textures.get(url);
    const p = new Promise((resolve, reject) => {
      new THREE.TextureLoader().load(url, (tex) => {
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.anisotropy = Math.min(anisotropy, this.renderer.capabilities.getMaxAnisotropy());
        if (repeat) tex.wrapS = THREE.RepeatWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.generateMipmaps = true;
        resolve(tex);
      }, undefined, reject);
    });
    this.textures.set(url, p);
    return p;
  }

  // ------------------------------------------------------------ scènes
  sceneWeights(t) {
    const out = [];
    for (let i = 0; i < SCENES.length; i++) {
      if (this.onlyScene !== null && this.onlyScene !== i) continue;
      const s = SCENES[i];
      const din = i > 0 && this.onlyScene === null ? TRANSITIONS[i - 1].dur : 0;
      const dout = i < SCENES.length - 1 && this.onlyScene === null ? TRANSITIONS[i].dur : 0;
      const a = s.start - din / 2, b = s.end + dout / 2;
      if (t < a || t > b) continue;
      const wi = din > 0 ? smoothstep(s.start - din / 2, s.start + din / 2, t) : 1;
      const wo = dout > 0 ? 1 - smoothstep(s.end - dout / 2, s.end + dout / 2, t) : 1;
      const w = (i === 0 && this.onlyScene === null ? 1 : wi) * wo;
      if (w > 1e-4 || (this.onlyScene !== null)) out.push({ index: i, def: s, w: this.onlyScene !== null ? 1 : w });
    }
    if (out.length === 0 && SCENES.length) {
      // buiten bereik: dichtstbijzijnde scène
      const i = t < 0 ? 0 : SCENES.length - 1;
      out.push({ index: this.onlyScene ?? i, def: SCENES[this.onlyScene ?? i], w: 1 });
    }
    return out;
  }

  scenesInRange(t0, t1, step = 0.25) {
    const set = new Set();
    for (let t = t0; t <= t1 + 1e-6; t += step) this.sceneWeights(t).forEach((s) => set.add(s.index));
    this.sceneWeights(t1).forEach((s) => set.add(s.index));
    return [...set].sort((a, b) => a - b);
  }

  async loadScene(i) {
    if (this.instances.has(i)) return this.instances.get(i);
    if (this.loading.has(i)) return this.loading.get(i);
    const p = (async () => {
      const def = SCENES[i];
      let inst;
      try {
        const mod = await def.load();
        inst = new mod.default(this, def);
        await inst.init();
      } catch (e) {
        console.error(`Scène ${def.id} kon niet laden:`, e);
        inst = { def, missing: true, resize() {}, render() {}, grade: () => ({}), dispose() {} };
      }
      inst.resize(this.rw, this.rh);
      this.instances.set(i, inst);
      this.loading.delete(i);
      return inst;
    })();
    this.loading.set(i, p);
    return p;
  }

  async prepareRange(t0, t1, { dispose = false } = {}) {
    const need = this.scenesInRange(t0, t1);
    if (dispose) {
      for (const [i, inst] of this.instances) if (!need.includes(i)) { inst.dispose(); this.instances.delete(i); }
    }
    for (const i of need) await this.loadScene(i);
    return need;
  }

  // ------------------------------------------------------------ renderen
  renderSceneInto(entry, t, shutter, target) {
    const r = this.renderer;
    r.setRenderTarget(target);
    r.setClearColor(0x000000, 1);
    r.clear(true, true, false);
    const inst = this.instances.get(entry.index);
    if (!inst || inst.missing) return;
    inst.render({ renderer: r, target, t, lt: t - entry.def.start, shutter, w: this.rw, h: this.rh, engine: this });
  }

  renderComposite(t, shutter, out) {
    const act = this.sceneWeights(t);
    if (act.length === 1) {
      this.renderSceneInto(act[0], t, shutter, out);
      return act;
    }
    const [A, B] = act;
    this.renderSceneInto(A, t, shutter, this.rtA);
    this.renderSceneInto(B, t, shutter, this.rtB);
    const tr = TRANSITIONS[A.index];
    const p = smoothstep(0, 1, (t - (B.def.start - tr.dur / 2)) / tr.dur);
    const fx = tr.fx ? tr.fx((t - (B.def.start - tr.dur / 2)) / tr.dur) : {};
    const u = this.comp.trans.material.uniforms;
    u.uA.value = this.rtA.texture;
    u.uB.value = this.rtB.texture;
    u.uW.value = B.w;
    u.uZoomA.value = fx.zoomA ?? 0;
    u.uZoomB.value = fx.zoomB ?? 0;
    u.uLensA.value = fx.lens ?? 0;
    u.uFlash.value = fx.flash ?? 0;
    u.uDip.value = fx.dip ?? 0;
    u.uAspect.value = this.rw / this.rh;
    void p;
    this.comp.trans.render(this.renderer, out);
    return act;
  }

  // Rendert frame op tijd t naar het canvas. samples > 1 = echte sub-frame-bewegingsonscherpte.
  renderFrame(t, { samples = 1, fps = FPS, frame = Math.round(t * FPS) } = {}) {
    const t0 = performance.now();
    const r = this.renderer;
    const shutterTotal = SHUTTER_ANGLE / 360 / fps;
    let act;
    let hdr;
    if (samples <= 1) {
      act = this.renderComposite(t, shutterTotal, this.rtMain);
      hdr = this.rtMain.texture;
    } else {
      r.setRenderTarget(this.rtAccum);
      r.setClearColor(0x000000, 1);
      r.clear(true, false, false);
      for (let s = 0; s < samples; s++) {
        const ts = t - shutterTotal / 2 + (shutterTotal * (s + 0.5)) / samples;
        act = this.renderComposite(ts, shutterTotal / samples, this.rtMain);
        const u = this.comp.accum.material.uniforms;
        u.uSrc.value = this.rtMain.texture;
        u.uWeight.value = 1 / samples;
        this.comp.accum.render(r, this.rtAccum);
      }
      act = this.sceneWeights(t);
      hdr = this.rtAccum.texture;
    }
    // grading (gewogen tussen actieve scènes)
    const grades = act.map((a) => {
      const inst = this.instances.get(a.index);
      return { grade: inst?.grade ? inst.grade(t - a.def.start) : {}, w: a.w };
    });
    const g = blendGrades(grades);
    // eindfade
    g.fade = Math.max(g.fade, smoothstep(DURATION - 0.9, DURATION, t));
    const bloomTex = this.bloom.render(r, hdr);
    const streakTex = g.streak > 0 ? this.streak.render(r, this.bloom.mips[0].texture, g.streakThreshold) : this.bloom.mips[this.bloom.levels - 1].texture;
    this.captions.update(t);
    const fu = this.final.pass.material.uniforms;
    this.final.apply(g);
    fu.uHdr.value = hdr;
    fu.uBloom.value = bloomTex;
    fu.uStreak.value = streakTex;
    if (g.streak <= 0) fu.uStreakStrength.value = 0;
    fu.uCaptions.value = this.captions.texture;
    fu.uFrame.value = frame % 100000;
    this.final.pass.render(r, null);
    this.stats.lastMs = performance.now() - t0;
    return act;
  }

  // Leest het canvas terug als RGBA (onderste rij eerst).
  readPixels() {
    const gl = this.gl;
    const buf = new Uint8Array(this.outW * this.outH * 4);
    this.renderer.setRenderTarget(null);
    gl.readPixels(0, 0, this.outW, this.outH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    return buf;
  }
}
