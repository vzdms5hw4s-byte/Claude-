// Laadt de gezichtsherkenning (MediaPipe) en zorgt dat een mislukte start altijd zichtbaar wordt.
import { FaceLandmarker } from './vendor/vision_bundle.mjs';

const FILES = { wasm: ['vendor/vision_wasm_internal.wasm', 13793926], model: ['vendor/face_landmarker.task', 3758596] };
const here = (path) => new URL(path, location.href).href;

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

async function start(files, wasmBinaryPath, retry = '') {
  const tracker = await FaceLandmarker.createFromOptions(
    { wasmLoaderPath: here(`vendor/vision_wasm_internal.js${retry}`), wasmBinaryPath },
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

export async function loadTracker(report) {
  const files = await download((p) => report(`Laden ${Math.round(p * 100)}%`));
  report('Herkenning starten');
  try {
    return await limit(start(files, files.wasm), 15000, 'start 1 duurt te lang');
  } catch (e) {
    console.warn('Eerste start mislukt', e);
    report('Herkenning starten, poging 2');
    // Ander adres, anders wacht de browser opnieuw op hetzelfde vastgelopen verzoek.
    return await limit(start(files, here(`${FILES.wasm[0]}?2`), '?2'), 30000, 'start 2 duurt te lang');
  }
}

// Eén beeld: gezichtspunten plus de waarden die signals.js nodig heeft. Null zonder gezicht.
export function look(tracker, video, t) {
  const res = tracker.detectForVideo(video, t), face = res.faceLandmarks[0];
  if (!face) return null;
  const m = res.facialTransformationMatrixes[0].data, ratio = video.videoWidth / video.videoHeight;   // matrix kolom voor kolom
  const dist = (a, b) => Math.hypot((face[a].x - face[b].x) * ratio, face[a].y - face[b].y);
  const height = dist(10, 152);
  return {
    face, height,
    frame: {
      t,
      yaw: Math.atan2(m[8], m[10]) * 57.3,
      pitch: Math.asin(Math.max(-1, Math.min(1, -m[9]))) * 57.3,
      gap: dist(13, 14) / height,
      width: dist(78, 308) / height,
      b: Object.fromEntries(res.faceBlendshapes[0].categories.map((c) => [c.categoryName, c.score])),
    },
  };
}
