// Test van de versleutelde versie met login. Draaien: node --test aimbot-camera/test/lock.test.mjs
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright'); const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..'), dir = `out/lock-test-${process.pid}`; let server, browser, base; const SHOTS = process.env.SHOTS;
const build = (env) => execFileSync(process.execPath, [path.join(here, '../tools/lock.mjs'), path.join(root, dir)], { env: { ...process.env, AIMBOT_USER: '', AIMBOT_PASS: '', ...env }, stdio: 'pipe' });
before(async () => { build({ AIMBOT_USER: 'Tester', AIMBOT_PASS: 'geheim-123' }); server = await startServer(0); base = `http://127.0.0.1:${server.address().port}/${dir}/index.html`; browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }); });
after(async () => { await browser?.close(); server?.close(); fs.rmSync(path.join(root, dir), { recursive: true, force: true }); });
async function open(t, size = [393, 760]) { const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: true }), p = await ctx.newPage(); t.after(() => ctx.close()); p.errors = []; p.on('pageerror', (e) => p.errors.push(e.stack || String(e))); p.on('console', (m) => m.type() === 'error' && p.errors.push(m.text())); await p.addInitScript({ path: path.join(here, 'fake.js') }); await p.goto(base); p.login = async (u, w) => { await p.fill('#user', u); await p.fill('#pass', w); await p.click('#go'); }; p.snap = async (n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, n + '.png') }); } }; return p; }
const ready = (p) => p.waitForFunction(() => document.documentElement.dataset.ready && document.getElementById('bScan')?.dataset.m && !document.getElementById('bScan').disabled, null, { timeout: 20000 });

test('zonder login is er niets van de app te lezen', () => {
  const bin = fs.readFileSync(path.join(root, dir, 'app.bin')), all = bin.toString('latin1') + fs.readFileSync(path.join(root, dir, 'index.html'), 'latin1'); for (const s of ['Tester', 'tester', 'geheim-123', 'startScan', 'Finding your shot', 'JFIF']) assert.ok(!all.includes(s), s);
  assert.deepEqual(fs.readdirSync(path.join(root, dir)).sort(), ['.nojekyll', 'app.bin', 'index.html']); assert.throws(() => build({ AIMBOT_USER: 'x' }));
});
test('verkeerde login wordt geweigerd, daarna werkt de goede', { timeout: 60000 }, async (t) => {
  const p = await open(t); await p.snap('login'); const msg = (re) => p.waitForFunction((r) => new RegExp(r).test(document.getElementById('msg').textContent), re, { timeout: 15000 });
  for (const [u, w] of [['tester', 'geheim-124'], ['iemand', 'geheim-123'], ['tester', 'GEHEIM-123']]) { await p.login(u, w); await msg('klopt niet'); assert.equal(await p.locator('#bScan').count(), 0); assert.equal(await p.locator('#go').isEnabled(), true); } await p.snap('login-fout');
  await p.click('#show'); assert.equal(await p.getAttribute('#pass', 'type'), 'text'); await p.click('#show'); await p.fill('#user', ' TESTER '); await p.fill('#pass', 'geheim-123'); assert.equal(await p.textContent('#msg'), ''); await p.press('#pass', 'Enter'); await ready(p); assert.equal(await p.locator('#pass').count(), 0); assert.deepEqual(p.errors, []);
});
test('na inloggen werkt de hele app: lettertypen, demo, editor, galerij', { timeout: 60000 }, async (t) => {
  const p = await open(t); await p.login('tester', 'geheim-123'); await ready(p); assert.ok(await p.evaluate(async () => { await document.fonts.ready; return [...document.fonts].some((f) => f.status === 'loaded') && ![...document.fonts].some((f) => f.status === 'error'); })); await p.click('#bMore'); assert.doesNotMatch(await p.textContent('#mMore'), /Claude/); await p.keyboard.press('Escape');
  await p.click('#bScan'); await p.waitForSelector('#edit:not([hidden])', { timeout: 30000 }); await p.waitForTimeout(500); await p.snap('login-editor'); await p.click('#eSave'); await p.waitForSelector('#gal:not([hidden])'); assert.equal(await p.locator('#pager img').count(), 2); assert.deepEqual(p.errors, []);
});
test('na inloggen werkt de camera', { timeout: 60000 }, async (t) => {
  const p = await open(t); await p.addInitScript(() => fakePhone()); await p.route('**/assets/scene.jpg', (r) => r.fulfill({ path: path.join(here, '../assets/scene.jpg') })); await p.reload(); await p.login('tester', 'geheim-123'); await ready(p); await p.click('#bCam'); await p.waitForFunction(() => document.getElementById('start').hidden, null, { timeout: 20000 }); await p.waitForTimeout(500); await p.click('#bScan'); await p.waitForFunction(() => /Move your phone|Centered|Framing/.test(document.getElementById('hint').textContent), null, { timeout: 25000 }); await p.snap('login-camera'); assert.deepEqual(p.errors, []);
});
test('geen verbinding: duidelijke melding en opnieuw proberen lukt', { timeout: 60000 }, async (t) => {
  const p = await open(t); let off = true; await p.route('**/app.bin', (r) => (off ? r.abort() : r.continue())); await p.reload(); await p.login('tester', 'geheim-123'); await p.waitForFunction(() => /Geen verbinding/.test(document.getElementById('msg').textContent)); off = false; await p.click('#go'); await ready(p);
});
test('inlogpagina past op kleine en liggende schermen', { timeout: 60000 }, async (t) => {
  for (const s of [[320, 568], [844, 390], [1280, 800]]) { const p = await open(t, s); const r = await p.evaluate(() => { const b = document.getElementById('f').getBoundingClientRect(); return { left: b.left, right: innerWidth - b.right, top: b.top + scrollY, over: document.documentElement.scrollWidth > innerWidth }; }); assert.ok(r.left >= 0 && r.right >= 0 && r.top >= 0 && !r.over, JSON.stringify([s, r])); }
});
