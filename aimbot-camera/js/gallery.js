// Galerij: vegen tussen foto's, downloaden, delen, bewerken, verwijderen.
import * as store from './store.js';
import { fromBlob } from './develop.js';
import { $, el, clamp, toast, ask, download, inClaude } from './ui.js';

let photos = [], urls = new Map(), at = 0, go = {}; const cur = () => photos[at];
const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); const name = (p) => { const d = new Date(p.created), z = (n) => String(n).padStart(2, '0'); return `aimbot-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}${p.kind === 'wide' ? '-wide' : ''}.jpg`; };
const url = (p) => { const k = p.id, o = urls.get(k); if (o?.blob === p.out) return o.u; if (o) URL.revokeObjectURL(o.u); const u = URL.createObjectURL(p.out); urls.set(k, { blob: p.out, u }); return u; };

export async function lastThumb() { const l = await store.list(); return l.at(-1)?.thumb || ''; }
export async function openGallery(id) {
  photos = await store.list(); at = id ? Math.max(0, photos.findIndex((p) => p.id === id)) : photos.length - 1; const pg = $('pager');
  for (const [k, o] of urls) if (!photos.some((p) => p.id === k)) { URL.revokeObjectURL(o.u); urls.delete(k); }
  pg.replaceChildren(...photos.map((p) => el('div', {}, el('img', { alt: p.kind === 'wide' ? `Wide view${p.label ? ` with ${p.label} marked` : ''}` : p.label || 'Photo', loading: 'lazy', decoding: 'async', width: p.w, height: p.h, src: url(p) })))); pg.scrollLeft = at * pg.clientWidth; title();
}
function title() { const p = cur(), none = !p; $('gTitle').textContent = none ? 'Photos' : day(p.created) + (p.raw ? '  ·  RAW' : ''); $('gEmpty').hidden = !none; $('gFoot').style.visibility = none ? 'hidden' : ''; $('gSave').disabled = $('gDel').disabled = none; $('gSave').style.visibility = $('gDel').style.visibility = none ? 'hidden' : ''; }
const show = (i, smooth = true) => { const pg = $('pager'); pg.scrollTo({ left: clamp(i, 0, photos.length - 1) * pg.clientWidth, behavior: smooth ? 'smooth' : 'instant' }); };

async function save() { const p = cur(); if (!p) return; const r = await download(p.out, name(p)); if (r) toast('Photo ready on your device'); else if (r === null) share(p, 'save'); }
async function share(p, to) {
  if (!p) return; const file = new File([p.out], name(p), { type: 'image/jpeg' });
  if (!inClaude() && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e?.name === 'AbortError') return; } }
  const text = to === 'instagram' ? 'Press and hold the photo to save it, then start a new post in Instagram.' : 'Press and hold the photo to copy, save or share it.'; const acts = [];
  acts.push({ label: 'Download', cls: 'yellow', keep: async () => { const r = await download(p.out, name(p)); if (r === null) toast('Downloads aren’t available here. Press and hold the photo.'); } });
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') acts.push({ label: 'Copy photo', keep: async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png(p.out) })]); toast('Photo copied'); } catch { toast('Copying isn’t allowed here. Press and hold the photo.'); } } });
  acts.push({ label: 'Close', value: null }); await ask({ title: to === 'instagram' ? 'Post to Instagram' : to === 'save' ? 'Save photo' : 'Share photo', text, body: el('img', { src: url(p), alt: 'Your photo' }), acts });
}
const png = async (blob) => { const c = await fromBlob(blob, 2400); return new Promise((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error('png')), 'image/png')); };
async function remove() { const p = cur(); if (!p || !await ask({ title: 'Delete this photo?', text: 'You can’t get it back.', acts: [{ label: 'Delete photo', value: true, cls: 'red' }, { label: 'Keep it', value: false }] })) return; await store.del(p.id); const n = photos[at + 1] || photos[at - 1]; await openGallery(n?.id); }
async function edit() { const p = cur(); if (!p) return; try { go.edit({ img: await fromBlob(p.orig), raw: p.raw, label: p.label, rec: p }); } catch (e) { console.warn(e); toast('This photo didn’t open. Try again.'); } }

export function initGallery(nav) {
  go = nav; const pg = $('pager'); $('gBack').onclick = () => go.back(); $('gSave').onclick = save; $('gDel').onclick = remove; $('gEdit').onclick = edit; $('gShare').onclick = () => share(cur(), 'share'); $('gInsta').onclick = () => share(cur(), 'instagram');
  pg.addEventListener('scroll', () => { if (!pg.clientWidth || !photos.length) return; const i = clamp(Math.round(pg.scrollLeft / pg.clientWidth), 0, photos.length - 1); if (i !== at) { at = i; title(); } }, { passive: true });
  new ResizeObserver(() => { if (pg.clientWidth && photos.length) show(at, false); }).observe(pg);
  addEventListener('keydown', (e) => { if ($('gal').hidden || $('dlg').open) return; if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); show(at + (e.key === 'ArrowRight' ? 1 : -1)); } else if (e.key === 'Escape') go.back(); });
}
