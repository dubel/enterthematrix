import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Audio } from './audio';
import type { Blocker } from './player';

/**
 * The dojo of the loading program: Morpheus bows, says his line, and the fight is on.
 *
 * The player fights with bare fists in first person (the "FPS Hands" rig with the punch clips of nocne-dryblingi,
 * tools there: fpv_fists.py): left mouse button the left hand, right the right; a short press throws a jab, holding
 * it past HOOK_HOLD a hook. Space held keeps the guard up. Morpheus (Mixamo clips: bow, talk, fight idle, jab, hook,
 * cross, kick, block, two hit reactions, knock-down) keeps his distance, attacks on his own clock, sometimes blocks,
 * and flinches when hit, which also breaks off the attack he was starting. His hits land when a hand or foot bone
 * reaches the player's head while the clip is in its striking window.
 *
 * A lost bout is not the end: the player goes down, Morpheus walks up, says "Again.", offers a hand, the view gets
 * back up and the bout starts over (without the opening line).
 */
const HOOK_HOLD = 0.16;
/** How far the view sinks when the player is knocked down (m). */
export const KNOCK_DROP = 1.35;
const FIGHT_DIST = 1.12;       // where Morpheus likes to stand (m, centre to centre)
const REACH = 1.45;            // how far the player's fists carry
const PLAYER_HP = 100, MORPHEUS_HP = 130;
/** Fists model: the animator's eye in the model's own frame (fpv_fists.py EYE, in glTF axes). */
const FIST_EYE = new THREE.Vector3(0, 0.70, -0.02);

type Clip = 'bow' | 'talk' | 'reach' | 'idle' | 'jab' | 'cross' | 'hook' | 'kick' | 'block' | 'hithead' | 'hitbody' | 'down';
const ATTACKS: { clip: Clip; dmg: number; from: number; to: number }[] = [
  { clip: 'jab', dmg: 11, from: 0.25, to: 0.6 },
  { clip: 'cross', dmg: 15, from: 0.3, to: 0.65 },
  { clip: 'hook', dmg: 16, from: 0.3, to: 0.7 },
  { clip: 'kick', dmg: 21, from: 0.3, to: 0.7 },
];

export type DojoState = 'intro' | 'fight' | 'won' | 'lost';
/** After a lost bout (seconds of state 'lost'): down, he walks up, the line, the hand, back on the feet, the bout. */
const DOWN = 0.9, SAY_AGAIN = 1.5, OFFER = 1.9, RISE = 3.7, RISEN = 4.9, REMATCH = 5.5;

export class Dojo {
  readonly scene = new THREE.Scene();
  readonly blockers: Blocker[] = [];
  readonly spawn = new THREE.Vector3(0, 0, 2.3);
  state: DojoState = 'intro';
  stateT = 0;
  playerHp = PLAYER_HP;
  morpheusHp = MORPHEUS_HP;
  /** A hit taken: damage after the guard. */
  onPlayerHit: (dmg: number, from: THREE.Vector3) => void = () => {};
  /** Morpheus down; called once, some seconds after it happened. (A lost bout starts over by itself.) */
  onEnd: () => void = () => {};
  blocking = false;

  private morpheus: THREE.Object3D;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<Clip, THREE.AnimationAction>();
  private current?: THREE.AnimationAction;
  private act: { clip: Clip; t: number; dur: number; attack?: (typeof ATTACKS)[number]; landed?: boolean } = { clip: 'bow', t: 0, dur: 1 };
  private nextAttack = 0;
  private strikers: THREE.Object3D[] = [];
  private arms: Partial<Record<'Right' | 'Left', THREE.Object3D>> = {};
  private reachSide?: 'Right' | 'Left';
  private hips?: THREE.Object3D;
  private morphBox: Blocker = { min: new THREE.Vector2(), max: new THREE.Vector2(), top: 2 };
  private said = false;
  private streak = 0;       // the player's clean hits since his last move

  private fists: THREE.Object3D;
  private fistRig = new THREE.Group();
  private fistMixer: THREE.AnimationMixer;
  private fistActs = new Map<string, THREE.AnimationAction>();
  private punch: { clip: string; t: number; dur: number; contact: number; done: boolean } | null = null;
  private hold: Record<'L' | 'R', number> = { L: -1, R: -1 };
  private guard = 0;
  private hud: HTMLDivElement;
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
    this.blockers.push(this.morphBox);

    // Morpheus
    this.morpheus = morpheus.scene;
    this.morpheus.position.set(0, 0, -1.4);
    this.morpheus.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; }
      if (/^mixamorig.?(RightHand|LeftHand|RightFoot|LeftFoot)$/.test(o.name)) this.strikers.push(o);
      if (/^mixamorig.?Hips$/.test(o.name)) this.hips = o;
      const arm = /^mixamorig.?(Right|Left)Arm$/.exec(o.name);
      if (arm) this.arms[arm[1] as 'Right' | 'Left'] = o;
    });
    s.add(this.morpheus);
    this.mixer = new THREE.AnimationMixer(this.morpheus);
    for (const c of morpheus.animations) {
      const name = c.name as Clip;
      // the clips move the hips about the spot; keep him where the fight puts him (no drift between clips)
      c.tracks = c.tracks.filter((t) => !/Hips\.position$/.test(t.name) || name === 'down' || name === 'kick');
      const a = this.mixer.clipAction(c);
      if (name !== 'idle' && name !== 'talk') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions.set(name, a);
    }
    this.play('bow', 0);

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
    this.fistAct('Raise', 0);

    this.hud = document.createElement('div');
    this.hud.id = 'dojo-hud';
    this.hud.innerHTML = '<div><span>TY</span><i id="hp-you"><b></b></i></div><div><i id="hp-mor"><b></b></i><span>MORFEUSZ</span></div>';
    Object.assign(this.hud.style, { position: 'fixed', left: '0', right: '0', top: '18px', display: 'none', justifyContent: 'space-between', padding: '0 28px',
      font: '12px/1 ui-monospace, monospace', letterSpacing: '.12em', color: 'rgba(150,230,165,.8)', pointerEvents: 'none' });
    const css = document.createElement('style');
    css.textContent = '#dojo-hud>div{display:flex;gap:10px;align-items:center}#dojo-hud i{display:block;width:min(32vw,340px);height:7px;border:1px solid rgba(140,230,160,.6);padding:1px}#dojo-hud b{display:block;height:100%;width:100%;background:#7ee08c;transition:width .25s}#hp-mor b{margin-left:auto}';
    document.head.append(css);
    document.body.append(this.hud);

    addEventListener('mousedown', this.down);
    addEventListener('mouseup', this.up);
    addEventListener('keydown', this.key);
    addEventListener('keyup', this.key);
    addEventListener('contextmenu', this.noMenu);
  }

  /** The player arrives: camera (with the fists) into this scene, the bow begins. */
  enter(): void {
    this.scene.add(this.camera);
    this.camera.add(this.fistRig);
    this.state = 'intro'; this.stateT = 0;
    this.playerHp = PLAYER_HP; this.morpheusHp = MORPHEUS_HP;
    this.said = false; this.ended = false; this.punch = null; this.hold = { L: -1, R: -1 };
    this.morpheus.position.set(0, 0, -1.4); this.morpheus.rotation.y = 0;
    this.hud.style.display = 'none';
    this.play('bow', 0);
    this.fistAct('Raise', 0);
  }

  dispose(): void {
    this.camera.remove(this.fistRig);
    this.scene.remove(this.camera);
    this.hud.remove();
    removeEventListener('mousedown', this.down);
    removeEventListener('mouseup', this.up);
    removeEventListener('keydown', this.key);
    removeEventListener('keyup', this.key);
    removeEventListener('contextmenu', this.noMenu);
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

  private fistAct(name: string, fade: number): number {
    const a = this.fistActs.get(name);
    if (!a) return 0;
    a.reset().play();
    for (const [n, o] of this.fistActs) if (n !== name && o.isRunning()) o.fadeOut(fade);
    if (fade > 0) a.fadeIn(fade); else a.setEffectiveWeight(1);
    return a.getClip().duration;
  }

  private play(clip: Clip, fade = 0.15, speed = 1): number {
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

  // ---- the bout ------------------------------------------------------------------------------------------------
  update(dt: number): void {
    this.stateT += dt;
    this.act.t += dt;
    const eye = this.camera.position;
    const me = this.morpheus.position;

    // he faces the player, always
    const dx = eye.x - me.x, dz = eye.z - me.z, dist = Math.hypot(dx, dz);
    const want = Math.atan2(dx, dz);
    let d = want - this.morpheus.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.morpheus.rotation.y += d * Math.min(1, dt * (this.state === 'fight' ? 6 : 3));

    if (this.state === 'intro') {
      // bow; then, looking at the player, the line; then the guard comes up
      if (this.act.clip === 'bow' && this.act.t >= this.act.dur - 0.25) { this.play('talk', 0.4); }
      if (this.act.clip === 'talk' && !this.said && this.act.t > 0.3) { this.said = true; this.act.dur = this.audio.say('air') + 0.6; }
      if (this.act.clip === 'talk' && this.said && this.act.t >= this.act.dur) {
        this.play('idle', 0.4);
        this.state = 'fight'; this.stateT = 0; this.nextAttack = 1.4;
        this.hud.style.display = 'flex';
        this.fistAct('Idle', 0.2);
      }
    } else if (this.state === 'fight') {
      this.fight(dt, dist, eye);
    } else if (this.state === 'lost') {
      this.helpUp(dt, dist, eye);
    } else if (this.stateT > 3.6 && !this.ended) {
      this.ended = true;
      this.onEnd();
    }

    // a clip that has run out goes back to the guard
    if (this.state === 'fight' && this.act.clip !== 'idle' && this.progress >= 0.98) this.play('idle', 0.2);
    this.mixer.update(dt);
    if (this.state === 'lost' && this.act.clip === 'reach') this.offerHand(eye);
    this.morphBox.min.set(me.x - 0.3, me.z - 0.3); this.morphBox.max.set(me.x + 0.3, me.z + 0.3);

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
    (this.hud.querySelector('#hp-you b') as HTMLElement).style.width = `${Math.max(0, this.playerHp)}%`;
    (this.hud.querySelector('#hp-mor b') as HTMLElement).style.width = `${Math.max(0, this.morpheusHp) / MORPHEUS_HP * 100}%`;
  }

  private fight(dt: number, dist: number, eye: THREE.Vector3): void {
    const me = this.morpheus.position;
    const busy = this.act.clip !== 'idle';
    // footwork: close in or give ground to his distance between moves; an attack steps in until it lands
    const at = this.act.attack;
    const lunging = at && !this.act.landed && this.progress < at.to;
    const recovering = (this.act.clip === 'hithead' || this.act.clip === 'hitbody' || this.act.clip === 'block') && this.progress > 0.4;
    if (!busy || lunging || recovering) {
      const gap = dist - (lunging ? FIGHT_DIST - 0.15 : FIGHT_DIST);
      const step = THREE.MathUtils.clamp(gap, -1, 1) * Math.min(1, dt * 2.2) * (Math.abs(gap) > 0.12 ? 1 : 0);
      const ux = (eye.x - me.x) / Math.max(dist, 1e-3), uz = (eye.z - me.z) / Math.max(dist, 1e-3);
      me.x = THREE.MathUtils.clamp(me.x + ux * step, -4.0, 3.7);
      me.z = THREE.MathUtils.clamp(me.z + uz * step, -2.9, 3.4);
    }
    // his attacks: on a clock, once he is near enough
    this.nextAttack -= dt;
    if ((!busy || recovering) && this.nextAttack <= 0 && dist < FIGHT_DIST + 0.6) { // he answers out of a flinch or a block
      const a = ATTACKS[Math.floor(Math.random() * ATTACKS.length)];
      this.play(a.clip, 0.12, 0.8);
      this.act.attack = a;
      this.streak = 0;
      this.nextAttack = 1.1 + Math.random() * 0.9;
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
        if (closest < reach || (k > (at.from + at.to) / 2 && dist < FIGHT_DIST + 0.35)) {
          this.act.landed = true;
          const dmg = at.dmg * (this.guard > 0.6 ? 0.15 : 1);
          this.playerHp -= dmg;
          this.audio.punch(this.guard < 0.6);
          this.onPlayerHit(dmg, me.clone().setY(eye.y));
          if (this.playerHp <= 0) { this.state = 'lost'; this.stateT = 0; this.play('idle', 0.3); this.hud.style.display = 'none'; this.fistAct('Lower', 0.15); this.said = false; this.reachSide = undefined; this.punch = null; this.hold = { L: -1, R: -1 }; }
        }
      }
    }
  }

  /** How far the player is down, 0 (standing) to 1 (on the mat): the view sinks and tips with it. */
  get knocked(): number {
    if (this.state !== 'lost') return 0;
    const t = this.stateT, e = (x: number) => { x = THREE.MathUtils.clamp(x, 0, 1); return x * x * (3 - 2 * x); };
    return t < RISE ? Math.min(1, t / DOWN) ** 2 : 1 - e((t - RISE) / (RISEN - RISE));
  }

  /** The player is down: he walks up, says it, offers his hand; the player gets up and the bout starts over. */
  private helpUp(dt: number, dist: number, eye: THREE.Vector3): void {
    const me = this.morpheus.position, t = this.stateT;
    if (t > 0.6 && t < RISEN) {
      // up to an arm's length of the fallen player
      const gap = dist - 1.05;
      const step = THREE.MathUtils.clamp(gap, -1, 1) * Math.min(1, dt * 1.6) * (Math.abs(gap) > 0.05 ? 1 : 0);
      me.x += (eye.x - me.x) / Math.max(dist, 1e-3) * step;
      me.z += (eye.z - me.z) / Math.max(dist, 1e-3) * step;
    }
    if (t >= SAY_AGAIN && !this.said) { this.said = true; this.audio.say('again'); }
    if (t >= OFFER && this.act.clip !== 'reach' && t < RISEN) this.play('reach', 0.35, 1.8);
    if (this.act.clip === 'reach' && this.progress > 0.62 && t < RISEN) this.current!.setEffectiveTimeScale(0.04); // holds the hand out
    if (t >= RISEN && this.act.clip === 'reach') { this.play('idle', 0.5); this.fistAct('Raise', 0.2); }
    if (t >= REMATCH) {
      this.state = 'fight'; this.stateT = 0;
      this.playerHp = PLAYER_HP; this.morpheusHp = MORPHEUS_HP; this.streak = 0;
      this.nextAttack = 1.6;
      this.hud.style.display = 'flex';
      this.fistAct('Idle', 0.2);
    }
  }

  /** The clip's arm points ahead and up; turn the upper arm so the hand goes down to the fallen player instead. */
  private offerHand(eye: THREE.Vector3): void {
    this.morpheus.updateMatrixWorld(true);
    const hand = (side: 'Right' | 'Left') => this.arms[side]?.children[0]?.children[0];
    if (!this.reachSide) {
      // the hand the clip raises is the one offered
      const y = (sd: 'Right' | 'Left') => hand(sd)?.getWorldPosition(new THREE.Vector3()).y ?? -1;
      if (this.progress < 0.3) return;
      this.reachSide = y('Right') >= y('Left') ? 'Right' : 'Left';
    }
    const arm = this.arms[this.reachSide], h = hand(this.reachSide);
    if (!arm || !h || !arm.parent) return;
    const sh = arm.getWorldPosition(new THREE.Vector3()), hp = h.getWorldPosition(new THREE.Vector3());
    const cur = hp.sub(sh).normalize();
    // (the camera sinks after this, in main: the fallen eye is lower by the knock-down; aimed a little below it, since the forearm bends up from the elbow)
    const want = new THREE.Vector3(eye.x, eye.y - KNOCK_DROP * this.knocked - 0.15, eye.z).sub(sh).normalize();
    const w = THREE.MathUtils.smoothstep(this.progress, 0.25, 0.6) * (1 - THREE.MathUtils.smoothstep(this.stateT, RISE + 0.6, RISEN));
    const q = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(cur, want), w);
    // a turn in world space, applied in the bone's parent space
    const pq = arm.parent.getWorldQuaternion(new THREE.Quaternion());
    arm.quaternion.premultiply(pq.clone().invert().multiply(q).multiply(pq));
  }

  /** The moment a punch of the player's reaches out: does it land on Morpheus, or on his guard, or on air? */
  private contact(clip: string, dist: number): void {
    if (!this.fighting) return;
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    const to = new THREE.Vector3().subVectors(this.morpheus.position, this.camera.position).setY(0);
    const facing = to.normalize().dot(fwd);
    const hook = clip.startsWith('Hook');
    if (dist > REACH + (hook ? 0 : 0.1) || facing < 0.82) return; // into the air
    // he reads it: a block if he is not in the middle of something (more often while fresh)
    const busy = this.act.clip !== 'idle';
    // no stun-locking him: after two clean hits in a row he reads the third and answers it
    const reads = this.streak >= 2;
    if ((!busy || reads) && (reads || Math.random() < 0.25 + 0.3 * (this.morpheusHp / MORPHEUS_HP))) {
      this.streak = 0;
      this.play('block', 0.06, 1.4);
      if (reads) this.nextAttack = 0.25;
      this.audio.punch(false);
      return;
    }
    if (this.act.clip === 'block' && this.progress < 0.7) { this.audio.punch(false); return; }
    this.streak++;
    this.morpheusHp -= hook ? 11 : 7;
    this.audio.punch(hook);
    if (this.morpheusHp <= 0) {
      this.state = 'won'; this.stateT = 0;
      this.play('down', 0.1);
      this.hud.style.display = 'none';
      this.fistAct('Lower', 0.2);
      return;
    }
    // he is faster than the player's flinch: a strike of his already under way is not broken off; it is a trade
    const at = this.act.attack;
    if (at && !this.act.landed) return;
    this.play(hook || Math.random() < 0.5 ? 'hithead' : 'hitbody', 0.06, 1.6);
    this.nextAttack = Math.min(this.nextAttack, 0.5); // and he answers
    // and the blow pushes him back a little
    const push = new THREE.Vector3().subVectors(this.morpheus.position, this.camera.position).setY(0).normalize().multiplyScalar(hook ? 0.16 : 0.08);
    this.morpheus.position.add(push);
  }

  /** How far the current clip has played, 0..1. */
  private get progress(): number { const a = this.current; return a ? a.time / a.getClip().duration : 1; }

  /** Where his hips are (for the camera to look at in tests). */
  get target(): THREE.Vector3 { return (this.hips ?? this.morpheus).getWorldPosition(new THREE.Vector3()); }
}
