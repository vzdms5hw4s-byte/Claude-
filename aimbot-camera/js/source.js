// Beeldbronnen: echte camera, een gekozen foto of de demoscène. Allemaal met hetzelfde contract:
// rect(ar) = het deel van `el` dat het volledige (niet-ingezoomde) kader vult; base = zoomlabel daarvan.
const crop = (w, h, ar) => { const sw = w / h > ar ? h * ar : w, sh = sw / ar; return { sx: (w - sw) / 2, sy: (h - sh) / 2, sw, sh }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SceneSource {
  kind = 'scene'; base = .5; pills = [.5, 1, 2, 5]; mirrored = false; landscape = false; label = 'glass office facade'; tip = 'beautiful light, hold the golden hour';
  target = { x: 1700, y: 2290, w: 826 }; // de sterke uitsnede in scènepixels
  constructor(img) { this.el = img; this.x = 260; this.y = 573; this.home = [40, 470]; this.t = 0; this.vx = this.vy = 0; this.shake = 1; }
  static async load(url) { const r = await fetch(url); if (!r.ok) throw new Error('scene'); return new SceneSource(await createImageBitmap(await r.blob())); }
  tick(dt) {
    this.t += dt; if (this.home) { const k = 1 - Math.exp(-dt * 3.2); this.x += (this.home[0] - this.x) * k; this.y += (this.home[1] - this.y) * k; if (Math.hypot(this.home[0] - this.x, this.home[1] - this.y) < 2) this.home = null; }
    const d = Math.exp(-dt * 5); this.x += this.vx * dt; this.y += this.vy * dt; this.vx *= d; this.vy *= d;
  }
  /** Beweeg de virtuele telefoon (in scènepixels per seconde). */
  push(ax, ay, dt) { this.home = null; this.vx += ax * dt; this.vy += ay * dt; }
  drag(dx, dy, ar) { this.home = null; const r = this.rect(ar); this.x -= dx * r.sw; this.y -= dy * r.sh; this.vx = this.vy = 0; }
  get roll() { return this.shake * (1.6 * Math.sin(this.t * .7 + 1) + .5 * Math.sin(this.t * 1.9)); }
  rect(ar) {
    const W = this.el.width, H = this.el.height, sw = Math.min(W * .86, H * .86 * ar), sh = sw / ar, j = this.shake * 5; this.x = Math.min(W - sw, Math.max(0, this.x)); this.y = Math.min(H - sh, Math.max(0, this.y));
    const c = (v, m) => Math.min(m, Math.max(0, v)); return { sx: c(this.x + j * (Math.sin(this.t * 1.7) + .5 * Math.sin(this.t * 4.1)), W - sw), sy: c(this.y + j * (Math.cos(this.t * 1.3) + .5 * Math.sin(this.t * 3.7)), H - sh), sw, sh };
  }
  /** Ingebouwd antwoord voor de demo, in kadercoördinaten; null als het doel er niet goed in past. */
  shot(ar) { const r = this.rect(ar), x = (this.target.x - r.sx) / r.sw, y = (this.target.y - r.sy) / r.sh, w = this.target.w / r.sw; return x - w / 2 > .01 && x + w / 2 < .99 && y - w / 2 > .01 && y + w / 2 < .99 ? { x, y, w, label: this.label, tip: this.tip } : null; }
  stop() {}
}

export class PhotoSource {
  kind = 'photo'; base = 1; pills = [1, 2, 5]; mirrored = false; roll = null; tick() {} stop() {}
  constructor(canvas) { this.el = canvas; this.landscape = canvas.width > canvas.height * 1.05; }
  rect(ar) { return crop(this.el.width, this.el.height, ar); }
}

const FRONT = /front|voor|vorder|avant|frontal|anteriore|delantera|selfie|user/i, ULTRA = /ultra/i;
export class CameraSource {
  kind = 'camera'; base = 1; roll = null; lenses = []; stream = null; torch = false;
  constructor(video) { this.el = video; this.facing = 'environment'; }
  get mirrored() { return this.facing === 'user'; }
  get landscape() { return this.el.videoWidth > this.el.videoHeight * 1.05; }
  get pills() { return this.lenses.some((l) => l.base < 1) ? [.5, 1, 2, 5] : [1, 2, 5]; }
  get live() { const t = this.stream?.getVideoTracks()[0]; return !!t && t.readyState === 'live'; }
  tick() {}
  rect(ar) { return crop(this.el.videoWidth || 3, this.el.videoHeight || 4, ar); }
  async _get(video) {
    const old = this.stream; this.stream = null; old?.getTracks().forEach((t) => t.stop()); // iOS staat maar één camera tegelijk toe
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 2560 }, height: { ideal: 1920 }, frameRate: { ideal: 30 }, ...video } });
    this.stream = s; this.el.srcObject = s; this.el.muted = true; this.el.playsInline = true;
    await new Promise((ok, no) => { const t = setTimeout(() => done(no, Object.assign(new Error('timeout'), { name: 'TimeoutError' })), 9000); const done = (f, v) => { clearTimeout(t); clearInterval(i); f(v); }; const i = setInterval(() => { if (this.stream !== s) done(no, Object.assign(new Error('superseded'), { name: 'AbortError' })); else if (this.el.videoWidth && this.el.readyState >= 2) done(ok); }, 40); this.el.play().catch(() => {}); });
    const tr = s.getVideoTracks()[0]; this.torch = !!tr.getCapabilities?.().torch; return tr;
  }
  async open(facing = this.facing) {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('insecure'), { name: 'InsecureError' });
    this.facing = facing; this.lenses = []; this.base = 1; const tr = await this._get({ facingMode: { ideal: facing } }); const st = tr.getSettings?.() || {}; if (st.facingMode) this.facing = st.facingMode === 'user' ? 'user' : 'environment';
    const main = { base: 1, id: st.deviceId }; this.lenses = [main]; if (this.facing === 'user') return this;
    const cams = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput'); const ultra = cams.find((d) => ULTRA.test(d.label) && !FRONT.test(d.label) && d.deviceId && d.deviceId !== main.id);
    if (ultra && main.id) { this.lenses.unshift({ base: .5, id: ultra.deviceId }); try { await this.use(.5); } catch (e) { if (e.name === 'AbortError') throw e; this.lenses = [main]; this.base = 1; await this._get({ facingMode: { ideal: facing } }); } }
    return this;
  }
  /** Wissel van lens. */
  async use(base) { const l = this.lenses.find((q) => q.base === base); if (!l) throw new Error('lens'); await this._get({ deviceId: { exact: l.id } }); this.base = base; }
  lensFor(zoom) { const b = this.lenses.filter((l) => l.base <= zoom + 1e-3); return (b.length ? b[b.length - 1] : this.lenses[0] || { base: this.base }).base; }
  async resume() { if (this.live) { await this.el.play().catch(() => {}); return; } const l = this.lenses.find((q) => q.base === this.base); await this._get(l?.id ? { deviceId: { exact: l.id } } : { facingMode: { ideal: this.facing } }); }
  async light(on) { if (!this.torch) return false; try { await this.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] }); return true; } catch { return false; } }
  /** Wacht op het volgende echte videobeeld. */
  next() { return Promise.race([new Promise((r) => this.el.requestVideoFrameCallback ? this.el.requestVideoFrameCallback(() => r()) : requestAnimationFrame(() => requestAnimationFrame(r))), sleep(250)]); }
  stop() { this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.el.srcObject = null; }
}
