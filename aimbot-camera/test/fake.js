// Nagebootste iPhone voor de tests: ultragroothoek + hoofdlens + selfiecamera, met ruis, trilling en een hand die de aanwijzingen volgt.
window.fakePhone = (o = {}) => {
  const P = window.phone = { x: 1240, y: 2050, lens: null, opened: [], hand: true, noise: 7, follow: true, fail: o.fail || null, ...o }; const FOV = { ultra: 2300, main: 1150, front: 1700 };
  const img = new Image(); img.src = 'assets/scene.jpg'; const cv = document.createElement('canvas'); cv.width = o.w || 720; cv.height = o.h || 960; const g = cv.getContext('2d'); let k = 0, vx = 0, vy = 0;
  const n = document.createElement('canvas'); n.width = n.height = 256; const ng = n.getContext('2d'), nd = ng.createImageData(256, 256); const noise = () => { for (let i = 0; i < nd.data.length; i += 4) { const v = Math.random() * 255; nd.data[i] = v; nd.data[i + 1] = Math.random() * 255; nd.data[i + 2] = Math.random() * 255; nd.data[i + 3] = 255; } ng.putImageData(nd, 0, 0); }; noise();
  P.rect = () => { const w = FOV[P.lens] || 2300, h = w * cv.height / cv.width; return { x: P.x - w / 2, y: P.y - h / 2, w, h }; };
  setInterval(() => {
    if (!img.complete || !P.lens) return; k++; const t = document.getElementById('hint')?.textContent || ''; const sp = 16; let ax = 0, ay = 0; if (P.follow) { if (/right/.test(t)) ax = sp; if (/left/.test(t)) ax = -sp; if (/down/.test(t)) ay = sp; if (/up$/.test(t) && /Move/.test(t)) ay = -sp; } vx += (ax - vx) * .25; vy += (ay - vy) * .25; P.x += vx; P.y += vy;
    if (P.hand) { P.x += 2.2 * Math.sin(k * .9) + 1.2 * Math.sin(k * 2.3); P.y += 2 * Math.cos(k * .7); } const r = P.rect(); g.filter = `brightness(${1 + .05 * Math.sin(k / 9)})`; g.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, cv.width, cv.height); g.filter = 'none';
    if (P.noise) { g.globalAlpha = P.noise / 100; const ox = Math.random() * 256 | 0, oy = Math.random() * 256 | 0; for (let y = -oy; y < cv.height; y += 256) for (let x = -ox; x < cv.width; x += 256) g.drawImage(n, x, y); g.globalAlpha = 1; }
  }, 33);
  const cams = [['front', 'Camera voorzijde'], ['main', 'Camera achterzijde'], ...(o.single ? [] : [['ultra', 'Ultragroothoekcamera achterzijde']])];
  const gum = async (c) => {
    if (P.fail) throw new DOMException('x', P.fail); const v = c.video; let id = v.deviceId?.exact; if (!id) id = (v.facingMode?.ideal || v.facingMode) === 'user' ? 'front' : 'main'; if (P.failLens === id) throw new DOMException('x', 'NotReadableError'); await new Promise((r) => setTimeout(r, 180)); P.lens = id; P.opened.push(id); if (P.onOpen) P.onOpen(id); const s = cv.captureStream(30), t = s.getVideoTracks()[0]; P.track = t;
    t.getSettings = () => ({ deviceId: id, facingMode: id === 'front' ? 'user' : 'environment', width: cv.width, height: cv.height }); t.getCapabilities = () => ({ torch: id === 'main' }); t.applyConstraints = async (a) => { P.torch = a.advanced?.[0]?.torch; }; return s;
  };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: gum, enumerateDevices: async () => cams.map(([deviceId, label]) => ({ kind: 'videoinput', deviceId, label })) } });
};
/** Nagebootste Claude-omgeving. answer: object, functie of foutcode. */
window.fakeClaude = (o = {}) => {
  window.calls = { sample: [], saved: [] };
  const sample = async () => {}; sample.limits = async () => ({ images: { maxCount: 4, mediaTypes: ['image/jpeg'] } });
  sample.json = async (prompt, opt) => { window.calls.sample.push({ prompt, tier: opt.modelTier, size: opt.images[0].size, type: opt.images[0].type }); window.lastImage = opt.images[0]; await new Promise((r, no) => { setTimeout(r, o.delay ?? 900); opt.signal?.addEventListener('abort', () => no({ code: 'cancelled', message: '' })); }); const a = typeof o.answer === 'function' ? o.answer() : o.answer; if (typeof a === 'string') throw { code: a, message: a }; return a; };
  const ns = { sample: o.noSample ? null : sample, downloads: { save: async (f) => { window.calls.saved.push({ name: f.filename, size: f.data.size }); if (o.decline) throw { code: 'declined' }; return { status: 'saved' }; } }, permissions: o.perm ? { state: async () => o.perm, request: async () => ({}) } : null }; window.claude = { use: async (n) => ns[n] || null };
};
