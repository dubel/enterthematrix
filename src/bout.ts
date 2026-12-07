import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Audio } from './audio';
import type { Blocker } from './player';

/**
 * A fist fight in first person against one opponent on Mixamo fight clips (fight idle, jab, cross, hook, kick, block,
 * two hit reactions, knock-down): Morpheus in the dojo, an agent in the metro.
 *
 * The player fights with bare fists (the "FPS Hands" rig with the punch clips of nocne-dryblingi, tools there:
 * fpv_fists.py): left mouse button the left hand, right the right; a short press throws a jab, holding it past
 * HOOK_HOLD a hook. Space held keeps the guard up. The opponent keeps his distance, attacks on his own clock,
 * sometimes blocks, and flinches when hit, which also breaks off the attack he was starting. His hits land when a hand
 * or foot bone reaches the player's head while the clip is in its striking window.
 *
 * The owner scripts what happens around the fight (an opening, a knock-down, a rematch) with play() while the state
 * is 'idle', 'won' or 'lost'; begin() starts (or resumes) the fight.
 */
const HOOK_HOLD = 0.16;
const REACH = 1.45;            // how far the player's fists carry
const PLAYER_HP = 100;
/** Fists model: the animator's eye in the model's own frame (fpv_fists.py EYE, in glTF axes). */
const FIST_EYE = new THREE.Vector3(0, 0.70, -0.02);

const ATTACKS: { clip: string; dmg: number; from: number; to: number }[] = [
  { clip: 'jab', dmg: 11, from: 0.25, to: 0.6 },
  { clip: 'cross', dmg: 15, from: 0.3, to: 0.65 },
  { clip: 'hook', dmg: 16, from: 0.3, to: 0.7 },
  { clip: 'kick', dmg: 21, from: 0.3, to: 0.7 },
];

export interface BoutOptions {
  /** Shown over his health bar. */
  name: string;
  hp: number;
  /** Where he may stand: x0, z0, x1, z1. */
  bounds: [number, number, number, number];
  /** Where he likes to stand (m, centre to centre). */
  fightDist?: number;
  /** His blows, times this. */
  power?: number;
  /** Seconds between his attacks: at least, and the random part on top. */
  pace?: [number, number];
}

export type BoutState = 'idle' | 'fight' | 'won' | 'lost';

export class Bout {
  state: BoutState = 'idle';
  stateT = 0;
  playerHp = PLAYER_HP;
  foeHp: number;
  blocking = false;
  /** He turns to the player (the owner turns it off while he should look elsewhere). */
  face = true;
  /** Where he stands, for the player's collisions. */
  readonly box: Blocker = { min: new THREE.Vector2(), max: new THREE.Vector2(), top: 2 };
  /** A hit taken: damage after the guard. */
  onPlayerHit: (dmg: number, from: THREE.Vector3) => void = () => {};
  /** He is down (state 'won'); the clip 'down' is playing. */
  onWon: () => void = () => {};
  /** The player is down (state 'lost'). */
  onLost: () => void = () => {};
  /** After his pose is set each frame (the owner may bend bones on top of the clip). */
  afterPose: () => void = () => {};
  /** The last clean hit of the player's pushed him this way (unit, on the floor). */
  readonly pushedTo = new THREE.Vector3();

  readonly arms: Partial<Record<'Right' | 'Left', THREE.Object3D>> = {};
  act: { clip: string; t: number; dur: number; attack?: (typeof ATTACKS)[number]; landed?: boolean } = { clip: '', t: 0, dur: 1 };
  private mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private current?: THREE.AnimationAction;
  private nextAttack = 0;
  private strikers: THREE.Object3D[] = [];
  private hips?: THREE.Object3D;
  private streak = 0;       // the player's clean hits since his last move
  private fightDist: number;

  private fists: THREE.Object3D;
  private fistRig = new THREE.Group();
  private fistMixer: THREE.AnimationMixer;
  private fistActs = new Map<string, THREE.AnimationAction>();
  private punch: { clip: string; t: number; dur: number; contact: number; done: boolean } | null = null;
  private hold: Record<'L' | 'R', number> = { L: -1, R: -1 };
  private guard = 0;
  private hud: HTMLDivElement;

  constructor(readonly root: THREE.Object3D, clips: THREE.AnimationClip[], fists: GLTF, private audio: Audio,
    private camera: THREE.PerspectiveCamera, private opts: BoutOptions) {
    this.foeHp = opts.hp;
    this.fightDist = opts.fightDist ?? 1.12;
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; }
      if (/^mixamorig.?(RightHand|LeftHand|RightFoot|LeftFoot)$/.test(o.name)) this.strikers.push(o);
      if (/^mixamorig.?Hips$/.test(o.name)) this.hips = o;
      const arm = /^mixamorig.?(Right|Left)Arm$/.exec(o.name);
      if (arm) this.arms[arm[1] as 'Right' | 'Left'] = o;
    });
    this.mixer = new THREE.AnimationMixer(root);
    for (const src of clips) {
      const c = src.clone();
      // the clips move the hips about the spot; keep him where the fight puts him (no drift between clips)
      c.tracks = c.tracks.filter((t) => !/Hips\.position$/.test(t.name) || c.name === 'down' || c.name === 'kick');
      const a = this.mixer.clipAction(c);
      if (!['idle', 'talk', 'walk', 'look', 'run'].includes(c.name)) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions.set(c.name, a);
    }

    // the player's fists, hung under the camera so the animator's eye sits on it
    this.fists = fists.scene;
    this.fists.rotation.y = Math.PI;
    this.fists.position.copy(FIST_EYE).applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI).negate();
    this.fists.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.frustumCulled = false; m.castShadow = false; } });
    this.fistRig.add(this.fists);
    this.fistMixer = new THREE.AnimationMixer(this.fists);
    for (const c of fists.animations) {
      const a = this.fistMixer.clipAction(c);
      if (c.name !== 'Idle') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.fistActs.set(c.name, a);
    }

    this.hud = document.createElement('div');
    this.hud.className = 'bout-hud';
    this.hud.innerHTML = `<div><span>TY</span><i class="hp-you"><b></b></i></div><div><i class="hp-foe"><b></b></i><span>${opts.name}</span></div>`;
    Object.assign(this.hud.style, { position: 'fixed', left: '0', right: '0', top: '18px', display: 'none', justifyContent: 'space-between', padding: '0 28px',
      font: '12px/1 ui-monospace, monospace', letterSpacing: '.12em', color: 'rgba(150,230,165,.8)', pointerEvents: 'none' });
    if (!document.getElementById('bout-css')) {
      const css = document.createElement('style');
      css.id = 'bout-css';
      css.textContent = '.bout-hud>div{display:flex;gap:10px;align-items:center}.bout-hud i{display:block;width:min(32vw,340px);height:7px;border:1px solid rgba(140,230,160,.6);padding:1px}.bout-hud b{display:block;height:100%;width:100%;background:#7ee08c;transition:width .25s}.hp-foe b{margin-left:auto}';
      document.head.append(css);
    }
    document.body.append(this.hud);
  }

  /** The fists come up under the camera and the controls are live (the fight itself waits for begin()). */
  attach(): void {
    this.camera.add(this.fistRig);
    this.state = 'idle'; this.stateT = 0;
    this.playerHp = PLAYER_HP; this.foeHp = this.opts.hp;
    this.punch = null; this.hold = { L: -1, R: -1 }; this.blocking = false;
    this.hud.style.display = 'none';
    this.fistAct('Raise', 0);
    addEventListener('mousedown', this.down);
    addEventListener('mouseup', this.up);
    addEventListener('keydown', this.key);
    addEventListener('keyup', this.key);
    addEventListener('contextmenu', this.noMenu);
  }

  detach(): void {
    this.camera.remove(this.fistRig);
    this.hud.style.display = 'none';
    removeEventListener('mousedown', this.down);
    removeEventListener('mouseup', this.up);
    removeEventListener('keydown', this.key);
    removeEventListener('keyup', this.key);
    removeEventListener('contextmenu', this.noMenu);
  }

  dispose(): void { this.detach(); this.hud.remove(); }

  /** The fight is on (again): his guard, the player's fists, the health bars. `hp` restores either side. */
  begin(hp?: { player?: number; foe?: number }): void {
    if (hp?.player !== undefined) this.playerHp = hp.player;
    if (hp?.foe !== undefined) this.foeHp = hp.foe;
    this.state = 'fight'; this.stateT = 0; this.streak = 0;
    this.nextAttack = 1.4;
    this.play('idle', 0.4);
    this.hud.style.display = 'flex';
    this.fistAct('Idle', 0.2);
  }

  get fighting(): boolean { return this.state === 'fight'; }

  // ---- input ---------------------------------------------------------------------------------------------------
  private noMenu = (e: Event) => e.preventDefault();
  private down = (e: MouseEvent) => {
    if (!this.fighting || document.pointerLockElement === null) return;
    if (e.button === 0) this.hold.L = 0; else if (e.button === 2) this.hold.R = 0;
  };
  private up = (e: MouseEvent) => {
    const side = e.button === 0 ? 'L' : e.button === 2 ? 'R' : null;
    if (!side || this.hold[side] < 0) return;
    this.hold[side] = -1;
    this.throw(`Jab${side}`);
  };
  private key = (e: KeyboardEvent) => { if (e.code === 'Space') { this.blocking = e.type === 'keydown'; e.preventDefault(); } };

  /** Test hook: a punch by name ("JabL", "HookR"...). */
  throw(clip: string): void {
    if (!this.fighting || this.guard > 0.5) return;
    if (this.punch && this.punch.t < this.punch.dur - 0.12) return;
    const a = this.fistActs.get(clip);
    if (!a) return;
    const dur = this.fistAct(clip, 0.04);
    this.punch = { clip, t: 0, dur, contact: clip.startsWith('Jab') ? 0.115 : 0.23, done: false };
    this.audio.whoosh(0.22, 0.18);
  }

  fistAct(name: string, fade: number): number {
    const a = this.fistActs.get(name);
    if (!a) return 0;
    a.reset().play();
    for (const [n, o] of this.fistActs) if (n !== name && o.isRunning()) o.fadeOut(fade);
    if (fade > 0) a.fadeIn(fade); else a.setEffectiveWeight(1);
    return a.getClip().duration;
  }

  /** One of his clips; returns its length at that speed. */
  play(clip: string, fade = 0.15, speed = 1): number {
    const a = this.actions.get(clip);
    if (!a) return 0;
    a.reset().setEffectiveTimeScale(speed).play();
    if (this.current && this.current !== a) this.current.crossFadeTo(a, fade, false);
    else if (fade > 0) a.fadeIn(fade);
    this.current = a;
    const dur = a.getClip().duration / speed;
    this.act = { clip, t: 0, dur };
    return dur;
  }

  /** Holds (or frees) the current clip where it is. */
  set speed(k: number) { this.current?.setEffectiveTimeScale(k); }

  // ---- the bout ------------------------------------------------------------------------------------------------
  update(dt: number): void {
    this.stateT += dt;
    this.act.t += dt;
    const eye = this.camera.position;
    const me = this.root.position;

    const dx = eye.x - me.x, dz = eye.z - me.z, dist = Math.hypot(dx, dz);
    if (this.face) {
      let d = Math.atan2(dx, dz) - this.root.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.root.rotation.y += d * Math.min(1, dt * (this.state === 'fight' ? 6 : 3));
    }
    if (this.state === 'fight') this.fight(dt, dist, eye);

    // a clip that has run out goes back to the guard
    if (this.state === 'fight' && this.act.clip !== 'idle' && this.progress >= 0.98) this.play('idle', 0.2);
    this.mixer.update(dt);
    this.afterPose();
    this.box.min.set(me.x - 0.3, me.z - 0.3); this.box.max.set(me.x + 0.3, me.z + 0.3);

    // the player's hands
    for (const side of ['L', 'R'] as const) {
      if (this.hold[side] < 0) continue;
      this.hold[side] += dt;
      if (this.hold[side] >= HOOK_HOLD) { this.hold[side] = -1; this.throw(`Hook${side}`); }
    }
    if (this.punch) {
      this.punch.t += dt;
      if (!this.punch.done && this.punch.t >= this.punch.contact) { this.punch.done = true; this.contact(this.punch.clip, dist); }
      if (this.punch.t >= this.punch.dur) { this.punch = null; if (this.fighting) this.fistAct('Idle', 0.12); }
    }
    this.guard += ((this.blocking && this.fighting ? 1 : 0) - this.guard) * Math.min(1, dt * 14);
    this.fistRig.position.set(0, 0.07 * this.guard, 0.06 * this.guard);
    this.fistRig.rotation.set(0.35 * this.guard, 0, 0);
    this.fistMixer.update(dt);
    (this.hud.querySelector('.hp-you b') as HTMLElement).style.width = `${Math.max(0, this.playerHp)}%`;
    (this.hud.querySelector('.hp-foe b') as HTMLElement).style.width = `${Math.max(0, this.foeHp) / this.opts.hp * 100}%`;
  }

  /** Moves him by (x, z), kept inside his bounds. */
  shift(x: number, z: number): void {
    const [x0, z0, x1, z1] = this.opts.bounds, me = this.root.position;
    me.x = THREE.MathUtils.clamp(me.x + x, x0, x1);
    me.z = THREE.MathUtils.clamp(me.z + z, z0, z1);
  }

  private fight(dt: number, dist: number, eye: THREE.Vector3): void {
    const me = this.root.position;
    const busy = this.act.clip !== 'idle';
    // footwork: close in or give ground to his distance between moves; an attack steps in until it lands
    const at = this.act.attack;
    const lunging = at && !this.act.landed && this.progress < at.to;
    const recovering = (this.act.clip === 'hithead' || this.act.clip === 'hitbody' || this.act.clip === 'block') && this.progress > 0.4;
    if (!busy || lunging || recovering) {
      const gap = dist - (lunging ? this.fightDist - 0.15 : this.fightDist);
      const step = THREE.MathUtils.clamp(gap, -1, 1) * Math.min(1, dt * 2.2) * (Math.abs(gap) > 0.12 ? 1 : 0);
      const ux = (eye.x - me.x) / Math.max(dist, 1e-3), uz = (eye.z - me.z) / Math.max(dist, 1e-3);
      this.shift(ux * step, uz * step);
    }
    // his attacks: on a clock, once he is near enough
    this.nextAttack -= dt;
    if ((!busy || recovering) && this.nextAttack <= 0 && dist < this.fightDist + 0.6) { // he answers out of a flinch or a block
      const a = ATTACKS[Math.floor(Math.random() * ATTACKS.length)];
      this.play(a.clip, 0.12, 0.8);
      this.act.attack = a;
      this.streak = 0;
      const [lo, span] = this.opts.pace ?? [1.1, 0.9];
      this.nextAttack = lo + Math.random() * span;
      this.audio.whoosh(0.16, 0.3);
    }
    // a strike lands when a hand or foot reaches the player's head inside the clip's striking window
    if (at && !this.act.landed) {
      const k = this.progress;
      // the tell: the wind-up is slow enough to read (and guard), then the strike snaps out
      this.current!.setEffectiveTimeScale(k < at.from ? 0.8 : 1.4);
      if (k >= at.from && k <= at.to) {
        const head = new THREE.Vector3(eye.x, eye.y - 0.12, eye.z), p = new THREE.Vector3();
        const reach = at.clip === 'kick' ? 0.75 : 0.5;
        const closest = Math.min(...this.strikers.map((b) => b.getWorldPosition(p).distanceTo(head)));
        if (closest < reach || (k > (at.from + at.to) / 2 && dist < this.fightDist + 0.35)) {
          this.act.landed = true;
          const dmg = at.dmg * (this.opts.power ?? 1) * (this.guard > 0.6 ? 0.15 : 1);
          this.playerHp -= dmg;
          this.audio.punch(this.guard < 0.6);
          this.onPlayerHit(dmg, me.clone().setY(eye.y));
          if (this.playerHp <= 0) {
            this.state = 'lost'; this.stateT = 0;
            this.play('idle', 0.3);
            this.hud.style.display = 'none';
            this.fistAct('Lower', 0.15);
            this.punch = null; this.hold = { L: -1, R: -1 };
            this.onLost();
          }
        }
      }
    }
  }

  /** The moment a punch of the player's reaches out: does it land on him, or on his guard, or on air? */
  private contact(clip: string, dist: number): void {
    if (!this.fighting) return;
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    const to = new THREE.Vector3().subVectors(this.root.position, this.camera.position).setY(0);
    const facing = to.normalize().dot(fwd);
    const hook = clip.startsWith('Hook');
    if (dist > REACH + (hook ? 0 : 0.1) || facing < 0.82) return; // into the air
    // he reads it: a block if he is not in the middle of something (more often while fresh)
    const busy = this.act.clip !== 'idle';
    // no stun-locking him: after two clean hits in a row he reads the third and answers it
    const reads = this.streak >= 2;
    if ((!busy || reads) && (reads || Math.random() < 0.25 + 0.3 * (this.foeHp / this.opts.hp))) {
      this.streak = 0;
      this.play('block', 0.06, 1.4);
      if (reads) this.nextAttack = 0.25;
      this.audio.punch(false);
      return;
    }
    if (this.act.clip === 'block' && this.progress < 0.7) { this.audio.punch(false); return; }
    this.streak++;
    this.foeHp -= hook ? 11 : 7;
    this.audio.punch(hook);
    // the blow pushes him back a little
    this.pushedTo.copy(to);
    if (this.foeHp <= 0) {
      this.state = 'won'; this.stateT = 0;
      this.play('down', 0.1);
      this.hud.style.display = 'none';
      this.fistAct('Lower', 0.2);
      this.onWon();
      return;
    }
    // he is faster than the player's flinch: a strike of his already under way is not broken off; it is a trade
    const at = this.act.attack;
    if (at && !this.act.landed) return;
    this.play(hook || Math.random() < 0.5 ? 'hithead' : 'hitbody', 0.06, 1.6);
    this.nextAttack = Math.min(this.nextAttack, 0.5); // and he answers
    const push = to.multiplyScalar(hook ? 0.16 : 0.08);
    this.shift(push.x, push.z);
  }

  /** How far the current clip has played, 0..1. */
  get progress(): number { const a = this.current; return a ? a.time / a.getClip().duration : 1; }

  /** Where his hips are (for the camera to look at in tests). */
  get target(): THREE.Vector3 { return (this.hips ?? this.root).getWorldPosition(new THREE.Vector3()); }
}
