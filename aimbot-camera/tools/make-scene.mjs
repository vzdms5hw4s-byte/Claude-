#!/usr/bin/env node
// Rendert de demoscène naar assets/scene.jpg. Gebruik: node aimbot-camera/tools/make-scene.mjs [breedte] [uitvoer] [opties-json]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const W = parseInt(process.argv[2] || '3072', 10); const out = process.argv[3] || path.join(here, '../assets/scene.jpg'); const opts = JSON.parse(process.argv[4] || '{}');
const s = await startServer(0); const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); p.on('console', (m) => m.type() === 'error' && console.error(m.text())); p.on('pageerror', (e) => console.error(e));
await p.goto(`http://127.0.0.1:${s.address().port}/aimbot-camera/tools/scene.html`); await p.waitForFunction('window.sceneReady'); p.setDefaultTimeout(0);
const url = await p.evaluate(([w, o]) => window.renderScene(w, w * 4 / 3, o), [W, opts]);
fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64')); console.log(out, (fs.statSync(out).size / 1e6).toFixed(2) + ' MB');
await b.close(); s.close();
