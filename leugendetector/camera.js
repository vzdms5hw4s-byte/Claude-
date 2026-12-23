// Camera en microfoon.
import { pitchOf, voiceFloor } from './signals.js';

export const video = document.getElementById('video');
export const state = { stream: null, mirrored: false, mic: false };
let audio = null, onStop = () => {};

export const whenStopped = (fn) => { onStop = fn; };

// Moet binnen een tik gebeuren, anders houdt iOS het geluid dicht.
export function unlock() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!audio && Ctx) audio = { ctx: new Ctx() };
  audio?.ctx.resume();
}

async function ask(facing, withMic) {
  const want = { video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } };
  if (!withMic) return navigator.mediaDevices.getUserMedia(want);
  try {
    return await navigator.mediaDevices.getUserMedia({ ...want, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (e) {
    if (e.name === 'NotReadableError' || e.name === 'AbortError') throw e;
    return navigator.mediaDevices.getUserMedia(want);   // zonder microfoon kan het ook, alleen minder goed
  }
}

export async function open(facing) {
  const sound = state.stream?.getAudioTracks().filter((t) => t.readyState === 'live') ?? [];
  state.stream?.getVideoTracks().forEach((t) => t.stop());
  const got = await ask(facing, !sound.length);
  const [track] = got.getVideoTracks();
  state.stream = new MediaStream([track, ...(sound.length ? sound : got.getAudioTracks())]);
  state.mirrored = track.getSettings().facingMode !== 'environment';
  video.classList.toggle('mirror', state.mirrored);
  video.srcObject = new MediaStream([track]);
  track.addEventListener('ended', () => { if (state.stream?.getVideoTracks().includes(track)) onStop(); });
  if (!sound.length) listen(got.getAudioTracks());
  await video.play();
}

export function close() {
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
}

function listen(tracks) {
  state.mic = false;
  if (!tracks.length || !audio) return;
  audio.node = audio.ctx.createAnalyser();
  audio.node.fftSize = 8192;
  // Alleen het gebied van de stem. Zo tellen gebrom, wind en gerommel aan de telefoon niet mee.
  const low = audio.ctx.createBiquadFilter(), high = audio.ctx.createBiquadFilter();
  low.type = 'highpass'; low.frequency.value = 120;
  high.type = 'lowpass'; high.frequency.value = 4000;
  audio.ctx.createMediaStreamSource(new MediaStream(tracks)).connect(low).connect(high).connect(audio.node);
  audio.ctx.resume().catch(() => {});   // iOS zet het geluid soms stil op het moment dat de microfoon aangaat
  audio.buf = new Float32Array(audio.node.fftSize);
  audio.last = performance.now();
  audio.live = false;
}

// Vult het geluid sinds de vorige keer aan, in stukjes van 10 ms. Zo kost een traag beeld geen geluid.
export function hear(t, track) {
  if (!audio?.node) return;
  if (audio.ctx.state !== 'running') {   // bijvoorbeeld na een telefoontje
    state.mic = false;
    if (t - audio.last > 1000) { audio.last = t; audio.ctx.resume().catch(() => {}); }
    return;
  }
  const { node, buf, ctx } = audio, hop = Math.round(ctx.sampleRate / 100);
  node.getFloatTimeDomainData(buf);
  const n = Math.min(Math.floor(buf.length / hop), Math.round((t - audio.last) / 10));
  if (n < 1) return;
  audio.last = t;
  let loud = 0;
  for (let k = n - 1; k >= 0; k--) {
    let e = 0;
    const end = buf.length - k * hop;
    for (let i = end - hop; i < end; i++) e += buf[i] * buf[i];
    const rms = Math.sqrt(e / hop);
    loud = Math.max(loud, rms);
    track.env.push({ t: t - k * 10, rms });
  }
  audio.live ||= loud > 0;
  state.mic = audio.live;
  if (!(t - audio.checked < 500)) { audio.checked = t; audio.floor = voiceFloor(track.env); }
  if (loud > audio.floor) track.hz.push({ t: t - 20, hz: pitchOf(buf.subarray(buf.length - 2048), ctx.sampleRate, audio.floor) });
}

export function resume() {
  if (!state.stream) return;
  video.play().catch(() => {});
  audio?.ctx.resume();
}
