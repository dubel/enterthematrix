import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Audio } from './audio';
import { glyphAtlas } from './glyphs';
import { Player } from './player';
import { Post } from './post';
import { VoidWorld, LAST_SLAB } from './voidWorld';
import { WhiteRoom } from './whiteRoom';
import { Intro } from './intro';
import { Sentinels } from './sentinels';
import { Dojo, KNOCK_DROP } from './dojo';
import { Office } from './office';
import { Metro } from './metro';
import { decrypt, storedPassword, storePassword } from './vault';

/** Seconds of straight sprinting that tear the white room open. */
const SPRINT_TO_BREAK = 5;
/** Where the swell in transition.mp3 peaks: the crossing happens on that hit. */
const CROSSING = 10.5;
const SETTLE = 4.5;
/** Slabs to clear in the void before the sentinels come; strikes they need to take the player down. */
/** The sentinels come once the player stands on this slab (counted from 1); at the door they strike all at once,
 * and this many of those hits take the player down. */
const SENTINELS_AFTER = 1, KILL_HITS = 3, DOOR_NEAR = 3.4;
const FOV = 72;
const FIGHT_KEYS = 'LPM / PPM cios · przytrzymaj: sierpowy · SPACJA garda';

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

type Phase = 'intro' | 'room' | 'crossing' | 'void' | 'fall' | 'dojo' | 'end' | 'office' | 'caught' | 'out' | 'metro' | 'metroDown' | 'metroOut';
let phase: Phase = 'intro';
let phaseT = 0;
let crossDir = 0;
let room!: WhiteRoom;           // set once loaded; the intro only lets the viewer in after that
let voidGltf!: GLTF;
let world: VoidWorld | null = null;
let sentinels: Sentinels | null = null;
let dojo: Dojo | null = null;
let entering = false;          // enterDojo() waits for Morpheus to open
let killHits = 0;              // hits of the joint strike at the door
let fightHint = 0;
let dojoParts: [GLTF, GLTF] | null = null;   // the dojo room and the fists (plain files)
let officeParts: [GLTF, GLTF] | null = null; // the office furniture and the phone (plain files)
let office: Office | null = null;
let metro: Metro | null = null;
const env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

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
  // what comes after the void loads behind it
  return Promise.all([
    loader.loadAsync(`${base}assets/models/sentinel.glb`),
    loader.loadAsync(`${base}assets/models/dojo.glb`),
    loader.loadAsync(`${base}assets/models/fists.glb`),
    loader.loadAsync(`${base}assets/models/office.glb`),
    loader.loadAsync(`${base}assets/models/nokia.glb`),
  ]).then(([sent, room, fists, kit, nokia]) => {
    sentinels = new Sentinels(sent, env);
    sentinels.onWindup = () => audio.screech();
    sentinels.onHit = (from) => {
      post.lens.uniforms.uHit.value = 1;
      audio.hit();
      const push = new THREE.Vector3().subVectors(player.pos, from).setY(0).normalize();
      player.vel.addScaledVector(push, 3); player.vel.y = Math.max(player.vel.y, 2.5);
      player.pitch += 0.12;
      if (sentinels!.killing && ++killHits >= KILL_HITS && phase === 'void') { phase = 'fall'; phaseT = 0; player.locked = true; }
    };
    dojoParts = [room, fists];
    officeParts = [kit, nokia];
    if (world) world.scene.add(sentinels.group);
    if (q.get('world') === 'dojo') void enterDojo();
    if (q.get('world') === 'office') void enterOffice();
    if (q.get('world') === 'metro') void enterMetro();
  });
}).catch((e) => { hint.textContent = `błąd ładowania: ${e instanceof Error ? e.message : e}`; throw e; });

/** Morpheus, the agents and their clips (Mixamo) ship as ciphertext like the borrowed recordings: opened once the password is in. */
let openSealed!: (pw: string) => void;
const password = new Promise<string>((r) => { openSealed = r; });
const sealed = (name: string): Promise<GLTF> => Promise.all([fetch(`${base}assets/models/${name}.enc`).then((r) => r.arrayBuffer()), password])
  .then(([b, pw]) => decrypt(b, pw)).then((b) => loader.parseAsync(b, base));
const morpheus = sealed('morpheus');
const agent = sealed('agent');

function startCrossing(): void {
  phase = 'crossing'; phaseT = 0;
  crossDir = Math.atan2(-player.vel.x, -player.vel.z); // yaw that looks along the run
  player.locked = true;
  audio.transition();
}

function enterVoid(): void {
  if (world) world.restart(crossDir);
  else world = new VoidWorld(voidGltf, glyphs, crossDir);
  sentinels?.stop();
  if (sentinels) world.scene.add(sentinels.group);
  post.scene = world.scene; post.camera = camera;
  player.canJump = true; player.locked = false;
  camera.rotation.z = 0;
  player.floorsOnly = true;
  player.blockers = [];
  player.floors = world.floors;
  player.pos.copy(world.spawn);
  player.vel.set(-Math.sin(crossDir) * 3, 0, -Math.cos(crossDir) * 3);
  player.yaw = crossDir; player.pitch = -0.05;
  phase = 'void'; phaseT = 0;
  audio.startMusic(2.5);
  audio.musicTo(0.85, 2.5);
}

async function enterDojo(): Promise<void> {
  if (!dojoParts) return;
  const m = await morpheus;
  if (!dojo) {
    dojo = new Dojo(dojoParts[0], m, dojoParts[1], env, audio, camera);
    dojo.bout.onPlayerHit = () => { post.lens.uniforms.uHit.value = 1; player.pitch += 0.06; };
    dojo.onEnd = () => { phase = 'end'; phaseT = 0; };
  }
  sentinels?.stop();
  audio.musicTo(0, 1);
  const u = post.lens.uniforms;
  u.uTrans.value = 0; u.uAfter.value = 0; u.uCode.value = 0; u.uFlash.value = 0;
  camera.fov = FOV; camera.updateProjectionMatrix();
  post.scene = dojo.scene; post.camera = camera;
  player.floorsOnly = false; player.floors = []; player.blockers = dojo.blockers;
  player.pos.copy(dojo.spawn); player.vel.set(0, 0, 0);
  player.yaw = 0; player.pitch = 0; player.locked = false; player.canJump = false;
  dojo.enter();
  fightHint = 0;
  phase = 'dojo'; phaseT = 0;
  hint.textContent = '';
  fade.style.transition = 'none'; fade.style.opacity = '1';
  requestAnimationFrame(() => { fade.style.transition = 'opacity 1.8s ease-out'; fade.style.opacity = '0'; });
}

const OFFICE_KEYS = 'WASD · C kucnij · E odbierz';

/** The office floor: after Morpheus, and again after every time an agent gets the player. */
async function enterOffice(): Promise<void> {
  if (!officeParts) return;
  const a = await agent;
  if (dojo) { dojo.dispose(); dojo = null; }
  if (!office) {
    office = new Office(officeParts[0], a, officeParts[1], env, audio, camera, player);
    office.onCaught = () => { phase = 'caught'; phaseT = 0; post.lens.uniforms.uHit.value = 1; audio.hit(); player.locked = true; };
    office.onEnd = () => { phase = 'out'; phaseT = 0; player.locked = true; };
  }
  const u = post.lens.uniforms;
  u.uTrans.value = 0; u.uAfter.value = 0; u.uCode.value = 0; u.uFlash.value = 0;
  camera.fov = FOV; camera.updateProjectionMatrix(); camera.rotation.z = 0;
  post.scene = office.scene; post.camera = camera;
  player.floorsOnly = false; player.floors = []; player.blockers = office.blockers;
  player.pos.copy(office.spawn); player.vel.set(0, 0, 0);
  player.yaw = office.spawnYaw; player.pitch = 0; player.locked = false; player.canJump = false;
  office.enter();
  phase = 'office'; phaseT = 0;
  hint.textContent = OFFICE_KEYS;
  window.setTimeout(() => { if (hint.textContent === OFFICE_KEYS) hint.textContent = ''; }, 8000);
  fade.style.transition = 'none'; fade.style.opacity = '1';
  requestAnimationFrame(() => { fade.style.transition = 'opacity 1.8s ease-out'; fade.style.opacity = '0'; });
}

const METRO_KEYS = 'WASD · LPM / PPM cios · SPACJA garda · E odbierz';

/** The metro: after the office, and the fight again every time the agent puts the player down. */
async function enterMetro(): Promise<void> {
  if (!dojoParts) return;
  const a = await agent;
  if (dojo) { dojo.dispose(); dojo = null; }
  if (office) { office.leave(); office = null; }
  if (!metro) {
    metro = new Metro(a, dojoParts[1], glyphs, env, audio, camera, player);
    metro.bout.onPlayerHit = () => { post.lens.uniforms.uHit.value = 1; player.pitch += 0.06; };
    metro.onDown = () => { phase = 'metroDown'; phaseT = 0; player.locked = true; };
    metro.onEnd = () => { phase = 'metroOut'; phaseT = 0; player.locked = true; };
    metro.onHint = (t) => { hint.textContent = t; };
  }
  const u = post.lens.uniforms;
  u.uTrans.value = 0; u.uAfter.value = 0; u.uCode.value = 0; u.uFlash.value = 0;
  camera.fov = FOV; camera.updateProjectionMatrix(); camera.rotation.z = 0;
  post.scene = metro.scene; post.camera = camera;
  player.floorsOnly = false; player.floors = []; player.blockers = metro.blockers;
  player.pos.copy(metro.spawn); player.vel.set(0, 0, 0);
  player.yaw = metro.spawnYaw; player.pitch = 0; player.locked = false; player.canJump = false;
  metro.arrive();
  phase = 'metro'; phaseT = 0;
  hint.textContent = METRO_KEYS;
  window.setTimeout(() => { if (hint.textContent === METRO_KEYS) hint.textContent = ''; }, 8000);
  fade.style.transition = 'none'; fade.style.opacity = '1';
  requestAnimationFrame(() => { fade.style.transition = 'opacity 2.2s ease-out'; fade.style.opacity = '0'; });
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
intro.unlock = async (pw) => { const ok = await audio.unlock(pw); if (ok) { storePassword(pw); openSealed(pw); } return ok; };
const known = storedPassword();
if (known) void audio.unlock(known).then((ok) => { if (ok) { intro.granted(); openSealed(known); } else storePassword(null); });
addEventListener('keydown', (e) => { if (!e.repeat) gesture(e); if (e.code === 'KeyE' && phase === 'office') office?.use(); if (e.code === 'KeyE' && phase === 'metro') metro?.use(); });
renderer.domElement.addEventListener('click', () => gesture());
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  hint.textContent = locked || phase === 'intro' ? '' : phase === 'dojo' ? `kliknij, aby wrócić · WASD · ${FIGHT_KEYS}` : phase === 'office' ? `kliknij, aby wrócić · ${OFFICE_KEYS}` : phase === 'metro' ? `kliknij, aby wrócić · ${METRO_KEYS}` : 'kliknij, aby wrócić · WASD · mysz · SHIFT bieg · SPACJA skok';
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
  } else if (phase === 'void' || phase === 'fall') {
    if (phase === 'void') player.locked = !!sentinels?.killing;
    // the door of light at the end of the cascade: a step or two short of it, they all come at once
    if (phase === 'void' && sentinels && !sentinels.killing && world!.landed === LAST_SLAB &&
        Math.hypot(player.pos.x - world!.door.x, player.pos.z - world!.door.z) < DOOR_NEAR) {
      if (!sentinels.active) sentinels.start(camera.position);
      killHits = 0;
      sentinels.kill();
    }
    if (sentinels?.killing) { player.vel.x *= Math.exp(-dt * 6); player.vel.z *= Math.exp(-dt * 6); }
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
    if (sentinels && !sentinels.active && world!.landed >= SENTINELS_AFTER - 1) sentinels.start(camera.position); // landed counts from 0
    sentinels?.update(dt, camera.position);
    if (phase === 'fall') {
      // the last strike: the world bleaches out, and he is somewhere else
      fade.style.transition = 'none';
      fade.style.opacity = String(Math.min(1, phaseT / 1.4));
      if (phaseT > 0.2) audio.musicTo(0, 1.2);
      if (phaseT >= 1.6 && !entering) { entering = true; void enterDojo().finally(() => { entering = false; }); }
    }
  } else if (phase === 'dojo' || phase === 'end') {
    const d = dojo!;
    player.update(dt);
    d.update(dt);
    if (d.state === 'fight' && fightHint === 0) { fightHint = 1; hint.textContent = FIGHT_KEYS; window.setTimeout(() => { if (hint.textContent === FIGHT_KEYS) hint.textContent = ''; }, 7000); }
    // knocked down: the view sinks to the mat and tips over, and comes back up with his hand
    const k = d.knocked;
    player.locked = d.state === 'lost';
    if (d.state === 'lost') {
      camera.position.y -= KNOCK_DROP * k;
      camera.rotation.z = 0.5 * k;
      // looking up at him while down
      const m = d.target, dx = m.x - camera.position.x, dz = m.z - camera.position.z;
      const want = Math.atan2(-dx, -dz); player.yaw += Math.atan2(Math.sin(want - player.yaw), Math.cos(want - player.yaw)) * Math.min(1, dt * 2);
      player.pitch += ((0.62 * k) - player.pitch) * Math.min(1, dt * 2);
    } else camera.rotation.z = 0;
    post.bloom.strength = 0.25; post.bloom.threshold = 0.85;
    // he is down: a moment, then the next floor
    if (phase === 'end' && phaseT > 2.5) {
      fade.style.transition = 'none'; fade.style.opacity = String(Math.min(1, (phaseT - 2.5) / 1.2));
      if (phaseT > 3.8 && !entering) { entering = true; void enterOffice().finally(() => { entering = false; }); }
    }
  } else if (phase === 'office' || phase === 'caught' || phase === 'out') {
    const o = office!;
    player.update(dt);
    o.update(dt);
    post.bloom.strength = 0.3; post.bloom.threshold = 0.9;
    if (phase === 'caught') {
      // taken: the view drops, the floor goes dark, and it starts over
      player.pitch += (0.5 - player.pitch) * Math.min(1, dt * 3);
      camera.rotation.z = Math.min(0.4, phaseT * 0.5);
      fade.style.transition = 'none'; fade.style.opacity = String(Math.min(1, Math.max(0, phaseT - 0.6) / 1.0));
      if (phaseT > 2 && !entering) { entering = true; void enterOffice().finally(() => { entering = false; }); }
    }
    if (phase === 'out') {
      // out of the window: dark, and down into the metro
      fade.style.transition = 'none'; fade.style.opacity = String(Math.min(1, phaseT / 2.5));
      if (phaseT > 3 && !entering) { entering = true; void enterMetro().finally(() => { entering = false; }); }
    }
  } else if (phase === 'metro' || phase === 'metroDown' || phase === 'metroOut') {
    const m = metro!;
    player.update(dt);
    m.update(dt);
    u.uCode.value = m.code; u.uAfter.value = m.glitch; u.uFlash.value = m.flash;
    post.bloom.strength = 0.45; post.bloom.threshold = 0.8;
    if (phase === 'metroDown') {
      // down on the platform: the view sinks and tips, the station goes dark, and the fight starts over
      camera.position.y -= Math.min(1, phaseT / 0.8) ** 2 * KNOCK_DROP;
      camera.rotation.z = 0.5 * Math.min(1, phaseT / 0.8);
      fade.style.transition = 'none'; fade.style.opacity = String(Math.min(1, Math.max(0, phaseT - 1.2) / 1.0));
      if (phaseT > 2.6) {
        m.retry(); phase = 'metro'; phaseT = 0;
        fade.style.transition = 'opacity 1.2s ease-out'; fade.style.opacity = '0';
      }
    }
    if (phase === 'metroOut') {
      // the receiver at the ear: the station dissolves into code, then light
      u.uCode.value = Math.min(1, phaseT / 2.5); u.uAfter.value = Math.min(1, phaseT / 3);
      u.uFlash.value = Math.max(0, (phaseT - 3) / 1.2) ** 2;
      if (phaseT > 4.2) { fade.style.transition = 'none'; fade.style.opacity = String(Math.min(0.9, (phaseT - 4.2) / 1.5)); hint.textContent = 'Wyszedłeś. Ciąg dalszy nastąpi.'; }
    }
  }
  u.uHit.value = Math.max(0, u.uHit.value - dt / 0.6);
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
  startCrossing, enterVoid, enterDojo, enterOffice, enterMetro, get office() { return office; }, get metro() { return metro; },
  get sentinels() { return sentinels; }, get dojo() { return dojo; }, get world() { return world; },
  debugSnapshot: () => ({ phase, pos: player.pos.toArray().map((v) => +v.toFixed(2)), sprint: +player.sprintTime.toFixed(2), grounded: player.grounded }),
};
