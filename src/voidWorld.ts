import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Floor } from './player';
import { GLYPH_GRID } from './glyphs';

/** Nodes of the source scene that are not part of this world (for now). */
const DROP = ['CatMesh2', 'man_in_suit', 'Korpus'];
const AHEAD = 26, BEHIND = 8; // platforms kept generated in front of / behind the player
/** The cascade ends on this slab (index): a wide landing with the door of light at its far end. */
export const LAST_SLAB = 4;
const DOOR_W = 1.25, DOOR_H = 2.5;

interface Slab { mesh: THREE.Mesh; floor: Floor; index: number }

/**
 * The void: black space, the source tube of code around you, a cascade of floating slabs to jump down,
 * and code raining through all of it in time with the music. The cascade ends on a landing with a door of light:
 * the way out, it seems; nobody reaches it (the sentinels see to that).
 */
export class VoidWorld {
  readonly scene = new THREE.Scene();
  readonly floors: Floor[] = [];
  readonly spawn = new THREE.Vector3();

  private sky = new THREE.Group();        // the source model minus its floor: travels with the viewer
  private mixer: THREE.AnimationMixer;
  private slabs: Slab[] = [];
  private slabMat: THREE.ShaderMaterial;
  private slabGeo = new THREE.BoxGeometry(1, 1, 1);
  private rainMat: THREE.ShaderMaterial;
  private cursor = { pos: new THREE.Vector3(), heading: 0, index: 0 };
  private rng = mulberry(7);
  private lastLanded = -1; // slab index last stood on; -1 = still on the arrival disc
  /** The door's threshold (world, on the last slab's floor) and the way it faces (toward the arrival). */
  readonly door = new THREE.Vector3();
  private doorGroup?: THREE.Group;
  private doorMat = doorMaterial();

  constructor(gltf: GLTF, glyphs: THREE.Texture, startHeading: number) {
    const s = this.scene;
    s.background = new THREE.Color(0x000000);
    s.fog = new THREE.FogExp2(0x000600, 0.018);

    const model = gltf.scene;
    model.traverse((o) => { if (DROP.some((d) => o.name.startsWith(d))) o.visible = false; });
    for (const d of DROP) for (let o = findPrefix(model, d); o; o = findPrefix(model, d)) o.removeFromParent();
    // the disc at its base is where you arrive; everything else becomes the sky that travels with you
    const root = findPrefix(model, 'GLTF_SceneRootNode')!;
    const disc = new THREE.Group();
    for (const c of [...root.children]) if (c.name.startsWith('Circle') || c.name.startsWith('Plane.026')) disc.add(c);
    // the sky is a backdrop: drawn first, never occluding the slabs that lie beyond its 7 m tube
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) { (mat as THREE.MeshBasicMaterial).fog = false; mat.depthWrite = false; }
      m.renderOrder = -10;
      m.frustumCulled = false; // animated strips move far from their bind boxes
    });
    disc.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.renderOrder = 0; });
    this.sky.add(model);
    s.add(this.sky, disc);
    this.mixer = new THREE.AnimationMixer(s); // the disc was moved out of the model; tracks resolve by name from the scene
    for (const clip of gltf.animations) this.mixer.clipAction(clip).play();

    // arrival disc is a floor too
    this.floors.push({ min: new THREE.Vector2(-4.6, -4.6), max: new THREE.Vector2(4.6, 4.6), y: 0 });

    this.slabMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uGlyphs: { value: null }, uTime: { value: 0 }, uBeat: { value: 0 } }]),
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        varying vec3 vW; varying vec3 vN; varying vec3 vL;
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vL = position;
          vec4 mvPosition = viewMatrix * w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform sampler2D uGlyphs; uniform float uTime, uBeat;
        varying vec3 vW; varying vec3 vN; varying vec3 vL;
        float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float glyph(vec2 cuv, float id){
          float n = float(${GLYPH_GRID}); id = floor(mod(id, n*n));
          vec2 o = vec2(mod(id, n), floor(id/n)); cuv = clamp(cuv, 0.06, 0.94);
          return texture2D(uGlyphs, (o + vec2(cuv.x, 1.0-cuv.y))/n).r;
        }
        void main(){
          // edge glow of the slab (local box is -0.5..0.5)
          vec3 a = abs(vL) * 2.0;
          float top = step(0.5, vN.y);
          vec2 f = top > 0.5 ? a.xz : (abs(vN.x) > 0.5 ? a.zy : a.xy);
          float edge = smoothstep(0.9, 1.0, max(f.x, f.y));
          // code crawling over the top face, in world space so neighbouring slabs line up
          vec2 g = vW.xz * 2.2;
          vec2 c = floor(g);
          float colSeed = h2(vec2(c.x, 3.0));
          float run = fract(-c.y*0.035 + uTime*(0.25 + colSeed*0.6) + colSeed);
          float trail = pow(run, 6.0);
          float gl = glyph(fract(g), h2(c + floor(uTime*3.0 + colSeed*9.0))*64.0);
          vec3 col = vec3(0.0, 0.035, 0.01);
          col += top * vec3(0.1, 0.9, 0.3) * gl * (0.12 + trail*1.4) * (1.0 + uBeat);
          col += vec3(0.25, 1.0, 0.45) * edge * (1.4 + 2.0*uBeat);
          gl_FragColor = vec4(col, 1.0);
          #include <fog_fragment>
        }`,
      fog: true,
    });
    this.slabMat.uniforms.uGlyphs.value = glyphs; // merge() clones uniforms; set the texture after

    this.rainMat = makeRain(glyphs);
    const rain = new THREE.Mesh(rainGeometry(900), this.rainMat);
    rain.frustumCulled = false;
    s.add(rain);

    // the cascade starts at the disc's edge, in the direction the player came running
    this.cursor.heading = startHeading;
    this.cursor.pos.set(-Math.sin(startHeading) * 4.6, 0, -Math.cos(startHeading) * 4.6);
    this.spawn.set(-Math.sin(startHeading) * -2.5, 0, -Math.cos(startHeading) * -2.5);
    while (this.cursor.index <= LAST_SLAB) this.addSlab();
  }

  /** Index of the slab last stood on (-1: the arrival disc). */
  get landed(): number { return this.lastLanded; }

  /** Back to the arrival disc with a fresh cascade, the same one the first arrival had (the way back from the dojo). */
  restart(startHeading: number): void {
    for (const sl of this.slabs) { sl.mesh.removeFromParent(); this.floors.splice(this.floors.indexOf(sl.floor), 1); }
    this.slabs = [];
    this.doorGroup?.removeFromParent();
    this.lastLanded = -1;
    this.rng = mulberry(7);
    this.cursor.index = 0;
    this.cursor.heading = startHeading;
    this.cursor.pos.set(-Math.sin(startHeading) * 4.6, 0, -Math.cos(startHeading) * 4.6);
    while (this.cursor.index <= LAST_SLAB) this.addSlab();
  }

  private addSlab(): void {
    const c = this.cursor, r = this.rng;
    const last = c.index === LAST_SLAB;
    let w = 2.2 + r() * 1.6, d = 2.2 + r() * 1.8;
    if (last) { w = 5.5; d = 5.5; }
    // the path meanders but never doubles back
    if (c.index > 0) c.heading += (r() - 0.5) * 1.1; // the first slab lies straight ahead of the arrival
    const gap = c.index === 0 ? 1.2 : 1.3 + r() * 1.6 + Math.min(c.index, 40) * 0.015;
    const step = gap + Math.max(w, d) * 0.5 + 1.2;
    const dir = new THREE.Vector3(-Math.sin(c.heading), 0, -Math.cos(c.heading));
    c.pos.addScaledVector(dir, step);
    c.pos.y += -1.4 + r() * 1.7; // mostly down: a cascade
    const mesh = new THREE.Mesh(this.slabGeo, this.slabMat);
    const th = 0.18;
    mesh.scale.set(w, th, d);
    mesh.position.set(c.pos.x, c.pos.y - th / 2, c.pos.z);
    this.scene.add(mesh);
    const floor: Floor = { min: new THREE.Vector2(c.pos.x - w / 2, c.pos.z - d / 2), max: new THREE.Vector2(c.pos.x + w / 2, c.pos.z + d / 2), y: c.pos.y };
    this.floors.push(floor);
    this.slabs.push({ mesh, floor, index: c.index++ });
    if (last) this.placeDoor(c.pos, c.heading, d);
  }

  /** A doorway of white light at the far edge of the landing, facing the way the player comes. */
  private placeDoor(at: THREE.Vector3, heading: number, depth: number): void {
    const g = new THREE.Group();
    const dir = new THREE.Vector3(-Math.sin(heading), 0, -Math.cos(heading));
    g.position.copy(at).addScaledVector(dir, depth / 2 - 0.6);
    g.rotation.y = heading; // its front (+Z) looks back along the cascade
    this.door.copy(g.position);
    const light = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W, DOOR_H), this.doorMat);
    light.position.y = DOOR_H / 2;
    g.add(light);
    // the halo: a wide soft glow around the opening
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W * 5, DOOR_H * 2.6), haloMaterial());
    halo.position.set(0, DOOR_H / 2, -0.05);
    g.add(halo);
    // the frame
    const frameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 0.9, 0.5) });
    const t = 0.09;
    for (const [sx, sy, px, py] of [[t, DOOR_H + t, -(DOOR_W + t) / 2, (DOOR_H + t) / 2], [t, DOOR_H + t, (DOOR_W + t) / 2, (DOOR_H + t) / 2], [DOOR_W + 2 * t, t, 0, DOOR_H + t / 2]]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, t), frameMat);
      b.position.set(px, py, 0);
      g.add(b);
    }
    // the light it throws on the landing
    const spill = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W * 2.4, 3.2), haloMaterial(0.55));
    spill.rotation.x = -Math.PI / 2;
    spill.position.set(0, 0.02, 1.5);
    g.add(spill);
    this.doorGroup = g;
    this.scene.add(g);
  }

  /** Keep the cascade endless around the slab the player last stood on. Returns a respawn point if they fell. */
  update(t: number, dt: number, eye: THREE.Vector3, feet: THREE.Vector3, grounded: boolean, beat: [number, number, number]): THREE.Vector3 | null {
    this.mixer.update(dt);
    this.sky.position.set(eye.x, eye.y * 0.85, eye.z);
    const b = Math.min(1, Math.max(0, (beat[0] - 0.35) * 2.2));
    this.slabMat.uniforms.uTime.value = t;
    this.slabMat.uniforms.uBeat.value = b;
    this.rainMat.uniforms.uTime.value = t;
    this.rainMat.uniforms.uBeat.value = b;
    this.rainMat.uniforms.uHi.value = beat[2];

    if (grounded) {
      const on = this.slabs.find((s) => feet.x >= s.floor.min.x - 0.2 && feet.x <= s.floor.max.x + 0.2 && feet.z >= s.floor.min.y - 0.2 && feet.z <= s.floor.max.y + 0.2 && Math.abs(feet.y - s.floor.y) < 0.05);
      if (on) this.lastLanded = on.index;
    }
    while (this.cursor.index <= LAST_SLAB && this.cursor.index < this.lastLanded + AHEAD) this.addSlab();
    this.doorMat.uniforms.uTime.value = t;
    while (this.slabs.length && this.slabs[0].index < this.lastLanded - BEHIND) {
      const s = this.slabs.shift()!;
      s.mesh.removeFromParent();
      this.floors.splice(this.floors.indexOf(s.floor), 1);
    }

    const ref = this.slabs.find((s) => s.index === this.lastLanded);
    const refY = ref ? ref.floor.y : 0;
    if (feet.y < refY - 30) {
      return ref ? new THREE.Vector3((ref.floor.min.x + ref.floor.max.x) / 2, ref.floor.y + 0.01, (ref.floor.min.y + ref.floor.max.y) / 2) : this.spawn.clone();
    }
    return null;
  }
}

/** The opening: white, brightest in the middle, code faintly streaming through it. */
function doorMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; varying vec2 vUv;
      void main(){
        vec2 c = vUv - 0.5;
        float core = 1.0 - smoothstep(0.0, 0.75, length(c * vec2(2.2, 1.1)));
        float streak = 0.5 + 0.5 * sin(vUv.x * 60.0 + floor(vUv.y * 14.0 - uTime * 6.0) * 1.7);
        float pulse = 0.9 + 0.1 * sin(uTime * 2.3);
        vec3 col = mix(vec3(0.55, 0.85, 0.65), vec3(1.0), core) * (0.55 + 0.6 * core) * pulse;
        col -= vec3(0.18, 0.04, 0.15) * streak * (1.0 - core);
        gl_FragColor = vec4(col, 1.0);
      }`,
    toneMapped: false,
  });
}

/** A soft additive glow, fading out from the centre of its plane. */
function haloMaterial(strength = 1): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uK: { value: strength } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uK; varying vec2 vUv;
      void main(){ float d = length((vUv - 0.5) * 2.0); float a = pow(max(0.0, 1.0 - d), 2.6) * 0.22 * uK; gl_FragColor = vec4(vec3(0.6, 1.0, 0.75) * a, 1.0); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
}

/** Vertical strips of falling code scattered through a box that wraps around the camera. */
function rainGeometry(n: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  const q = new THREE.PlaneGeometry(1, 1);
  g.index = q.index; g.setAttribute('position', q.getAttribute('position')); g.setAttribute('uv', q.getAttribute('uv'));
  const off = new Float32Array(n * 4);
  const r = mulberry(3);
  for (let i = 0; i < n; i++) {
    off[i * 4] = (r() - 0.5) * 140; off[i * 4 + 1] = (r() - 0.5) * 90; off[i * 4 + 2] = (r() - 0.5) * 140; off[i * 4 + 3] = r();
  }
  g.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
  g.instanceCount = n;
  return g;
}

function makeRain(glyphs: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uGlyphs: { value: glyphs }, uTime: { value: 0 }, uBeat: { value: 0 }, uHi: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec4 aOff; uniform float uTime;
      varying vec2 vUv; varying float vSeed; varying float vFade; varying float vRows;
      const vec3 BOX = vec3(140.0, 90.0, 140.0);
      void main(){
        vec3 cam = cameraPosition;
        vec3 p = cam + mod(aOff.xyz - cam + BOX*0.5, BOX) - BOX*0.5;
        float hgt = 10.0 + aOff.w * 18.0, wid = 0.42 + aOff.w*0.25;
        // face the camera around the vertical axis
        vec3 toC = cam - p; toC.y = 0.0;
        vec3 right = normalize(vec3(toC.z, 0.0, -toC.x) + 1e-5);
        vec3 w = p + right * position.x * wid + vec3(0.0, position.y * hgt, 0.0);
        vRows = floor(hgt / wid); vUv = vec2(uv.x, uv.y * vRows); vSeed = aOff.w;
        float d = length(cam.xz - p.xz);
        vFade = smoothstep(2.5, 6.0, d) * (1.0 - smoothstep(45.0, 68.0, d));
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uGlyphs; uniform float uTime, uBeat, uHi;
      varying vec2 vUv; varying float vSeed; varying float vFade; varying float vRows;
      float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      void main(){
        float n = float(${GLYPH_GRID});
        float row = floor(vUv.y);
        float top = (row + 0.5) / vRows;                       // 0 bottom .. 1 top of the strip
        float spd = 0.1 + vSeed*0.22;
        float head = 1.2 - fract(uTime*spd*(1.0 + uBeat*0.8) + vSeed*7.0) * 1.6;
        float d = top - head;                                  // >0: above the head, in the trail
        float trail = d >= 0.0 ? exp(-d*5.0) : 0.0;
        float lead = smoothstep(1.5/vRows, 0.0, abs(d));
        float id = floor(h2(vec2(row, vSeed*311.0) + floor(uTime*(1.5 + 8.0*h2(vec2(vSeed, row))))) * n*n);
        vec2 o = vec2(mod(id, n), floor(id/n));
        vec2 cuv = clamp(fract(vUv), 0.06, 0.94);
        float g = texture2D(uGlyphs, (o + vec2(cuv.x, 1.0 - cuv.y))/n).r;
        vec3 col = vec3(0.1, 0.95, 0.32) * trail * (0.55 + uBeat*0.9) + vec3(0.75, 1.0, 0.85) * lead * (1.0 + uHi*2.0);
        gl_FragColor = vec4(col * g * vFade, 1.0);
      }`,
  });
}

function findPrefix(root: THREE.Object3D, prefix: string): THREE.Object3D | undefined {
  let hit: THREE.Object3D | undefined;
  root.traverse((o) => { if (!hit && o.name.startsWith(prefix)) hit = o; });
  return hit;
}

function mulberry(seed: number): () => number {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
