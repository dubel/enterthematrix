import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Audio } from './audio';
import type { Blocker, Player } from './player';

/**
 * The office floor: a sneak. Blocks of high-panel cubicles (walls taller than a man's eyes) with narrow aisles
 * between them, some aisles shut by shelving, a row of closed offices along the east wall: a maze in which an agent
 * sees only along the aisle he is in. A phone rings in the break area by the south wall; the voice on it points to
 * a service window in the north-east corner. The agents walk their rounds; each sees in a cone, a crouching player
 * is slower to make out and makes no sound, a walking one is heard close by, a running one from far. Seen long
 * enough, an agent gives chase through the maze (A* on a grid), and if he reaches the player the floor starts over.
 * The desks come from a retro office pack (tools/blender/office.py), one desk per cubicle, instanced.
 */
const W = 12, D = 16, H = 3.0;            // half width (x), half depth (z), ceiling height
const PANEL = 1.75, THICK = 0.07;         // cubicle walls
const CELL = 2.4, DOOR = 0.9;             // a cubicle and its opening
const CLUSTER_X = [-10.4, -4.0, 2.4], CLUSTER_Z = [-14.4, -5.6, 3.2]; // 2 x 3 cubicles each (4.8 x 7.2 m)
const OFFICES = { x0: 8.8, z0: -14.4, z1: 10.4 };
const EXIT = { x0: 8.2, x1: 11.4, z: -D + 1.1 };
const SIGHT = 13, CONE = Math.cos(THREE.MathUtils.degToRad(55)), HEAR_RUN = 10, HEAR_WALK = 3.5;
const WALK = 1.35, RUN = 4.6, AGENT_R = 0.3, AGENT_EYE = 1.7, REACH = 1.1;
const LOOK_FOR = 2.6, GIVE_UP = 6;

type AgentState = 'walk' | 'look' | 'wary' | 'chase' | 'strike' | 'back';
type Clip = 'walk' | 'look' | 'run' | 'strike';

/** Rounds along the aisles (aisle centre lines: x -11.2, -4.8, 1.6, 8.0; z -15.2, -6.4, 2.4, 11.2). */
const ROUTES: [number, number][][] = [
  [[-4.8, -6.4], [1.6, -6.4], [1.6, 2.4], [-4.8, 2.4]],
  [[8, 11.2], [8, -15.2]],
  [[-11.2, -6.4], [-11.2, -15.2], [1.6, -15.2], [1.6, -6.4]],
  [[1.6, 2.4], [8, 2.4]],
];

/** Aisle stretches closed by tall shelving (x0, z0, x1, z1): they turn the grid into a maze. */
const SHELVES: [number, number, number, number][] = [
  [0.8, 3.2, 2.4, 10.4],
  [-5.6, -14.4, -4.0, -7.2],
  [2.4, -7.2, 7.2, -5.6],
  [-10.4, 1.6, -5.6, 3.2],
];

/** What the voice on the phone says: one line at a time, typed out. */
const CALL = [
  'Jesteś w środku. Dobrze.',
  'Na piętrze jest ich czterech. Jeszcze cię nie widzą.',
  'Trzymaj się ścianek. Za rogiem czekaj, aż przejdą.',
  'Kucnij (C): nie usłyszą cię. Nie biegaj.',
  'Okno serwisowe w północno-wschodnim rogu. Tam czekamy.',
  '— rozłączono —',
];

/** A walkability grid over the floor, for the agents' pursuit. */
class Nav {
  static readonly STEP = 0.25;
  readonly nx = Math.round((2 * W) / Nav.STEP);
  readonly nz = Math.round((2 * D) / Nav.STEP);
  private free: Uint8Array;

  constructor(blockers: Blocker[]) {
    this.free = new Uint8Array(this.nx * this.nz);
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      const x = -W + (i + 0.5) * Nav.STEP, z = -D + (j + 0.5) * Nav.STEP;
      this.free[j * this.nx + i] = blockers.every((b) => {
        const dx = x - THREE.MathUtils.clamp(x, b.min.x, b.max.x), dz = z - THREE.MathUtils.clamp(z, b.min.y, b.max.y);
        return dx * dx + dz * dz > (AGENT_R + 0.04) ** 2;
      }) ? 1 : 0;
    }
  }

  private cell(p: THREE.Vector3): number {
    const i = THREE.MathUtils.clamp(Math.floor((p.x + W) / Nav.STEP), 0, this.nx - 1);
    const j = THREE.MathUtils.clamp(Math.floor((p.z + D) / Nav.STEP), 0, this.nz - 1);
    return j * this.nx + i;
  }

  /** The nearest free cell (the player may stand where an agent's wider circle does not fit). */
  private nearestFree(c: number): number {
    if (this.free[c]) return c;
    const ci = c % this.nx, cj = Math.floor(c / this.nx);
    for (let r = 1; r < 8; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      const i = ci + di, j = cj + dj;
      if (i >= 0 && j >= 0 && i < this.nx && j < this.nz && this.free[j * this.nx + i]) return j * this.nx + i;
    }
    return c;
  }

  /** A* (8 neighbours, octile distance); the path as points on the floor, start excluded. */
  path(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const s = this.nearestFree(this.cell(from)), t = this.nearestFree(this.cell(to)), nx = this.nx;
    const g = new Float32Array(this.free.length).fill(Infinity), came = new Int32Array(this.free.length).fill(-1);
    const closed = new Uint8Array(this.free.length);
    const h = (c: number) => { const dx = Math.abs((c % nx) - (t % nx)), dz = Math.abs(Math.floor(c / nx) - Math.floor(t / nx)); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz); };
    const heap: [number, number][] = [[h(s), s]];
    g[s] = 0;
    const pushH = (e: [number, number]) => { heap.push(e); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const popH = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) {
      const [, c] = popH();
      if (closed[c]) continue;
      if (c === t) break;
      closed[c] = 1;
      const ci = c % nx, cj = Math.floor(c / nx);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= nx || j >= this.nz) continue;
        const n = j * nx + i;
        if (!this.free[n] || closed[n]) continue;
        if (di && dj && (!this.free[cj * nx + i] || !this.free[j * nx + ci])) continue; // no corner cutting
        const ng = g[c] + (di && dj ? 1.414 : 1);
        if (ng < g[n]) { g[n] = ng; came[n] = c; pushH([ng + h(n), n]); }
      }
    }
    const out: THREE.Vector3[] = [];
    for (let c = t; c !== s && c >= 0; c = came[c]) out.push(new THREE.Vector3(-W + ((c % nx) + 0.5) * Nav.STEP, 0, -D + (Math.floor(c / nx) + 0.5) * Nav.STEP));
    return out.reverse();
  }
}

class Agent {
  readonly root: THREE.Object3D;
  state: AgentState = 'walk';
  stateT = 0;
  heading = 0;
  /** 0..1: how sure he is that he saw someone. */
  alert = 0;
  lastSeen = new THREE.Vector3();
  sinceSeen = 0;
  private leg = 0;
  private path: THREE.Vector3[] = [];
  private repath = 0;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<Clip, THREE.AnimationAction>();
  private current?: THREE.AnimationAction;

  constructor(template: GLTF, readonly route: [number, number][], private nav: Nav, private struck: () => void) {
    this.root = cloneRig(template.scene);
    this.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.frustumCulled = false; } });
    this.mixer = new THREE.AnimationMixer(this.root);
    for (const c of template.animations) {
      const clip = c.clone();
      clip.tracks = clip.tracks.filter((t) => !/Hips\.position$/.test(t.name)); // in place: the page walks him
      const a = this.mixer.clipAction(clip);
      if (clip.name === 'strike') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions.set(clip.name as Clip, a);
    }
    this.reset();
  }

  reset(): void {
    const [x, z] = this.route[0];
    this.root.position.set(x, 0, z);
    this.leg = 1 % this.route.length;
    const [nx, nz] = this.route[this.leg];
    this.heading = Math.atan2(nx - x, nz - z);
    this.alert = 0; this.sinceSeen = 0; this.path = [];
    this.enter('walk');
  }

  enter(s: AgentState): void {
    this.state = s; this.stateT = 0; this.repath = 0;
    this.play(s === 'walk' || s === 'back' ? 'walk' : s === 'chase' ? 'run' : s === 'strike' ? 'strike' : 'look');
  }

  private play(c: Clip): void {
    const a = this.actions.get(c);
    if (!a || a === this.current) return;
    a.reset().fadeIn(0.3).play();
    this.current?.fadeOut(0.3);
    this.current = a;
  }

  get eye(): THREE.Vector3 { return this.root.position.clone().setY(AGENT_EYE); }
  get forward(): THREE.Vector3 { return new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading)); }

  update(dt: number, blockers: Blocker[], player: THREE.Vector3): void {
    this.stateT += dt;
    const p = this.root.position;
    let goal: THREE.Vector3 | null = null, speed = 0;
    switch (this.state) {
      case 'walk': {
        const [x, z] = this.route[this.leg];
        goal = new THREE.Vector3(x, 0, z); speed = WALK;
        if (p.distanceTo(goal) < 0.25) { this.leg = (this.leg + 1) % this.route.length; this.enter('look'); goal = null; }
        break;
      }
      case 'back': { // through the maze to his round
        const [x, z] = this.route[this.leg];
        goal = this.follow(new THREE.Vector3(x, 0, z), dt); speed = WALK;
        if (p.distanceTo(new THREE.Vector3(x, 0, z)) < 0.3) this.enter('walk');
        break;
      }
      case 'look':
        if (this.stateT > LOOK_FOR) this.enter('walk');
        break;
      case 'wary': { // stands and faces where he thinks he saw or heard something
        const to = this.lastSeen.clone().sub(p);
        this.turnTo(Math.atan2(to.x, to.z), dt, 3);
        if (this.alert <= 0.02) this.backToRoute();
        break;
      }
      case 'chase':
        goal = this.follow(this.sinceSeen < 0.5 ? player.clone().setY(0) : this.lastSeen.clone(), dt);
        speed = RUN;
        if (this.sinceSeen > GIVE_UP) { this.alert = 0.4; this.backToRoute(); }
        else if (p.distanceTo(player.clone().setY(0)) < REACH) this.enter('strike');
        break;
      case 'strike': {
        const to = player.clone().sub(p);
        this.turnTo(Math.atan2(to.x, to.z), dt, 10);
        if (this.stateT > 0.45 && this.stateT - dt <= 0.45) this.struck();
        break;
      }
    }
    if (goal) {
      const to = goal.clone().sub(p).setY(0);
      const d = to.length();
      if (d > 0.05) {
        this.turnTo(Math.atan2(to.x, to.z), dt, this.state === 'chase' ? 9 : 5);
        // move along the wanted direction (not only the heading), so turns at corners do not swing him into walls
        p.addScaledVector(to.normalize(), Math.min(d, speed * dt));
        push(p, blockers);
      }
    }
    this.root.rotation.y = this.heading;
    this.mixer.update(dt);
  }

  /** The next point on a path to target, recomputed now and then. */
  private follow(target: THREE.Vector3, dt: number): THREE.Vector3 {
    this.repath -= dt;
    if (this.repath <= 0 || !this.path.length) { this.path = this.nav.path(this.root.position, target); this.repath = 0.4; }
    while (this.path.length > 1 && this.path[0].distanceTo(this.root.position) < 0.3) this.path.shift();
    return this.path[0] ?? target;
  }

  /** Back to the nearest point of his round. */
  backToRoute(): void {
    let best = 0, bd = Infinity;
    this.route.forEach(([x, z], i) => { const d = Math.hypot(x - this.root.position.x, z - this.root.position.z); if (d < bd) { bd = d; best = i; } });
    this.leg = best;
    this.enter('back');
  }

  private turnTo(want: number, dt: number, rate: number): void {
    const d = Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading));
    this.heading += d * Math.min(1, dt * rate);
  }
}

/** Out of every blocker, as the player is (a circle on the floor). */
function push(p: THREE.Vector3, blockers: Blocker[]): void {
  for (const b of blockers) {
    const cx = THREE.MathUtils.clamp(p.x, b.min.x, b.max.x), cz = THREE.MathUtils.clamp(p.z, b.min.y, b.max.y);
    let dx = p.x - cx, dz = p.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= AGENT_R * AGENT_R) continue;
    if (d2 < 1e-8) { dx = p.x - (b.min.x + b.max.x) / 2; dz = p.z - (b.min.y + b.max.y) / 2; }
    const d = Math.hypot(dx, dz) || 1;
    p.x = cx + (dx / d) * AGENT_R; p.z = cz + (dz / d) * AGENT_R;
  }
}

/** Does the segment a-b pass through a blocker below its top? (slab test, boxes from the floor to top) */
function occluded(a: THREE.Vector3, b: THREE.Vector3, boxes: Blocker[]): boolean {
  const d = b.clone().sub(a);
  for (const o of boxes) {
    let t0 = 0, t1 = 1;
    const lo = [o.min.x, 0, o.min.y], hi = [o.max.x, o.top, o.max.y], s = [a.x, a.y, a.z], v = [d.x, d.y, d.z];
    let hit = true;
    for (let i = 0; i < 3 && hit; i++) {
      if (Math.abs(v[i]) < 1e-9) { if (s[i] < lo[i] || s[i] > hi[i]) hit = false; continue; }
      let ta = (lo[i] - s[i]) / v[i], tb = (hi[i] - s[i]) / v[i];
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) hit = false;
    }
    if (hit) return true;
  }
  return false;
}

/** A small tiling texture drawn on a canvas. */
function canvasTex(draw: (g: CanvasRenderingContext2D, n: number) => void, n = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = n;
  draw(c.getContext('2d')!, n);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const speckle = (base: string, lo: number, span: number, tint: [number, number, number]) => (g: CanvasRenderingContext2D, n: number) => {
  g.fillStyle = base; g.fillRect(0, 0, n, n);
  for (let i = 0; i < n * n * 0.15; i++) { const v = lo + Math.random() * span; g.fillStyle = `rgb(${v + tint[0]},${v + tint[1]},${v + tint[2]})`; g.fillRect(Math.random() * n, Math.random() * n, 1.4, 1.4); }
};

/** A box from x0..x1, 0..h, z0..z1, its UVs in metres (so a tiling texture keeps its scale on any size). */
function slab(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, tile = 1, tileV = tile): THREE.BufferGeometry {
  const sx = x1 - x0, sy = y1 - y0, sz = z1 - z0;
  const g = new THREE.BoxGeometry(sx, sy, sz);
  const uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    const [w, h] = ax > 0.5 ? [sz, sy] : ay > 0.5 ? [sx, sz] : [sx, sy];
    uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * h) / (ax > 0.5 || ay < 0.5 ? tileV : tile));
  }
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
}

export class Office {
  readonly scene = new THREE.Scene();
  readonly blockers: Blocker[] = [];
  readonly spawn = new THREE.Vector3(-10.6, 0, 14);
  readonly spawnYaw = 0; // looking north (-z)
  /** Out of the window. */
  onEnd: () => void = () => {};
  /** An agent reached the player. */
  onCaught: () => void = () => {};
  state: 'sneak' | 'caught' | 'out' = 'sneak';

  private agents: Agent[];
  private occluders: Blocker[] = [];
  private phone: THREE.Object3D;
  private phoneSpot = new THREE.Vector3(-9.6, 0, 15.45);
  private stopRing: (() => void) | null = null;
  private call = -1;             // index of the line being typed, -1 before the pickup
  private callT = 0;
  private callBox: HTMLDivElement;
  private meter: HTMLDivElement;
  private prompt: HTMLDivElement;
  private alarmed = false;
  private panels: THREE.BufferGeometry[] = [];
  private rails: THREE.BufferGeometry[] = [];

  constructor(kit: GLTF, agent: GLTF, nokia: GLTF, env: THREE.Texture, private audio: Audio, private camera: THREE.PerspectiveCamera, private player: Player) {
    const s = this.scene;
    s.background = new THREE.Color(0x0b100c);
    s.fog = new THREE.Fog(0x0b100c, 10, 28);
    s.environment = env;
    s.environmentIntensity = 0.3;
    s.add(new THREE.HemisphereLight(0xdcf5dc, 0x1a221a, 0.8));
    const key = new THREE.DirectionalLight(0xe8ffe8, 0.9);
    key.position.set(-3, 10, 4); key.target.position.set(0, 0, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -14, right: 14, top: 18, bottom: -18, near: 1, far: 30 });
    key.shadow.bias = -0.0004;
    s.add(key, key.target);

    this.shell();
    kit.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    const mod = (name: string) => { const o = kit.scene.getObjectByName(name); if (!o) throw new Error(`office: no module ${name}`); return o; };

    // the cubicles: blocks of 2 x 3, each cubicle open to the aisle on its outer side, a desk against its inner wall
    const desks: THREE.Matrix4[] = [];
    for (const x0 of CLUSTER_X) for (const z0 of CLUSTER_Z) this.cluster(x0, z0, desks);
    this.instanced(mod('desk'), desks);

    // shelving that shuts some aisles
    const shelfMat = new THREE.MeshStandardMaterial({ map: canvasTex((g, n) => {
      g.fillStyle = '#2b2a26'; g.fillRect(0, 0, n, n);
      for (let row = 0; row < 4; row++) {
        const y = row * (n / 4);
        g.fillStyle = '#4a463d'; g.fillRect(0, y + n / 4 - 10, n, 10);           // the board
        for (let x = 4; x < n - 8;) {                                               // binders and boxes on it
          const w = 6 + Math.random() * 14, h = n / 4 - 18 - Math.random() * 20, v = 60 + Math.random() * 120;
          g.fillStyle = Math.random() < 0.3 ? `rgb(${v * 0.5},${v * 0.6},${v})` : `rgb(${v},${v * 0.95},${v * 0.85})`;
          g.fillRect(x, y + n / 4 - 10 - h, w - 1, h); x += w + (Math.random() < 0.1 ? 20 : 0);
        }
      }
    }, 512), roughness: 0.8 });
    shelfMat.map!.repeat.set(1, 1);
    for (const [x0, z0, x1, z1] of SHELVES) {
      const m = new THREE.Mesh(slab(x0 + 0.05, z0 + 0.05, x1 - 0.05, z1 - 0.05, 0, 2.15, 2.15), shelfMat);
      m.castShadow = true; m.receiveShadow = true; s.add(m);
      this.box(x0, z0, x1, z1, 2.15);
    }

    // the panels, merged: fabric and the metal rail on top
    // fabric: a 1.2 m panel between aluminium posts, a dark kick plate at the floor, a seam a hand's width below the rail
    const fabric = new THREE.MeshStandardMaterial({ map: canvasTex((g, n) => {
      speckle('#7a7f86', 105, 35, [0, 3, 8])(g, n);
      g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(0, n * 0.1, n, 2);
      g.fillStyle = '#2c2e30'; g.fillRect(0, n * 0.94, n, n * 0.06);
      g.fillStyle = '#9a9ea2'; g.fillRect(0, 0, 5, n); g.fillStyle = '#3a3c3e'; g.fillRect(5, 0, 2, n);
    }), roughness: 0.95 });
    const rail = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: 0.4, metalness: 0.6 });
    for (const [geos, mat] of [[this.panels, fabric], [this.rails, rail]] as const) {
      const m = new THREE.Mesh(mergeGeometries(geos), mat);
      m.castShadow = true; m.receiveShadow = true; s.add(m);
    }

    // the break area by the south wall: the phone on a cabinet, a cooler, printers, plants
    const prop = (name: string, x: number, z: number, ry: number, hw: number, hd: number, top: number) => {
      const o = mod(name).clone(); o.position.set(x, 0, z); o.rotation.y = ry; s.add(o);
      this.box(x - hw, z - hd, x + hw, z + hd, top);
      return o;
    };
    const stand = prop('cabinet', this.phoneSpot.x, this.phoneSpot.z, Math.PI, 0.26, 0.2, 1.0);
    this.phoneSpot.y = new THREE.Box3().setFromObject(stand).max.y; // the phone lies on top
    prop('cooler', -11.5, 13.2, Math.PI / 2, 0.25, 0.38, 0.9);
    prop('plant', -11.5, 15.4, 0, 0.2, 0.2, 0.7);
    prop('fan', -6.5, 15.4, Math.PI, 0.22, 0.22, 1.2);
    prop('printer', -3.5, 15.4, Math.PI, 0.42, 0.4, 1.0);
    prop('printer_white', -1.8, 15.4, Math.PI, 0.42, 0.4, 1.0);
    prop('cabinet', 1.2, 15.6, Math.PI, 0.26, 0.2, 1.0);
    prop('cabinet', 1.8, 15.6, Math.PI, 0.26, 0.2, 1.0);
    prop('boxes', 3.0, 15.5, 0, 0.2, 0.32, 0.25);
    prop('plant', 11.5, -14.9, 0, 0.2, 0.2, 0.7);
    prop('printer', 11.4, 13.5, -Math.PI / 2, 0.4, 0.42, 1.0);

    // the phone
    const nb = new THREE.Box3().setFromObject(nokia.scene), size = nb.getSize(new THREE.Vector3());
    nokia.scene.scale.setScalar(0.135 / Math.max(size.x, size.y, size.z));
    nokia.scene.position.sub(new THREE.Box3().setFromObject(nokia.scene).getCenter(new THREE.Vector3()));
    this.phone = new THREE.Group();
    this.phone.add(nokia.scene);
    this.layPhone();

    const nav = new Nav(this.blockers);
    this.agents = ROUTES.map((r) => new Agent(agent, r, nav, () => this.caught()));
    for (const a of this.agents) s.add(a.root);

    // overlays: the phone's text, the alert meter, the prompt
    const mk = (css: Partial<CSSStyleDeclaration>) => { const d = document.createElement('div'); Object.assign(d.style, { position: 'fixed', pointerEvents: 'none', display: 'none', font: '13px/1.45 ui-monospace, monospace' }, css); document.body.append(d); return d; };
    this.callBox = mk({ right: '6vw', bottom: '12vh', width: 'min(330px, 70vw)', padding: '12px 14px', color: '#1d2b12', background: 'rgba(160,190,110,.92)', border: '2px solid #2a3a1c', borderRadius: '6px', whiteSpace: 'pre-wrap', boxShadow: '0 0 30px rgba(150,200,100,.25)' });
    this.meter = mk({ left: '50%', top: '22px', width: '180px', height: '6px', marginLeft: '-90px', border: '1px solid rgba(230,90,70,.7)', padding: '1px' });
    this.meter.innerHTML = '<b style="display:block;height:100%;width:0;background:#e8553f"></b>';
    this.prompt = mk({ left: '50%', top: '62%', transform: 'translateX(-50%)', color: 'rgba(170,240,180,.9)', letterSpacing: '.12em' });
  }

  /** A run of panel along x (z0 === z1) or z (x0 === x1). */
  private panel(x0: number, z0: number, x1: number, z1: number): void {
    const t = THICK / 2;
    const [a, b, c, d] = z0 === z1 ? [x0, z0 - t, x1, z0 + t] : [x0 - t, z0, x0 + t, z1];
    this.panels.push(slab(a, b, c, d, 0, PANEL - 0.04, 1.2, PANEL - 0.04)); // one texture tile: a 1.2 m panel, floor to rail
    this.rails.push(slab(a - 0.01, b - 0.01, c + 0.01, d + 0.01, PANEL - 0.04, PANEL));
    this.box(a, b, c, d, PANEL);
  }

  /** 2 x 3 cubicles from (x0, z0); the west column opens west, the east column east. */
  private cluster(x0: number, z0: number, desks: THREE.Matrix4[]): void {
    const x1 = x0 + 2 * CELL, z1 = z0 + 3 * CELL, mid = x0 + CELL;
    this.panel(x0, z0, x1, z0); this.panel(x0, z1, x1, z1);
    this.panel(mid, z0, mid, z1);
    for (let r = 1; r < 3; r++) this.panel(x0, z0 + r * CELL, x1, z0 + r * CELL);
    const gap = (CELL - DOOR) / 2;
    for (let r = 0; r < 3; r++) {
      const a = z0 + r * CELL;
      for (const x of [x0, x1]) { this.panel(x, a, x, a + gap); this.panel(x, a + CELL - gap, x, a + CELL); }
      // desks: their back (the module's +x) to the middle wall, the chair toward the opening
      const zc = a + CELL / 2;
      desks.push(new THREE.Matrix4().makeTranslation(mid - 0.05 - 0.7, 0, zc));
      desks.push(new THREE.Matrix4().makeRotationY(Math.PI).setPosition(mid + 0.05 + 0.7, 0, zc));
      // a desk blocks walking, not sight
      this.blockers.push({ min: new THREE.Vector2(mid - 1.0, zc - 1.0), max: new THREE.Vector2(mid - 0.05, zc + 1.0), top: 0.8 });
      this.blockers.push({ min: new THREE.Vector2(mid + 0.05, zc - 1.0), max: new THREE.Vector2(mid + 1.0, zc + 1.0), top: 0.8 });
    }
  }

  /** One InstancedMesh per piece of a module, all placed by the given matrices. */
  private instanced(src: THREE.Object3D, at: THREE.Matrix4[]): void {
    src.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
    src.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const local = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
      const im = new THREE.InstancedMesh(m.geometry, m.material, at.length);
      at.forEach((t, i) => im.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(t, local)));
      im.castShadow = true; im.receiveShadow = true;
      im.computeBoundingSphere();
      this.scene.add(im);
    });
  }

  /** Floor, walls, ceiling with tube lights, the closed offices on the east, the north windows (one of them open). */
  private shell(): void {
    const s = this.scene;
    const carpet = canvasTex(speckle('#3a423a', 40, 40, [0, 8, 0]));
    carpet.repeat.set(W, D);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W * 2, D * 2), new THREE.MeshStandardMaterial({ map: carpet, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; s.add(floor);

    const wallMat = new THREE.MeshStandardMaterial({ color: 0x9aa494, roughness: 0.85 });
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W * 2, D * 2), new THREE.MeshStandardMaterial({ color: 0x8c948a, roughness: 0.9 }));
    ceil.rotation.x = Math.PI / 2; ceil.position.y = H; s.add(ceil);
    const wall = (w: number, x: number, z: number, ry: number) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, H), wallMat); m.position.set(x, H / 2, z); m.rotation.y = ry; m.receiveShadow = true; s.add(m); };
    wall(D * 2, -W, 0, Math.PI / 2); wall(D * 2, W, 0, -Math.PI / 2); wall(W * 2, 0, D, Math.PI);
    // north: wall below and above a band of windows; the panes glow (the day outside is blown out)
    const band = (y0: number, y1: number) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(W * 2, y1 - y0), wallMat); m.position.set(0, (y0 + y1) / 2, -D); s.add(m); };
    band(0, 0.9); band(2.4, H);
    const pane = new THREE.MeshBasicMaterial({ color: 0xb8d0bc }), open = new THREE.MeshBasicMaterial({ color: 0xffffff });
    for (let x = -W + 1; x < W; x += 2) {
      const isExit = x > EXIT.x0 && x < EXIT.x1;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.5), isExit ? open : pane);
      m.position.set(x, 1.65, -D + 0.01); s.add(m);
      if (isExit) { const glow = new THREE.PointLight(0xe0ffe0, 6, 7, 1.5); glow.position.set(x, 1.7, -D + 1); s.add(glow); }
    }
    for (let x = -W; x <= W; x += 2) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.5, 0.1), wallMat); m.position.set(x, 1.65, -D + 0.05); s.add(m); }

    // the closed offices: a solid block along the east wall, a door and a frosted pane per room on its face
    const { x0, z0, z1 } = OFFICES;
    const block = new THREE.Mesh(slab(x0, z0, W, z1, 0, H), wallMat); block.receiveShadow = true; s.add(block);
    const door = new THREE.MeshStandardMaterial({ color: 0x3a2a1e, roughness: 0.6 });
    const frost = new THREE.MeshStandardMaterial({ color: 0xc8d8cc, emissive: 0x6a7a6c, emissiveIntensity: 0.5, roughness: 0.2 });
    for (let z = z0 + 0.6; z + 3.4 <= z1; z += 4) {
      const d = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 2.1), door); d.position.set(x0 - 0.01, 1.05, z + 0.7); d.rotation.y = -Math.PI / 2; s.add(d);
      const f = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.2), frost); f.position.set(x0 - 0.01, 1.5, z + 2.3); f.rotation.y = -Math.PI / 2; s.add(f);
    }
    this.box(x0, z0, W, z1, 9);

    // tubes: a grid of glowing strips
    const tubes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.04, 1.2), new THREE.MeshBasicMaterial({ color: 0xc8dcc8 }), 80);
    let n = 0; const m4 = new THREE.Matrix4();
    for (let x = -10.4; x <= 8; x += 3.2) for (let z = -14.4; z <= 14.4; z += 3.6) { if (n < 80) tubes.setMatrixAt(n++, m4.makeTranslation(x, H - 0.03, z)); }
    tubes.count = n; s.add(tubes);
    for (const [x, z] of [[-7, -10], [5, -10], [-7, 0], [5, 0], [-7, 8], [5, 8], [-4, 13.5], [9.5, -14.5]]) { const l = new THREE.PointLight(0xdfffe0, 2.2, 11, 1.4); l.position.set(x, H - 0.3, z); s.add(l); }

    const edge = (a: number, b: number, c: number, d: number) => this.blockers.push({ min: new THREE.Vector2(a, b), max: new THREE.Vector2(c, d), top: 9 });
    edge(-W - 2, -D - 2, -W, D + 2); edge(W, -D - 2, W + 2, D + 2); edge(-W, D, W, D + 2); edge(-W, -D - 2, W, -D);
  }

  /** Blocks walking and sight up to top. */
  private box(x0: number, z0: number, x1: number, z1: number, top: number): void {
    const b = { min: new THREE.Vector2(x0, z0), max: new THREE.Vector2(x1, z1), top };
    this.blockers.push(b); this.occluders.push(b);
  }

  private layPhone(): void {
    this.phone.removeFromParent();
    this.scene.add(this.phone);
    this.phone.position.copy(this.phoneSpot).setY(this.phoneSpot.y + 0.012);
    this.phone.rotation.set(-Math.PI / 2, 0, 0.4);
  }

  enter(): void {
    this.scene.add(this.camera);
    this.state = 'sneak';
    this.alarmed = false;
    for (const a of this.agents) a.reset();
    this.player.canCrouch = true;
    if (this.call < 0) { this.layPhone(); this.stopRing?.(); this.stopRing = this.audio.ring(); }
    this.meter.style.display = 'block';
  }

  leave(): void {
    this.stopRing?.(); this.stopRing = null;
    this.player.canCrouch = false;
    for (const d of [this.callBox, this.meter, this.prompt]) d.style.display = 'none';
    this.scene.remove(this.camera);
  }

  /** E: the phone, if it is in reach. */
  use(): void {
    if (this.call >= 0 || this.state !== 'sneak') return;
    if (this.player.pos.distanceTo(this.phoneSpot.clone().setY(0)) > 1.9) return;
    this.stopRing?.(); this.stopRing = null;
    this.call = 0; this.callT = 0;
    this.phone.removeFromParent();
    this.camera.add(this.phone);
    this.phone.position.set(0.17, -0.15, -0.36);
    this.phone.rotation.set(0.25, -0.35, 0.1);
    this.prompt.style.display = 'none';
    this.callBox.style.display = 'block';
  }

  get alert(): number { return Math.max(0, ...this.agents.map((a) => (a.state === 'chase' || a.state === 'strike' ? 1 : a.alert))); }
  get agentList(): readonly Agent[] { return this.agents; }

  private caught(): void {
    if (this.state !== 'sneak') return;
    this.state = 'caught';
    this.onCaught();
  }

  update(dt: number): void {
    const P = this.player, eye = this.camera.position;
    // the phone: the prompt near it, then the call typed out line by line
    if (this.call < 0) {
      const near = P.pos.distanceTo(this.phoneSpot.clone().setY(0)) < 1.9;
      this.prompt.textContent = 'E — odbierz telefon';
      this.prompt.style.display = near && this.state === 'sneak' ? 'block' : 'none';
    } else if (this.call < CALL.length) {
      this.callT += dt;
      const line = CALL[this.call], shown = Math.min(line.length, Math.floor(this.callT * 26));
      const before = this.callBox.dataset.n ? Number(this.callBox.dataset.n) : 0;
      if (shown > before && line[shown - 1] !== ' ') this.audio.chirp();
      this.callBox.dataset.n = String(shown);
      this.callBox.textContent = CALL.slice(Math.max(0, this.call - 2), this.call).concat(line.slice(0, shown)).join('\n');
      if (this.callT > line.length / 26 + 1.6) { this.call++; this.callT = 0; this.callBox.dataset.n = '0'; }
    } else if (this.callBox.style.display !== 'none') {
      this.callBox.style.display = 'none';
      this.camera.remove(this.phone); // put away
    }

    // the agents: sight (a cone, the panels in the way), hearing (footsteps), then their rounds
    const hs = Math.hypot(P.vel.x, P.vel.z);
    const loud = P.running && hs > 3 ? HEAR_RUN : !P.crouching && hs > 1 ? HEAR_WALK : 0;
    for (const a of this.agents) {
      if (this.state === 'sneak') {
        const ae = a.eye, to = eye.clone().sub(ae), d = to.length();
        const inCone = d < SIGHT && to.clone().setY(0).normalize().dot(a.forward) > CONE;
        const seen = inCone && !occluded(ae, eye, this.occluders);
        const heard = d < loud;
        if (seen) {
          a.alert += dt * (0.3 + 1.6 * (1 - d / SIGHT)) * (P.crouching ? 0.55 : 1);
          a.lastSeen.copy(P.pos).setY(0); a.sinceSeen = 0;
        } else {
          a.sinceSeen += dt;
          if (heard) { a.alert += dt * 0.7; a.lastSeen.copy(P.pos).setY(0); }
          else a.alert -= dt * 0.12;
        }
        a.alert = THREE.MathUtils.clamp(a.alert, 0, 1);
        if (a.alert >= 1 && a.state !== 'chase' && a.state !== 'strike') {
          a.enter('chase');
          if (!this.alarmed) { this.alarmed = true; this.audio.alarm(); }
        } else if (a.alert > 0.3 && (a.state === 'walk' || a.state === 'look' || a.state === 'back')) a.enter('wary');
      }
      a.update(dt, this.blockers, P.pos);
    }
    if (!this.agents.some((a) => a.state === 'chase')) this.alarmed = false;
    (this.meter.firstChild as HTMLElement).style.width = `${Math.round(this.alert * 100)}%`;

    // the way out
    if (this.state === 'sneak' && P.pos.z < EXIT.z && P.pos.x > EXIT.x0 && P.pos.x < EXIT.x1) {
      this.state = 'out';
      this.leave();
      this.onEnd();
    }
  }
}
