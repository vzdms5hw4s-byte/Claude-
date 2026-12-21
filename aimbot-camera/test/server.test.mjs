// Test van de versie met server en dashboard. Draaien: node --test aimbot-camera/test/server.test.mjs
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http'; import path from 'node:path'; import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
import { createApi, hash, device, MAX_PHOTOS } from '../server/lib/api.js';
import { makeToken, readToken } from '../server/lib/token.js';
import middleware from '../server/middleware.js';
const { chromium } = createRequire(import.meta.url)('playwright'), here = path.dirname(fileURLToPath(import.meta.url)), dir = path.resolve(here, `../../out/server-test-${process.pid}`), SHOTS = process.env.SHOTS;
const env = { SESSION_SECRET: 'testgeheim', USERS: JSON.stringify({ anna: hash('appel-1'), bram: hash('peer-2') }), DASH_HASH: hash('baas-3') }; process.env.SESSION_SECRET = env.SESSION_SECRET;
const memory = () => { let log = { visits: [], photos: [] }; const files = new Map(); return { files, log: async () => structuredClone(log), update: async (fn) => { const c = structuredClone(log), r = fn(c); if (r !== false) log = c; return r; }, putPhoto: async (p, b) => files.set(p, b), getPhoto: async (p) => files.get(p) || null, delPhotos: async (l) => l.forEach((p) => files.delete(p)) }; };
const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
function kit() { let t = 1.8e12; const store = memory(), api = createApi({ store, env, now: () => t }); return { store, tick: (ms) => { t += ms; }, call: (m, p, { body, c, ip = '1.2.3.4', origin = 'https://x.test', h = {} } = {}) => api(new Request('https://x.test/api/' + p, { method: m, body: body instanceof Uint8Array || body == null ? body : JSON.stringify(body), headers: { ...(origin ? { origin } : {}), 'x-real-ip': ip, 'user-agent': IOS, 'x-vercel-ip-city': 'Den%20Haag', 'x-vercel-ip-country': 'NL', ...(c ? { cookie: c } : {}), ...h } })) }; }
const jar = (r) => r.headers.get('set-cookie').split(';')[0], JPG = new Uint8Array([255, 216, 255, 0]);
const user = async (k, u = 'anna', p = 'appel-1') => jar(await k.call('POST', 'login', { body: { user: u, pass: p } })), admin = async (k) => jar(await k.call('POST', 'admin/login', { body: { pass: 'baas-3' } })), data = async (k, c) => (await k.call('GET', 'admin/data', { c })).json();

test('login: goed, fout en te vaak', async () => {
  const k = kit(), r = await k.call('POST', 'login', { body: { user: ' Anna ', pass: 'appel-1' } }); assert.equal(r.status, 200); assert.match(r.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
  for (const b of [{ user: 'anna', pass: 'peer-2' }, { user: 'constructor', pass: 'x' }, { user: 'anna' }, {}]) assert.equal((await k.call('POST', 'login', { body: b })).status, 401);
  for (let i = 0; i < 6; i++) await k.call('POST', 'login', { body: {} }); assert.equal((await k.call('POST', 'login', { body: { user: 'anna', pass: 'appel-1' } })).status, 429); assert.equal((await k.call('POST', 'login', { ip: '9.9.9.9', body: { user: 'anna', pass: 'appel-1' } })).status, 200); k.tick(601e3); assert.equal((await k.call('POST', 'login', { body: { user: 'anna', pass: 'appel-1' } })).status, 200);
});
test('dashboard is dicht zonder dashboardsessie, ook voor gewone gebruikers', async () => {
  const k = kit(), u = await user(k); for (const c of [undefined, u, u.replace('aim=', 'dash='), 'dash=x.y', 'dash=']) for (const [m, p] of [['GET', 'admin/data'], ['GET', 'admin/photo?user=anna&id=a'], ['DELETE', 'admin/visits'], ['DELETE', 'admin/photo?user=anna&id=a']]) assert.equal((await k.call(m, p, { c })).status, 401);
  for (const [m, p] of [['POST', 'visit'], ['POST', 'photo?id=a'], ['DELETE', 'photo?id=a']]) assert.equal((await k.call(m, p, { c: (await admin(k)).replace('dash=', 'aim=') })).status, 401);
  assert.equal((await k.call('POST', 'visit', { c: u, origin: 'https://evil.test' })).status, 403); assert.equal((await k.call('POST', 'visit', { c: u, origin: null })).status, 403);
  const t = await makeToken('user', 'anna', 1, 's', 1000); assert.ok(await readToken(t, 'user', 's', 2000)); assert.equal(await readToken(t, 'user', 's', 1000 + 864e5), null); assert.equal(await readToken(t, 'user', 'ander', 2000), null); await assert.rejects(readToken(t, 'user', ''));
});
test('bezoek: wie, toestel, IP, plaats; kort erna is hetzelfde bezoek', async () => {
  const k = kit(), a = await user(k), b = await user(k, 'bram', 'peer-2'), d = await admin(k); await k.call('POST', 'visit', { c: a }); k.tick(300e3); await k.call('POST', 'visit', { c: a }); await k.call('POST', 'visit', { c: b, ip: '5.6.7.8' }); let r = await data(k, d);
  assert.equal(r.visits.length, 2); assert.deepEqual({ ...r.visits[0], at: 0, last: r.visits[0].last - r.visits[0].at }, { user: 'anna', ip: '1.2.3.4', device: 'iPhone · Safari', city: 'Den Haag', country: 'NL', at: 0, last: 300e3 }); assert.equal(r.visits[1].ip, '5.6.7.8');
  k.tick(901e3); await k.call('POST', 'visit', { c: a }); assert.equal((await data(k, d)).visits.length, 3); assert.equal((await k.call('DELETE', 'admin/visits', { c: d })).status, 200); assert.equal((await data(k, d)).visits.length, 0);
  await k.call('POST', 'visit', { c: a }); k.tick(91 * 864e5); assert.equal((await data(k, await admin(k))).visits.length, 0);
  assert.equal(device('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36'), 'Android · Chrome'); assert.equal(device('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/140.0'), 'SM-S918B · Chrome');
});
test('foto: bewaren, vervangen, alleen eigen foto wissen, grenzen', async () => {
  const k = kit(), a = await user(k), b = await user(k, 'bram', 'peer-2'), d = await admin(k); assert.equal((await k.call('POST', 'photo?id=p1&w=9&h=16&at=5', { c: a, body: JPG })).status, 200); await k.call('POST', 'photo?id=p1&w=9&h=16&at=5', { c: a, body: JPG }); let r = await data(k, d); assert.equal(r.photos.length, 1); assert.equal(r.photos[0].user, 'anna');
  const im = await k.call('GET', 'admin/photo?user=anna&id=p1', { c: d }); assert.equal(im.headers.get('content-type'), 'image/jpeg'); await k.call('DELETE', 'photo?id=p1', { c: b }); assert.equal((await data(k, d)).photos.length, 1); await k.call('DELETE', 'photo?id=p1', { c: a }); assert.equal((await data(k, d)).photos.length, 0); assert.equal(k.store.files.size, 0);
  assert.equal((await k.call('POST', 'photo?id=../x', { c: a, body: JPG })).status, 400); assert.equal((await k.call('POST', 'photo?id=x', { c: a, body: new Uint8Array([60, 104]) })).status, 415); assert.equal((await k.call('POST', 'photo?id=x', { c: a, body: new Uint8Array(3e6 + 1) })).status, 413);
  for (let i = 0; i < MAX_PHOTOS + 2; i++) await k.call('POST', `photo?id=n${i}&at=${i + 1}`, { c: a, body: JPG }); assert.equal((await data(k, d)).photos.length, MAX_PHOTOS); assert.equal(k.store.files.size, MAX_PHOTOS);
});

let server, browser, base, db; const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
before(async () => {
  execFileSync(process.execPath, [path.join(here, '../tools/vercel.mjs'), dir]); db = memory(); const api = createApi({ store: db, env });
  server = http.createServer(async (q, s) => { const chunks = []; for await (const c of q) chunks.push(c); const req = new Request(`http://${q.headers.host}${q.url}`, { method: q.method, headers: q.headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }); let p = new URL(req.url).pathname, r;
    if (p.startsWith('/api/')) r = await api(req); else { if (p === '/') { r = await middleware(req); p = '/index.html'; } if (!r) { const f = path.join(dir, 'public', path.extname(p) ? p : p + '.html'); r = fs.existsSync(f) ? new Response(fs.readFileSync(f), { headers: { 'Content-Type': TYPE[path.extname(f)] } }) : new Response('', { status: 404 }); } }
    s.writeHead(r.status, Object.fromEntries(r.headers)); s.end(Buffer.from(await r.arrayBuffer())); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://localhost:${server.address().port}`; browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
});
after(async () => { await browser?.close(); server?.close(); fs.rmSync(dir, { recursive: true, force: true }); });
async function page(t, size = [393, 760]) { const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: true }); t.after(() => ctx.close()); const p = await ctx.newPage(); p.errors = []; p.on('pageerror', (e) => p.errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error' && !/40[13]|favicon|404/.test(m.text())) p.errors.push(m.text()); }); p.snap = async (n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: true }); } }; return p; }
test('hele route: inloggen, delen uit = niets verstuurd, delen aan, dashboard, wissen', { timeout: 90000 }, async (t) => {
  const p = await page(t); await p.goto(base); assert.match(p.url(), /\/login$/); assert.match(await p.textContent('#note'), /IP-adres/); await p.snap('srv-login'); await p.fill('#user', 'bram'); await p.fill('#pass', 'fout'); await p.click('#go'); await p.waitForFunction(() => /klopt niet/.test(document.getElementById('msg').textContent)); await p.fill('#pass', 'peer-2'); await p.click('#go');
  await p.waitForFunction(() => document.documentElement.dataset.ready && document.getElementById('bShot')?.disabled === false, null, { timeout: 20000 }); await p.click('[data-mode=photo]'); const count = () => p.evaluate(async () => { const s = await import('./js/store.js'); return (await s.list()).length; });
  const shoot = async () => { const n = await count(); await p.waitForSelector('#bShot:not([disabled])'); await p.click('#bShot'); for (let i = 0; i < 100 && await count() === n; i++) await p.waitForTimeout(50); assert.equal(await count(), n + 1); };
  await shoot(); await p.waitForTimeout(500); assert.equal(db.files.size, 0); assert.equal(await p.locator('#sharing').isVisible(), false);
  await p.click('#bMore'); await p.snap('srv-menu'); await p.click('text=Share photos'); await p.waitForTimeout(200); await p.snap('srv-ask'); assert.doesNotMatch(await p.textContent('#dlg'), /null/); await p.click('text=Not now'); assert.equal(await p.locator('#sharing').isVisible(), false); await p.click('#bMore'); await p.click('text=Share photos'); await p.click('#dlg .yellow'); await p.waitForSelector('#sharing:not([hidden])'); await p.waitForTimeout(300); await p.snap('srv-sharing');
  const sent = p.waitForResponse((r) => r.url().includes('/api/photo')); await shoot(); assert.equal((await sent).status(), 200); assert.equal(db.files.size, 1);
  const d = await page(t, [1100, 800]); await d.goto(base + '/dashboard'); await d.fill('#pass', 'peer-2'); await d.click('#login button'); await d.waitForFunction(() => /klopt niet/.test(document.getElementById('msg').textContent)); await d.fill('#pass', 'baas-3'); await d.click('#login button'); await d.waitForSelector('#photos img'); await d.waitForFunction(() => document.querySelector('#photos img').naturalWidth > 100); assert.match(await d.textContent('#people .on'), /bram.*Nu online/); assert.match(await d.textContent('#visits'), /bram.*(Linux|Chrome)/); await d.snap('dash-breed'); await d.setViewportSize({ width: 375, height: 760 }); await d.snap('dash-smal'); assert.ok(await d.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await d.click('#photos button'); await d.snap('dash-foto'); await d.click('text=Sluiten');
  await p.click('#bRoll'); await p.click('#gDel'); const gone = p.waitForResponse((r) => r.request().method() === 'DELETE'); await p.click('#dlg .red'); await gone; assert.equal(db.files.size, 0); await d.click('#reload'); await d.waitForSelector('#noPhotos:not([hidden])'); await d.click('#clear'); await d.click('#dlg .red'); await d.waitForSelector('#noVisits:not([hidden])');
  await p.click('#gBack'); await p.reload(); await p.waitForSelector('#sharing:not([hidden])'); await p.click('#bMore'); await p.click('text=Log out bram'); await p.waitForURL(/login$/); await p.goto(base); assert.match(p.url(), /\/login$/); assert.deepEqual(p.errors, []); assert.deepEqual(d.errors, []);
});
