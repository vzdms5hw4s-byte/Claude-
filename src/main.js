// Opstart: render-modus (?render=1, voor headless frame-voor-frame) of live preview.
import { Engine } from './core/engine.js';
import { loadFonts } from './core/captions.js';
import { DURATION, FPS } from './core/config.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('c');

function toBase64(u8) {
  return new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result.slice(fr.result.indexOf(',') + 1));
    fr.readAsDataURL(new Blob([u8]));
  });
}

async function initRender() {
  await loadFonts();
  const engine = new Engine(canvas, {
    aspect: params.has('aspect') ? parseFloat(params.get('aspect')) : undefined,
    onlyScene: params.has('scene') ? parseInt(params.get('scene'), 10) : null,
  });
  window.__engine = engine;
  window.__setup = async ({ width, height, scale = 1, from = 0, to = DURATION }) => {
    engine.setSize(width, height, scale);
    await engine.prepareRange(from, to, { dispose: true });
    return { floatBlend: engine.floatBlend, maxPointSize: engine.maxPointSize, active: engine.active, rw: engine.rw, rh: engine.rh };
  };
  window.__frame = async (t, { samples = 1, fps = FPS, png = false } = {}) => {
    engine.renderFrame(t, { samples, fps, frame: Math.round(t * fps) });
    if (png) return canvas.toDataURL('image/png');
    return toBase64(engine.readPixels());
  };
  window.__ms = () => engine.stats.lastMs;
  window.__ready = true;
}

if (params.has('render')) {
  initRender().catch((e) => { console.error(e); window.__error = String(e && e.stack || e); });
} else {
  import('./preview.js').then((m) => m.startPreview(canvas, params)).catch((e) => {
    console.error(e);
    document.body.insertAdjacentHTML('beforeend', `<pre style="color:#f88;position:fixed;top:10px;left:10px">${e.stack || e}</pre>`);
  });
}
