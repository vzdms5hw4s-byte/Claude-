import { FaceLandmarker } from './vendor/vision_bundle.mjs';
import { Analyser, MEASURE_MS, pitchOf, verdict } from './analyse.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), overlay = $('overlay'), mesh = $('mesh'), wave = $('wave');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

const COLORS = { live: '#62c9f0', lie: '#ff5a5f', truth: '#45d49a', unsure: '#f0b750' };
const QUESTIONS = [
  'Heb jij het laatste koekje gepakt?',
  'Zei je weleens "ik ben onderweg" terwijl je nog thuis was?',
  'Heb je ooit een cadeau doorgegeven dat je zelf kreeg?',
  'Deed je ooit alsof je een berichtje niet had gezien?',
  'Heb je je ooit ziek gemeld terwijl je niet ziek was?',
  'Heb je ooit gelogen over wat iets kostte?',
  'Vond je je laatste verjaardagscadeau echt mooi?',
  'Heb je weleens een serie verder gekeken zonder de ander?',
];
// Een deel van de 478 gezichtspunten: genoeg om het gezicht te herkennen, rustig genoeg om te lezen.
const POINTS = [
  10, 297, 284, 389, 454, 361, 397, 379, 400, 152, 176, 150, 172, 132, 234, 162, 54, 67,
  33, 160, 158, 133, 153, 144, 263, 387, 385, 362, 380, 373, 468, 473,
  70, 63, 105, 66, 107, 300, 293, 334, 296, 336, 151, 9,
  168, 6, 197, 195, 4, 1, 98, 327, 2, 129, 358, 50, 280, 205, 425, 117, 346,
  61, 39, 0, 269, 291, 405, 17, 181, 13, 14, 78, 308,
];
const FILES = { wasm: ['vendor/vision_wasm_internal.wasm', 13793926], model: ['vendor/face_landmarker.task', 3758596] };

const analyser = new Analyser();
let landmarker, stream, audio, facing = 'environment', mirrored = false;
let phase = 'start';          // start, laden, live, meten, klaar
let edges = null, faceSeen = 0, flash = null, shown = 0, result = null;
let samples = [], lastSample = 0, voiceUntil = 0, spin = 0, question = 0, looping = false, errors = 0;

function setPhase(p) {
  phase = p;
  document.body.dataset.phase = p;
  document.body.dataset.verdict = p === 'klaar' ? result.id : '';
}
const color = () => (phase === 'klaar' ? COLORS[result.id] : COLORS.live);

/* Laden */

async function download(report) {
  const all = Object.values(FILES).reduce((s, f) => s + f[1], 0);
  let got = 0;
  const one = async ([url]) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const parts = [];
    for (const reader = res.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      report(Math.min(1, got / all));
    }
    return new Blob(parts, { type: url.endsWith('.wasm') ? 'application/wasm' : '' });
  };
  const [wasm, model] = await Promise.all([one(FILES.wasm), one(FILES.model)]);
  return { wasm: URL.createObjectURL(wasm), model: new Uint8Array(await model.arrayBuffer()) };
}

const limit = (promise, ms, what) => Promise.race([
  promise,
  new Promise((_, no) => { setTimeout(() => no(Object.assign(new Error(what), { name: 'StartError' })), ms); }),
]);

async function startTracker(files, wasmBinaryPath, retry = '') {
  const tracker = await FaceLandmarker.createFromOptions(
    { wasmLoaderPath: new URL(`vendor/vision_wasm_internal.js${retry}`, location.href).href, wasmBinaryPath },
    {
      // Een eigen canvas: MediaPipe kiest anders een OffscreenCanvas, en die heeft in WebKit niet altijd WebGL.
      canvas: document.createElement('canvas'),
      baseOptions: { modelAssetBuffer: files.model.slice(), delegate: 'CPU' },
      runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
    },
  );
  // Proefbeeld: zo blijkt nu al dat herkennen werkt, en niet pas tijdens het meten.
  const probe = document.createElement('canvas');
  probe.width = probe.height = 64;
  probe.getContext('2d').fillRect(0, 0, 64, 64);
  tracker.detectForVideo(probe, performance.now());
  return tracker;
}

async function loadModel(report) {
  const files = await download((p) => report(`Laden ${Math.round(p * 100)}%`));
  report('Herkenning starten');
  try {
    return await limit(startTracker(files, files.wasm), 15000, 'start 1 duurt te lang');
  } catch (e) {
    console.warn('Eerste start mislukt', e);
    report('Herkenning starten, poging 2');
    // Ander adres, anders wacht de browser opnieuw op hetzelfde vastgelopen verzoek.
    return await limit(startTracker(files, new URL(`${FILES.wasm[0]}?2`, location.href).href, '?2'), 30000, 'start 2 duurt te lang');
  }
}

/* Camera en microfoon */

async function openStream(withAudio) {
  const size = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
  const want = { video: { facingMode: facing, ...size } };
  if (!withAudio) return navigator.mediaDevices.getUserMedia(want);
  try {
    return await navigator.mediaDevices.getUserMedia({ ...want, audio: { echoCancellation: false, noiseSuppression: false } });
  } catch (e) {
    if (e.name === 'NotReadableError' || e.name === 'AbortError') throw e;
    return navigator.mediaDevices.getUserMedia(want);   // zonder microfoon werkt de rest gewoon
  }
}

async function showVideo(s) {
  const track = s.getVideoTracks()[0];
  mirrored = track.getSettings().facingMode !== 'environment';
  video.classList.toggle('mirror', mirrored);
  video.srcObject = new MediaStream([track]);
  track.addEventListener('ended', () => { if (stream?.getVideoTracks().includes(track)) fail('De camera is gestopt.'); });
  await video.play();
}

function listen(s) {
  if (!s.getAudioTracks().length || !audio) return;
  const node = audio.ctx.createAnalyser();
  node.fftSize = 2048;
  audio.ctx.createMediaStreamSource(new MediaStream(s.getAudioTracks())).connect(node);
  audio.node = node;
  audio.buf = new Float32Array(node.fftSize);
}

function hear() {
  if (!audio?.node) return { rms: 0, hz: 0 };
  audio.node.getFloatTimeDomainData(audio.buf);
  return pitchOf(audio.buf, audio.ctx.sampleRate);
}

function fail(text) {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  $('error').textContent = text;
  $('open').disabled = false;
  $('open').textContent = 'Probeer opnieuw';
  setPhase('start');
}

const reason = (e) => ({
  NotAllowedError: 'De camera is geblokkeerd. Sta camera en microfoon toe bij de site-instellingen van je browser.',
  NotFoundError: 'Er is geen camera gevonden op dit toestel.',
  NotReadableError: 'De camera is al in gebruik. Sluit andere apps die de camera gebruiken.',
}[e.name] || `Starten is mislukt. Probeer het opnieuw of open de pagina in Safari of Chrome. (${e.message || 'bestand niet geladen'})`);

$('open').onclick = async () => {
  if (!navigator.mediaDevices?.getUserMedia) return fail('Deze browser geeft geen toegang tot de camera. Open de pagina via https in Safari of Chrome.');
  const btn = $('open');
  btn.disabled = true;
  btn.textContent = 'Camera starten';
  $('error').textContent = '';
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!audio && Ctx) audio = { ctx: new Ctx() };   // moet binnen de tik gebeuren
  audio?.ctx.resume();
  try {
    stream = await openStream(true);
    listen(stream);
    await showVideo(stream);
    landmarker ??= await loadModel((text) => { if (stream) btn.textContent = text; });
    if (!stream) return;
    analyser.recalibrate();
    setPhase('live');
    if (!looping) { looping = true; nextFrame(); }
  } catch (e) {
    console.error(e);
    fail(reason(e));
  }
};

$('flip').onclick = async () => {
  if (phase === 'meten') stop();
  $('flip').disabled = true;
  const old = stream.getVideoTracks()[0];
  const keep = stream.getAudioTracks();
  const swap = async () => { const s = await openStream(false); stream = new MediaStream([...s.getVideoTracks(), ...keep]); await showVideo(stream); };
  facing = facing === 'user' ? 'environment' : 'user';
  stream = new MediaStream(keep);
  old.stop();
  try { await swap(); } catch {
    facing = facing === 'user' ? 'environment' : 'user';
    try { await swap(); } catch (e) { fail(reason(e)); }
  }
  analyser.recalibrate();
  if (phase === 'klaar') setPhase('live');
  $('flip').disabled = false;
};

/* Meting */

function stop() { setPhase('live'); samples = []; shown = 0; }

$('go').onclick = () => {
  if (phase === 'meten') return stop();
  if (phase === 'klaar') { stop(); return setQuestion(question + 1); }
  $('question').blur();
  audio?.ctx.resume();
  analyser.start();
  samples = [];
  shown = 0;
  result = null;
  setPhase('meten');
};

function finish() {
  const score = analyser.score();
  result = { ...verdict(score), score };
  shown = score;
  setPhase('klaar');
}

/* Elk beeld */

function nextFrame() {
  if (video.requestVideoFrameCallback && !document.hidden && video.srcObject) {
    let done = false;
    const once = () => { if (!done) { done = true; frame(); } };
    video.requestVideoFrameCallback(once);
    setTimeout(once, 250);   // blijft lopen als de camera even hapert
  } else requestAnimationFrame(frame);
}

function frame() {
  nextFrame();
  if (phase === 'start' || !landmarker || video.readyState < 2) return;
  const t = performance.now();
  let res;
  try { res = landmarker.detectForVideo(video, t); errors = 0; } catch (e) {
    console.error(e);
    if (++errors >= 10) { errors = 0; landmarker = null; fail(reason(e)); }
    return;
  }
  const face = res.faceLandmarks[0];
  const sound = hear();
  if (sound.hz) voiceUntil = t + 250;

  if (face) {
    faceSeen = t;
    const shapes = Object.fromEntries(res.faceBlendshapes[0].categories.map((c) => [c.categoryName, c.score]));
    const m = res.facialTransformationMatrixes[0].data;   // kolom voor kolom
    const yaw = Math.atan2(m[8], m[10]) * 57.3, pitch = Math.asin(Math.max(-1, Math.min(1, -m[9]))) * 57.3;
    if (!edges && Math.abs(yaw) < 25) edges = triangulate(face);
    if (phase !== 'klaar') {
      const { micro } = analyser.push({ t, shapes, yaw, pitch, speaking: t < voiceUntil, hz: sound.hz }, phase === 'meten');
      if (micro.length) flash = { text: micro[0].label, until: t + 1100 };
      if (phase === 'meten' && analyser.m.ms >= MEASURE_MS) finish();
    }
  }
  if (phase !== 'klaar' && t - lastSample > MEASURE_MS / 160) {
    lastSample = t;
    const target = phase === 'meten' ? analyser.score() : 0;
    shown += (target - shown) * 0.18;
    if (phase !== 'meten' || face) samples.push({ rms: sound.rms, score: shown, micro: analyser.m.events.length, at: analyser.m.ms / MEASURE_MS });
    if (phase !== 'meten' && samples.length > 160) samples.shift();
  }
  drawOverlay(face, t);
  drawMesh(face, t);
  drawWave();
  updateText(t);
}

let textKey = '';
function updateText(t) {
  const lost = t - faceSeen > 700;
  const measuring = phase === 'meten', done = phase === 'klaar';
  const left = Math.max(0, Math.ceil((MEASURE_MS - analyser.m.ms) / 1000));
  const pct = Math.round(shown * 100);
  const cal = Math.round(analyser.calibration * 100);
  const key = [phase, lost, left, pct, cal, analyser.ready, analyser.m.events.length, analyser.m.blinks, analyser.m.awayCount].join();
  if (key === textKey) return;
  textKey = key;

  $('hint').textContent = done ? '' : lost ? 'Geen gezicht in beeld' : measuring ? 'Laat de ander hardop antwoorden' : analyser.ready ? 'Klaar om te meten' : 'Richt op een gezicht en houd stil';
  $('status').textContent = done ? 'Uitslag' : measuring ? `Analyse loopt, nog ${left} s` : analyser.ready ? 'Klaar om te meten' : `IJken ${cal}%`;
  $('word').textContent = done ? result.word : '';
  $('pct').textContent = `${pct}%`;
  $('bar').style.width = `${pct}%`;
  $('go').disabled = !measuring && !done && (!analyser.ready || lost);
  $('go').textContent = measuring ? 'Stop' : done ? 'Nieuwe vraag' : 'Start meting';

  const active = measuring || done;
  $('signals').innerHTML = analyser.signals().map((s) => {
    const level = active ? s.level : 0;
    return `<div class="${level > 0.5 ? 'hot' : ''}"><dt>${s.label}</dt><span><i style="width:${Math.round(level * 100)}%"></i></span><dd>${active ? s.text : ''}</dd></div>`;
  }).join('');
  const ev = active ? [...analyser.m.events].reverse() : [];
  $('log').innerHTML = ev.map((e) => `<li><b>${(e.at / 1000).toFixed(1).replace('.', ',')} s</b> ${e.label}</li>`).join('')
    || `<li class="none">${done ? 'Geen micro-expressies gezien' : 'Micro-expressies verschijnen hier'}</li>`;
}

/* Tekenen */

function fit(canvas) {
  const r = Math.min(devicePixelRatio || 1, 2);
  const w = canvas.clientWidth, h = canvas.clientHeight;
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
  c.roundRect ? c.roundRect(x, y, tw, 28, 5) : c.rect(x, y, tw, 28);
  c.fill();
  c.fillStyle = '#03101f';
  c.textBaseline = 'middle';
  c.fillText(text, x + 9, y + 15);
}

let box = null;
function drawOverlay(face, t) {
  const [c, w, h] = fit(overlay);
  if (!face) { if (t - faceSeen > 300) box = null; return; }
  const k = Math.max(w / video.videoWidth, h / video.videoHeight);
  const ox = (w - video.videoWidth * k) / 2, oy = (h - video.videoHeight * k) / 2;
  const at = (p) => { const x = p.x * video.videoWidth * k + ox; return [mirrored ? w - x : x, p.y * video.videoHeight * k + oy]; };
  const pts = POINTS.map((i) => at(face[i]));
  c.fillStyle = color();
  for (const [x, y] of pts) { c.beginPath(); c.arc(x, y, 1.6, 0, 7); c.fill(); }

  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = (Math.max(...ys) - Math.min(...ys)) * 0.14;
  const now = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  box = box ? box.map((v, i) => v + (now[i] - v) * 0.35) : now;
  const [l, u, r, d] = box, s = Math.min(26, (r - l) / 5);
  c.strokeStyle = color();
  c.lineWidth = 3;
  c.beginPath();
  for (const [x, y, dx, dy] of [[l, u, s, s], [r, u, -s, s], [l, d, s, -s], [r, d, -s, -s]]) { c.moveTo(x + dx, y); c.lineTo(x, y); c.lineTo(x, y + dy); }
  c.stroke();
  const ty = Math.max(52, u - 34);
  if (phase === 'klaar') tag(c, result.word, l, ty, w, color());
  else if (flash && t < flash.until) tag(c, flash.text, l, ty, w, COLORS.unsure);
}

function drawMesh(face, t) {
  const [c, w, h] = fit(mesh);
  const r = Math.min(w, h) / 2 - 3, tone = color();
  c.translate(w / 2, h / 2);
  c.lineWidth = 1;
  c.strokeStyle = tone;
  c.globalAlpha = 0.45;
  if (!still) spin = t / 2600;
  for (let i = 0; i < 3; i++) { c.beginPath(); c.arc(0, 0, r - 5, spin + i * 2.1, spin + i * 2.1 + 1.3); c.stroke(); }
  if (phase === 'meten') {
    c.globalAlpha = 1;
    c.lineWidth = 3;
    c.beginPath();
    c.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.min(1, analyser.m.ms / MEASURE_MS));
    c.stroke();
  }
  if (!face || !edges) return;
  const ratio = video.videoWidth / video.videoHeight;
  const raw = POINTS.map((i) => [face[i].x * ratio * (mirrored ? -1 : 1), face[i].y]);
  const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const k = ((r - 9) * 0.98) / Math.max(...raw.map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
  const pts = raw.map((p) => [(p[0] - cx) * k, (p[1] - cy) * k]);
  c.globalAlpha = 0.5;
  c.lineWidth = 0.8;
  c.beginPath();
  for (const [a, b] of edges) { c.moveTo(...pts[a]); c.lineTo(...pts[b]); }
  c.stroke();
  c.globalAlpha = 1;
  c.fillStyle = '#f1f7fc';
  for (const [x, y] of pts) { c.beginPath(); c.arc(x, y, r > 80 ? 2 : 1.2, 0, 7); c.fill(); }
}

function drawWave() {
  const [c, w, h] = fit(wave);
  const step = w / 160, mid = h / 2, timed = phase === 'meten' || phase === 'klaar';
  const x = (i) => (timed ? samples[i].at * w : i * step);
  c.fillStyle = '#3f8fae';
  samples.forEach((s, i) => { const a = Math.max(1, Math.tanh(s.rms * 4) * (h / 2 - 4)); c.fillRect(x(i), mid - a, Math.max(1, step - 1), a * 2); });
  if (!timed) return;
  c.fillStyle = COLORS.unsure;
  samples.forEach((s, i) => { if (i && s.micro > samples[i - 1].micro) c.fillRect(x(i) - 1, 0, 2, h); });
  c.strokeStyle = phase === 'klaar' ? color() : '#f1f7fc';
  c.lineWidth = 2;
  c.beginPath();
  samples.forEach((s, i) => c.lineTo(x(i), h - 4 - s.score * (h - 8)));
  c.stroke();
}

// Driehoeken tussen de punten (Delaunay). Eén keer berekend, daarna beweegt het net mee.
function triangulate(face) {
  const ratio = video.videoWidth / video.videoHeight;
  const p = POINTS.map((i) => [face[i].x * ratio, face[i].y]);
  const seen = new Set();
  for (let a = 0; a < p.length; a++) for (let b = a + 1; b < p.length; b++) for (let d = b + 1; d < p.length; d++) {
    const [ax, ay] = p[a], [bx, by] = p[b], [cx, cy] = p[d];
    const area = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(area) < 1e-9) continue;
    const A = ax * ax + ay * ay, B = bx * bx + by * by, C = cx * cx + cy * cy;
    const x = (A * (by - cy) + B * (cy - ay) + C * (ay - by)) / area;
    const y = (A * (cx - bx) + B * (ax - cx) + C * (bx - ax)) / area;
    const r = (ax - x) ** 2 + (ay - y) ** 2 - 1e-10;
    if (p.some((q, i) => i !== a && i !== b && i !== d && (q[0] - x) ** 2 + (q[1] - y) ** 2 < r)) continue;
    seen.add(`${a},${b}`).add(`${b},${d}`).add(`${a},${d}`);
  }
  return [...seen].map((s) => s.split(',').map(Number));
}

/* Vraag */

const box2 = $('question');
const grow = () => { box2.style.height = 'auto'; box2.style.height = `${box2.scrollHeight + 2}px`; };
const setQuestion = (i) => { question = i % QUESTIONS.length; box2.value = QUESTIONS[question]; grow(); };
box2.oninput = grow;
box2.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); box2.blur(); } };
$('next').onclick = () => { if (phase === 'klaar') stop(); setQuestion(question + 1); };
addEventListener('resize', grow);
setQuestion(Math.floor(Math.random() * QUESTIONS.length));

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (phase === 'meten') stop(); } else if (stream) { video.play().catch(() => {}); audio?.ctx.resume(); }
});
