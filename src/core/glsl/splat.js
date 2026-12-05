// Deeltjes-splat: projecteert een deeltje op twee momenten (sluiter open/dicht) en tekent een
// energie-behoudende streep (bewegingsonscherpte) met gauss- of bokeh-profiel (scherptediepte).
// Modus POINT (gl.POINTS, goedkoop), QUAD (instanced quads, voor grote zachte sprites) of
// STREAK (instanced quads langs de bewegingsrichting, voor lange lichtsporen; SPLAT_TAIL = staartfade).
// SPLAT_CHAIN (met STREAK): segment = blok ⊗ gauss langs de as, zodat aaneengesloten segmenten naadloos optellen
// tot één gladde lijn (geen 'kraaltjes' op de verbindingen); altijd gaussisch onscherp.
import * as THREE from 'three';

export function splatUniforms() {
  return {
    uView0: { value: new THREE.Matrix4() },
    uView1: { value: new THREE.Matrix4() },
    uProj: { value: new THREE.Matrix4() },
    uRes: { value: new THREE.Vector2(1920, 1080) },
    uPxScale: { value: 1000 },
    uFocus: { value: 10 },
    uAperture: { value: 0 },
    uMaxCoc: { value: 48 },
    uMinSigma: { value: 0.62 },
    uMaxSize: { value: 256 },
    uNear: { value: 0.02 },
    uTime: { value: 0 },
    uTime0: { value: 0 },
    uTime1: { value: 0 },
    uCamPos: { value: new THREE.Vector3() },
  };
}

export const SPLAT_VERT = /* glsl */ `
uniform mat4 uView0, uView1, uProj;
uniform vec2 uRes;
uniform float uPxScale, uFocus, uAperture, uMaxCoc, uMinSigma, uMaxSize, uNear;
uniform float uTime, uTime0, uTime1;
uniform vec3 uCamPos;
out vec3 vColor;
out vec4 vSeg;
out vec2 vSprite;
out float vBokeh;

struct Splat { vec2 s0; vec2 s1; float z; float zndc; float ok; };

Splat splatProject(vec3 w0, vec3 w1) {
  Splat S;
  vec4 v0 = uView0 * vec4(w0, 1.0);
  vec4 v1 = uView1 * vec4(w1, 1.0);
  float z0 = -v0.z, z1 = -v1.z;
  S.ok = (z0 > uNear && z1 > uNear) ? 1.0 : 0.0;
  vec4 c0 = uProj * v0, c1 = uProj * v1;
  S.s0 = c0.xy / max(c0.w, 1e-6) * 0.5 * uRes;
  S.s1 = c1.xy / max(c1.w, 1e-6) * 0.5 * uRes;
  S.z = max(0.5 * (z0 + z1), 1e-5);
  S.zndc = clamp(0.5 * (c0.z / max(c0.w, 1e-6) + c1.z / max(c1.w, 1e-6)), -1.0, 1.0);
  return S;
}

// Pixelstraal van een wereldstraal op diepte z
float splatPx(float rWorld, float z) { return rWorld * uPxScale / z; }
// Fluxschaal: wereldoppervlak -> pixeloppervlak
float fluxScale(float z) { float k = uPxScale / z; return k * k; }

void splatCull() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
#ifndef SPLAT_QUAD
  gl_PointSize = 0.0;
#endif
  vColor = vec3(0.0); vSeg = vec4(1.0, 0.0, 0.0, 1.0); vSprite = vec2(0.0); vBokeh = 0.0;
}

// rWorld: fysieke straal; energy: totale flux (som over alle pixels)
void splatEmit(Splat S, float rWorld, vec3 energy) {
  if (S.ok < 0.5 || dot(energy, vec3(1.0)) <= 0.0) { splatCull(); return; }
  float rPx = rWorld * uPxScale / S.z;
  float coc = min(uAperture * abs(1.0 - uFocus / S.z), uMaxCoc);
  float sigma = sqrt(rPx * rPx * 0.25 + uMinSigma * uMinSigma);
  float bR = 0.5 * coc;
  float bokeh = smoothstep(2.0 * sigma, 4.0 * sigma, bR);
#ifdef SPLAT_CHAIN
  bokeh = 0.0;
#endif
  vec2 d = S.s1 - S.s0;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  float hl = 0.5 * len;
  float rad = mix(sqrt(sigma * sigma + bR * bR * 0.25), bR + 0.5, bokeh);
  float support = mix(2.8 * rad, rad + 1.0, bokeh);
  float size = 2.0 * (hl + support) + 1.0;
#ifdef SPLAT_STREAK
  hl = min(hl, 0.75 * uRes.x);
#else
  if (size > uMaxSize) {
    float k = (uMaxSize - 1.0) / (size - 1.0);
    hl *= k; support *= k; rad *= k; size = uMaxSize;
  }
#endif
#ifdef SPLAT_CHAIN
  float area = max(2.0 * hl, 1e-3) * 2.5066283 * rad;
#else
  float areaG = 6.2831853 * rad * rad + 2.0 * hl * 2.5066283 * rad;
  float areaD = 3.14159265 * rad * rad + 4.0 * hl * rad;
  float area = mix(areaG, areaD, bokeh);
#endif
  vec2 c = 0.5 * (S.s0 + S.s1);
  vec2 edge = 0.5 * uRes - abs(c);
  float ef = clamp(min(edge.x, edge.y) / max(0.5 * size, 1.0) + 0.2, 0.0, 1.0);
  vColor = energy / max(area, 1e-4) * ef;
  vSeg = vec4(dir, hl, rad);
  vBokeh = bokeh;
#if defined(SPLAT_STREAK)
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 corner = dir * position.x * (hl + support) + perp * position.y * support;
  vSprite = corner;
  gl_Position = vec4((c + corner) / (0.5 * uRes), S.zndc, 1.0);
#elif defined(SPLAT_QUAD)
  vec2 corner = position.xy * 0.5 * size;
  vSprite = corner;
  gl_Position = vec4((c + corner) / (0.5 * uRes), S.zndc, 1.0);
#else
  vSprite = vec2(size);
  gl_Position = vec4(c / (0.5 * uRes), S.zndc, 1.0);
  gl_PointSize = size;
#endif
}
`;

export const SPLAT_FRAG = /* glsl */ `
in vec3 vColor;
in vec4 vSeg;
in vec2 vSprite;
in float vBokeh;
// erf-benadering (tanh-vorm, fout < 1e-3)
float erfa(float x) { x = clamp(x, -4.0, 4.0); return tanh(1.1283792 * x * (1.0 + 0.0894 * x * x)); }
// Geeft de splat-intensiteit (lineaire HDR) voor dit fragment
vec3 splatShade() {
#if defined(SPLAT_QUAD) || defined(SPLAT_STREAK)
  vec2 p = vSprite;
#else
  vec2 p = (gl_PointCoord - 0.5) * vSprite.x;
  p.y = -p.y;
#endif
#ifdef SPLAT_CHAIN
  float ta = dot(p, vSeg.xy), qp = dot(p, vec2(-vSeg.y, vSeg.x));
  float s2 = 1.4142136 * vSeg.w;
  float along = 0.5 * (erfa((vSeg.z - ta) / s2) + erfa((vSeg.z + ta) / s2));
  return vColor * exp(-0.5 * qp * qp / (vSeg.w * vSeg.w)) * along;
#endif
  float t = clamp(dot(p, vSeg.xy), -vSeg.z, vSeg.z);
  vec2 q = p - vSeg.xy * t;
  float r = length(q);
  float g = exp(-0.5 * r * r / (vSeg.w * vSeg.w));
  float disc = clamp(vSeg.w - r, 0.0, 1.0) * (0.82 + 0.18 * smoothstep(0.55 * vSeg.w, vSeg.w, r));
  float w = mix(g, disc, vBokeh);
#ifdef SPLAT_TAIL
  // heldere kop (s1), uitdovende staart (s0); genormaliseerd op gelijke totale energie
  float hd = vSeg.z > 0.5 ? 0.5 + 0.5 * t / vSeg.z : 1.0;
  w *= mix(SPLAT_TAIL, 1.0, hd * hd) / mix(SPLAT_TAIL, 1.0, vSeg.z > 0.5 ? 0.3333 : 1.0);
#endif
  return vColor * w;
}
`;

// Instanced quad-geometrie voor SPLAT_QUAD
export function quadSplatGeometry(count) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = count;
  return g;
}

// Punt-geometrie met lege positie (aantal vertices = count)
export function pointGeometry(count) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setDrawRange(0, count);
  return g;
}

export const ADDITIVE = {
  transparent: true,
  depthWrite: false,
  depthTest: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendEquationAlpha: THREE.AddEquation,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneFactor,
};
