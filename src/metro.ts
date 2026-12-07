import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Audio } from './audio';
import { Bout } from './bout';
import { canvasTex, slab, speckle } from './kit';
import { Morph } from './morph';
import type { Blocker, Player } from './player';

/**
 * The metro: a side platform at night, built here from boxes and canvas textures. The player comes down the stairs at
 * the west end; a pay phone rings at the east end. Half way, a man waits at the edge of the platform. When the player
 * comes near, an agent takes him over (src/morph.ts: the body turns to code from the crown down and comes out of it
 * in a black suit) and stands in the way: a fist fight (src/bout.ts). An agent always gets up again; the only way past
 * him is to knock him down at the edge, onto the tracks, where the next train takes him. Then the phone.
 * Express trains run through without stopping: one goes by as the player arrives.
 */
const X0 = -30, X1 = 30;           // platform ends
const BACK = 5, EDGE = 0;          // back wall and platform edge (z)
const PIT = -1.15, FAR = -4.6;     // track bed level and the far wall
const TOP = 4.2;                   // ceiling
const TRACK_Z = -2.3;
const TUNNEL = 160;                // how far the tunnels run out of the station
const CAR = 18, CARS = 4, LEN = CAR * CARS, SPEED = 24;
const AGENT_HP = 150;
const PHONE = new THREE.Vector3(28.4, 0, BACK - 0.25);
const MAN = new THREE.Vector3(3, 0, 0.95);

export type MetroState = 'arrive' | 'take' | 'fight' | 'rise' | 'fall' | 'train' | 'free' | 'down' | 'out';

/** A train of four cars running along the track toward -x; `x` is its front. */
class Train {
  readonly group = new THREE.Group();
  x = Infinity;
  speed = SPEED;
  private lights: THREE.PointLight[] = [];
  private head: THREE.SpotLight;

  constructor(side: THREE.Texture, glow: THREE.Texture, face: THREE.Texture) {
    const steel = new THREE.MeshStandardMaterial({ color: 0x9aa2a4, metalness: 0.7, roughness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x111312, roughness: 0.9 });
    const sideMat = new THREE.MeshStandardMaterial({ map: side, emissive: 0xffe2b0, emissiveMap: glow, emissiveIntensity: 1.6, metalness: 0.55, roughness: 0.4 });
    const faceMat = new THREE.MeshStandardMaterial({ map: face, emissive: 0xffffff, emissiveMap: face, emissiveIntensity: 0.35, metalness: 0.4, roughness: 0.5 });
    const y0 = -0.95, y1 = 2.9, hw = 1.45;
    const body: THREE.BufferGeometry[] = [], under: THREE.BufferGeometry[] = [];
    for (let c = 0; c < CARS; c++) {
      const a = c * CAR + 0.3, b = (c + 1) * CAR - 0.3;
      body.push(slab(a, -hw, b, hw, y0 + 0.5, y1));
      under.push(slab(a + 1.5, -hw + 0.35, b - 1.5, hw - 0.35, y0 + 0.05, y0 + 0.5));
      for (const s of [1, -1]) {
        const p = new THREE.Mesh(new THREE.PlaneGeometry(b - a, y1 - y0 - 0.5), sideMat);
        p.position.set((a + b) / 2, (y0 + 0.5 + y1) / 2, s * (hw + 0.005));
        if (s < 0) p.rotation.y = Math.PI;
        this.group.add(p);
      }
    }
    this.group.add(new THREE.Mesh(mergeGeometries(body), steel), new THREE.Mesh(mergeGeometries(under), dark));
    const front = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, y1 - y0 - 0.5), faceMat);
    front.position.set(0.295, (y0 + 0.5 + y1) / 2, 0); front.rotation.y = -Math.PI / 2;
    this.group.add(front);
    this.head = new THREE.SpotLight(0xfff4dc, 0, 70, 0.5, 0.6, 1.2);
    this.head.position.set(-0.2, 0.6, 0);
    this.head.target.position.set(-20, 0, 0);
    this.group.add(this.head, this.head.target);
    for (const [x, k] of [[-1.5, 0], [CAR * 0.5, 1], [CAR * 2, 1], [CAR * 3.5, 1]] as const) {
      const l = new THREE.PointLight(k ? 0xffd9a0 : 0xfff2d8, 0, 14, 1.5);
      l.position.set(x, 1.6, 2.2);
      this.lights.push(l);
      this.group.add(l);
    }
    this.group.position.set(1e4, 0, TRACK_Z);
  }

  /** Sends it in: its front at x, running at speed. */
  start(x: number, speed = SPEED): void { this.x = x; this.speed = speed; }
  get running(): boolean { return this.x + LEN > X0 - TUNNEL; }
  /** The nearest point of it to x along the track. */
  nearest(x: number): number { return THREE.MathUtils.clamp(x, this.x, this.x + LEN); }

  update(dt: number): void {
    if (!this.running) { this.group.visible = false; for (const l of this.lights) l.intensity = 0; this.head.intensity = 0; return; }
    this.x -= this.speed * dt;
    this.group.visible = true;
    this.group.position.x = this.x;
    // its own lights only count inside the station (and the head lamp as it comes down the tunnel)
    const inside = (x: number) => THREE.MathUtils.smoothstep(x, X0 - 25, X0) * (1 - THREE.MathUtils.smoothstep(x, X1, X1 + 25));
    this.lights.forEach((l, i) => { l.intensity = (i ? 9 : 16) * inside(this.x + l.position.x); });
    this.head.intensity = 900 * (1 - THREE.MathUtils.smoothstep(this.x, X0 + 10, X0 - 30));
  }
}

export class Metro {
  readonly scene = new THREE.Scene();
  readonly blockers: Blocker[] = [];
  readonly spawn = new THREE.Vector3(-27.6, 0, 3.4);
  readonly spawnYaw = -Math.PI / 2; // looking east, along the platform
  state: MetroState = 'arrive';
  stateT = 0;
  /** The player is down: the floor goes dark and the fight starts over (retry()). */
  onDown: () => void = () => {};
  /** The phone answered: out of the system. */
  onEnd: () => void = () => {};
  /** A line for the hint at the bottom of the screen. */
  onHint: (text: string) => void = () => {};
  /** For the lens: code over the picture, and how hard it tears (both 0..1). */
  code = 0;
  glitch = 0;
  flash = 0;
  readonly bout: Bout;
  readonly morph: Morph;
  readonly train: Train;

  private man: THREE.Object3D;
  private manLight = new THREE.PointLight(0x40ff70, 0, 6, 1.6);
  private stopBell: (() => void) | null = null;
  private trainSound: ReturnType<Audio['train']> | null = null;
  private hornAt = Infinity;
  private flickers: THREE.MeshStandardMaterial[] = [];
  private prompt: HTMLDivElement;
  private downs = 0;
  private fallV = 0;
  private time = 0;

  constructor(agent: GLTF, fists: GLTF, glyphs: THREE.Texture, env: THREE.Texture, private audio: Audio,
    private camera: THREE.PerspectiveCamera, private player: Player) {
    const s = this.scene;
    s.background = new THREE.Color(0x050806);
    s.fog = new THREE.Fog(0x050806, 16, 52);
    s.environment = env;
    s.environmentIntensity = 0.25;
    s.add(new THREE.HemisphereLight(0xd8f2dc, 0x141a14, 0.55));
    // the tubes overhead, as one soft key light with shadows for the fight, and a row of point lights
    const key = new THREE.DirectionalLight(0xe0ffe4, 0.8);
    key.position.set(2, 12, 6); key.target.position.set(0, 0, 1.5);
    key.castShadow = true;
    key.shadow.mapSize.set(4096, 1024);
    Object.assign(key.shadow.camera, { left: -32, right: 32, top: 6, bottom: -6, near: 1, far: 30 });
    key.shadow.bias = -0.0004;
    s.add(key, key.target);
    for (let x = X0 + 5; x < X1; x += 10) {
      const l = new THREE.PointLight(0xdcffe0, 7, 11, 1.4);
      l.position.set(x, TOP - 0.4, 2.2);
      s.add(l);
    }

    this.build();
    this.train = new Train(...this.trainTextures());
    s.add(this.train.group);

    // the man waiting for the train, who will not be a man for long
    this.man = cloneRig(agent.scene);
    this.morph = new Morph(this.man, glyphs);
    s.add(this.man, this.morph.shed, this.manLight);
    this.bout = new Bout(this.man, agent.animations, fists, audio, camera,
      { name: 'AGENT', hp: AGENT_HP, bounds: [X0 + 1.5, EDGE + 0.45, X1 - 1.5, BACK - 0.6], power: 1.15, pace: [0.9, 0.8] });
    this.bout.onWon = () => this.knockedDown();
    this.bout.onLost = () => { this.go('down'); this.onDown(); };
    this.blockers.push(this.bout.box);

    const mk = (css: Partial<CSSStyleDeclaration>) => { const d = document.createElement('div'); Object.assign(d.style, { position: 'fixed', pointerEvents: 'none', display: 'none', font: '13px/1.45 ui-monospace, monospace' }, css); document.body.append(d); return d; };
    this.prompt = mk({ left: '50%', top: '62%', transform: 'translateX(-50%)', color: 'rgba(170,240,180,.9)', letterSpacing: '.12em' });
  }

  private go(s: MetroState): void { this.state = s; this.stateT = 0; }

  /** The player comes down the stairs: the man at the edge, the phone ringing, an express on its way. */
  arrive(): void {
    this.scene.add(this.camera);
    this.go('arrive');
    this.downs = 0;
    this.man.visible = true;
    this.man.position.copy(MAN); this.man.rotation.set(0, Math.PI, 0);
    this.morph.value = 0; this.morph.glow = 0; this.morph.flicker = 0;
    this.bout.face = false;
    this.bout.play('look', 0);
    this.stopBell?.(); this.stopBell = this.audio.bell();
    this.trainSound ??= this.audio.train();
    this.train.start(X1 + 150); // the express that goes by as he arrives
    this.hornAt = X1 + 40;
  }

  leave(): void {
    this.stopBell?.(); this.stopBell = null;
    this.trainSound?.stop(); this.trainSound = null;
    this.bout.detach();
    this.prompt.style.display = 'none';
    this.scene.remove(this.camera);
  }

  /** After the player went down: back on the feet a few steps from him, the fight again. */
  retry(): void {
    const me = this.man.position;
    const x = me.x - 5 > X0 + 2 ? me.x - 5 : me.x + 5;
    this.player.pos.set(x, 0, 2.6); this.player.vel.set(0, 0, 0);
    this.player.yaw = Math.atan2(-(me.x - x), -(me.z - 2.6)); this.player.pitch = 0;
    this.player.locked = false;
    this.camera.rotation.z = 0;
    this.go('fight');
    this.bout.begin({ player: 100, foe: AGENT_HP });
  }

  /** E: the phone, once the way to it is free. */
  use(): void {
    if (this.state !== 'free' || this.player.pos.distanceTo(PHONE) > 1.7) return;
    this.stopBell?.(); this.stopBell = null;
    this.audio.knock();
    this.prompt.style.display = 'none';
    this.go('out');
    this.onEnd();
  }

  private knockedDown(): void {
    const me = this.man.position, p = this.bout.pushedTo;
    if (me.z < EDGE + 1.6 && p.z < -0.25) { this.go('fall'); this.fallV = 0; return; }
    this.go('rise');
    if (this.downs++ === 0) this.onHint('Agent zawsze wstaje. Powal go na krawędzi peronu — na tory.');
  }

  update(dt: number): void {
    this.stateT += dt; this.time += dt;
    const P = this.player, me = this.man.position, t = this.stateT;
    const b = this.bout, m = this.morph;
    // (the lens costs a pass while any of these is above zero: they snap to it)
    const decay = (v: number, k: number) => (v *= Math.exp(-dt * k)) < 0.01 ? 0 : v;
    this.code = decay(this.code, 2); this.glitch = decay(this.glitch, 3); this.flash = decay(this.flash, 5);

    switch (this.state) {
      case 'arrive':
        if (P.pos.x > MAN.x - 6.5) {
          // he twitches, turns, and the code runs down him
          this.go('take');
          b.attach();
          b.face = true;
          b.play('hithead', 0.2, 0.4);
          this.audio.takeover(3.2);
        }
        break;
      case 'take': {
        const k = THREE.MathUtils.clamp((t - 0.5) / 2.6, 0, 1);
        m.value = k * k * (3 - 2 * k);
        m.glow = Math.sin(Math.PI * Math.min(1, t / 3.4)) * 0.9;
        this.code = Math.max(this.code, 0.2 * Math.sin(Math.PI * Math.min(1, t / 3.4)));
        if (t > 1.2 && b.act.clip === 'hithead') b.play('idle', 1.2);
        if (t > 3.6) { m.glow = 0; this.go('fight'); b.begin(); }
        break;
      }
      case 'rise':
        // down, then the host flickers and he is up again, mended
        if (t > 2.2) { m.flicker = Math.min(1, (t - 2.2) * 3) * (1 - THREE.MathUtils.smoothstep(t, 2.9, 3.2)); if (t < 2.25) this.audio.takeover(0.9); }
        if (t > 3.2) { m.flicker = 0; this.go('fight'); b.begin({ foe: AGENT_HP * 0.6 }); }
        break;
      case 'fall':
        // over the edge, backwards, onto the track bed; a horn down the tunnel
        if (me.y > PIT) {
          if (me.z > EDGE - 0.9) me.z -= dt * 2.6;
          if (me.z < EDGE - 0.1) { this.fallV += 9.8 * dt; me.y = Math.max(PIT, me.y - this.fallV * dt); }
        }
        // (one already on its way to him will do; one that has gone by is sent round again)
        if (t > 0.4 && this.hornAt !== Infinity && (!this.train.running || this.train.x + LEN < me.x)) {
          this.train.start(me.x + SPEED * 3.4); this.hornAt = Infinity; this.trainSound?.horn(); this.onHint('');
        }
        if (t > 1.9 && b.act.clip === 'down') { b.play('idle', 0.7); b.face = false; }
        if (t > 1.9) { // up on the track bed, he turns to the light
          let d = Math.PI / 2 - this.man.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
          this.man.rotation.y += d * Math.min(1, dt * 3);
        }
        if (this.train.running && me.y <= PIT && this.train.x < me.x + 0.6) {
          // the train takes the host; the agent is out of him before the light reaches the bottom of it
          this.go('train');
          m.flicker = 1;
          this.flash = 0.25; this.code = 0.3; this.glitch = 0.18;
          this.audio.hit(); this.audio.takeover(1.2);
        }
        break;
      case 'train':
        if (t > 0.15) this.man.visible = false;
        m.flicker = t < 0.8 ? 1 : 0; // (the sprites keep peeling for a moment where he was)
        if (this.train.x + LEN < X0 - 5) {
          this.go('free');
          b.detach();
          this.onHint('');
        }
        break;
      case 'free': {
        const near = P.pos.distanceTo(PHONE) < 1.7;
        this.prompt.textContent = 'E — odbierz telefon';
        this.prompt.style.display = near ? 'block' : 'none';
        break;
      }
    }
    b.update(dt);
    if (this.state === 'fall' && me.y <= PIT) b.box.min.set(1e4, 1e4); // (no longer in the player's way)
    m.update(dt, this.time);
    m.pixelScale = innerHeight * Math.min(devicePixelRatio, 2) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    this.manLight.position.set(me.x, me.y + 1.2, me.z);
    this.manLight.intensity = 6 * (m.glow + m.flicker * 0.7 + (this.state === 'take' ? 0.5 : 0));

    // the trains: one long sound, as loud as the nearest car is near; the horn as one comes out of the tunnel
    this.train.update(dt);
    const near = this.train.running ? Math.hypot(this.train.nearest(P.pos.x) - P.pos.x, TRACK_Z - P.pos.z) : 999;
    this.trainSound?.level(Math.max(0, 1 - near / 70), this.train.speed);
    if (this.train.running && this.train.x < this.hornAt) { this.hornAt = -Infinity; this.trainSound?.horn(); }
    // the wind and the shaking of a train going by
    const shake = Math.max(0, 1 - near / 9);
    if (shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * 0.02 * shake;
      this.camera.position.y += (Math.random() - 0.5) * 0.02 * shake;
      this.camera.rotation.z += (Math.random() - 0.5) * 0.006 * shake;
    }
    // a tube or two that will not stay lit
    for (const [i, f] of this.flickers.entries()) f.emissiveIntensity = Math.sin(this.time * (13 + i * 7)) + Math.sin(this.time * 2.3 + i) > 0.6 ? 0.25 : 2.2;
  }

  /** Where the agent stands (for tests). */
  get agent(): THREE.Object3D { return this.man; }

  // ---- the station ----------------------------------------------------------------------------------------------
  private build(): void {
    const s = this.scene;
    const tiles = canvasTex((g, n) => {
      const k = n / 4;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        const v = 214 + Math.random() * 22;
        g.fillStyle = `rgb(${v},${v + 4},${v - 10})`; g.fillRect(i * k, j * k, k, k);
        const gr = g.createLinearGradient(i * k, j * k, (i + 1) * k, (j + 1) * k);
        gr.addColorStop(0, 'rgba(255,255,255,.12)'); gr.addColorStop(1, 'rgba(0,0,0,.08)');
        g.fillStyle = gr; g.fillRect(i * k, j * k, k, k);
      }
      g.strokeStyle = '#6f736a'; g.lineWidth = 3;
      for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * k, 0); g.lineTo(i * k, n); g.moveTo(0, i * k); g.lineTo(n, i * k); g.stroke(); }
    });
    const wallMat = new THREE.MeshStandardMaterial({ map: tiles, roughness: 0.35, metalness: 0.05 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x1f5a3a, roughness: 0.3 });
    const floorMat = new THREE.MeshStandardMaterial({ map: canvasTex(speckle('#5d605c', 70, 50, [0, 2, 0])), roughness: 0.75 });
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0x1c1f1d, roughness: 0.95 });
    const bedMat = new THREE.MeshStandardMaterial({ map: canvasTex(speckle('#24231f', 20, 45, [4, 2, 0])), roughness: 1 });
    const concrete = new THREE.MeshStandardMaterial({ map: canvasTex(speckle('#3a3d3a', 45, 35, [0, 2, 0])), roughness: 0.95 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x2a3330, metalness: 0.6, roughness: 0.5 });
    const rail = new THREE.MeshStandardMaterial({ color: 0x8a8580, metalness: 0.9, roughness: 0.3 });
    const add = (g: THREE.BufferGeometry, mat: THREE.Material, shadow = true) => { const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.castShadow = shadow; s.add(m); return m; };
    const block = (x0: number, z0: number, x1: number, z1: number, top = 5) => this.blockers.push({ min: new THREE.Vector2(x0, z0), max: new THREE.Vector2(x1, z1), top });

    // platform, its edge, the walls, the ceiling
    add(slab(X0, EDGE, X1, BACK, -0.4, 0, 1), floorMat, false);
    add(slab(X0, EDGE - 0.02, X1, EDGE + 0.03, PIT, 0.005, 1), concrete, false);
    const edgeTex = canvasTex((g, n) => {
      g.fillStyle = '#c9a51c'; g.fillRect(0, 0, n, n);
      g.fillStyle = '#e2bd2a';
      for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) { g.beginPath(); g.arc((i + 0.5) * n / 6, (j + 0.5) * n / 6, n / 22, 0, 7); g.fill(); }
    });
    add(slab(X0, EDGE, X1, EDGE + 0.45, 0, 0.006, 0.45), new THREE.MeshStandardMaterial({ map: edgeTex, roughness: 0.6 }), false);
    add(slab(X0, EDGE + 0.62, X1, EDGE + 0.7, 0, 0.006), new THREE.MeshStandardMaterial({ color: 0xcfd2c8, roughness: 0.6 }), false);
    // the back wall has the stairs cut into it at the west end
    const stairX = [X0 + 0.6, X0 + 3.6];
    add(slab(stairX[1], BACK, X1, BACK + 0.3, 0, TOP, 0.6), wallMat, false);
    add(slab(X0, BACK, stairX[0], BACK + 0.3, 0, TOP, 0.6), wallMat, false);
    add(slab(stairX[0], BACK, stairX[1], BACK + 0.3, 2.6, TOP, 0.6), wallMat, false);
    add(slab(stairX[1], BACK - 0.02, X1, BACK, 1.0, 1.15), trimMat, false);
    add(slab(X0 - 0.5, FAR - 0.3, X1 + 0.5, FAR, PIT, TOP, 0.6), wallMat, false);
    add(slab(X0 - 0.5, FAR, X1 + 0.5, FAR + 0.02, 1.2, 1.35), trimMat, false);
    for (const x of [X0, X1]) {
      const o = x < 0 ? -0.4 : 0;
      add(slab(x + o, EDGE, x + o + 0.4, BACK + 0.3, 0, TOP, 0.6), wallMat, false);   // over the platform
      add(slab(x + o, FAR, x + o + 0.4, EDGE, 3.0, TOP, 0.6), wallMat, false);        // over the tunnel mouth
    }
    add(slab(X0 - 0.5, FAR, X1 + 0.5, BACK + 0.3, TOP, TOP + 0.3), ceilMat, false);
    for (let x = X0 + 2.5; x < X1; x += 5) add(slab(x - 0.15, FAR, x + 0.15, BACK, TOP - 0.35, TOP), steel, false); // beams
    // the far side: steel columns on the wall
    for (let x = X0 + 2.5; x < X1; x += 5) add(slab(x - 0.14, FAR + 0.02, x + 0.14, FAR + 0.3, PIT, TOP - 0.35), steel);

    // the track bed, the rails, the sleepers, out into the tunnels both ways
    const bx0 = X0 - TUNNEL, bx1 = X1 + TUNNEL;
    add(slab(bx0, FAR, bx1, EDGE, PIT - 0.3, PIT, 1), bedMat, false);
    add(slab(X0, EDGE - 0.3, X1, EDGE, PIT, -0.02, 0.6), concrete, false); // the platform's face
    const rails: THREE.BufferGeometry[] = [];
    for (const dz of [-0.72, 0.72]) rails.push(slab(bx0, TRACK_Z + dz - 0.035, bx1, TRACK_Z + dz + 0.035, PIT + 0.05, PIT + 0.2));
    rails.push(slab(bx0, FAR + 0.55, bx1, FAR + 0.65, PIT + 0.05, PIT + 0.22)); // the live rail
    add(mergeGeometries(rails), rail, false);
    const sleeperN = Math.floor((bx1 - bx0) / 0.7);
    const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.24, 0.1, 2.5), concrete, sleeperN);
    const mtx = new THREE.Matrix4();
    for (let i = 0; i < sleeperN; i++) sleepers.setMatrixAt(i, mtx.makeTranslation(bx0 + i * 0.7, PIT + 0.03, TRACK_Z));
    sleepers.receiveShadow = true;
    s.add(sleepers);
    // the tunnels: a dark tube each way, with a signal lamp now and then
    const tubeMat = new THREE.MeshStandardMaterial({ color: 0x151815, roughness: 1, side: THREE.BackSide });
    for (const [a, b] of [[bx0, X0], [X1, bx1]]) {
      const t = new THREE.Mesh(slab(a, FAR, b, EDGE + 0.4, PIT - 0.3, 3.0), tubeMat); s.add(t);
      for (let x = a + 12; x < b; x += 24) {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: x > 0 ? 0xff3020 : 0x40ff60 }));
        lamp.position.set(x, 1.6, FAR + 0.15); s.add(lamp);
      }
    }

    // the stairs the player came down, toward a light at the top
    const stepMat = new THREE.MeshStandardMaterial({ map: canvasTex(speckle('#6a6c66', 80, 40, [0, 2, 0])), roughness: 0.8 });
    const steps: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) steps.push(slab(stairX[0], BACK + 0.3 + i * 0.3, stairX[1], BACK + 0.6 + i * 0.3 + 4, 0, 0.17 * (i + 1)));
    add(mergeGeometries(steps), stepMat, false);
    for (const x of stairX) add(slab(x - 0.1, BACK, x + 0.1, BACK + 6, 0, TOP + 1.5, 0.6), wallMat, false);
    add(slab(stairX[0], BACK + 0.3, stairX[1], BACK + 6, 2.6 + 0.17 * 4, TOP + 1.6), ceilMat, false);
    const glowTop = new THREE.Mesh(new THREE.PlaneGeometry(3, 2), new THREE.MeshBasicMaterial({ color: 0xd8ffe0 }));
    glowTop.position.set((stairX[0] + stairX[1]) / 2, 3.6, BACK + 5.4); glowTop.rotation.y = Math.PI; s.add(glowTop);
    const stairLight = new THREE.PointLight(0xd8ffe0, 5, 7, 1.5); stairLight.position.set(glowTop.position.x, 2.6, BACK + 3); s.add(stairLight);
    block(stairX[0] - 0.2, BACK - 0.05, stairX[1] + 0.2, BACK + 6); // (the way back up is not the way)

    // the tubes: fixtures in two rows, a few of them failing
    const tubeOn = new THREE.MeshStandardMaterial({ color: 0x223322, emissive: 0xe4ffe8, emissiveIntensity: 2.2 });
    const tubesG: THREE.BufferGeometry[] = [];
    for (let x = X0 + 1.5; x < X1 - 1; x += 3.5) for (const z of [1.2, 3.8]) {
      const g = slab(x, z - 0.07, x + 2.4, z + 0.07, TOP - 0.62, TOP - 0.54);
      if ((Math.abs(x - (MAN.x - 1.6)) < 1.8 && z < 2) || Math.abs(x - 15.5) < 0.1) {
        const f = tubeOn.clone(); this.flickers.push(f); add(g, f, false);
      } else tubesG.push(g);
    }
    add(mergeGeometries(tubesG), tubeOn, false);

    // the name of the station on the back wall, and over the tracks
    const strip = document.createElement('canvas'); strip.width = 1024; strip.height = 160;
    { const g = strip.getContext('2d')!; g.fillStyle = '#123d28'; g.fillRect(0, 0, 1024, 160);
      g.strokeStyle = '#d9e3d6'; g.lineWidth = 6; g.strokeRect(10, 10, 1004, 140);
      g.fillStyle = '#e9efe6'; g.font = 'bold 92px "DejaVu Sans", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('PÓŁNOCNA', 512, 84); }
    const nameTex = new THREE.CanvasTexture(strip); nameTex.colorSpace = THREE.SRGBColorSpace; nameTex.anisotropy = 4;
    const nameMat = new THREE.MeshStandardMaterial({ map: nameTex, roughness: 0.4 });
    for (const x of [-16, 0, 16]) { const a = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.5), nameMat); a.position.set(x, 2.4, BACK - 0.01); a.rotation.y = Math.PI; s.add(a); }
    for (const x of [-20, -5, 10, 25]) { const b = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.5), nameMat); b.position.set(x, 2.4, FAR + 0.01); s.add(b); } // (between the columns)

    // posters
    const POSTERS: [string, string, string, string][] = [
      ['#1d3a6b', '#e7c64a', 'ZDĄŻYSZ.', 'Linia 1 — co cztery minuty'],
      ['#f1ede2', '#c22c2c', 'BIAŁY KRÓLIK', 'sklep zoologiczny · ul. Długa 101'],
      ['#141414', '#5dff8a', 'OBUDŹ SIĘ', 'kawa, która nie pyta'],
      ['#6b2a1d', '#f1ede2', 'DOKĄD JEDZIESZ?', 'bilet miesięczny od 1 dnia'],
    ];
    POSTERS.forEach(([bg, fg, big, small], i) => {
      const c = document.createElement('canvas'); c.width = 512; c.height = 720;
      const g = c.getContext('2d')!;
      g.fillStyle = bg; g.fillRect(0, 0, 512, 720);
      g.fillStyle = fg; g.globalAlpha = 0.18; for (let k = 0; k < 9; k++) g.fillRect(0, 80 * k + 20, 512, 26); g.globalAlpha = 1;
      g.font = 'bold 64px "DejaVu Sans", Arial, sans-serif'; g.textAlign = 'center';
      big.split(' ').forEach((w, k, a) => g.fillText(w, 256, 330 + (k - (a.length - 1) / 2) * 76));
      g.font = '26px "DejaVu Sans", Arial, sans-serif'; g.fillText(small, 256, 640);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.7), new THREE.MeshStandardMaterial({ map: t, roughness: 0.5 }));
      p.position.set(-22 + i * 13 + 4.5, 1.7, BACK - 0.02); p.rotation.y = Math.PI; s.add(p);
      const frame = add(slab(p.position.x - 0.66, BACK - 0.04, p.position.x + 0.66, BACK - 0.01, 0.8, 2.6), steel, false);
      frame.renderOrder = -1;
    });

    // benches against the wall, bins
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3b22, roughness: 0.7 });
    for (const x of [-19, -6.5, 10.5, 21]) {
      add(mergeGeometries([slab(x - 1.1, BACK - 0.55, x + 1.1, BACK - 0.1, 0.42, 0.47), slab(x - 1.1, BACK - 0.14, x + 1.1, BACK - 0.08, 0.5, 0.9)]), wood);
      add(mergeGeometries([slab(x - 1.0, BACK - 0.5, x - 0.92, BACK - 0.1, 0, 0.42), slab(x + 0.92, BACK - 0.5, x + 1.0, BACK - 0.1, 0, 0.42)]), steel);
      block(x - 1.1, BACK - 0.55, x + 1.1, BACK, 0.47);
    }
    const binMat = new THREE.MeshStandardMaterial({ color: 0x2f4a36, metalness: 0.4, roughness: 0.5 });
    for (const x of [-12.5, 5.5, 16]) {
      const bin = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.22, 0.8, 16), binMat);
      bin.position.set(x, 0.4, BACK - 0.35); bin.castShadow = true; s.add(bin);
      block(x - 0.25, BACK - 0.6, x + 0.25, BACK, 0.8);
    }

    // the pay phone at the east end, under a lit sign
    const phoneMat = new THREE.MeshStandardMaterial({ color: 0x8b9294, metalness: 0.8, roughness: 0.3 });
    const blackMat = new THREE.MeshStandardMaterial({ color: 0x0d0e0d, roughness: 0.5 });
    const px = PHONE.x, pz = BACK;
    add(slab(px - 0.6, pz - 0.5, px + 0.6, pz - 0.02, 2.05, 2.12), steel);                        // the hood
    add(slab(px - 0.6, pz - 0.5, px - 0.56, pz - 0.02, 0.9, 2.05), steel);
    add(slab(px + 0.56, pz - 0.5, px + 0.6, pz - 0.02, 0.9, 2.05), steel);
    add(slab(px - 0.24, pz - 0.24, px + 0.24, pz - 0.02, 1.0, 1.72), phoneMat);                   // the box
    const keys = canvasTex((g, n) => {
      g.fillStyle = '#7d8486'; g.fillRect(0, 0, n, n);
      g.fillStyle = '#20231f'; g.fillRect(n * 0.12, n * 0.08, n * 0.76, n * 0.18);               // the display
      g.fillStyle = '#d9ddd5'; g.font = `bold ${n * 0.09}px monospace`; g.textAlign = 'center'; g.textBaseline = 'middle';
      '123456789*0#'.split('').forEach((k, i) => { const x = n * (0.28 + (i % 3) * 0.22), y = n * (0.42 + Math.floor(i / 3) * 0.15);
        g.fillStyle = '#c9cdc4'; g.fillRect(x - n * 0.07, y - n * 0.055, n * 0.14, n * 0.11); g.fillStyle = '#20231f'; g.fillText(k, x, y); });
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.36), new THREE.MeshStandardMaterial({ map: keys, metalness: 0.5, roughness: 0.45 }));
    face.position.set(px + 0.03, 1.4, pz - 0.245); face.rotation.y = Math.PI; s.add(face);
    const handset = new THREE.Group();
    const hs = (x: number, y: number, z: number, w: number, h: number, d: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), blackMat); m.position.set(x, y, z); m.castShadow = true; handset.add(m); };
    hs(0, 0, 0, 0.055, 0.22, 0.05); hs(0, 0.12, -0.02, 0.07, 0.06, 0.07); hs(0, -0.12, -0.02, 0.07, 0.06, 0.07);
    handset.position.set(px - 0.29, 1.42, pz - 0.15); s.add(handset);
    const cord = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(px - 0.29, 1.29, pz - 0.15), new THREE.Vector3(px - 0.32, 1.05, pz - 0.14), new THREE.Vector3(px - 0.2, 1.02, pz - 0.12)]), 12, 0.012, 6), phoneMat);
    s.add(cord);
    const plaque = document.createElement('canvas'); plaque.width = 512; plaque.height = 128;
    { const g = plaque.getContext('2d')!; g.fillStyle = '#e8efe4'; g.fillRect(0, 0, 512, 128); g.fillStyle = '#123d28'; g.font = 'bold 72px "DejaVu Sans", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('TELEFON', 256, 68); }
    const pt = new THREE.CanvasTexture(plaque); pt.colorSpace = THREE.SRGBColorSpace;
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.22), new THREE.MeshStandardMaterial({ map: pt, emissive: 0xffffff, emissiveMap: pt, emissiveIntensity: 0.22 }));
    pm.position.set(px, 2.25, pz - 0.26); pm.rotation.y = Math.PI; s.add(pm);
    const phoneLight = new THREE.PointLight(0xe8ffe8, 0.9, 3, 1.6); phoneLight.position.set(px, 1.95, pz - 0.7); s.add(phoneLight);
    block(px - 0.6, pz - 0.3, px + 0.6, pz, 2.1);

    // where the player may not go: the walls, the tracks
    block(X0 - 2, FAR - 1, X1 + 2, EDGE + 0.22);
    block(X0 - 2, BACK - 0.02, stairX[0] - 0.2, BACK + 2); block(stairX[1] + 0.2, BACK - 0.02, X1 + 2, BACK + 2);
    block(X0 - 2, EDGE, X0 + 0.25, BACK + 2); block(X1 - 0.25, EDGE, X1 + 2, BACK + 2);
  }

  /** The cars' side (stainless steel ribs, lit windows, the doors), its glow (the windows), and the cab's face. */
  private trainTextures(): [THREE.Texture, THREE.Texture, THREE.Texture] {
    const W = 1024, H = 220, mpx = W / CAR, top = 2.9, ypx = (y: number) => (top - y) / 3.35 * H;
    const draw = (glow: boolean) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d')!;
      g.fillStyle = glow ? '#000' : '#9aa1a2'; g.fillRect(0, 0, W, H);
      if (!glow) for (let x = 0; x < W; x += 6) { g.fillStyle = x % 12 ? 'rgba(255,255,255,.10)' : 'rgba(0,0,0,.12)'; g.fillRect(x, ypx(0.9), 3, H); }
      const win = (x0: number, x1: number, y0: number, y1: number) => {
        g.fillStyle = glow ? '#fff' : '#f3dca8'; g.fillRect(x0 * mpx, ypx(y1), (x1 - x0) * mpx, ypx(y0) - ypx(y1));
        if (!glow) { g.strokeStyle = '#3b3f3e'; g.lineWidth = 4; g.strokeRect(x0 * mpx, ypx(y1), (x1 - x0) * mpx, ypx(y0) - ypx(y1)); }
      };
      const doors = [3.2, 8.9, 14.6];
      for (let k = 0; k < 4; k++) { const x = 0.8 + k * 4.4 + (k > 0 ? 0.6 : 0); if (!doors.some((d) => Math.abs(d - x - 0.9) < 1.2)) win(x, x + 1.9, 1.05, 1.85); }
      for (const [a, b] of [[4.6, 7.6], [10.3, 13.3], [0.9, 2.4], [16, 17.3]]) win(a, b, 1.05, 1.85);
      for (const d of doors) {
        if (!glow) { g.fillStyle = '#7f8687'; g.fillRect((d - 0.65) * mpx, ypx(2.05), 1.3 * mpx, ypx(0.05) - ypx(2.05)); g.fillStyle = '#2b2f2e'; g.fillRect(d * mpx - 1, ypx(2.05), 2, ypx(0.05) - ypx(2.05)); }
        win(d - 0.55, d - 0.1, 1.0, 1.8); win(d + 0.1, d + 0.55, 1.0, 1.8);
      }
      if (!glow) { g.fillStyle = '#2c6a46'; g.fillRect(0, ypx(0.75), W, 5); g.fillRect(0, ypx(2.15), W, 3); }
      const t = new THREE.CanvasTexture(c); t.colorSpace = glow ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = 4;
      return t;
    };
    const f = document.createElement('canvas'); f.width = 256; f.height = 300;
    { const g = f.getContext('2d')!;
      g.fillStyle = '#20262a'; g.fillRect(0, 0, 256, 300);
      g.fillStyle = '#0a0c0c'; g.fillRect(28, 40, 200, 90);                       // the windscreen
      g.fillStyle = '#0d1a10'; g.fillRect(70, 8, 116, 26); g.fillStyle = '#7dff9a'; g.font = 'bold 20px monospace'; g.textAlign = 'center'; g.fillText('1  EXPRESS', 128, 28);
      for (const x of [52, 204]) { const r = g.createRadialGradient(x, 205, 2, x, 205, 22); r.addColorStop(0, '#fff'); r.addColorStop(0.5, '#fff6dc'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(x - 24, 181, 48, 48); }
      g.fillStyle = '#c9a51c'; g.fillRect(0, 262, 256, 14); }
    const ft = new THREE.CanvasTexture(f); ft.colorSpace = THREE.SRGBColorSpace;
    return [draw(false), draw(true), ft];
  }
}
