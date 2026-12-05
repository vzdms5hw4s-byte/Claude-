// Fullscreen-pass helper (één driehoek die het hele scherm bedekt).
import * as THREE from 'three';

const TRI = new THREE.BufferGeometry();
TRI.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

export const FS_VERT = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const ORTHO = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

export class FullscreenPass {
  constructor(material) {
    this.material = material;
    this.mesh = new THREE.Mesh(TRI, material);
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
  }
  render(renderer, target, clear = false) {
    renderer.setRenderTarget(target);
    if (clear) renderer.clear(true, true, false);
    renderer.render(this.scene, ORTHO);
  }
}

export function fsMaterial(fragmentShader, uniforms = {}, extra = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: FS_VERT,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    ...extra,
  });
}

export function makeTarget(w, h, { float = false, depth = false, filter = THREE.LinearFilter, wrap = THREE.ClampToEdgeWrapping } = {}) {
  const rt = new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), {
    type: float ? THREE.FloatType : THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: filter,
    magFilter: filter,
    wrapS: wrap,
    wrapT: wrap,
    depthBuffer: depth,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  rt.texture.colorSpace = THREE.NoColorSpace;
  return rt;
}

// Bicubische opschaling (B-spline, 4 bilineaire taps) van een lage-resolutie HDR-laag.
export const UPSAMPLE_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uGain;
vec4 cubic(float v) {
  vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
  vec4 s = n * n * n;
  float x = s.x, y = s.y - 4.0 * s.x, z = s.z - 4.0 * s.y + 6.0 * s.x;
  return vec4(x, y, z, 6.0 - x - y - z) * (1.0 / 6.0);
}
void main() {
  vec2 res = 1.0 / uTexel;
  vec2 st = vUv * res - 0.5;
  vec2 i = floor(st), f = fract(st);
  vec4 xc = cubic(f.x), yc = cubic(f.y);
  vec4 c = i.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 off = (c + vec4(xc.yw, yc.yw) / s) * uTexel.xxyy;
  vec3 s0 = texture(uTex, off.xz).rgb, s1 = texture(uTex, off.yz).rgb, s2 = texture(uTex, off.xw).rgb, s3 = texture(uTex, off.yw).rgb;
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  gl_FragColor = vec4(mix(mix(s3, s2, sx), mix(s1, s0, sx), sy) * uGain, 1.0);
}`;
