import * as THREE from 'three';
import { GLYPH_GRID } from './glyphs';

/**
 * An agent taking over a passer-by. One rigged body (the agent model, src: tools/blender/agent.py) is drawn as either
 * of the two men: below a front that sweeps down the body from the crown to the feet it is the passer-by (his
 * clothes recoloured from the suit's texture: a brown jacket, a light shirt, jeans; greyish brown hair; no glasses),
 * above it the agent. On the front itself the body breaks up into code: the skin tears in slices and swells, cells of
 * it drop out, and green glyphs crawl over it in columns; a shower of glyph sprites peels off it. `flicker` makes the
 * two bodies swap slice by slice (a host that will not hold: a hit by the train, a reset).
 */
const TOP = 1.95, BOTTOM = -0.12, BAND = 0.2;

type Kind = 'outfit' | 'hair' | 'glasses' | 'skin';

const COMMON = /* glsl */ `
uniform float uFront, uBand, uTime, uFlicker, uGlow, uBaseY;
uniform vec3 uCentre;
varying vec3 vMW;
float mh1(float x){ return fract(sin(x*127.1)*43758.5453); }
float mh2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float mvn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);
  return mix(mix(mh2(i), mh2(i + vec2(1.0, 0.0)), f.x), mix(mh2(i + vec2(0.0, 1.0)), mh2(i + 1.0), f.x), f.y); }
`;

function patch(src: THREE.MeshStandardMaterial, kind: Kind, u: Record<string, THREE.IUniform>): THREE.MeshStandardMaterial {
  const m = src.clone();
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace('#include <skinning_vertex>', /* glsl */ `#include <skinning_vertex>
  {
    float h = (modelMatrix * vec4(transformed, 1.0)).y - uBaseY;
    float band = 1.0 - smoothstep(0.0, uBand, abs(h - uFront));
    float tk = floor(uTime * 14.0), sl = floor(h * 26.0);
    // the skin swells and shivers on the front, and slices of it tear sideways
    transformed += normalize(objectNormal) * band * (0.012 + 0.03 * mh2(vec2(sl, tk)));
    transformed.x += (mh2(vec2(sl * 1.7, tk)) - 0.5) * 0.14 * band * step(0.55, mh2(vec2(sl, tk * 1.3)));
    vMW = (modelMatrix * vec4(transformed, 1.0)).xyz;
  }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
${COMMON}
uniform sampler2D uGlyphs;
float mGlyph(vec2 cuv, float id){
  float n = float(${GLYPH_GRID});
  id = floor(mod(id, n*n));
  vec2 o = vec2(mod(id, n), floor(id / n));
  cuv = clamp(cuv, 0.08, 0.92);
  return texture2D(uGlyphs, (o + vec2(cuv.x, 1.0 - cuv.y)) / n).r;
}
float mAgent, mBand;
vec2 mCyl;`)
      .replace('#include <map_fragment>', /* glsl */ `#include <map_fragment>
  {
    float h = vMW.y - uBaseY;
    float ang = atan(vMW.z - uCentre.z, vMW.x - uCentre.x);
    mCyl = vec2(ang * 0.24, h);   // round the body (about its axis, ~0.24 m of radius) and up it, in metres
    float edge = uFront + (mvn(vec2(ang * 3.0, h * 9.0)) - 0.5) * 0.14;
    mAgent = step(edge, h);
    float tk = floor(uTime * 18.0), sl = floor(h * 22.0);
    mAgent = mix(mAgent, step(0.5, mh2(vec2(sl, tk))), uFlicker * step(0.3, mh2(vec2(sl * 3.1, tk))));
    mBand = 1.0 - smoothstep(0.0, uBand, abs(h - uFront));
    // cells of the body drop out on the front: code shows through
    if (mh2(floor(mCyl * 46.0) + tk * 0.37) < mBand * 0.42) discard;
    vec3 c = diffuseColor.rgb;
    float L = dot(c, vec3(0.299, 0.587, 0.114));
    vec3 civ = c;
    ${kind === 'outfit' ? /* glsl */ `
    // the passer-by: the suit's dark cloth goes brown above the belt and denim below, the white shirt goes ecru
    // with a faint check, the shoes stay
    float lift = 0.55 + L * 6.0;
    civ = h < 0.98 ? vec3(0.10, 0.16, 0.30) * lift : vec3(0.30, 0.20, 0.12) * lift;
    vec2 chk = step(0.5, fract(mCyl * vec2(28.0, 26.0)));
    vec3 shirt = vec3(0.78, 0.74, 0.62) * (0.92 + 0.08 * abs(chk.x - chk.y)) * (0.6 + 0.5 * L);
    civ = mix(civ, shirt, smoothstep(0.25, 0.45, L));
    civ = mix(civ, c, step(h, 0.1));` : kind === 'hair' ? /* glsl */ `
    civ = vec3(0.40, 0.32, 0.24) * (0.25 + L * 3.2);` : kind === 'glasses' ? /* glsl */ `
    if (mAgent < 0.5) discard;` : /* glsl */ `
    civ = c * vec3(1.04, 0.98, 0.95);`}
    diffuseColor.rgb = mix(civ, c, mAgent);
  }`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
  {
    // green code crawling over the front: columns round the body, glyphs flipping, a bright head running down each
    float cell = 0.034;
    vec2 g = mCyl / cell;
    float col = floor(g.x);
    float run = fract(uTime * (0.5 + mh1(col)) * 0.9 + mh1(col * 3.3));
    float head = 1.0 - smoothstep(0.0, 0.12, abs(fract(-g.y * cell * 1.6 + run) - 0.5));
    float gl = mGlyph(fract(g), mh2(floor(g) + floor(uTime * (6.0 + 10.0 * mh1(col)))) * 64.0);
    float rim = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);
    float on = mBand * 1.6 + uGlow * (0.35 + 0.65 * rim) + uFlicker * 0.4;
    totalEmissiveRadiance += vec3(0.22, 1.0, 0.42) * (gl * (0.5 + 1.8 * head) * on + mBand * 0.25 + uGlow * rim * 0.35);
  }`);
  };
  m.customProgramCacheKey = () => `morph-${kind}`;
  return m;
}

/** Glyph sprites shed by the front: they drift off the body and fall, fading. */
const SHED = 700;

export class Morph {
  /** 0: all passer-by, 1: all agent; the front sweeps down between. */
  value = 0;
  /** Green glow over the whole body (0..1). */
  glow = 0;
  /** The two bodies swap slice by slice (0..1). */
  flicker = 0;
  readonly shed: THREE.Points;
  private u: Record<string, THREE.IUniform>;
  private pos = new Float32Array(SHED * 3);
  private vel = new Float32Array(SHED * 3);
  private life = new Float32Array(SHED);
  private next = 0;

  constructor(private root: THREE.Object3D, glyphs: THREE.Texture) {
    this.u = {
      uFront: { value: TOP }, uBand: { value: BAND }, uTime: { value: 0 }, uFlicker: { value: 0 }, uGlow: { value: 0 },
      uBaseY: { value: 0 }, uCentre: { value: new THREE.Vector3() }, uGlyphs: { value: glyphs },
    };
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.MeshStandardMaterial;
      const kind: Kind = /outfit/i.test(src.name) ? 'outfit' : /haircut/i.test(src.name) ? 'hair' : /glasses/i.test(src.name) ? 'glasses' : 'skin';
      mesh.material = patch(src, kind, this.u);
    });

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('life', new THREE.BufferAttribute(this.life, 1));
    const seed = new Float32Array(SHED).map(() => Math.random());
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.shed = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { uGlyphs: { value: glyphs }, uTime: this.u.uTime, uScale: { value: 1 } },
      vertexShader: /* glsl */ `
attribute float life, seed;
varying float vLife, vSeed;
uniform float uScale;
void main(){
  vLife = life; vSeed = seed;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = life > 0.0 ? uScale * (0.035 + 0.03 * seed) / -mv.z : 0.0;
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D uGlyphs;
uniform float uTime;
varying float vLife, vSeed;
void main(){
  float n = float(${GLYPH_GRID});
  float id = floor(mod(vSeed * 64.0 + floor(uTime * (4.0 + 8.0 * vSeed)), n * n));
  vec2 o = vec2(mod(id, n), floor(id / n));
  vec2 c = clamp(gl_PointCoord, 0.06, 0.94);
  float g = texture2D(uGlyphs, (o + vec2(c.x, c.y)) / n).r;
  if (g < 0.2) discard;
  float a = clamp(vLife, 0.0, 1.0);
  gl_FragColor = vec4(mix(vec3(0.2, 1.0, 0.4), vec3(0.85, 1.0, 0.9), a * a) * g * a * 1.6, 1.0);
}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.shed.frustumCulled = false;
  }

  /** The front's height above his feet. */
  get front(): number { return THREE.MathUtils.lerp(TOP, BOTTOM, THREE.MathUtils.clamp(this.value, 0, 1)); }

  /** The sprites' size in pixels per metre at 1 m (the viewport's height over the view's height there). */
  set pixelScale(k: number) { (this.shed.material as THREE.ShaderMaterial).uniforms.uScale.value = k; }

  update(dt: number, time: number): void {
    const p = this.root.position, u = this.u;
    u.uTime.value = time;
    u.uFront.value = this.front;
    u.uBaseY.value = p.y;
    (u.uCentre.value as THREE.Vector3).set(p.x, p.y, p.z);
    u.uFlicker.value = this.flicker;
    u.uGlow.value = this.glow;

    // sprites peel off where the front is on the body (or anywhere on it while it flickers)
    const on = this.front < TOP - 0.05 && this.front > BOTTOM + 0.05;
    const rate = (on ? 420 : 0) + this.flicker * 300;
    let n = rate * dt + (Math.random() < (rate * dt) % 1 ? 1 : 0);
    while (n-- >= 1) {
      const i = this.next; this.next = (this.next + 1) % SHED;
      const a = Math.random() * Math.PI * 2, r = 0.16 + Math.random() * 0.14;
      const y = on && Math.random() > this.flicker ? this.front + (Math.random() - 0.5) * BAND : 0.1 + Math.random() * 1.7;
      this.pos.set([p.x + Math.cos(a) * r, p.y + y, p.z + Math.sin(a) * r], i * 3);
      const out = 0.25 + Math.random() * 0.6;
      this.vel.set([Math.cos(a) * out, -0.2 - Math.random() * 0.8, Math.sin(a) * out], i * 3);
      this.life[i] = 0.8 + Math.random() * 0.7;
    }
    for (let i = 0; i < SHED; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= dt * 1.2;
      for (let k = 0; k < 3; k++) this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
    }
    const g = this.shed.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.life.needsUpdate = true;
  }
}
