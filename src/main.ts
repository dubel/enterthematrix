import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Audio } from './audio';
import { glyphAtlas } from './glyphs';
import { Player } from './player';
import { Post } from './post';
import { VoidWorld } from './voidWorld';
import { WhiteRoom } from './whiteRoom';
import { Intro } from './intro';
import { storedPassword, storePassword } from './vault';

/** Seconds of straight sprinting that tear the white room open. */
const SPRINT_TO_BREAK = 5;
/** Where the swell in transition.mp3 peaks: the crossing happens on that hit. */
const CROSSING = 10.5;
const SETTLE = 4.5;
const FOV = 72;

const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;
document.body.prepend(renderer.domElement);

const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.03, 400);
const audio = new Audio();
const glyphs = glyphAtlas();
const player = new Player(camera, renderer.domElement);
const hint = document.getElementById('hint')!, fade = document.getElementById('fade')!;
const base = import.meta.env.BASE_URL;
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

// the monitor comes first: the cold open plays while the worlds behind the glass load
const monitor = await loader.loadAsync(`${base}assets/models/monitor.glb`);
const intro = new Intro(monitor, screenFace(monitor.scene), audio);
const post = new Post(renderer, intro.scene, intro.camera, glyphs);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); intro.resize(); post.resize(); });

type Phase = 'intro' | 'room' | 'crossing' | 'void';
let phase: Phase = 'intro';
let phaseT = 0;
let crossDir = 0;
let room!: WhiteRoom;           // set once loaded; the intro only lets the viewer in after that
let voidGltf!: GLTF;
let world: VoidWorld | null = null;

player.yaw = 0; // facing the TV
player.onStep = (running) => audio.step(running, phase === 'room');
player.onLand = (v) => audio.step(true, phase === 'room' && v > 0);

// the worlds behind the glass load while the terminal types
void Promise.all([
  loader.loadAsync(`${base}assets/models/white_room.glb`),
  loader.loadAsync(`${base}assets/models/void.glb`),
  audio.load(),
]).then(([roomGltf, v]) => {
  voidGltf = v;
  room = new WhiteRoom(roomGltf);
  room.onChannel = () => audio.tvStatic();
  player.blockers = room.blockers;
  intro.ready = true;
  if (q.get('world') === 'void') { enterRoom(); crossDir = 0; enterVoid(); }
  else if (q.get('world') === 'room') enterRoom();
}).catch((e) => { hint.textContent = `błąd ładowania: ${e instanceof Error ? e.message : e}`; throw e; });

function startCrossing(): void {
  phase = 'crossing'; phaseT = 0;
  crossDir = Math.atan2(-player.vel.x, -player.vel.z); // yaw that looks along the run
  player.locked = true;
  audio.transition();
}

function enterVoid(): void {
  world = new VoidWorld(voidGltf, glyphs, crossDir);
  post.scene = world.scene;
  player.floorsOnly = true;
  player.blockers = [];
  player.floors = world.floors;
  player.pos.copy(world.spawn);
  player.vel.set(-Math.sin(crossDir) * 3, 0, -Math.cos(crossDir) * 3);
  player.yaw = crossDir; player.pitch = -0.05;
  phase = 'void'; phaseT = 0;
  audio.startMusic(2.5);
}

function enterRoom(): void {
  phase = 'room'; phaseT = 0;
  hint.textContent = '';
  post.scene = room.scene; post.camera = camera;
  fade.style.transition = 'none'; fade.style.opacity = '1';
  requestAnimationFrame(() => { fade.style.transition = 'opacity 2.2s ease-out'; fade.style.opacity = '0'; });
}

const lock = () => { if (document.pointerLockElement !== renderer.domElement) void renderer.domElement.requestPointerLock()?.catch?.(() => {}); };
/** Any gesture: in the intro it powers the tube on, feeds the password, then (at the prompt) enters; in the worlds it re-grabs the mouse. */
function gesture(e?: KeyboardEvent): void {
  audio.resume();
  if (phase === 'intro') {
    hint.textContent = '';
    if (intro.start()) return;          // the key that wakes the tube is not typed into it
    if (e && intro.key(e)) return;
    if (intro.enter()) lock();
  } else lock();
}

// the sealed recordings open with the password; a browser that was let in once is not asked again
intro.unlock = async (pw) => { const ok = await audio.unlock(pw); if (ok) storePassword(pw); return ok; };
const known = storedPassword();
if (known) void audio.unlock(known).then((ok) => { if (ok) intro.granted(); else storePassword(null); });
addEventListener('keydown', (e) => { if (!e.repeat) gesture(e); });
renderer.domElement.addEventListener('click', () => gesture());
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  hint.textContent = locked || phase === 'intro' ? '' : 'kliknij, aby wrócić · WASD · mysz · SHIFT bieg · SPACJA skok';
});
if (q.has('shot')) intro.start();

const clock = new THREE.Clock();
let time = 0;
const ease = (x: number) => x * x * (3 - 2 * x);
const freezeT = q.has('tp') ? Number(q.get('tp')) : null; // ?tp=0.6 holds the lens at that point of the crossing (screenshots)

function frame(): void {
  const dt = Math.min(clock.getDelta(), 1 / 20);
  time += dt; phaseT += dt;
  const u = post.lens.uniforms;
  const beat = audio.bands();

  if (phase === 'intro') {
    intro.update(dt);
    if (intro.exit >= 1) enterRoom();
    post.bloom.strength = 0.35; post.bloom.threshold = 0.7; // only the phosphor glows, softly
    fade.style.opacity = String(Math.max(0, (intro.exit - 0.55) / 0.45));
  } else if (phase === 'room') {
    player.update(dt);
    room.update(time, dt, camera.position);
    if (player.sprintTime >= SPRINT_TO_BREAK) startCrossing();
  } else if (phase === 'crossing') {
    const k = Math.min(phaseT / CROSSING, 1);
    // the run carries on by itself, faster and faster, the view drawn toward the vanishing point
    const sp = 6.4 + 10 * k * k;
    player.vel.x = -Math.sin(crossDir) * sp; player.vel.z = -Math.cos(crossDir) * sp;
    player.yaw += Math.atan2(Math.sin(crossDir - player.yaw), Math.cos(crossDir - player.yaw)) * Math.min(1, dt * 2.5);
    player.pitch += (0.02 - player.pitch) * Math.min(1, dt * 2);
    player.update(dt);
    room.update(time, dt, camera.position);
    u.uTrans.value = ease(k);
    u.uFlash.value = Math.max(0, 1 - Math.abs(phaseT - CROSSING) / 0.35) ** 2;
    camera.fov = FOV + 50 * k ** 3;
    camera.updateProjectionMatrix();
    if (phaseT >= CROSSING) { u.uTrans.value = 0; u.uAfter.value = 1; enterVoid(); }
  } else {
    player.locked = false;
    player.update(dt);
    const respawn = world!.update(time, dt, camera.position, player.pos, player.grounded, beat);
    if (respawn) { player.pos.copy(respawn); player.vel.set(0, 0, 0); u.uAfter.value = 0.9; }
    const a = Math.max(0, 1 - phaseT / SETTLE);
    u.uAfter.value = Math.max(u.uAfter.value - dt / SETTLE, a * a);
    u.uFlash.value = Math.max(0, 1 - phaseT / 0.5) ** 2;
    u.uCode.value = 0.05;
    u.uBeat.value = beat[0];
    camera.fov += (FOV + 6 - camera.fov) * Math.min(1, dt * 1.5);
    camera.updateProjectionMatrix();
    post.bloom.strength = 0.9 + beat[0] * 0.8;
    post.bloom.threshold = 0.2;
  }
  if (phase === 'room' || phase === 'crossing') { const g = THREE.MathUtils.smoothstep(u.uTrans.value, 0.42, 0.75); post.bloom.strength = 1.6 * g; post.bloom.threshold = 0.95 - 0.75 * g; } // the white world must not bloom
  post.bloom.enabled = post.bloom.strength > 0.01;
  if (freezeT !== null) { u.uTrans.value = freezeT; }

  post.draw(time);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/** The glass of the tube. In this model (thedoctah's worn monitor) it is the mesh of material
 * `monitr.001`, bulging toward +X; the picture pane sits on it, its apex at the glass's front. */
function screenFace(root: THREE.Object3D): { center: THREE.Vector3; width: number; height: number; normal: THREE.Vector3 } {
  root.updateMatrixWorld(true);
  let glass: THREE.Object3D | undefined;
  root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).name === 'monitr.001') glass = m; });
  if (!glass) throw new Error('monitor: no screen glass (material monitr.001)');
  glass.visible = false; // its baked picture would poke through ours; the CRT pane replaces it
  const b = new THREE.Box3().setFromObject(glass);
  const size = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
  const height = size.y * 0.98;
  return { center: new THREE.Vector3(b.max.x - height * 0.06, c.y, c.z), width: size.z * 0.98, height, normal: new THREE.Vector3(1, 0, 0) };
}

// test hooks for headless checks (tools/shot.mjs)
(window as unknown as { __game: unknown }).__game = {
  player, audio, post, intro, get phase() { return phase; },
  get physics() { return intro.ready; },
  startCrossing, enterVoid,
  debugSnapshot: () => ({ phase, pos: player.pos.toArray().map((v) => +v.toFixed(2)), sprint: +player.sprintTime.toFixed(2), grounded: player.grounded }),
};
