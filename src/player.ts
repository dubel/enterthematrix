import * as THREE from 'three';

/** Something the player cannot walk through: an XZ box from floor up to `top`. */
export interface Blocker { min: THREE.Vector2; max: THREE.Vector2; top: number }
/** Something the player can stand on: an XZ box whose walkable face sits at `y`. */
export interface Floor { min: THREE.Vector2; max: THREE.Vector2; y: number }

const EYE = 1.68, RADIUS = 0.28, WALK = 2.6, RUN = 6.4, GRAVITY = 22, JUMP = 7.8;
const CROUCH_EYE = 0.98, CROUCH_WALK = 1.15;
const STEP_WALK = 0.72, STEP_RUN = 1.25; // metres between footfalls
const RUN_ARC = 0.42; // radians a sprint may drift and still count as "one direction"

export class Player {
  readonly pos = new THREE.Vector3(0.1, 0, 3.4); // feet
  readonly vel = new THREE.Vector3();
  yaw = Math.PI; pitch = 0;
  grounded = true;
  /** When false the player stands on the endless plane y=0 (white room). */
  floorsOnly = false;
  blockers: Blocker[] = [];
  floors: Floor[] = [];
  /** Seconds of uninterrupted sprinting in a single heading. */
  sprintTime = 0;
  locked = false; // input frozen (during the transition)
  /** Space jumps (in the dojo it holds the guard instead). */
  canJump = true;
  /** C or Ctrl held crouches (in the office: below the cubicle walls). */
  canCrouch = false;
  /** Eye height above the feet right now (it eases between standing and crouching). */
  eye = EYE;
  onStep: (running: boolean) => void = () => {};
  onLand: (speed: number) => void = () => {};

  private keys = new Set<string>();
  private stride = 0;
  private sprintHeading = 0;
  private bob = 0;
  private jumpQueued = false;

  constructor(private camera: THREE.PerspectiveCamera, dom: HTMLElement) {
    addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'Space') { this.jumpQueued = true; e.preventDefault(); }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    dom.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== dom || this.locked) return;
      this.yaw -= e.movementX * 0.0022;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * 0.0022, -1.45, 1.45);
    });
  }

  get running(): boolean { return (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && this.moving && !this.crouching; }
  get crouching(): boolean { return this.canCrouch && !this.locked && ['KeyC', 'ControlLeft', 'ControlRight'].some((c) => this.keys.has(c)); }
  private get moving(): boolean { return ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].some((k) => this.keys.has(k)); }

  /** Hold a key from outside (headless test hooks). */
  press(code: string, down: boolean): void { if (down) this.keys.add(code); else this.keys.delete(code); }

  update(dt: number): void {
    const k = this.keys;
    const f = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const s = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const wish = new THREE.Vector3();
    if (!this.locked && (f || s)) {
      const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      wish.addScaledVector(fwd, f).addScaledVector(right, s).normalize().multiplyScalar(this.crouching ? CROUCH_WALK : this.running ? RUN : WALK);
    }
    // ground: snappy; air: keep momentum, a little steering
    const accel = this.grounded ? 14 : 2.5;
    const a = 1 - Math.exp(-accel * dt);
    this.vel.x += (wish.x - this.vel.x) * a;
    this.vel.z += (wish.z - this.vel.z) * a;

    if (this.jumpQueued && this.grounded && !this.locked && this.canJump) { this.vel.y = JUMP; this.grounded = false; }
    this.jumpQueued = false;
    this.vel.y -= GRAVITY * dt;

    const before = this.pos.clone();
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.collide();
    this.pos.y += this.vel.y * dt;
    this.land(before.y);

    // sprint bookkeeping: shift held + moving + heading within RUN_ARC of where it started
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (this.running && !this.locked && hs > RUN * 0.6) {
      const h = Math.atan2(this.vel.x, this.vel.z);
      if (this.sprintTime === 0) this.sprintHeading = h;
      const d = Math.abs(Math.atan2(Math.sin(h - this.sprintHeading), Math.cos(h - this.sprintHeading)));
      this.sprintTime = d < RUN_ARC ? this.sprintTime + dt : 0;
    } else if (!this.running) this.sprintTime = 0;

    if (this.grounded && hs > 0.4) {
      this.stride += hs * dt;
      const len = this.running ? STEP_RUN : STEP_WALK;
      if (this.stride > len) { this.stride -= len; this.onStep(this.running); }
      this.bob += hs * dt * (Math.PI / len);
    } else this.stride = Math.min(this.stride, 0.5);

    this.eye += ((this.crouching ? CROUCH_EYE : EYE) - this.eye) * Math.min(1, dt * 10);
    const bobAmp = this.grounded ? Math.min(hs / RUN, 1) * (this.running ? 0.05 : 0.03) : 0;
    this.camera.position.set(this.pos.x, this.pos.y + this.eye + Math.abs(Math.sin(this.bob)) * bobAmp - bobAmp * 0.5, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, Math.sin(this.bob) * bobAmp * 0.06, 'YXZ');
  }

  /** Push the circle (pos, RADIUS) out of every blocker it overlaps and is not standing on top of. */
  private collide(): void {
    for (const b of this.blockers) {
      if (this.pos.y >= b.top - 0.05) continue;
      const cx = THREE.MathUtils.clamp(this.pos.x, b.min.x, b.max.x);
      const cz = THREE.MathUtils.clamp(this.pos.z, b.min.y, b.max.y);
      let dx = this.pos.x - cx, dz = this.pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= RADIUS * RADIUS) continue;
      if (d2 < 1e-8) { // centre inside the box: leave by the nearest side
        const opts = [this.pos.x - b.min.x, b.max.x - this.pos.x, this.pos.z - b.min.y, b.max.y - this.pos.z];
        const m = opts.indexOf(Math.min(...opts));
        if (m === 0) this.pos.x = b.min.x - RADIUS; else if (m === 1) this.pos.x = b.max.x + RADIUS;
        else if (m === 2) this.pos.z = b.min.y - RADIUS; else this.pos.z = b.max.y + RADIUS;
        continue;
      }
      const d = Math.sqrt(d2); dx /= d; dz /= d;
      this.pos.x = cx + dx * RADIUS; this.pos.z = cz + dz * RADIUS;
      const vn = this.vel.x * dx + this.vel.z * dz;
      if (vn < 0) { this.vel.x -= vn * dx; this.vel.z -= vn * dz; }
    }
  }

  private land(prevY: number): void {
    let ground = this.floorsOnly ? -Infinity : 0;
    for (const fl of this.floors) {
      // feet must be over the slab (a little forgiveness) and have come from above it
      if (this.pos.x < fl.min.x - 0.15 || this.pos.x > fl.max.x + 0.15 || this.pos.z < fl.min.y - 0.15 || this.pos.z > fl.max.y + 0.15) continue;
      if (prevY >= fl.y - 0.05 && fl.y > ground) ground = fl.y;
    }
    if (this.pos.y <= ground) {
      if (!this.grounded && this.vel.y < -4) this.onLand(-this.vel.y);
      this.pos.y = ground; this.vel.y = 0; this.grounded = true;
    } else this.grounded = this.pos.y - ground < 0.02 && this.vel.y <= 0;
  }

}
