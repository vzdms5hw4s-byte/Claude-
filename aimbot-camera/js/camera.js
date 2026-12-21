// Camerascherm: zoeker, zoom, menu's en de scan ("aimbot"): zoeken → richten → kadreren → afdrukken.
import { Tracker, toGray, findPatch } from './tracker.js';
import { compose, lightTip } from './composer.js';
import { askClaude, rulerImage, state as ai } from './ai.js';
import { SceneSource, PhotoSource, CameraSource } from './source.js';
import { LOOKS, fromBlob, fromLook, toBlob } from './develop.js';
import * as store from './store.js';
import { onlineMenu } from './online.js';
import { $, el, icon, canvas, wait, clamp, settings, setSetting, toast, use, inClaude } from './ui.js';

const S = { src: null, view: { z: 1, cx: .5, cy: .5 }, scan: null, busy: false, hold: false, anim: null, active: true, framed: null };
export const cam = S; // voor tests en andere schermen
let onShot = () => {}, scene = null, last = 0, W = 0, H = 0, TW = 192, TH = 256, tcv, tg, roll = null, sensorOn = false;
const vcv = $('view'), vg = vcv.getContext('2d', { alpha: false }), RATIO = { '3:4': 3 / 4, '4:5': 4 / 5, '1:1': 1, '9:16': 9 / 16 };
const photoMode = () => settings.mode === 'photo';
const ratioKey = () => photoMode() ? 'photoAspect' : 'aspect', ratio = () => settings[ratioKey()];
export const ar = () => { const r = RATIO[ratio()]; return S.src?.landscape ? 1 / r : r; };
const aspectText = () => S.src?.landscape ? ratio().split(':').reverse().join(':') : ratio();

// ---------- tekenen ----------
function layout() {
  const st = $('stage').getBoundingClientRect(), a = ar(); if (!st.width || !st.height) return; W = Math.floor(Math.min(st.width, st.height * a)); H = Math.round(W / a);
  $('finder').style.cssText = `width:${W}px;height:${H}px`; const d = Math.min(devicePixelRatio || 1, 2.5); for (const c of [vcv, $('ghost')]) if (c.width !== Math.round(W * d) || c.height !== Math.round(H * d)) { c.width = Math.round(W * d); c.height = Math.round(H * d); }
  const tw = a < 1 ? 192 : 256, th = Math.round(tw / a); if (tw !== TW || th !== TH || !tcv) { TW = tw; TH = th; tcv = canvas(TW, TH); tg = tcv.getContext('2d', { willReadFrequently: false }); }
  S.shape = a;
}
/** Teken (een uitsnede van) het kader op g. Coördinaten 0..1 zijn zoals in de zoeker, dus gespiegeld bij de selfiecamera. */
function blit(g, w, h, v = { z: 1, cx: .5, cy: .5 }, M = null) {
  const r = S.src.rect(S.shape), sw = r.sw / v.z, sh = r.sh / v.z, mir = S.src.mirrored, cx = mir ? 1 - v.cx : v.cx; g.imageSmoothingEnabled = true; g.imageSmoothingQuality = w < 400 ? 'medium' : 'high';
  M ? g.setTransform(...M) : g.setTransform(1, 0, 0, 1, 0, 0); if (mir) g.transform(-1, 0, 0, 1, w, 0); g.drawImage(S.src.el, r.sx + cx * r.sw - sw / 2, r.sy + v.cy * r.sh - sh / 2, sw, sh, 0, 0, w, h); g.setTransform(1, 0, 0, 1, 0, 0);
}
const grayOf = (g, w, h) => toGray(g.getImageData(0, 0, w, h).data, w, h);
const gray = (v) => { blit(tg, TW, TH, v); return grayOf(tg, TW, TH); };
const ready = () => S.src && (S.src.kind !== 'camera' || (S.src.live && S.src.el.readyState >= 2 && S.src.el.videoWidth > 0));
const setView = (z, cx, cy) => { z = clamp(z, 1, 12); S.view = { z, cx: clamp(cx, .5 / z, 1 - .5 / z), cy: clamp(cy, .5 / z, 1 - .5 / z) }; };
const ease = (t) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
function glide(to, ms = 320) { const from = { ...S.view }; return new Promise((ok) => { S.anim?.ok(false); S.anim = { t0: performance.now(), ms, ok, at: (e) => setView(from.z * Math.pow(to.z / from.z, e), from.cx + (to.cx - from.cx) * e, from.cy + (to.cy - from.cy) * e) }; }); }
function freeze() { const g = $('ghost'); g.classList.remove('fade'); g.getContext('2d').drawImage(vcv, 0, 0); g.style.opacity = 1; }
function thaw() { const g = $('ghost'); g.classList.add('fade'); g.style.opacity = 0; }

function loop(now) {
  requestAnimationFrame(loop); const dt = clamp((now - last) / 1000 || .016, .001, .05); last = now; if (!S.active || !S.src) return;
  if (Math.abs(S.shape - ar()) > 1e-6) { layout(); setView(1, .5, .5); if (S.scan) cancelScan(); }
  S.src.tick(dt);
  if (S.anim) { const a = S.anim, t = clamp((now - a.t0) / a.ms, 0, 1); a.at(ease(t)); if (t >= 1) { S.anim = null; a.ok(true); } }
  if (ready() && !S.hold) { if (S.scan) follow(S.scan, now, dt); blit(vg, vcv.width, vcv.height, S.view); }
  overlay(); pills(); watch(now);
}

// ---------- lagen over het beeld ----------
const show = (e, on) => { if (e.hidden === on) e.hidden = !on; };
function overlay() {
  const sc = S.scan, st = sc?.state, box = $('box'), tag = $('tag'), aim = $('aim'), p = sc?.pos, v = S.view; const steer = st === 'steer' || st === 'centered', green = st === 'framing' || st === 'ready';
  show(box, !!(steer && p && !sc.lost)); show(tag, !!(sc?.shot && (green || (steer && !sc.lost)))); aim.classList.toggle('on', green || (steer && !sc.lost)); aim.classList.toggle('green', green); tag.classList.toggle('green', green);
  if (p && steer) {
    const bw = p.w * v.z * W, bh = p.w * v.z * H, x = ((p.x - v.cx) * v.z + .5) * W, y = ((p.y - v.cy) * v.z + .5) * H; box.style.width = bw + 'px'; box.style.height = bh + 'px'; box.style.transform = `translate(${x - bw / 2}px,${y - bh / 2}px)`;
    const tw = tag.offsetWidth; tag.style.transform = `translate(${clamp(x - tw / 2, 4, W - tw - 4)}px,${y + bh / 2 + 10 > H - 26 ? clamp(y + bh / 2 - 32, 4, H - 26) : y + bh / 2 + 10}px)`; line(x, y);
  } else if (green) { const tw = tag.offsetWidth; tag.style.transform = `translate(${(W - tw) / 2}px,${H * .66 - 11}px)`; line(W / 2, H / 2); }
  const a = S.src.kind === 'scene' ? S.src.roll : roll, lv = $('level'), vis = settings.level && a != null && Math.abs(a) < 40; lv.toggleAttribute('hidden', !vis); if (vis) { $('levelBar').setAttribute('transform', `rotate(${(-a).toFixed(2)})`); lv.classList.toggle('flat', Math.abs(a) < .8); }
}
function line(x, y) { const cx = W / 2, cy = H / 2, l = $('aimLine'), far = Math.hypot(x - cx, y - cy) > 14; for (const [k, q] of [['x1', cx], ['y1', cy], ['x2', far ? x : cx], ['y2', far ? y : cy]]) l.setAttribute(k, q); $('aimCross').setAttribute('d', `M${cx - 8} ${cy}h16M${cx} ${cy - 8}v16`); }
let hintKey = null; export function hint(text, tone = '') { const k = tone + text; if (k === hintKey) return; hintKey = k; const h = $('hint'); h.className = tone; h.replaceChildren(...(text ? [text] : ['Tap ', icon('star'), ' to scan a new scene'])); }
function scanButton() { const st = S.scan?.state, b = $('bScan'), m = !st ? 'spark' : st === 'ready' ? 'redo2' : 'x'; if (b.dataset.m === m) return; b.dataset.m = m; b.className = 'round ' + { spark: '', redo2: 'r', x: 'x' }[m]; b.setAttribute('aria-label', { spark: 'Find my shot', redo2: 'Scan again', x: 'Cancel scan' }[m]); b.replaceChildren(icon(m)); }

// ---------- zoom ----------
const zoom = () => S.src.base * S.view.z; let pillKey = '';
const zt = (z) => z < 1 ? String(Math.round(z * 10) / 10).replace(/^0/, '') : String(z >= 10 ? Math.round(z) : Math.round(z * 10) / 10);
function pills() {
  const list = S.src.pills, z = zoom(); let on = 0; list.forEach((p, i) => { if (Math.abs(Math.log2(p / z)) < Math.abs(Math.log2(list[on] / z)) - 1e-6) on = i; }); if (list[0] < 1 && z < .95) on = 0;
  const exact = Math.abs(z / list[on] - 1) < .025, txt = exact ? zt(list[on]) + 'x' : zt(z) + '×', key = list.join() + on + txt; if (key === pillKey) return; pillKey = key; const box = $('pills');
  if (box.children.length !== list.length || box.dataset.l !== list.join()) { box.dataset.l = list.join(); box.replaceChildren(...list.map((p) => el('button', { type: 'button', onclick: () => zoomTo(p) }))); }
  [...box.children].forEach((b, i) => { b.textContent = i === on ? txt : zt(list[i]) + 'x'; b.classList.toggle('on', i === on); b.setAttribute('aria-pressed', i === on); b.setAttribute('aria-label', `Zoom ${b.textContent}`); });
}
export async function zoomTo(z) {
  if (S.busy || S.hold || !S.src) return; if (S.scan) cancelScan(false); const s = S.src; S.framed = null; const c = { cx: S.view.cx, cy: S.view.cy };
  if (s.kind === 'camera' && s.lenses.length > 1 && s.lensFor(z) !== s.base) { if (!await lens(s.lensFor(z))) return; setView(1, .5, .5); }
  const t = clamp(z / s.base, 1, 12); await glide({ z: t, cx: t === 1 ? .5 : c.cx, cy: t === 1 ? .5 : c.cy });
}
async function lens(base) { // andere cameralens, met bevroren beeld ertussen
  const s = S.src, old = s.base; freeze(); S.hold = true; try { await s.use(base); await s.next(); await wait(120); return true; } catch (e) { if (S.src === s && e.name !== 'AbortError') { try { await s.use(old); } catch { fallback(e); } } return false; } finally { S.hold = false; if (S.src === s && ready()) blit(vg, vcv.width, vcv.height, S.view); thaw(); }
}

// ---------- scan ----------
const alive = (sc) => S.scan === sc;
export async function startScan(retry = false) {
  if (S.busy || S.hold || !ready()) return; const s = S.src; if (S.scan) { S.scan.ctl.abort(); S.scan = null; } S.anim?.ok(false); S.anim = null;
  const sc = S.scan = { state: 'hold', ctl: new AbortController(), start: S.framed || { ...S.view, base: s.base }, retry }; $('start').hidden = true; hint('Hold still for best results', 'y'); scanButton();
  if (S.framed) { S.framed = null; if (s.kind === 'camera' && sc.start.base !== s.base && !await lens(sc.start.base)) { if (alive(sc)) cancelScan(false); return; } if (!alive(sc)) return; await glide(sc.start, 260); }
  await wait(420); if (!alive(sc) || !ready()) return;
  // sleutelbeeld: hier rekenen AI, tracker en "what i see" allemaal mee
  const v = { ...S.view }, a = S.shape; sc.tr = new Tracker(TW, TH); sc.tr.start(gray(), [v.cx, v.cy]); sc.lost = false;
  const r = s.rect(a), ww = clamp(Math.round(r.sw / v.z), 900, 1600); sc.wide = canvas(ww, ww / a); blit(sc.wide.getContext('2d'), sc.wide.width, sc.wide.height, v);
  sc.state = 'finding'; hint('Finding your shot…', 'y');
  const [shot] = await Promise.all([find(sc, v, a), (async () => { for (const n of [3, 2, 1]) { if (!alive(sc)) return; $('count').textContent = n; await wait(740); } if (alive(sc)) $('count').textContent = ''; })()]);
  if (!alive(sc)) return; if (sc.lost && s.kind !== 'photo' && !retry) { startScan(true); return; } // telefoon is intussen ergens anders op gericht
  sc.shot = shot; sc.first = { ...shot }; sc.key = v; sc.pos = { ...shot }; $('tag').textContent = shot.label; sc.since = performance.now(); sc.state = s.kind === 'photo' ? 'centered' : 'steer'; if (sc.state === 'centered') hint('Centered — framing up…', 'y'); measure(sc, 1);
}
async function find(sc, v, a) { // vraagt Claude; anders de compositie-engine op het toestel zelf
  const back = (q) => ({ ...q, x: v.cx + (q.x - .5) / v.z, y: v.cy + (q.y - .5) / v.z, w: q.w / v.z }); const sw = 96, sh = Math.round(96 / a), c = canvas(sw, sh), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(sc.wide, 0, 0, sw, sh); const px = g.getImageData(0, 0, sw, sh).data;
  if (S.src.kind === 'scene' && v.z < 1.01) { const q = S.src.shot(a); if (q) return q; }
  let got = null; if (ai.sample && !ai.off) { ai.error = null; try { const iw = a < 1 ? 840 : 1100, blob = await rulerImage(sc.wide, iw, Math.round(iw / a)); got = await Promise.race([askClaude(blob, { aspect: aspectText(), best: settings.best, signal: sc.ctl.signal }), wait(settings.best ? 60000 : 25000).then(() => null)]); } catch (e) { console.warn('scan', e); } if (!got && alive(sc)) { sc.ctl.abort(); sc.ctl = new AbortController(); toast(ai.error === 'rate_limited' ? 'Claude needs a break. Framed on your phone instead.' : 'Framed on your phone, without Claude.'); } }
  const local = got || compose(px, sw, sh); const tip = lightTip(px); return back({ x: local.x, y: local.y, w: local.w, label: local.label || 'strongest frame', tip: local.tip || tip });
}
function measure(sc, k = .6) { const q = sc.shot, m = sc.tr.map(q.x, q.y), s = sc.tr.scaleAt(q.x, q.y), p = sc.pos; if (!m.every(Number.isFinite) || !(s > .3 && s < 3)) return; p.x += (m[0] - p.x) * k; p.y += (m[1] - p.y) * k; p.w += (q.w * s - p.w) * k * .5; }
function follow(sc, now, dt) {
  if (sc.tr && now - (sc.last || 0) > 26) { sc.last = now; if (S.src.kind !== 'photo') { const u = sc.tr.update(gray()); sc.ok = u.ok; sc.lost = u.lost > 12; } else sc.ok = true; if (sc.shot && sc.ok) { const o = { ...sc.pos }; measure(sc); sc.speed = (sc.speed || 0) * .7 + .3 * Math.hypot(sc.pos.x - o.x, sc.pos.y - o.y) * S.view.z; } }
  if (!sc.shot) return; const v = S.view, p = sc.pos, dx = (p.x - v.cx) * v.z, dy = (p.y - v.cy) * v.z, t = now - sc.since, off = Math.max(Math.abs(dx), Math.abs(dy)), near = slack(p.w); const to = (s) => { sc.state = s; sc.since = now; scanButton(); };
  if (sc.state === 'steer') {
    if (sc.lost) { hint('Lost it — point back at your scene', 'y'); if (t > 9000) { cancelScan(); toast('Lost the scene. Scan again.'); } return; }
    if (off < near && t > 500) { to('centered'); hint('Centered — framing up…', 'y'); } else hint(Math.abs(dx) >= Math.abs(dy) ? `Move your phone ${dx > 0 ? 'right' : 'left'}` : `Move your phone ${dy > 0 ? 'down' : 'up'}`, 'y');
    if (S.src.kind === 'scene' && t > 650 && !S.drag) { const r = S.src.rect(S.shape); S.src.push(13 * dx * r.sw, 13 * dy * r.sh, dt); }
  } else if (sc.state === 'centered') {
    if (S.src.kind === 'scene' && !S.drag) { const r = S.src.rect(S.shape); S.src.push(13 * dx * r.sw, 13 * dy * r.sh, dt); }
    if (S.src.kind !== 'photo' && (off > near + .05 || sc.lost)) to('steer'); else if (t > (S.src.kind === 'photo' ? 1000 : 750)) { sc.from = { ...v }; sc.z = clamp(1 / p.w, v.z, 12); to('framing'); hint('Framing your shot…', 'g'); }
  } else if (sc.state === 'framing' && !sc.swap) {
    const e = ease(clamp(t / 950, 0, 1)), f = sc.from; setView(f.z * Math.pow(sc.z / f.z, e), f.cx + (p.x - f.cx) * e, f.cy + (p.y - f.cy) * e);
    if (t >= 1000) { sc.swap = true; sharpen(sc).finally(() => { if (!alive(sc)) return; sc.swap = false; to('ready'); sc.steady = 0; S.framed = sc.start; hint(sc.shot.tip, 'g'); }); }
  } else if (sc.state === 'ready') {
    if (sc.tr && !sc.lost) setView(v.z, v.cx + (p.x - v.cx) * .8, v.cy + (p.y - v.cy) * .8); const n = S.view, away = Math.max(Math.abs(p.x - n.cx), Math.abs(p.y - n.cy)) * n.z;
    sc.steady = away < .06 && (sc.speed || 0) < .02 ? sc.steady + dt : 0; if (sc.lost || away > .3) { S.scan = null; hint(''); scanButton(); return; } // bewust weggedraaid: laat los, houd de zoom
    if (settings.auto && !S.busy && !S.drag && t > 1000 && sc.steady > .35) capture();
  }
}
/** Hoe precies moet je richten? Strenger als de hoofdlens straks weinig marge rond de uitsnede heeft. */
function slack(w) { const s = S.src; if (s.kind !== 'camera' || s.base >= 1 || !s.lenses.some((l) => l.base === 1) || w * 2 > .97) return .08; return clamp((1 - w / s.base) * s.base / 2 * .8, .028, .08); }
/** Van de ultragroothoek naar de scherpere hoofdlens, en het doel daar terugvinden. Lukt dat niet, dan blijft de digitale zoom. */
async function sharpen(sc) {
  const s = S.src; if (s.kind !== 'camera' || s.base >= 1 || !s.lenses.some((l) => l.base === 1) || sc.z * s.base < 1) return; const p = { ...sc.pos }, k = 1 / s.base, tw = p.w * k, mw = 96, mh = Math.round(96 / S.shape), part = .68;
  const pats = [.92, .96, 1, 1.04, 1.08].map((q) => { const w = Math.round(part * tw * mw * q), h = Math.round(w / S.shape); if (w >= mw - 2 || h >= mh - 2) return null; const c = canvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); blit(g, w, h, { z: 1 / (p.w * part), cx: p.x, cy: p.y }); return { q, w, h, d: grayOf(g, w, h) }; }).filter(Boolean); if (!pats.length) return;
  const was = { ...S.view }; freeze(); S.hold = true; try {
    await s.use(1); await s.next(); await wait(260); if (!alive(sc)) return; await s.next(); const c = canvas(mw, mh), g = c.getContext('2d', { willReadFrequently: true }); blit(g, mw, mh); const full = grayOf(g, mw, mh), key = gray(); let best = null;
    for (const m of pats) { const f = findPatch(full, mw, mh, m.d, m.w, m.h); if (!best || f.score > best.score) best = { ...f, m }; }
    if (best.score < .72) throw new Error('niet teruggevonden'); const w = Math.min(.98, tw * best.m.q), x = (best.x + best.m.w / 2) / mw, y = (best.y + best.m.h / 2) / mh; sc.tr = new Tracker(TW, TH); sc.tr.start(key, [x, y]); sc.last = 0; sc.shot = { ...sc.shot, x, y, w }; sc.pos = { x, y, w }; sc.lost = false; setView(1 / w, x, y); if (Math.max(Math.abs(S.view.cx - x), Math.abs(S.view.cy - y)) / w > .05) throw new Error('doel te ver uit het midden');
  } catch (e) { if (S.src === s && e.name !== 'AbortError') { try { if (s.base !== .5) { await s.use(.5); await s.next(); } sc.tr = null; S.view = was; } catch (e2) { fallback(e2); } } } finally { S.hold = false; if (S.src === s && ready()) blit(vg, vcv.width, vcv.height, S.view); thaw(); }
}
export function cancelScan(back = true) { const sc = S.scan; S.scan = null; $('count').textContent = ''; if (sc) { sc.ctl.abort(); if (back && !S.hold && S.src) home(sc.start); } hint(''); scanButton(); if (S.src?.kind === 'scene' && !S.busy) $('start').hidden = false; }
async function home(v) { S.framed = null; const s = S.src; if (s.kind === 'camera' && v.base !== s.base && s.lenses.some((l) => l.base === v.base)) { if (!await lens(v.base)) return; setView(1, .5, .5); } await glide({ z: v.z, cx: v.cx, cy: v.cy }); }

// ---------- modus ----------
export function setMode(mode) {
  if (S.busy || mode === settings.mode) return; if (S.scan) cancelScan(false); closeMenus(); setSetting('mode', mode); S.framed = S.after = null; hint(''); refresh(); if (S.src) { layout(); setView(1, .5, .5); }
}
/** Gewone camera: wat je ziet gaat zo de galerij in. */
async function snapPhoto() {
  S.busy = true; $('bShot').disabled = true; closeMenus(); $('start').hidden = true; const s = S.src, v = { ...S.view }; let lit = false;
  try {
    if (settings.flash && s.torch) { lit = await s.light(true); if (lit) await wait(420); }
    const b = $('blink'); b.classList.remove('go'); void b.offsetWidth; b.classList.add('go'); navigator.vibrate?.(12);
    const r = s.rect(S.shape), pw = clamp(Math.round(r.sw / v.z), 1080, 2400), ph = Math.round(pw / S.shape), img = canvas(pw, ph); blit(img.getContext('2d'), pw, ph, v); if (lit) { s.light(false); lit = false; }
    const now = Date.now(), blob = await toBlob(img), t = canvas(132, 132), side = Math.min(pw, ph); t.getContext('2d').drawImage(img, (pw - side) / 2, (ph - side) / 2, side, side, 0, 0, 132, 132); const thumb = t.toDataURL('image/jpeg', .8);
    const kept = await store.put({ id: now.toString(36) + Math.random().toString(36).slice(2, 6), created: now, raw: false, label: '', kind: 'shot', orig: blob, out: blob, thumb, edit: fromLook('original'), w: pw, h: ph });
    $('bRoll').style.backgroundImage = `url("${thumb}")`; if (!kept) toast('Saved for this visit only. Download it to keep it.', 4200);
  } catch (e) { console.warn('photo', e); toast('That photo didn’t come through. Try again.'); } finally { if (lit) s.light(false); $('bShot').disabled = false; S.busy = false; if (s.kind === 'scene' && S.src === s) $('start').hidden = false; }
}

// ---------- afdrukken ----------
export async function capture() {
  if (S.busy || S.hold || !ready()) return; if (photoMode()) return snapPhoto(); S.busy = true; $('bShot').disabled = true; closeMenus(); const sc = S.scan, framed = sc?.state === 'ready' ? sc : null; if (sc && !framed) cancelScan(false); $('start').hidden = true; const raw = settings.raw, s = S.src, v = { ...S.view }; let lit = false;
  try {
    if (settings.flash && s.torch) { lit = await s.light(true); if (lit) await wait(420); }
    const b = $('blink'); b.classList.remove('go'); void b.offsetWidth; b.classList.add('go'); $('devText').textContent = raw ? 'Developing RAW' : 'Developing'; $('dev').hidden = false; navigator.vibrate?.(12); const t0 = performance.now();
    const r = s.rect(S.shape), pw = clamp(Math.round(r.sw / v.z), 1080, raw && s.kind === 'camera' ? 1800 : 2400), ph = Math.round(pw / S.shape); let img;
    if (raw && s.kind === 'camera') img = await merge(pw, ph, v); else { img = canvas(pw, ph); blit(img.getContext('2d'), pw, ph, v); }
    if (lit) { s.light(false); lit = false; } await wait(Math.max(0, (raw ? 1080 : 380) - (performance.now() - t0)));
    const shot = { img, raw, label: framed?.shot.label || '', wide: framed ? wideShot(framed) : null }; S.scan = null; S.framed = null; S.after = framed?.start || null; onShot(shot);
  } catch (e) { console.warn('capture', e); toast('That photo didn’t come through. Try again.'); if (S.src?.kind === 'scene') $('start').hidden = false; } finally { if (lit) s.light(false); $('dev').hidden = true; $('bShot').disabled = false; S.busy = false; hint(''); scanButton(); }
}
/** "RAW": lijnt tot 8 videobeelden uit en middelt ze, met uitsluiting van bewegende delen. Minder ruis, zuiverder kleur. */
async function merge(w, h, v) {
  const s = S.src, c = canvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); blit(g, w, h, v); const ref = g.getImageData(0, 0, w, h), R = ref.data, n = w * h, sum = new Uint16Array(n * 3), cnt = new Uint8Array(n).fill(1); for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) { sum[k] = R[j]; sum[k + 1] = R[j + 1]; sum[k + 2] = R[j + 2]; }
  const a = S.shape, sw = 192, sh = Math.round(192 / a), q = canvas(sw, sh), qg = q.getContext('2d'), tr = new Tracker(sw, sh); qg.drawImage(c, 0, 0, sw, sh); if (tr.start(grayOf(qg, sw, sh)) < 12) return c; const t0 = performance.now();
  for (let i = 0; i < 7 && performance.now() - t0 < 1700; i++) {
    await s.next(); if (S.src !== s || !ready()) break; blit(qg, sw, sh, v); const u = tr.update(grayOf(qg, sw, sh)); if (!u.ok || u.quality < .3) continue;
    const o = tr.map(.5, .5), x = tr.map(.75, .5), y = tr.map(.5, .75), m = [(x[0] - o[0]) * 4, (x[1] - o[1]) * 4 * h / w, (y[0] - o[0]) * 4 * w / h, (y[1] - o[1]) * 4], tx = o[0] * w - m[0] * w / 2 - m[2] * h / 2, ty = o[1] * h - m[1] * w / 2 - m[3] * h / 2, d = m[0] * m[3] - m[1] * m[2]; if (!(d > .8 && d < 1.25) || Math.hypot(o[0] - .5, o[1] - .5) > .12) continue;
    g.putImageData(ref, 0, 0); blit(g, w, h, v, [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * ty - m[3] * tx) / d, (m[1] * tx - m[0] * ty) / d]); const D = g.getImageData(0, 0, w, h).data;
    for (let p = 0, j = 0, k = 0; p < n; p++, j += 4, k += 3) { const e = Math.abs(D[j] - R[j]) + Math.abs(D[j + 1] - R[j + 1]) + Math.abs(D[j + 2] - R[j + 2]); if (e < 60) { sum[k] += D[j]; sum[k + 1] += D[j + 1]; sum[k + 2] += D[j + 2]; cnt[p]++; } }
    S.merged = i + 2;
  }
  for (let p = 0, j = 0, k = 0; p < n; p++, j += 4, k += 3) { const m = cnt[p], q2 = m >> 1; R[j] = (sum[k] + q2) / m; R[j + 1] = (sum[k + 1] + q2) / m; R[j + 2] = (sum[k + 2] + q2) / m; } g.putImageData(ref, 0, 0); return c;
}
function wideShot(sc) { // de "What i see / what i take"-foto
  const c = canvas(sc.wide.width, sc.wide.height), g = c.getContext('2d'), w = c.width, h = c.height, q = sc.first || sc.shot; g.drawImage(sc.wide, 0, 0); const k = sc.key || { z: 1, cx: .5, cy: .5 }, bw = q.w * k.z * w, bh = q.w * k.z * h, x = ((q.x - k.cx) * k.z + .5) * w - bw / 2, y = ((q.y - k.cy) * k.z + .5) * h - bh / 2;
  g.strokeStyle = '#ffcf0d'; g.lineWidth = w * .0075; g.beginPath(); if (g.roundRect) g.roundRect(x, y, bw, bh, w * .012); else g.rect(x, y, bw, bh); g.stroke();
  const text = (t, tx, ty, size, align) => { g.font = `italic 700 ${size}px "Helvetica Neue", Inter, Arial, sans-serif`; g.textAlign = align; g.textBaseline = 'alphabetic'; const tw = g.measureText(t).width, lx = align === 'center' ? tx - tw / 2 : tx, d = g.getImageData(clamp(lx, 0, w - 2) | 0, clamp(ty - size, 0, h - 2) | 0, Math.max(1, Math.min(w - lx, tw) | 0), Math.max(1, size | 0)).data; let s = 0, n = 0; for (let i = 0; i < d.length; i += 64) { s += d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11; n++; } const dark = s / n < 88; g.fillStyle = dark ? '#fff' : '#111'; g.shadowColor = dark ? '#0008' : '#fff6'; g.shadowBlur = size * .12; g.fillText(t, tx, ty); g.shadowBlur = 0; };
  const above = y > h * .09, small = w * .062, big = w * .084; text('what i take', clamp(x + bw / 2, w * .19, w * .81), above ? y - w * .028 : Math.min(h - 10, y + bh + small * 1.05), small, 'center'); const top = !(y - small * 1.8 < h * .19 && x < w * .52); text('What i see', w * .06, top ? h * .19 : h * .94, big, 'left'); return c;
}

// ---------- menu's ----------
const menus = [['mAspect', 'bAspect'], ['mLook', 'bLook'], ['mMore', 'bMore']];
export function closeMenus(focus) { for (const [m, b] of menus) if (!$(m).hidden) { $(m).hidden = true; $(b).setAttribute('aria-expanded', 'false'); if (focus) $(b).focus(); } }
const item = (label, on, fn, pre) => el('button', { type: 'button', role: 'menuitemradio', 'aria-checked': !!on, className: on ? 'on' : '', onclick: fn }, pre || null, label, icon('check', 'ck'));
const toggle = (label, key, pre, fn) => { const b = el('button', { type: 'button', className: 't', role: 'menuitemcheckbox', 'aria-checked': !!settings[key] }, pre || null, label, el('i', { className: 'sw' })); b.onclick = () => { setSetting(key, !settings[key]); b.setAttribute('aria-checked', settings[key]); refresh(); fn?.(); }; return b; };
const act = (label, ic, fn) => el('button', { type: 'button', className: 't', role: 'menuitem', onclick: () => { closeMenus(); fn(); } }, icon(ic), label);
const shape = (r, s = 13) => { const i = el('i', { className: 'ar' }), a = RATIO[r]; i.style.width = Math.round(s * Math.min(1, a / .8)) + 'px'; i.style.height = Math.round(s * Math.min(1, a / .8) / a) + 'px'; return i; };
const build = {
  mAspect: () => [el('h2', { textContent: 'Aspect ratio' }), ...Object.keys(RATIO).map((r) => item(r, ratio() === r, () => { setSetting(ratioKey(), r); if (S.scan) cancelScan(false); layout(); setView(1, .5, .5); S.framed = null; refresh(); fill('mAspect'); }, shape(r))), photoMode() ? null : el('hr'), photoMode() ? null : toggle('ProRAW', 'raw', icon('aperture'))].filter(Boolean),
  mLook: () => [el('h2', { textContent: 'Look for new photos' }), ...LOOKS.map((l) => item(l.name[0] + l.name.slice(1).toLowerCase(), settings.look === l.id, () => { setSetting('look', l.id); fill('mLook'); }))],
  mMore: () => { const best = el('button', { type: 'button', className: 't' }, icon('spark'), 'Claude aims', el('span', { className: 'seg', textContent: settings.best ? 'Best' : 'Fast' })); best.onclick = () => { setSetting('best', !settings.best); fill('mMore'); $('mMore').querySelector('.seg').parentNode.focus(); };
    return [photoMode() ? null : toggle('Auto capture', 'auto'), toggle('Grid', 'grid'), toggle('Level', 'level'), photoMode() ? null : toggle('Keep the wide shot', 'wide'), inClaude() && !photoMode() ? best : null, el('hr'), act('Pick a photo', 'photo', () => $('file').click()), S.src?.kind === 'camera' ? act('Flip camera', 'flip', flip) : act('Turn on camera', 'flip', () => startCamera()), S.src?.kind !== 'scene' ? act('Demo scene', 'palm', showScene) : null, ...onlineMenu(closeMenus), el('p', { textContent: 'ProRAW here merges 8 frames for less noise. A web page can’t reach the sensor’s own RAW file.' }), inClaude() ? el('claude-share') : null].filter(Boolean); },
};
const fill = (m) => $(m).replaceChildren(...build[m]());
function openMenu(m, b) { const was = !$(m).hidden; closeMenus(); if (was) return; fill(m); $(m).hidden = false; $(b).setAttribute('aria-expanded', 'true'); $(m).querySelector('button')?.focus({ preventScroll: true }); }
function refresh() {
  const photo = photoMode(), raw = settings.raw && !photo; $('arText').textContent = ratio(); $('rawTag').textContent = raw ? 'RAW' : 'JPG'; $('rawTag').style.color = raw ? '' : '#8b8b90'; $('cam').classList.toggle('photo', photo); $('bScan').hidden = photo; $('bFlip').hidden = !photo || S.src?.kind !== 'camera'; for (const b of $('modes').children) b.setAttribute('aria-pressed', b.dataset.mode === settings.mode); $('bAspect').firstElementChild.replaceWith(shape(ratio(), 14)); $('grid').hidden = !settings.grid;
  const f = settings.flash && S.src?.torch; $('bFlash').replaceChildren(icon(f ? 'flash' : 'flash-off')); $('bFlash').style.color = f ? 'var(--y)' : ''; $('bFlash').setAttribute('aria-pressed', !!f); $('bFlash').setAttribute('aria-label', f ? 'Flash on' : 'Flash off');
}

// ---------- bronnen ----------
function setSource(s) { if (S.scan) cancelScan(false); if (S.src && S.src !== s && S.src.kind === 'camera') S.src.stop(); S.src = s; S.framed = S.after = null; S.anim = null; layout(); setView(1, .5, .5); $('start').hidden = s.kind !== 'scene'; $('bShot').disabled = $('bScan').disabled = false; hint(''); scanButton(); refresh(); }
export async function showScene() { try { scene ||= await SceneSource.load('assets/scene.jpg'); setSource(scene); } catch (e) { console.warn(e); $('startText').textContent = 'Turn on your camera or pick a photo to begin.'; } }
const why = (e) => ({ NotAllowedError: inClaude() ? 'The camera is blocked here. Allow it for this page, open the page in Safari or Chrome, or pick a photo.' : 'The camera is blocked. Allow it in your browser settings, or pick a photo.', NotFoundError: 'No camera found. Pick a photo instead.', NotReadableError: 'Another app is using the camera. Close it and try again.', InsecureError: 'The camera only works over https. Pick a photo instead.' }[e?.name] || 'The camera didn’t start. Try again, or pick a photo.');
function fallback(e) { console.warn('camera', e?.name, e?.message); $('startText').textContent = why(e); if (S.src?.kind === 'camera' || !S.src) showScene(); else $('start').hidden = false; toast(why(e), 5200); }
const flag = (v) => { try { if (v === undefined) { const t = +sessionStorage.getItem('aimbot.want'); sessionStorage.removeItem('aimbot.want'); return t && Date.now() - t < 180000; } v ? sessionStorage.setItem('aimbot.want', Date.now()) : sessionStorage.removeItem('aimbot.want'); } catch { return false; } };
let opening = null;
export function startCamera(facing) {
  return opening ||= (async () => {
    const b = $('bCam'); b.disabled = true; b.textContent = 'Starting…'; const c = S.src?.kind === 'camera' ? S.src : new CameraSource($('video')); let sensors; try {
      sensors = motion(); flag(true); // toestemming geven herlaadt de artifactpagina; daarna gaan we vanzelf verder
      const p = await use('permissions', 1500); if (p?.request) { const st = await Promise.resolve(p.state?.('camera')).catch(() => null); if (st !== 'unavailable') await Promise.race([Promise.resolve(p.request(['camera', 'motion'])).catch(() => {}), wait(60000)]); }
      if (S.src === c) { freeze(); S.hold = true; } await c.open(facing); flag(false); setSource(c); try { localStorage.setItem('aimbot.cam', '1'); } catch { /* geen opslag */ } await sensors; return true;
    } catch (e) { setTimeout(() => flag(false), 4000); if (e?.name === 'AbortError') return false; c.stop(); fallback(e); return false; } finally { S.hold = false; thaw(); b.disabled = false; b.textContent = 'Turn on camera'; opening = null; }
  })();
}
const flip = () => startCamera(S.src.facing === 'user' ? 'environment' : 'user');
export async function openPhoto(file) { if (!file) return; toast('Opening your photo…', 1200); try { const c = await fromBlob(file); setMode('aim'); setSource(new PhotoSource(c)); await wait(350); startScan(); } catch (e) { console.warn(e); toast('That file didn’t open. Try a JPEG or PNG.'); } }
let nextCheck = 0, healing = false;
function watch(now) { if (now < nextCheck || S.src.kind !== 'camera' || S.hold || opening || healing) return; nextCheck = now + 1000; if (!S.src.live || S.src.el.paused) { healing = true; S.src.resume().catch((e) => { if (e?.name !== 'AbortError' && document.visibilityState === 'visible') { S.src?.stop?.(); fallback(e); } }).finally(() => { healing = false; }); } }

/** Waterpas uit de zwaartekrachtsensor. iOS vraagt daar toestemming voor, vanuit een tik. */
const iOS = typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function';
async function motion() {
  if (sensorOn || typeof DeviceMotionEvent === 'undefined') return; try { if (iOS && await DeviceMotionEvent.requestPermission() !== 'granted') return; } catch { return; } if (sensorOn) return; sensorOn = true;
  addEventListener('devicemotion', (e) => { const g = e.accelerationIncludingGravity; if (!g || g.x == null) return; const k = iOS ? -1 : 1, x = g.x * k, y = g.y * k; if (Math.hypot(x, y) < 2.5) { roll = null; return; } let a = Math.atan2(-x, y) * 180 / Math.PI - (screen.orientation?.angle ?? window.orientation ?? 0); a = ((a + 180) % 360 + 360) % 360 - 180; roll = roll == null || Math.abs(a - roll) > 25 ? a : roll + (a - roll) * .2; });
}

// ---------- starten ----------
export function setActive(on) { S.active = on; clearTimeout(S.sleep); if (on) { layout(); last = 0; if (S.after) { const v = S.after; S.after = null; home(v); } if (S.src?.kind === 'scene') $('start').hidden = false; nextCheck = 0; } else if (S.src?.kind === 'camera') S.sleep = setTimeout(() => S.src?.kind === 'camera' && S.src.stop(), 45000); }
export async function initCamera(shot) {
  onShot = shot; new ResizeObserver(layout).observe($('stage')); layout(); refresh(); hint(''); scanButton();
  for (const [m, b] of menus) $(b).onclick = (e) => { e.stopPropagation(); openMenu(m, b); };
  addEventListener('pointerdown', (e) => { if (!e.target.closest?.('.menu,#bAspect,#bLook,#bMore')) closeMenus(); });
  $('bShot').onclick = capture; $('bScan').onclick = () => { if (iOS && !sensorOn && S.src?.kind === 'camera') motion(); const st = S.scan?.state; if (st && st !== 'ready') cancelScan(); else startScan(); };
  $('bFlip').onclick = () => { if (S.src?.kind === 'camera') flip(); }; for (const b of $('modes').children) b.onclick = () => setMode(b.dataset.mode);
  $('bCam').onclick = () => startCamera(); $('bPick').onclick = () => $('file').click(); $('file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; openPhoto(f); };
  $('bFlash').onclick = () => { if (!S.src?.torch) { toast(S.src?.kind === 'camera' ? 'This camera has no flash the browser can use.' : 'Turn on your camera to use the flash.'); return; } setSetting('flash', !settings.flash); refresh(); };
  gestures(); addEventListener('keydown', keys); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') nextCheck = 0; }); requestAnimationFrame(loop);
  const drop = (e) => { e.preventDefault(); if (e.type === 'drop' && S.active) openPhoto([...e.dataTransfer.files].find((f) => f.type.startsWith('image/'))); }; addEventListener('dragover', drop); addEventListener('drop', drop);
  await showScene(); const want = flag(); if (want) startCamera(); else { let ok = false; try { ok = localStorage.getItem('aimbot.cam') === '1' && (await navigator.permissions.query({ name: 'camera' })).state === 'granted'; } catch { /* onbekend: wacht op een tik */ } if (ok && S.src?.kind === 'scene' && !S.scan) startCamera(); }
  use('permissions', 60000).then(async (p) => { const st = await Promise.resolve(p?.state?.('camera')).catch(() => null); if (st === 'unavailable' && S.src?.kind !== 'camera') { $('startText').textContent = 'The live camera needs Safari or Chrome. Here you can pick or take a photo.'; $('bCam').hidden = true; $('bPick').className = 'yellow'; } });
}
function keys(e) { if (!S.active || e.metaKey || e.ctrlKey || e.altKey || $('dlg').open) return; if (e.key === 'Escape') { if (menus.some(([m]) => !$(m).hidden)) closeMenus(true); else if (S.scan) cancelScan(); return; } if (e.target.closest?.('button,input,.menu')) return; if (e.key === ' ') { e.preventDefault(); capture(); } else if ((e.key === 's' || e.key === 'S') && !photoMode()) $('bScan').click(); }
function gestures() { // slepen beweegt de demotelefoon of het ingezoomde beeld; knijpen en scrollen zoomt
  const f = $('finder'), pts = new Map(); let pinch = null; const pan = (dx, dy) => { if (S.src.kind === 'scene') S.src.drag(dx / W / S.view.z, dy / H / S.view.z, S.shape); else if (S.view.z > 1.01 && !S.scan) setView(S.view.z, S.view.cx - dx / W / S.view.z, S.view.cy - dy / H / S.view.z); };
  f.addEventListener('pointerdown', (e) => { if (e.target.closest('button') || S.busy) return; f.setPointerCapture?.(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); S.drag = true; if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: S.view.z }; if (S.scan) cancelScan(false); S.anim?.ok(false); S.anim = null; } });
  f.addEventListener('pointermove', (e) => { const o = pts.get(e.pointerId); if (!o || S.busy || S.hold) return; pts.set(e.pointerId, [e.clientX, e.clientY]); if (pinch && pts.size === 2) { const [a, b] = [...pts.values()]; pinch.want = pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.max(20, pinch.d); setView(pinch.want, S.view.cx, S.view.cy); } else if (pts.size === 1) pan(e.clientX - o[0], e.clientY - o[1]); });
  const up = (e) => { if (!pts.delete(e.pointerId)) return; if (!pts.size) S.drag = false; if (pinch && pts.size < 2) { const w = pinch.want; pinch = null; const s = S.src; if (w && s.kind === 'camera' && s.lenses.length > 1) { if (s.base === 1 && w < .9) zoomTo(.5); else if (s.base < 1 && zoom() >= 1) zoomTo(zoom()); } } }; for (const t of ['pointerup', 'pointercancel']) f.addEventListener(t, up);
  f.addEventListener('wheel', (e) => { e.preventDefault(); if (S.busy || S.hold || !S.src) return; if (S.scan) cancelScan(false); setView(S.view.z * Math.exp(-clamp(e.deltaY, -60, 60) * .005), S.view.cx, S.view.cy); }, { passive: false });
}
