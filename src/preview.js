// Live preview: speelt de film in realtime af in de browser, met pauze, tijdlijn (hoofdstukken),
// scrubben, frame-stappen, kwaliteitskeuze en gesynchroniseerde soundtrack.
// Elk beeld is dezelfde pure functie van t als in de eindrender; alleen de resolutie verschilt.
import { Engine } from './core/engine.js';
import { loadFonts } from './core/captions.js';
import { DURATION, FPS } from './core/config.js';
import { CHAPTERS, SCENES } from './scenes/index.js';

const QUALITIES = [0.25, 0.35, 0.5, 0.75, 1];
const FRAME = 1 / FPS;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

function fmt(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
function chapterAt(t) {
  let c = CHAPTERS[0];
  for (const ch of CHAPTERS) if (t >= ch.t - 1e-6) c = ch;
  return c;
}

const ICON = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>',
  sound: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15 9a4.2 4.2 0 0 1 0 6M17.5 6.5a8 8 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  mute: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  full: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 6.5v11L3.5 12zM20 6.5v11L12.5 12z"/></svg>',
  fwd: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 6.5v11l7.5-5.5zM4 6.5v11l7.5-5.5z"/></svg>',
};

function buildUI() {
  const chapters = CHAPTERS.map((c, i) => {
    const end = CHAPTERS[i + 1]?.t ?? DURATION;
    return `<div class="seg" style="left:${(c.t / DURATION) * 100}%;width:${((end - c.t) / DURATION) * 100}%"><span>${c.label}</span></div>`;
  }).join('');
  const root = document.createElement('div');
  root.className = 'ui';
  root.innerHTML = `
    <div class="intro" data-ref="intro">
      <div class="intro-kicker">EEN PROCEDURELE DOCUMENTAIRE</div>
      <h1>Van Oerknal tot Aarde</h1>
      <button class="intro-play" data-ref="introPlay" aria-label="Afspelen">${ICON.play}</button>
      <div class="intro-hint">Spatie = afspelen · H = sneltoetsen</div>
    </div>
    <div class="status" data-ref="status" aria-live="polite"></div>
    <div class="help" data-ref="help" hidden>
      <h2>Sneltoetsen</h2>
      <dl>
        <dt>Spatie / K</dt><dd>afspelen / pauzeren</dd>
        <dt>← / →</dt><dd>5 seconden terug / vooruit</dd>
        <dt>Shift + ← / →  of  , / .</dt><dd>één frame terug / vooruit</dd>
        <dt>1 – 9</dt><dd>naar hoofdstuk</dd>
        <dt>Home / End</dt><dd>begin / einde</dd>
        <dt>Q</dt><dd>kwaliteit wisselen</dd>
        <dt>M</dt><dd>geluid aan / uit</dd>
        <dt>F</dt><dd>volledig scherm</dd>
        <dt>H</dt><dd>dit overzicht</dd>
      </dl>
    </div>
    <div class="bar">
      <div class="timeline" data-ref="timeline" role="slider" aria-label="Tijdlijn" aria-valuemin="0" aria-valuemax="${DURATION}" tabindex="0">
        <div class="track">${chapters}<div class="fill" data-ref="fill"></div></div>
        <div class="head" data-ref="head"></div>
        <div class="tip" data-ref="tip"></div>
      </div>
      <div class="row">
        <button class="btn" data-ref="back" aria-label="Vorig hoofdstuk" title="Vorig hoofdstuk">${ICON.back}</button>
        <button class="btn btn-play" data-ref="play" aria-label="Afspelen" title="Afspelen (spatie)">${ICON.play}</button>
        <button class="btn" data-ref="fwd" aria-label="Volgend hoofdstuk" title="Volgend hoofdstuk">${ICON.fwd}</button>
        <div class="time"><span data-ref="time">0:00.0</span><span class="dur"> / ${fmt(DURATION)}</span></div>
        <div class="chapter" data-ref="chapter"></div>
        <div class="spacer"></div>
        <div class="meter" data-ref="meter"></div>
        <label class="quality" title="Renderresolutie (Q)">Kwaliteit
          <select data-ref="quality">${QUALITIES.map((q) => `<option value="${q}">${Math.round(q * 100)}%</option>`).join('')}</select>
        </label>
        <button class="btn" data-ref="mute" aria-label="Geluid uit" title="Geluid (M)">${ICON.sound}</button>
        <button class="btn" data-ref="full" aria-label="Volledig scherm" title="Volledig scherm (F)">${ICON.full}</button>
      </div>
    </div>`;
  document.body.appendChild(root);
  const refs = { root };
  root.querySelectorAll('[data-ref]').forEach((el) => { refs[el.dataset.ref] = el; });
  return refs;
}

export async function startPreview(canvas, params) {
  document.body.classList.add('preview');
  const ui = buildUI();
  const status = (msg) => { if (msg) ui.status.textContent = msg; ui.status.classList.toggle('on', !!msg); };
  status('Lettertypen laden…');
  await loadFonts();

  const engine = new Engine(canvas, { aspect: params.has('aspect') ? parseFloat(params.get('aspect')) : undefined });
  window.__engine = engine;

  // ---------------------------------------------------------------- toestand
  let t = clamp(parseFloat(params.get('t') ?? '0') || 0, 0, DURATION);
  let quality = QUALITIES.includes(parseFloat(params.get('q'))) ? parseFloat(params.get('q')) : 0.5;
  let playing = false, buffering = false, scrubbing = false, wasPlaying = false;
  let dirty = true;
  ui.quality.value = String(quality);

  // ---------------------------------------------------------------- grootte
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
    const k = Math.min(1, 2560 / w); // uitvoer begrenzen (de interne resolutie volgt uit "kwaliteit")
    w = Math.max(2, Math.round((w * k) / 2) * 2); h = Math.max(2, Math.round((h * k) / 2) * 2);
    engine.setSize(w, h, quality);
    dirty = true;
  }
  let rzTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(rzTimer); rzTimer = setTimeout(resize, 120); });
  resize();

  // ---------------------------------------------------------------- audio (Web Audio: sample-nauwkeurig starten op elke t)
  const audio = { ctx: null, buf: null, src: null, gain: null, muted: params.has('mute'), clock0: 0, t0: 0 };
  const audioReady = (async () => {
    try {
      const res = await fetch('assets/audio/soundtrack.wav');
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.arrayBuffer();
      audio.ctx = new AudioContext({ latencyHint: 'playback' });
      audio.gain = audio.ctx.createGain();
      audio.gain.gain.value = audio.muted ? 0 : 1;
      audio.gain.connect(audio.ctx.destination);
      audio.buf = await audio.ctx.decodeAudioData(data);
    } catch (e) {
      console.warn('Geen soundtrack gevonden (genereer met: npm run audio)', e);
      audio.buf = null;
      ui.mute.disabled = true;
      ui.mute.title = 'Geen soundtrack: voer eerst "npm run audio" uit';
    }
  })();
  const useAudio = () => !!(audio.buf && audio.ctx);

  // klok: audioklok als de soundtrack speelt (geen drift), anders performance.now()
  let wall0 = 0, wallT0 = 0;
  const wallNow = () => (useAudio() ? audio.ctx.currentTime : performance.now() / 1000);
  function startClock() {
    stopAudio();
    if (useAudio()) {
      const lead = 0.06;
      audio.src = audio.ctx.createBufferSource();
      audio.src.buffer = audio.buf;
      audio.src.connect(audio.gain);
      audio.src.start(audio.ctx.currentTime + lead, clamp(t, 0, audio.buf.duration - 0.01));
      wall0 = audio.ctx.currentTime + lead;
    } else wall0 = performance.now() / 1000;
    wallT0 = t;
  }
  function stopAudio() {
    if (audio.src) { try { audio.src.stop(); } catch { /* al gestopt */ } audio.src.disconnect(); audio.src = null; }
  }
  const clockTime = () => wallT0 + Math.max(0, wallNow() - wall0);

  // ---------------------------------------------------------------- bediening
  async function play() {
    if (t >= DURATION - FRAME) t = 0;
    ui.intro.classList.add('gone');
    await audioReady;
    if (audio.ctx && audio.ctx.state !== 'running') await audio.ctx.resume();
    playing = true; buffering = false;
    startClock();
    syncButtons();
  }
  function pause() {
    playing = false; buffering = false;
    stopAudio();
    syncButtons();
    dirty = true;
  }
  const toggle = () => (playing ? pause() : play());
  function seek(nt) {
    t = clamp(nt, 0, DURATION);
    if (t > 0) ui.intro.classList.add('gone');
    if (playing && !scrubbing) startClock();
    dirty = true;
  }
  function stepFrame(n) { if (playing) pause(); seek(Math.round(t * FPS + n) / FPS); }
  function chapterJump(dir) {
    const i = CHAPTERS.indexOf(chapterAt(t));
    if (dir < 0 && t - CHAPTERS[i].t > 1.5) return seek(CHAPTERS[i].t);
    const c = CHAPTERS[clamp(i + dir, 0, CHAPTERS.length - 1)];
    seek(c.t);
  }
  function setQuality(q) { quality = q; ui.quality.value = String(q); resize(); }
  function setMuted(m) {
    audio.muted = m;
    if (audio.gain) audio.gain.gain.setTargetAtTime(m ? 0 : 1, audio.ctx.currentTime, 0.02);
    ui.mute.innerHTML = m ? ICON.mute : ICON.sound;
    ui.mute.setAttribute('aria-label', m ? 'Geluid aan' : 'Geluid uit');
  }
  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  }
  function syncButtons() {
    ui.play.innerHTML = playing ? ICON.pause : ICON.play;
    ui.play.setAttribute('aria-label', playing ? 'Pauzeren' : 'Afspelen');
    ui.root.classList.toggle('playing', playing);
  }
  setMuted(audio.muted);

  ui.play.addEventListener('click', toggle);
  ui.introPlay.addEventListener('click', play);
  ui.back.addEventListener('click', () => chapterJump(-1));
  ui.fwd.addEventListener('click', () => chapterJump(1));
  ui.mute.addEventListener('click', () => setMuted(!audio.muted));
  ui.full.addEventListener('click', toggleFull);
  ui.quality.addEventListener('change', () => { setQuality(parseFloat(ui.quality.value)); ui.quality.blur(); });
  canvas.addEventListener('click', toggle);
  canvas.addEventListener('dblclick', toggleFull);

  // tijdlijn: klikken en slepen
  const tAtX = (x) => { const r = ui.timeline.getBoundingClientRect(); return clamp((x - r.left) / r.width, 0, 1) * DURATION; };
  ui.timeline.addEventListener('pointerdown', (e) => {
    scrubbing = true; wasPlaying = playing;
    if (playing) { playing = false; stopAudio(); }
    ui.timeline.setPointerCapture(e.pointerId);
    ui.root.classList.add('scrubbing');
    seek(tAtX(e.clientX));
  });
  ui.timeline.addEventListener('pointermove', (e) => {
    const tt = tAtX(e.clientX);
    const r = ui.timeline.getBoundingClientRect();
    ui.tip.textContent = `${fmt(tt)} · ${chapterAt(tt).label}`;
    ui.tip.style.left = `${clamp(e.clientX - r.left, 60, r.width - 60)}px`;
    if (scrubbing) seek(tt);
  });
  const endScrub = () => {
    if (!scrubbing) return;
    scrubbing = false;
    ui.root.classList.remove('scrubbing');
    if (wasPlaying) play();
  };
  ui.timeline.addEventListener('pointerup', endScrub);
  ui.timeline.addEventListener('pointercancel', endScrub);

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLSelectElement) return;
    const k = e.key;
    let handled = true;
    if (k === ' ' || k === 'k' || k === 'K') toggle();
    else if (k === 'ArrowLeft') e.shiftKey ? stepFrame(-1) : seek(t - 5);
    else if (k === 'ArrowRight') e.shiftKey ? stepFrame(1) : seek(t + 5);
    else if (k === ',') stepFrame(-1);
    else if (k === '.') stepFrame(1);
    else if (k === 'Home') seek(0);
    else if (k === 'End') seek(DURATION - FRAME);
    else if (/^[1-9]$/.test(k) && CHAPTERS[+k - 1]) seek(CHAPTERS[+k - 1].t);
    else if (k === 'm' || k === 'M') setMuted(!audio.muted);
    else if (k === 'f' || k === 'F') toggleFull();
    else if (k === 'q' || k === 'Q') setQuality(QUALITIES[(QUALITIES.indexOf(quality) + 1) % QUALITIES.length]);
    else if (k === 'h' || k === 'H' || k === '?') ui.help.hidden = !ui.help.hidden;
    else if (k === 'Escape') ui.help.hidden = true;
    else handled = false;
    if (handled) { e.preventDefault(); poke(); }
  });

  // UI verbergen als de muis stil is tijdens het afspelen
  let idleTimer = 0;
  function poke() {
    ui.root.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (playing && !scrubbing) ui.root.classList.add('idle'); }, 2600);
  }
  window.addEventListener('pointermove', poke);
  poke();

  // ---------------------------------------------------------------- scènes laden / opruimen
  const rangeOf = (i) => [SCENES[i].start - 2, SCENES[i].end + 2];
  function manageScenes() {
    for (const i of engine.scenesInRange(t, Math.min(DURATION, t + (playing ? 8 : 1)))) {
      if (!engine.instances.has(i) && !engine.loading.has(i)) engine.loadScene(i).then(() => { dirty = true; });
    }
    if (engine.instances.size > 3) {
      const keep = new Set(engine.scenesInRange(Math.max(0, t - 3), Math.min(DURATION, t + 10)));
      const far = [...engine.instances.keys()].filter((i) => !keep.has(i))
        .sort((a, b) => Math.abs(rangeOf(b)[0] - t) - Math.abs(rangeOf(a)[0] - t));
      while (engine.instances.size > 3 && far.length) {
        const i = far.shift();
        engine.instances.get(i).dispose();
        engine.instances.delete(i);
      }
    }
  }

  // ---------------------------------------------------------------- lus
  let lastFrame = performance.now(), fpsAvg = 0, shownT = -1;
  function updateUI() {
    const p = t / DURATION;
    ui.fill.style.width = `${p * 100}%`;
    ui.head.style.left = `${p * 100}%`;
    ui.timeline.setAttribute('aria-valuenow', t.toFixed(1));
    if (Math.abs(shownT - t) > 0.04) {
      ui.time.textContent = fmt(t);
      ui.chapter.textContent = chapterAt(t).label;
      shownT = t;
    }
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = (now - lastFrame) / 1000; lastFrame = now;
    if (playing && !buffering) {
      t = clockTime();
      if (t >= DURATION) { t = DURATION; pause(); }
      dirty = true;
    }
    manageScenes();
    const need = engine.sceneWeights(t).map((s) => s.index);
    const missing = need.filter((i) => !engine.instances.has(i));
    if (missing.length) {
      status(`${SCENES[missing[0]].title} laden…`);
      if (playing && !buffering) { buffering = true; stopAudio(); }
      updateUI();
      return;
    }
    if (buffering) { buffering = false; startClock(); }
    status('');
    if (dirty) {
      engine.renderFrame(t, { samples: 1, frame: Math.round(t * FPS) });
      dirty = false;
      if (playing) fpsAvg = fpsAvg ? fpsAvg * 0.9 + (1 / Math.max(dt, 1e-3)) * 0.1 : 1 / Math.max(dt, 1e-3);
    }
    ui.meter.textContent = playing ? `${engine.rw}×${engine.rh} · ${fpsAvg.toFixed(0)} fps` : `${engine.rw}×${engine.rh}`;
    updateUI();
  }
  syncButtons();
  if (t > 0) ui.intro.classList.add('gone');
  requestAnimationFrame(frame);

  window.__preview = { play, pause, seek, setQuality, get t() { return t; }, get playing() { return playing; } };
  if (params.has('autoplay')) play();
}
