import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * The squid machines of the void. They gather around the player from far off, circle, and one at a time wind up
 * and lash out: the long arms of the model (tools/blender/sentinel.py keeps each as its own node, trailing along -Z
 * from the body) are bent in the vertex shader, waving at rest and whipping forward over the body in a strike,
 * while the body lunges so the tips land on the viewer. There is no dodging them: every strike that lands is a hit.
 */
const COUNT = 5;
const SCALE = 1.7;             // the model is ~2.5 m across; the film's machines are bigger
const ORBIT = 12;              // metres from the player while circling
const STRIKE_AT = 3.25 * SCALE; // body-to-eye distance when the arms reach
const HANG = -0.45;            // nose-up tilt: the arms trail down and back, not straight away from the viewer
const WINDUP = 0.75, STRIKE = 0.3, RECOVER = 1.1;

type State = 'arrive' | 'orbit' | 'windup' | 'strike' | 'recover';

interface ArmUniforms { uT: { value: number }; uCurl: { value: number }; uLen: { value: number }; uPhase: { value: number } }

class Sentinel {
  readonly root: THREE.Object3D;
  state: State = 'arrive';
  stateT = 0;
  angle: number;
  height: number;
  radius = 40;
  curl = { value: 0 };
  glow: THREE.MeshStandardMaterial[] = [];
  private from = new THREE.Vector3();

  constructor(template: THREE.Object3D, time: { value: number }, index: number) {
    this.root = template.clone(true);
    this.root.scale.setScalar(SCALE);
    this.angle = (index / COUNT) * Math.PI * 2 + Math.random() * 0.6;
    this.height = 1 + Math.random() * 3.5;
    const mats = new Map<THREE.Material, THREE.Material>();
    let arm = 0;
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const armNode = armOf(m);
      if (armNode) {
        const u: ArmUniforms = { uT: time, uCurl: this.curl, uLen: { value: armNode.userData.len as number }, uPhase: { value: arm++ * 1.7 + index * 2.3 } };
        m.material = tentacle(m.material as THREE.MeshStandardMaterial, u);
      } else {
        // the body shares nothing it changes, except the eyes, which flare before a strike
        const src = m.material as THREE.MeshStandardMaterial;
        if (/LED/i.test(src.name)) {
          if (!mats.has(src)) { const c = src.clone(); c.emissive.set(0xff1a10); c.emissiveIntensity = 1.2; c.color.set(0x330000); mats.set(src, c); this.glow.push(c); }
          m.material = mats.get(src)!;
        }
      }
    });
  }

  enter(state: State, from?: THREE.Vector3): void { this.state = state; this.stateT = 0; if (from) this.from.copy(from); }
  get start(): THREE.Vector3 { return this.from; }
}

function armOf(o: THREE.Object3D): THREE.Object3D | null {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.userData.len) return p;
  return null;
}

/** The arm's own material with the bend: s = 0 at the root, 1 at the tip (the arm runs along local -Z). */
function tentacle(src: THREE.MeshStandardMaterial, u: ArmUniforms): THREE.MeshStandardMaterial {
  const m = src.clone();
  if (/LED/i.test(m.name)) { m.emissive.set(0xff2010); m.emissiveIntensity = 0.18; m.color.multiplyScalar(0.25); }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    const head = /* glsl */ `
uniform float uT, uCurl, uLen, uPhase;
float tS(vec3 p){ return clamp(-p.z / uLen, 0.0, 1.0); }
// curl: rotation about X growing toward the tip (positive: up and over the body, forward)
float tA(float s){ return uCurl * 3.0 * s * (0.35 + 0.65 * s); }
vec3 tRot(vec3 p, float a){ float c = cos(a), n = sin(a); return vec3(p.x, p.y*c - p.z*n, p.y*n + p.z*c); }
`;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${head}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n  objectNormal = tRot(objectNormal, tA(tS(position)));`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  {
    float s = tS(position);
    float w = s * s * (1.0 - 0.7 * clamp(abs(uCurl), 0.0, 1.0));
    transformed.x += sin(uT * 2.3 + s * 5.0 + uPhase) * 0.32 * w;
    transformed.y += cos(uT * 1.9 + s * 4.2 + uPhase * 1.3) * 0.26 * w;
    transformed = tRot(transformed, tA(s));
  }`);
  };
  m.customProgramCacheKey = () => 'sentinel-tentacle';
  return m;
}

/** Moves each arm's pivot to its root (the end nearest the body) and records its length, once, on the template. */
function prepare(template: THREE.Object3D): void {
  template.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const arms: THREE.Object3D[] = [];
  template.traverse((o) => { if (/^arm\d+$/.test(o.name)) arms.push(o); });
  for (const node of arms) {
    if (node.userData.len) continue;
    box.setFromObject(node);
    const len = box.max.z - box.min.z;
    // the root: the middle of the slice of the arm nearest the body
    const root = new THREE.Vector3(), cut = box.max.z - 0.12;
    let n = 0;
    node.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const p = m.geometry.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < p.count; i += 3) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (v.z > cut) { root.add(v); n++; } }
    });
    root.divideScalar(Math.max(n, 1));
    const inv = new THREE.Matrix4().copy(node.parent!.matrixWorld).invert();
    const rootLocal = root.clone().applyMatrix4(inv);
    node.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry = m.geometry.clone();
      m.geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)); // into the parent's space
      m.geometry.translate(-rootLocal.x, -rootLocal.y, -rootLocal.z);                     // pivot at the root
      if (m !== node) { m.position.set(0, 0, 0); m.quaternion.identity(); m.scale.set(1, 1, 1); }
    });
    node.position.copy(rootLocal);
    node.quaternion.identity(); node.scale.set(1, 1, 1);
    node.userData.len = len;
  }
}

export class Sentinels {
  readonly group = new THREE.Group();
  /** Strikes that landed since start(). */
  hits = 0;
  onHit: (from: THREE.Vector3) => void = () => {};
  onWindup: () => void = () => {};
  active = false;
  private list: Sentinel[] = [];
  private time = { value: 0 };
  private nextAttack = 0;
  private centre = new THREE.Vector3();
  private t = 0;
  /** kill() has been called: the last, joint strike is under way. */
  killing = false;

  constructor(private gltf: GLTF, env: THREE.Texture) {
    prepare(gltf.scene);
    gltf.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && 'envMap' in m) { m.envMap = env; m.envMapIntensity = 0.4; }
    });
  }

  /** They come for the player now. */
  start(eye: THREE.Vector3): void {
    this.stop();
    this.active = true;
    this.hits = 0; this.t = 0; this.killing = false;
    this.nextAttack = 3.2;
    this.centre.copy(eye);
    for (let i = 0; i < COUNT; i++) {
      const s = new Sentinel(this.gltf.scene, this.time, i);
      s.radius = 30 + Math.random() * 8;
      this.list.push(s);
      this.group.add(s.root);
    }
  }

  stop(): void {
    for (const s of this.list) this.group.remove(s.root);
    this.list = [];
    this.active = false;
  }

  /** All of them at once, from every side, one after another in quick succession: the end of the run. */
  kill(): void {
    if (this.killing) return;
    this.killing = true;
    this.nextAttack = Infinity;
    this.onWindup();
    this.list.forEach((s, i) => { s.enter('windup', s.root.position); s.stateT = -i * 0.12; });
  }

  update(dt: number, eye: THREE.Vector3): void {
    if (!this.active) return;
    this.t += dt;
    this.time.value += dt;
    this.centre.lerp(eye, 1 - Math.exp(-dt * 2));
    const idle = this.list.filter((s) => s.state === 'orbit');
    if (this.t >= this.nextAttack && idle.length && !this.list.some((s) => s.state === 'windup' || s.state === 'strike')) {
      const s = idle[Math.floor(Math.random() * idle.length)];
      s.enter('windup', s.root.position);
      this.onWindup();
      this.nextAttack = this.t + 2.0 + Math.random() * 1.2;
    }

    const toEye = new THREE.Vector3();
    for (const s of this.list) {
      s.stateT += dt;
      const orbitPos = (r: number) => new THREE.Vector3(
        this.centre.x + Math.cos(s.angle) * r, this.centre.y + s.height - 1.2 + Math.sin(this.t * 0.7 + s.angle * 3) * 0.6,
        this.centre.z + Math.sin(s.angle) * r);
      let curl = 0;
      switch (s.state) {
        case 'arrive':
          s.radius += (ORBIT - s.radius) * (1 - Math.exp(-dt * 0.9));
          s.angle += dt * 0.25;
          s.root.position.copy(orbitPos(s.radius));
          if (s.radius < ORBIT + 0.4) s.enter('orbit');
          break;
        case 'orbit':
          s.angle += dt * (0.22 + 0.05 * Math.sin(s.angle));
          s.root.position.lerp(orbitPos(ORBIT), 1 - Math.exp(-dt * 2));
          break;
        case 'windup': {
          // back off a little, arms drawn back and fanned, eyes flaring
          const k = Math.max(0, Math.min(s.stateT / (this.killing ? 0.45 : WINDUP), 1));
          s.root.position.lerp(orbitPos(ORBIT + 1.5), 1 - Math.exp(-dt * 3));
          curl = -0.28 * Math.sin(k * Math.PI * 0.5);
          if (k >= 1) s.enter('strike', s.root.position);
          break;
        }
        case 'strike': {
          const k = Math.min(s.stateT / STRIKE, 1), e = k * k;
          toEye.subVectors(eye, s.start).normalize();
          const target = eye.clone().addScaledVector(toEye, -STRIKE_AT);
          s.root.position.lerpVectors(s.start, target, e);
          curl = -0.28 + 1.28 * e;
          if (k >= 1) { this.hits++; this.onHit(s.root.position.clone()); s.enter('recover', s.root.position); }
          break;
        }
        case 'recover': {
          const k = Math.min(s.stateT / RECOVER, 1);
          s.root.position.lerpVectors(s.start, orbitPos(ORBIT), k * k * (3 - 2 * k));
          curl = 1 - k * k * (3 - 2 * k);
          if (k >= 1) s.enter('orbit');
          break;
        }
      }
      s.curl.value += (curl - s.curl.value) * Math.min(1, dt * (s.state === 'strike' ? 40 : 10));
      s.root.lookAt(eye);
      s.root.rotateX(HANG * (1 - Math.max(0, s.curl.value)));
      const flare = s.state === 'windup' ? 1.2 + 3.5 * Math.max(0, Math.min(s.stateT / WINDUP, 1)) : s.state === 'strike' ? 5 : 1.2;
      for (const g of s.glow) g.emissiveIntensity += (flare - g.emissiveIntensity) * Math.min(1, dt * 8);
    }
  }
}
