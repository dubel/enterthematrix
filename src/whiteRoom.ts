import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Blocker } from './player';

const FPS = 24;
/** Frames (0-based) where the broadcast cuts to another shot: the set flips channel there. */
const CUTS = [0, 6, 10, 102, 171];
const SKY = new THREE.Color(4, 4, 4); // linear, well over 1 so the neutral tone map lands on paper white

/** The endless white construct: two armchairs, an old TV, nothing else. */
export class WhiteRoom {
  readonly scene = new THREE.Scene();
  readonly blockers: Blocker[] = [];
  onChannel: () => void = () => {};

  private ground: THREE.Mesh;
  private sun: THREE.DirectionalLight;
  private frames: THREE.Object3D[] = [];
  private frame = -1;
  private staticMat: THREE.ShaderMaterial;
  private staticT = 0;

  constructor(gltf: GLTF) {
    const s = this.scene;
    s.background = SKY.clone();
    s.fog = new THREE.Fog(SKY.clone(), 12, 90);

    s.add(new THREE.HemisphereLight(0xffffff, 0xd8d8d8, 2.2));
    this.sun = new THREE.DirectionalLight(0xffffff, 1.6);
    this.sun.position.set(1.5, 9, 3);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -5; sc.right = sc.top = 5; sc.near = 1; sc.far = 20;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.radius = 6;
    this.sun.shadow.blurSamples = 16;
    this.sun.shadow.bias = -0.0004;
    s.add(this.sun, this.sun.target);

    this.ground = new THREE.Mesh(
      new THREE.CircleGeometry(400, 64).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
    );
    this.ground.receiveShadow = true;
    s.add(this.ground);

    const room = gltf.scene;
    room.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true; m.receiveShadow = true;
    });
    s.add(room);
    room.updateMatrixWorld(true);

    // the TV picture: 200 stacked frame planes; show one at a time, unlit so it glows
    // GLTFLoader sanitises names: "TV Screen.017_16" arrives as "TV_Screen017_16"
    const frameNo = (o: THREE.Object3D) => Number(/^TV_Screen(\d+)_/.exec(o.name)?.[1] ?? NaN);
    room.traverse((o) => { if (Number.isFinite(frameNo(o))) this.frames.push(o); });
    if (this.frames.length !== 200) throw new Error(`white room: expected 200 TV frames, found ${this.frames.length}`);
    this.frames.sort((a, b) => frameNo(a) - frameNo(b));
    for (const f of this.frames) {
      f.visible = false;
      f.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const src = m.material as THREE.MeshStandardMaterial;
        m.material = new THREE.MeshBasicMaterial({ map: src.map, color: 0xdddddd, toneMapped: false });
        m.castShadow = false;
      });
    }

    // static overlay just in front of the glass
    const sb = new THREE.Box3().setFromObject(this.frames[0]);
    const size = sb.getSize(new THREE.Vector3()), c = sb.getCenter(new THREE.Vector3());
    this.staticMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false,
      uniforms: { uT: { value: 0 }, uA: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec2 vUv; uniform float uT, uA;
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
        void main(){
          vec2 p = floor(vUv*vec2(160.,120.));
          float n = h(p + floor(uT*60.)*vec2(17.1,3.3));
          float bar = 0.6 + 0.4*sin(vUv.y*40. + uT*90.);
          gl_FragColor = vec4(vec3(n*bar*1.1), uA);
        }`,
    });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(size.x, size.y), this.staticMat);
    glass.position.set(c.x, c.y, sb.max.z + 0.004);
    s.add(glass);

    // a faint glow the picture throws on the floor and chairs
    const tvLight = new THREE.PointLight(0xbfd6ff, 0.6, 3.5, 2);
    tvLight.position.set(c.x, c.y, c.z + 0.4);
    s.add(tvLight);

    for (const name of ['BLUE_CHAIR', 'RED_CHAIR', 'TV_Case']) {
      const node = findPrefix(room, name);
      if (!node) throw new Error(`white room: missing ${name}`);
      const b = new THREE.Box3().setFromObject(node);
      // chairs are rounded; shave their boxes a little so the collision feels like the silhouette
      const shave = name === 'TV_Case' ? 0 : 0.08;
      this.blockers.push({ min: new THREE.Vector2(b.min.x + shave, b.min.z + shave), max: new THREE.Vector2(b.max.x - shave, b.max.z - shave), top: b.max.y });
    }
  }

  update(t: number, dt: number, eye: THREE.Vector3): void {
    // the floor and the sun travel with the viewer: the white never ends, the shadows stay put
    this.ground.position.set(eye.x, 0, eye.z);

    const f = Math.floor(t * FPS) % this.frames.length;
    if (f !== this.frame) {
      if (this.frame >= 0) this.frames[this.frame].visible = false;
      this.frames[f].visible = true;
      if (CUTS.includes(f) && this.frame !== -1) { this.staticT = 0.2 + Math.random() * 0.12; this.onChannel(); }
      this.frame = f;
    }
    this.staticT = Math.max(0, this.staticT - dt);
    this.staticMat.uniforms.uT.value = t;
    this.staticMat.uniforms.uA.value = this.staticT > 0 ? 0.85 : 0.07; // always a breath of snow on old glass
  }
}

function findPrefix(root: THREE.Object3D, prefix: string): THREE.Object3D | undefined {
  let hit: THREE.Object3D | undefined;
  root.traverse((o) => { if (!hit && o.name.startsWith(prefix)) hit = o; });
  return hit;
}
