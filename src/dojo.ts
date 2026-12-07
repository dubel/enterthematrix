import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Audio } from './audio';
import { Bout } from './bout';
import type { Blocker } from './player';

/**
 * The dojo of the loading program: Morpheus bows, says his line, and the fight is on (src/bout.ts: the player's fists
 * against his Mixamo clips: bow, talk, fight idle, jab, hook, cross, kick, block, two hit reactions, knock-down).
 *
 * A lost bout is not the end: the player goes down, Morpheus walks up, says "Again.", offers a hand, the view gets
 * back up and the bout starts over (without the opening line).
 */
/** How far the view sinks when the player is knocked down (m). */
export const KNOCK_DROP = 1.35;
const MORPHEUS_HP = 130;

export type DojoState = 'intro' | 'fight' | 'won' | 'lost';
/** After a lost bout (seconds of state 'lost'): down, he walks up, the line, the hand, back on the feet, the bout. */
const DOWN = 0.9, SAY_AGAIN = 1.5, OFFER = 1.9, RISE = 3.7, RISEN = 4.9, REMATCH = 5.5;

export class Dojo {
  readonly scene = new THREE.Scene();
  readonly blockers: Blocker[] = [];
  readonly spawn = new THREE.Vector3(0, 0, 2.3);
  /** Morpheus down; called once, some seconds after it happened. (A lost bout starts over by itself.) */
  onEnd: () => void = () => {};
  readonly bout: Bout;

  private said = false;
  private reachSide?: 'Right' | 'Left';
  private ended = false;

  constructor(room: GLTF, morpheus: GLTF, fists: GLTF, env: THREE.Texture, private audio: Audio, private camera: THREE.PerspectiveCamera) {
    const s = this.scene;
    s.background = new THREE.Color(0x0c0906);
    s.fog = new THREE.Fog(0x0c0906, 9, 22);
    s.environment = env;
    s.environmentIntensity = 0.6;
    room.scene.position.y = 0.02; // tatami top at y = 0
    room.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.receiveShadow = true; m.castShadow = !/Glass/i.test((m.material as THREE.Material).name);
    });
    s.add(room.scene);
    s.add(new THREE.HemisphereLight(0xffe2c0, 0x2a1a10, 1.5));
    const sun = new THREE.DirectionalLight(0xfff0d8, 2.2);
    sun.position.set(5, 7, 3); sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 20 });
    sun.shadow.bias = -0.0005;
    s.add(sun, sun.target);
    for (const [x, z] of [[-3, -2], [3, -2], [0, 2.5]]) {
      const l = new THREE.PointLight(0xffc890, 6, 9, 1.6);
      l.position.set(x, 2.8, z);
      s.add(l);
    }

    // walls of the bout: the edge of the mats
    const wall = (x0: number, z0: number, x1: number, z1: number) => this.blockers.push({ min: new THREE.Vector2(x0, z0), max: new THREE.Vector2(x1, z1), top: 5 });
    wall(-6, -4, -4.3, 5); wall(4.0, -4, 6, 5); wall(-6, -5, 6, -3.1); wall(-6, 3.7, 6, 5);

    this.bout = new Bout(morpheus.scene, morpheus.animations, fists, audio, camera, { name: 'MORFEUSZ', hp: MORPHEUS_HP, bounds: [-4.0, -2.9, 3.7, 3.4] });
    this.bout.afterPose = () => { if (this.bout.state === 'lost' && this.bout.act.clip === 'reach') this.offerHand(this.camera.position); };
    this.bout.onLost = () => { this.said = false; this.reachSide = undefined; };
    this.blockers.push(this.bout.box);
    s.add(morpheus.scene);
  }

  /** The player arrives: camera (with the fists) into this scene, the bow begins. */
  enter(): void {
    this.scene.add(this.camera);
    this.bout.attach();
    this.said = false; this.ended = false;
    this.morpheus.position.set(0, 0, -1.4); this.morpheus.rotation.y = 0;
    this.bout.play('bow', 0);
  }

  dispose(): void {
    this.bout.dispose();
    this.scene.remove(this.camera);
  }

  get morpheus(): THREE.Object3D { return this.bout.root; }
  get state(): DojoState { return this.bout.state === 'idle' ? 'intro' : this.bout.state; }
  get playerHp(): number { return this.bout.playerHp; }
  get morpheusHp(): number { return this.bout.foeHp; }
  get act(): Bout['act'] { return this.bout.act; }
  get blocking(): boolean { return this.bout.blocking; }
  set blocking(b: boolean) { this.bout.blocking = b; }
  get fighting(): boolean { return this.bout.fighting; }
  get target(): THREE.Vector3 { return this.bout.target; }
  /** Test hook: a punch by name ("JabL", "HookR"...). */
  throw(clip: string): void { this.bout.throw(clip); }

  update(dt: number): void {
    const b = this.bout;
    if (b.state === 'idle') {
      // bow; then, looking at the player, the line; then the guard comes up
      if (b.act.clip === 'bow' && b.act.t >= b.act.dur - 0.25) b.play('talk', 0.4);
      if (b.act.clip === 'talk' && !this.said && b.act.t > 0.3) { this.said = true; b.act.dur = this.audio.say('air') + 0.6; }
      if (b.act.clip === 'talk' && this.said && b.act.t >= b.act.dur) b.begin();
    } else if (b.state === 'lost') {
      this.helpUp(dt);
    } else if (b.state === 'won' && b.stateT > 3.6 && !this.ended) {
      this.ended = true;
      this.onEnd();
    }
    b.update(dt);
  }

  /** How far the player is down, 0 (standing) to 1 (on the mat): the view sinks and tips with it. */
  get knocked(): number {
    if (this.bout.state !== 'lost') return 0;
    const t = this.bout.stateT, e = (x: number) => { x = THREE.MathUtils.clamp(x, 0, 1); return x * x * (3 - 2 * x); };
    return t < RISE ? Math.min(1, t / DOWN) ** 2 : 1 - e((t - RISE) / (RISEN - RISE));
  }

  /** The player is down: he walks up, says it, offers his hand; the player gets up and the bout starts over. */
  private helpUp(dt: number): void {
    const b = this.bout, eye = this.camera.position, me = this.morpheus.position, t = b.stateT;
    const dist = Math.hypot(eye.x - me.x, eye.z - me.z);
    if (t > 0.6 && t < RISEN) {
      // up to an arm's length of the fallen player
      const gap = dist - 1.05;
      const step = THREE.MathUtils.clamp(gap, -1, 1) * Math.min(1, dt * 1.6) * (Math.abs(gap) > 0.05 ? 1 : 0);
      me.x += (eye.x - me.x) / Math.max(dist, 1e-3) * step;
      me.z += (eye.z - me.z) / Math.max(dist, 1e-3) * step;
    }
    if (t >= SAY_AGAIN && !this.said) { this.said = true; this.audio.say('again'); }
    if (t >= OFFER && b.act.clip !== 'reach' && t < RISEN) b.play('reach', 0.35, 1.8);
    if (b.act.clip === 'reach' && b.progress > 0.62 && t < RISEN) b.speed = 0.04; // holds the hand out
    if (t >= RISEN && b.act.clip === 'reach') { b.play('idle', 0.5); b.fistAct('Raise', 0.2); }
    if (t >= REMATCH) b.begin({ player: 100, foe: MORPHEUS_HP });
  }

  /** The clip's arm points ahead and up; turn the upper arm so the hand goes down to the fallen player instead. */
  private offerHand(eye: THREE.Vector3): void {
    const b = this.bout;
    this.morpheus.updateMatrixWorld(true);
    const hand = (side: 'Right' | 'Left') => b.arms[side]?.children[0]?.children[0];
    if (!this.reachSide) {
      // the hand the clip raises is the one offered
      const y = (sd: 'Right' | 'Left') => hand(sd)?.getWorldPosition(new THREE.Vector3()).y ?? -1;
      if (b.progress < 0.3) return;
      this.reachSide = y('Right') >= y('Left') ? 'Right' : 'Left';
    }
    const arm = b.arms[this.reachSide], h = hand(this.reachSide);
    if (!arm || !h || !arm.parent) return;
    const sh = arm.getWorldPosition(new THREE.Vector3()), hp = h.getWorldPosition(new THREE.Vector3());
    const cur = hp.sub(sh).normalize();
    // (the camera sinks after this, in main: the fallen eye is lower by the knock-down; aimed a little below it, since the forearm bends up from the elbow)
    const want = new THREE.Vector3(eye.x, eye.y - KNOCK_DROP * this.knocked - 0.15, eye.z).sub(sh).normalize();
    const w = THREE.MathUtils.smoothstep(b.progress, 0.25, 0.6) * (1 - THREE.MathUtils.smoothstep(b.stateT, RISE + 0.6, RISEN));
    const q = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(cur, want), w);
    // a turn in world space, applied in the bone's parent space
    const pq = arm.parent.getWorldQuaternion(new THREE.Quaternion());
    arm.quaternion.premultiply(pq.clone().invert().multiply(q).multiply(pq));
  }
}
