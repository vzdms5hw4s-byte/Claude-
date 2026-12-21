// Alle API-routes. De opslag komt van buiten, zodat de tests zonder Vercel draaien.
import { scryptSync, timingSafeEqual, randomBytes } from 'node:crypto';
import { cookie, makeToken, readToken } from './token.js';

export const KEEP_DAYS = 90, MAX_VISITS = 1000, MAX_PHOTOS = 300, MAX_BYTES = 3e6;
export const hash = (pass, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(String(pass).trim().normalize('NFC'), salt, 32).toString('hex')}`;
const matches = (pass, h) => { const [salt, want] = h.split(':'); return timingSafeEqual(scryptSync(String(pass).trim().normalize('NFC'), salt, 32), Buffer.from(want, 'hex')); };
const DUMMY = hash('niemand');

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const setCookie = (name, value, days) => ({ 'Set-Cookie': `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.round(days * 86400)}` });
const head = (req, n) => { const v = req.headers.get(n) || ''; try { return decodeURIComponent(v).slice(0, 80); } catch { return v.slice(0, 80); } };
export function device(ua = '') {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Android [\d.]+; (?!K\))([^;)]+?)(?: Build|\))/.exec(ua)?.[1] || 'Android') : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'Onbekend';
  const app = /EdgA?\/|EdgiOS/.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /OPR\//.test(ua) ? 'Opera' : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'browser';
  return `${os} · ${app}`.slice(0, 80);
}
const ID = /^[\w-]{1,40}$/, path = (p) => `photos/${p.user}/${p.id}.jpg`;

export function createApi({ store, env, now = Date.now }) {
  const fails = new Map(), users = () => JSON.parse(env.USERS || '{}');
  const blocked = (ip) => { const f = fails.get(ip); if (f && now() - f.t > 600e3) fails.delete(ip); return (fails.get(ip)?.n || 0) >= 10; };
  const failed = (ip) => { if (fails.size > 5000) fails.clear(); const f = fails.get(ip) || { n: 0, t: now() }; f.n++; fails.set(ip, f); };
  const trim = (log) => { const old = now() - KEEP_DAYS * 864e5; log.visits = log.visits.filter((v) => v.last > old).slice(-MAX_VISITS); };

  async function route(req) {
    const url = new URL(req.url), at = `${req.method} ${url.pathname.replace(/\/$/, '')}`, ip = head(req, 'x-real-ip') || head(req, 'x-forwarded-for').split(',')[0].trim() || 'onbekend';
    if (req.method !== 'GET') { const o = req.headers.get('origin'); if (!o || new URL(o).host !== (req.headers.get('host') || url.host)) return json({ error: 'origin' }, 403); }
    const body = async () => { try { return await req.json() || {}; } catch { return {}; } };

    if (at === 'POST /api/login') {
      if (blocked(ip)) return json({ error: 'wait' }, 429); const b = await body(), name = String(b.user || '').trim().toLowerCase(), all = users(), h = Object.hasOwn(all, name) ? all[name] : null;
      if (!matches(b.pass || '', h || DUMMY) || !h) { failed(ip); return json({ error: 'login' }, 401); }
      fails.delete(ip); return json({ user: name }, 200, setCookie('aim', await makeToken('user', name, 90, env.SESSION_SECRET, now()), 90));
    }
    if (at === 'POST /api/logout') return json({}, 200, setCookie('aim', '', 0));
    if (at === 'POST /api/admin/login') {
      if (blocked(ip)) return json({ error: 'wait' }, 429); if (!matches((await body()).pass || '', env.DASH_HASH)) { failed(ip); return json({ error: 'login' }, 401); }
      fails.delete(ip); return json({}, 200, setCookie('dash', await makeToken('admin', 'admin', 7, env.SESSION_SECRET, now()), 7));
    }
    if (at === 'POST /api/admin/logout') return json({}, 200, setCookie('dash', '', 0));

    if (url.pathname.startsWith('/api/admin/')) {
      if (!await readToken(cookie(req, 'dash'), 'admin', env.SESSION_SECRET, now())) return json({ error: 'auth' }, 401);
      if (at === 'GET /api/admin/data') { const log = await store.log(); trim(log); return json({ now: now(), users: Object.keys(users()), ...log }); }
      if (at === 'DELETE /api/admin/visits') { await store.update((l) => { l.visits = []; }); return json({}); }
      const p = { user: url.searchParams.get('user') || '', id: url.searchParams.get('id') || '' }; if (!ID.test(p.id) || !Object.hasOwn(users(), p.user)) return json({ error: 'photo' }, 400);
      if (at === 'GET /api/admin/photo') { const s = await store.getPhoto(path(p)); return s ? new Response(s, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' } }) : json({ error: 'photo' }, 404); }
      if (at === 'DELETE /api/admin/photo') { await removePhoto(p); return json({}); }
      return json({ error: 'route' }, 404);
    }

    const me = await readToken(cookie(req, 'aim'), 'user', env.SESSION_SECRET, now()); if (!me || !Object.hasOwn(users(), me.u)) return json({ error: 'auth' }, 401); const user = me.u;
    if (at === 'POST /api/visit') {
      const t = now(), v = { user, ip, device: device(req.headers.get('user-agent') || ''), city: head(req, 'x-vercel-ip-city'), country: head(req, 'x-vercel-ip-country') };
      await store.update((l) => { trim(l); const o = l.visits.findLast((x) => x.user === user && x.ip === ip && x.device === v.device); if (o && t - o.last < 900e3) o.last = t; else l.visits.push({ ...v, at: t, last: t }); });
      return json({ user });
    }
    const p = { user, id: url.searchParams.get('id') || '' }; if (url.pathname === '/api/photo' && !ID.test(p.id)) return json({ error: 'photo' }, 400);
    if (at === 'POST /api/photo') {
      if (+req.headers.get('content-length') > MAX_BYTES) return json({ error: 'size' }, 413); const b = new Uint8Array(await req.arrayBuffer()); if (b.length > MAX_BYTES) return json({ error: 'size' }, 413); if (b[0] !== 0xff || b[1] !== 0xd8) return json({ error: 'jpeg' }, 415);
      await store.putPhoto(path(p), b); const num = (n, d) => { const x = +url.searchParams.get(n); return x > 0 && x < 1e14 ? Math.round(x) : d; }; let old = [];
      await store.update((l) => { l.photos = [...l.photos.filter((x) => x.user !== user || x.id !== p.id), { ...p, at: num('at', now()), w: num('w', 3), h: num('h', 4), v: now() }].sort((a, c) => a.at - c.at); old = l.photos.slice(0, -MAX_PHOTOS); l.photos = l.photos.slice(-MAX_PHOTOS); });
      await store.delPhotos(old.map(path)); return json({});
    }
    if (at === 'DELETE /api/photo') { await removePhoto(p); return json({}); }
    return json({ error: 'route' }, 404);
  }
  const removePhoto = async (p) => { await store.delPhotos([path(p)]); await store.update((l) => { const n = l.photos.length; l.photos = l.photos.filter((x) => x.user !== p.user || x.id !== p.id); return l.photos.length !== n && undefined; }); };
  return async (req) => { try { return await route(req); } catch (e) { console.error(e); return json({ error: 'server' }, 500); } };
}
