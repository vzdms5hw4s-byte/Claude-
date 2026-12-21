// Vraagt Claude (via de artifact-capability "sample") om de beste uitsnede, een label en een tip.
export function prompt(aspect) {
  return `You are the framing assistant inside a camera app. The image is the live wide view, surrounded by a white ruler: numbers 0-100 along the top are x (left to right), numbers 0-100 along the left side are y (top to bottom). Find the single best photo hiding in this view: a tighter crop a skilled photographer would take.
Rules for the crop: it has the same ${aspect} shape as the view, so one number "w" (percent of the view's width) gives its size and its height is the same percent of the view's height. Pick one clear subject, use the rule of thirds or strong symmetry, keep distracting edges, clutter and cut-off people out, leave breathing room, follow leading lines and good light. "w" must be between 30 and 80. The crop must fit fully inside the view.
Reply with only this JSON: {"x": <crop centre x, 0-100>, "y": <crop centre y, 0-100>, "w": <30-80>, "label": "<the subject in 2-4 lowercase English words, e.g. glass office facade>", "tip": "<encouraging tip about the light or moment, at most 7 lowercase words, e.g. beautiful light, hold the golden hour>"}`;
}

const clean = (s, max, words) => typeof s !== 'string' ? '' : s.replace(/[\u0000-\u001f<>{}[\]"`]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, words).join(' ').slice(0, max).replace(/[\s,.;:-]+$/, '');

/** Maakt van een (mogelijk rommelig) antwoord een geldige uitsnede, of null. */
export function parseShot(v, { min = .3, max = .85 } = {}) {
  if (Array.isArray(v)) v = v[0]; if (!v || typeof v !== 'object') return null; let [x, y, w] = [v.x, v.y, v.w].map((n) => typeof n === 'string' ? parseFloat(n) : n);
  if (![x, y, w].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  if (x <= 1 && y <= 1 && w <= 1) { x *= 100; y *= 100; w *= 100; } if (x < 0 || y < 0 || x > 100 || y > 100 || w <= 0) return null;
  w = Math.min(max, Math.max(min, w / 100)); const c = (n) => Math.min(1 - w / 2, Math.max(w / 2, n / 100));
  return { x: c(x), y: c(y), w, label: clean(v.label, 32, 5).toLowerCase(), tip: clean(v.tip, 52, 9).toLowerCase() };
}

/** Tekent het beeld met liniaal eromheen: dat maakt de coördinaten van het model veel nauwkeuriger. */
export function rulerImage(src, w, h) {
  const m = 44, c = document.createElement('canvas'); c.width = w + m * 2; c.height = h + m * 2; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, m, m, w, h);
  g.fillStyle = g.strokeStyle = '#000'; g.lineWidth = 2; g.font = '600 20px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 0; i <= 100; i += 10) { const x = m + w * i / 100, y = m + h * i / 100; g.beginPath(); for (const e of [[x, m - 10, x, m], [x, m + h, x, m + h + 10], [m - 10, y, m, y], [m + w, y, m + w + 10, y]]) { g.moveTo(e[0], e[1]); g.lineTo(e[2], e[3]); } g.stroke(); g.fillText(i, x, m - 24); g.fillText(i, x, m + h + 26); g.fillText(i, m - 26, y); g.fillText(i, m + w + 26, y); }
  return new Promise((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error('encode')), 'image/jpeg', .88));
}

let ns; // claude.use() kan lang op zich laten wachten; vraag het één keer op en val terug zolang het er niet is
export function initAI() { ns ??= (async () => { try { const s = await globalThis.claude?.use?.('sample'); if (!s) return null; const l = await s.limits().catch(() => null); return l?.images ? s : null; } catch { return null; } })(); ns.then((s) => { state.sample = s; state.ready = true; }); return ns; }
export const state = { sample: null, ready: false, off: false };
const PERMANENT = new Set(['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed', 'images_unavailable']);

/** Geeft {x, y, w, label, tip} of null als Claude niet beschikbaar is of niets bruikbaars teruggeeft. */
export async function askClaude(blob, { aspect = '3:4', best = false, signal } = {}) {
  if (!state.sample || state.off) return null;
  try { return parseShot(await state.sample.json(prompt(aspect), { images: [blob], modelTier: best ? 'default' : 'quick', cache: false, signal })); }
  catch (e) { if (PERMANENT.has(e?.code)) state.off = true; state.error = e?.code || 'error'; return null; }
}
