import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Audio } from './audio';

/** What the terminal types, in order. `hold` is how long a line stays after it is typed. */
const SCRIPT: { text: string; hold: number; knock?: boolean }[] = [
  { text: 'Wake up, Neo...', hold: 2.6 },
  { text: 'The Matrix has you...', hold: 2.6 },
  { text: 'Follow the white rabbit.', hold: 2.8 },
  { text: 'Knock, knock, Neo.', hold: 3.2, knock: true },
];
const PROMPT = '> naciśnij\n  dowolny klawisz';
const W = 1024, H = 768;

/**
 * Cold open: a worn CRT in the dark. The terminal types itself, a key at a time,
 * the door knocks, and any key then takes the viewer through the glass.
 */
export class Intro {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.01, 50);
  /** Set once the worlds behind the glass are loaded; the prompt waits for it. */
  ready = false;
  /** True once the prompt is up and a key may enter. */
  waiting = false;

  private canvas = document.createElement('canvas');
  private g = this.canvas.getContext('2d')!;
  private tex: THREE.CanvasTexture;
  private crt: THREE.ShaderMaterial;
  private glow: THREE.PointLight;
  private screenCenter = new THREE.Vector3();
  private screenH = 0.3;
  private camStart = new THREE.Vector3();
  private camEnd = new THREE.Vector3();
  private line = 0; private shown = 0; private nextKey = 0; private holdUntil = -1;
  private knockAt = -1;
  private t = 0;
  private started = false;
  private exitT = -1;
  /** Gate before the script: the tube asks for the password that opens the sealed recordings. */
  private auth: 'ask' | 'checking' | 'denied' | 'ok' = 'ask';
  private pw = '';
  private deniedUntil = 0;
  private authAt = -1; // when the script began; the push-in follows it
  /** Tries a password; resolves true when it opens the vault. Set by the owner. */
  unlock: (password: string) => Promise<boolean> = async () => false;

  constructor(gltf: GLTF, screenFace: { center: THREE.Vector3; width: number; height: number; normal: THREE.Vector3 }, private audio: Audio) {
    const s = this.scene;
    s.background = new THREE.Color(0x000000);
    s.add(gltf.scene);
    s.add(new THREE.AmbientLight(0x404a44, 0.6));
    const rim = new THREE.DirectionalLight(0x8fa0b0, 0.9);
    rim.position.set(-2, 1.5, -1);
    s.add(rim);

    this.canvas.width = W; this.canvas.height = H;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.generateMipmaps = false;
    this.crt = crtMaterial(this.tex);

    // a slightly bulged pane over the glass carries the picture
    const { center, width, height, normal } = screenFace;
    const geo = new THREE.PlaneGeometry(width, height, 24, 18);
    const p = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / (width / 2), y = p.getY(i) / (height / 2);
      p.setZ(i, (1 - 0.5 * (x * x + y * y)) * height * 0.06);
    }
    const pane = new THREE.Mesh(geo, this.crt);
    pane.position.copy(center).addScaledVector(normal, 0.002);
    pane.lookAt(center.clone().add(normal));
    s.add(pane);

    this.glow = new THREE.PointLight(0x55ff88, 0, 1.6, 2);
    this.glow.position.copy(center).addScaledVector(normal, height * 1.2);
    s.add(this.glow);

    this.screenCenter.copy(center);
    this.screenH = height;
    // start a few screen-heights away, a little off axis; drift in while the text types
    this.camStart.copy(center).addScaledVector(normal, height * 2.9).add(new THREE.Vector3(height * 0.3, height * 0.15, 0));
    this.camEnd.copy(center).addScaledVector(normal, height * 1.55);
    this.camera.position.copy(this.camStart);
    this.camera.lookAt(center);
    this.draw('', true);
  }

  /** First gesture: power on (audio may only start after a gesture). True if this call switched it on. */
  start(): boolean {
    if (this.started) return false;
    this.started = true; this.t = 0; this.nextKey = 1.4;
    return true;
  }

  /** Let in without asking (this browser already knows the password). */
  granted(): void { this.auth = 'ok'; }

  /** Keys while the tube asks for the password. Returns true when the key was used for it. */
  key(e: KeyboardEvent): boolean {
    if (!this.started || this.auth === 'ok' || this.auth === 'checking') return false;
    if (e.key === 'Enter') {
      if (!this.pw) return true;
      this.audio.key(true);
      this.auth = 'checking';
      const tryPw = this.pw;
      void this.unlock(tryPw).then((ok) => {
        this.pw = '';
        if (ok) { this.auth = 'ok'; this.nextKey = this.t + 0.8; }
        else { this.auth = 'denied'; this.deniedUntil = this.t + 1.6; }
      });
    } else if (e.key === 'Backspace') { this.pw = this.pw.slice(0, -1); this.audio.key(); }
    else if (e.key.length === 1 && this.pw.length < 40) { this.pw += e.key; this.audio.key(); }
    else return false;
    if (this.auth === 'denied') this.auth = 'ask';
    e.preventDefault();
    return true;
  }

  /** Any key at the prompt: dive into the glass. Returns false if not at the prompt yet. */
  enter(): boolean {
    if (!this.waiting || this.exitT >= 0) return false;
    this.exitT = 0;
    this.audio.key(true);
    return true;
  }

  /** Progress of the dive through the glass, 0..1; 1 means hand over to the room. */
  get exit(): number { return this.exitT < 0 ? 0 : Math.min(this.exitT / 1.6, 1); }

  resize(): void { this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); }

  update(dt: number): void {
    this.t += dt;
    const t = this.t;
    const on = this.started ? Math.min(1, t / 0.6) : 0.18; // before the first gesture: standby glow and cursor
    this.crt.uniforms.uTime.value += dt;
    this.crt.uniforms.uOn.value = on;
    this.glow.intensity = 0.02 + on * 0.06; // a spill on the bezel, not a floodlight

    if (this.auth === 'denied' && t >= this.deniedUntil) this.auth = 'ask';
    if (this.started && this.exitT < 0 && this.auth === 'ok') this.advance();
    if (this.knockAt >= 0 && t >= this.knockAt) { this.audio.knock(); this.knockAt = -1; }

    // camera: slow push-in over the whole script, then the dive through the glass
    if (this.auth === 'ok' && this.authAt < 0) this.authAt = t;
    const k = this.authAt >= 0 ? Math.min(1, (t - this.authAt) / 30) : 0;
    const e = k * k * (3 - 2 * k);
    const pos = this.camStart.clone().lerp(this.camEnd, e);
    if (this.exitT >= 0) {
      this.exitT += dt;
      const x = this.exit;
      pos.lerp(this.screenCenter, x * x * x * 0.97);
    }
    const breathe = Math.sin(t * 0.7) * this.screenH * 0.01;
    this.camera.position.set(pos.x, pos.y + breathe, pos.z);
    this.camera.lookAt(this.screenCenter);

    const cursorOn = Math.floor(t * 1.9) % 2 === 0;
    this.draw(this.current(), cursorOn);
  }

  private current(): string {
    if (this.started && this.auth !== 'ok') {
      const ask = `hasło: ${'*'.repeat(this.pw.length)}`;
      if (this.auth === 'checking') return `${'hasło: '}${'*'.repeat(8)}\n\nsprawdzanie…`;
      if (this.auth === 'denied') return 'hasło:\n\nodmowa dostępu';
      return ask;
    }
    if (this.line < SCRIPT.length) return SCRIPT[this.line].text.slice(0, this.shown);
    const typed = PROMPT.slice(0, this.shown);
    return this.waiting || this.shown < PROMPT.length || this.ready ? typed : typed + '\n\nładowanie…';
  }

  /** Type the next character when its time comes; clear and move on after each hold. */
  private advance(): void {
    const t = this.t;
    const text = this.line < SCRIPT.length ? SCRIPT[this.line].text : PROMPT;
    if (this.shown < text.length) {
      if (t < this.nextKey) return;
      const ch = text[this.shown++];
      if (ch !== ' ' && ch !== '\n') this.audio.key(ch === '.' || ch === ',');
      // human rhythm: quick runs, a beat after punctuation, a longer one between dots
      const prev = text[this.shown - 1];
      this.nextKey = t + (prev === '.' ? 0.32 : prev === ',' ? 0.28 : 0.07 + Math.random() * 0.11);
      if (this.shown === text.length) {
        if (this.line < SCRIPT.length) {
          this.holdUntil = t + SCRIPT[this.line].hold;
          if (SCRIPT[this.line].knock) this.knockAt = t + 0.9;
        }
      }
      return;
    }
    if (this.line >= SCRIPT.length) { this.waiting = this.ready; return; }
    if (t >= this.holdUntil) { this.line++; this.shown = 0; this.nextKey = t + 0.6; }
  }

  private draw(text: string, cursor: boolean): void {
    const g = this.g;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.font = '600 64px "DejaVu Sans Mono", "Courier New", monospace';
    g.textBaseline = 'top';
    g.fillStyle = '#7ee08c';
    g.shadowColor = '#3cff6a'; g.shadowBlur = 5;
    const lines = text.split('\n');
    const x0 = 80, y0 = 110, lh = 84;
    lines.forEach((l, i) => g.fillText(l, x0, y0 + i * lh));
    if (cursor) {
      const last = lines[lines.length - 1];
      const cx = x0 + g.measureText(last).width + 6;
      g.fillRect(cx, y0 + (lines.length - 1) * lh + 6, 36, 60);
    }
    g.shadowBlur = 0;
    this.tex.needsUpdate = true;
  }
}

/** The tube: barrel distortion, scanlines, slot mask, bloom bleed, rolling bar, flicker, noise. */
function crtMaterial(tex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    toneMapped: false,
    uniforms: { uTex: { value: tex }, uTime: { value: 0 }, uOn: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex; uniform float uTime, uOn; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
      vec3 tap(vec2 uv){ return texture2D(uTex, uv).rgb; }
      void main(){
        vec2 c = vUv - 0.5;
        vec2 uv = 0.5 + c * (1.0 + 0.16*dot(c, c));            // tube curvature
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { gl_FragColor = vec4(0.0,0.0,0.0,1.0); return; }
        // horizontal smear and a hair of convergence error
        float px = 1.0 / 1024.0;
        vec3 col;
        col.r = tap(uv + vec2(px*1.5, 0.0)).r;
        col.g = tap(uv).g;
        col.b = tap(uv - vec2(px*1.5, 0.0)).b;
        vec3 bleed = (tap(uv + vec2(px*4.0, 0.0)) + tap(uv - vec2(px*4.0, 0.0)) + tap(uv + vec2(0.0, px*4.0)) + tap(uv - vec2(0.0, px*4.0))) * 0.25;
        col = col + bleed * 0.25;
        // scanlines and slot mask
        float scan = 0.62 + 0.38 * pow(sin(uv.y * 384.0 * 3.14159), 2.0);
        float m = mod(gl_FragCoord.x, 3.0);
        vec3 mask = vec3(m < 1.0 ? 1.0 : 0.78, (m >= 1.0 && m < 2.0) ? 1.0 : 0.78, m >= 2.0 ? 1.0 : 0.78);
        col *= scan * mask;
        // rolling bar, mains flicker, snow
        float bar = 0.92 + 0.08 * smoothstep(0.0, 0.08, abs(fract(uv.y*0.6 - uTime*0.12) - 0.5));
        float flick = 0.96 + 0.04 * sin(uTime * 113.0);
        float snow = (h(uv * 900.0 + fract(uTime*37.0)) - 0.5) * 0.035;
        // black of a powered tube is a faint green-grey, the edges fall off
        vec3 base = vec3(0.006, 0.016, 0.01);
        float vig = smoothstep(0.75, 0.25, length(c * vec2(1.0, 1.25)));
        col = (base + col * 1.05 * bar * flick + snow) * uOn * mix(0.55, 1.0, vig);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}
