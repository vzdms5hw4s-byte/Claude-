// Gedeelde GLSL: hashes, ruis, fbm, blackbody, kleurhulpjes.
// Simplex-ruis: Ashima Arts / Stefan Gustavson (MIT).
export const COMMON = /* glsl */ `
#ifndef COMMON_GLSL
#define COMMON_GLSL
#define PI 3.14159265359
#define TAU 6.28318530718

uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
uint pcg1(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
const float INV_U32 = 1.0 / 4294967295.0;
float hash11(float x) { return float(pcg1(floatBitsToUint(x))) * INV_U32; }
float hash12(vec2 p) { return float(pcg3d(uvec3(floatBitsToUint(p.x), floatBitsToUint(p.y), 1013u)).x) * INV_U32; }
float hash13(vec3 p) { return float(pcg3d(floatBitsToUint(p)).x) * INV_U32; }
vec3 hash33(vec3 p) { return vec3(pcg3d(floatBitsToUint(p))) * INV_U32; }
vec3 hashi3(ivec3 p) { return vec3(pcg3d(uvec3(p) + 0x9e37u)) * INV_U32; }
float hashi1(ivec3 p) { return float(pcg3d(uvec3(p) + 0x9e37u).x) * INV_U32; }

// Value noise 3D (goedkoop), bereik [-1,1]
float vnoise(vec3 p) {
  vec3 i = floor(p); vec3 f = p - i;
  vec3 u = f * f * (3.0 - 2.0 * f);
  ivec3 c = ivec3(i);
  float a = hashi1(c), b = hashi1(c + ivec3(1,0,0)), cc = hashi1(c + ivec3(0,1,0)), d = hashi1(c + ivec3(1,1,0));
  float e = hashi1(c + ivec3(0,0,1)), f1 = hashi1(c + ivec3(1,0,1)), g = hashi1(c + ivec3(0,1,1)), h = hashi1(c + ivec3(1,1,1));
  return mix(mix(mix(a, b, u.x), mix(cc, d, u.x), u.y), mix(mix(e, f1, u.x), mix(g, h, u.x), u.y), u.z) * 2.0 - 1.0;
}

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbm3(vec3 p) { return 0.5 * snoise(p) + 0.25 * snoise(p * 2.03 + 17.1) + 0.125 * snoise(p * 4.07 + 31.7); }
float fbm4(vec3 p) { return 0.5 * snoise(p) + 0.25 * snoise(p * 2.03 + 17.1) + 0.125 * snoise(p * 4.07 + 31.7) + 0.0625 * snoise(p * 8.13 + 7.3); }
float vfbm3(vec3 p) { return 0.5 * vnoise(p) + 0.25 * vnoise(p * 2.03 + 17.1) + 0.125 * vnoise(p * 4.07 + 31.7); }
float ridged(float n) { n = 1.0 - abs(n); return n * n; }

// Goedkope wervelvelden (som van gedraaide sinussen; divergentievrij genoeg voor rook/plasma)
vec3 swirl(vec3 p, float t) {
  vec3 q = p;
  q += 0.55 * sin(q.yzx * 1.7 + t * 0.31 + vec3(0.0, 1.3, 2.7));
  q += 0.35 * sin(q.zxy * 3.1 - t * 0.23 + vec3(4.1, 0.7, 1.9));
  q += 0.2 * sin(q.yzx * 5.3 + t * 0.47 + vec3(2.2, 5.1, 0.3));
  return q - p;
}

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Blackbody-chromaticiteit (Kim et al. 2002) → lineaire sRGB, max = 1
vec3 blackbody(float T) {
  T = clamp(T, 1000.0, 40000.0);
  float Tc = max(T, 1667.0);
  float i1 = 1.0 / Tc, i2 = i1 * i1, i3 = i2 * i1;
  float x = Tc <= 4000.0
    ? -0.2661239e9 * i3 - 0.2343589e6 * i2 + 0.8776956e3 * i1 + 0.17991
    : -3.0258469e9 * i3 + 2.1070379e6 * i2 + 0.2226347e3 * i1 + 0.24039;
  float x2 = x * x, x3 = x2 * x;
  float y = Tc <= 2222.0 ? -1.1063814 * x3 - 1.3481102 * x2 + 2.18555832 * x - 0.20219683
          : Tc <= 4000.0 ? -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867
          : 3.081758 * x3 - 5.8733867 * x2 + 3.75112997 * x - 0.37001483;
  vec3 XYZ = vec3(x / y, 1.0, (1.0 - x - y) / y);
  vec3 rgb = vec3(
     3.2406 * XYZ.x - 1.5372 * XYZ.y - 0.4986 * XYZ.z,
    -0.9689 * XYZ.x + 1.8758 * XYZ.y + 0.0415 * XYZ.z,
     0.0557 * XYZ.x - 0.2040 * XYZ.y + 1.0570 * XYZ.z);
  rgb = max(rgb, 0.0);
  if (T < 1667.0) { float k = (T - 1000.0) / 667.0; rgb.g *= 0.6 + 0.4 * k; rgb.b *= k * k; }
  return rgb / max(max(rgb.r, rgb.g), rgb.b);
}

mat2 rot2(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
vec3 rotX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
vec3 rotZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
#endif
`;
