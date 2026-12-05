// Basisklasse voor scènes: seed-RNG, camera's voor sluiter open/dicht, splat-uniforms.
import * as THREE from 'three';
import { RNG, sceneSeed } from './rng.js';
import { applyPose } from './math.js';
import { splatUniforms } from './glsl/splat.js';

export class SceneBase {
  constructor(engine, def) {
    this.engine = engine;
    this.def = def;
    this.rng = new RNG(sceneSeed(def.id));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 1e7);
    this.cam0 = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 1e7);
    this.cam1 = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 1e7);
    this.U = splatUniforms();
    this.U.uMaxSize.value = Math.min(engine.maxPointSize, 512);
    this.w = 2; this.h = 2;
    this.pose = null;
  }
  async init() {}
  resize(w, h) { this.w = w; this.h = h; }
  cameraAt() { return { pos: [0, 0, 10], look: [0, 0, 0], fov: 40 }; }

  // Hoofdcamera + camera's op sluiter-open/-dicht; vult de splat-uniforms.
  setupCamera(lt, shutter, w = this.w, h = this.h) {
    const aspect = w / h;
    const pc = this.cameraAt(lt);
    const p0 = shutter > 0 ? this.cameraAt(lt - shutter / 2) : pc;
    const p1 = shutter > 0 ? this.cameraAt(lt + shutter / 2) : pc;
    applyPose(this.camera, pc, aspect);
    applyPose(this.cam0, p0, aspect);
    applyPose(this.cam1, p1, aspect);
    const U = this.U;
    U.uView0.value.copy(this.cam0.matrixWorldInverse);
    U.uView1.value.copy(this.cam1.matrixWorldInverse);
    U.uProj.value.copy(this.camera.projectionMatrix);
    U.uTime.value = lt;
    U.uTime0.value = lt - shutter / 2;
    U.uTime1.value = lt + shutter / 2;
    U.uCamPos.value.copy(this.camera.position);
    U.uFocus.value = pc.focus ?? 10;
    U.uNear.value = pc.splatNear ?? this.camera.near;
    this.pose = pc;
    this.setTargetRes(w, h);
    return pc;
  }
  // Pas splat-resolutie aan voor (lage-resolutie) doelen
  setTargetRes(w, h) {
    const U = this.U;
    const fovRad = (this.camera.fov * Math.PI) / 180;
    U.uRes.value.set(w, h);
    U.uPxScale.value = h / (2 * Math.tan(fovRad / 2));
    U.uAperture.value = (this.pose?.aperture ?? 0) * h;
    U.uMaxCoc.value = 0.07 * h;
    U.uMinSigma.value = 0.62;
  }
  grade() { return {}; }
  render() {}
  dispose() {
    this.scene.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
  }
}
