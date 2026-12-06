import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GLYPH_GRID } from './glyphs';

/**
 * The digital lens. One full-screen pass that can, by degrees:
 *  - glitch the picture (slice tears, RGB split, flicker frames),
 *  - grade it to green phosphor and invert the white into black code space,
 *  - lay falling code over it and dissolve it cell by cell into glyphs,
 *  - throw a radial tunnel of code at the viewer with zoom blur,
 *  - flash white-green at the crossing,
 *  - close a blood-red frame in from the edges when the player is hit (`hit` 1..0).
 * `trans` runs 0..1 to the crossing, `after` 1..0 as the new world settles.
 */
const frag = /* glsl */ `
uniform sampler2D tDiffuse, uGlyphs;
uniform vec2 uRes;
uniform float uTime, uTrans, uAfter, uFlash, uBeat, uCode, uHit;
varying vec2 vUv;

float h1(float x){ return fract(sin(x*127.1)*43758.5453); }
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float lum(vec3 c){ return dot(c, vec3(0.299,0.587,0.114)); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + 1.0), f.x), f.y); }

// one glyph from the atlas: cell-local uv in 0..1, id picks the glyph
float glyph(vec2 cuv, float id){
  float n = float(${GLYPH_GRID});
  id = floor(mod(id, n*n));
  vec2 o = vec2(mod(id, n), floor(id / n));
  cuv = clamp(cuv, 0.06, 0.94);
  return texture2D(uGlyphs, (o + vec2(cuv.x, 1.0 - cuv.y)) / n).r;
}

// classic falling columns on a screen grid. returns (glyph*trail, trail, head)
vec3 rain(vec2 px, float cell, float speed, float seed){
  vec2 g = px / cell;
  float col = floor(g.x);
  float rnd = h1(col*1.37 + seed);
  float spd = speed * (0.5 + rnd);
  float rows = uRes.y / cell;
  float headRow = mod(uTime*spd*rows*0.35 + rnd*97.0, rows*1.6) - rows*0.3;
  float row = floor(rows - g.y);
  float d = headRow - row;                  // rows behind the head
  float len = 8.0 + 22.0*h1(col*7.7 + seed);
  float trail = d >= 0.0 ? exp(-d/len*3.0) * step(d, len*1.4) : 0.0;
  float head = smoothstep(1.5, 0.0, abs(d));
  float id = h2(vec2(col, row) + floor(uTime*(2.0 + 10.0*h2(vec2(row, col))))) * 64.0;
  float gl = glyph(fract(g), id);
  return vec3(gl*trail, trail, head*gl);
}

// code rushing at the viewer: glyph streams laid out in polar space
float tunnel(vec2 uv, float speed){
  vec2 c = (uv - 0.5) * vec2(uRes.x/uRes.y, 1.0);
  float r = length(c), a = atan(c.y, c.x);
  float lanes = 90.0;
  float lane = floor((a/6.28318 + 0.5) * lanes);
  float z = log(r + 1e-3)*7.0 - uTime*speed*(0.6 + h1(lane)) ;
  vec2 cuv = vec2(fract((a/6.28318 + 0.5)*lanes), fract(z));
  float id = h2(vec2(lane, floor(z))) * 64.0 + floor(uTime*6.0);
  float on = step(0.45, h2(vec2(lane, floor(z*0.25))));
  return glyph(cuv, id) * on * smoothstep(0.02, 0.35, r);
}

vec3 phosphor(float l){
  return mix(vec3(0.0, 0.05, 0.01), vec3(0.55, 1.25, 0.6), smoothstep(0.0, 1.0, l)) * (0.35 + 0.9*l);
}

void main(){
  float T = uTrans, A = uAfter;
  float drive = max(T, A);
  vec2 uv = vUv;
  vec2 px = uv * uRes;

  // --- glitch: horizontal tears, stronger and more frequent as T rises
  float tick = floor(uTime * (6.0 + 30.0*T));
  float tearOn = step(1.0 - 0.6*drive*drive, h1(tick*3.1)) ;
  float band = floor(uv.y * (8.0 + 40.0*h1(tick)));
  float tear = (h2(vec2(band, tick)) - 0.5) * 0.12 * drive * tearOn * step(0.6, h2(vec2(band*1.3, tick)));
  uv.x += tear;

  // --- camera shake + zoom pull toward the vanishing point
  vec2 sh = (vec2(h1(tick*1.7), h1(tick*2.3)) - 0.5) * 0.012 * smoothstep(0.5, 1.0, T);
  uv += sh;
  vec2 dir = uv - 0.5;

  // --- radial blur + chroma split
  float blur = 0.22 * smoothstep(0.3, 1.0, T) + 0.06*A;
  float ca = 0.002 + 0.02*drive + 0.03*smoothstep(0.85, 1.0, T);
  vec3 col = vec3(0.0);
  const int N = 14;
  for (int i = 0; i < N; i++){
    float k = 1.0 - blur * float(i) / float(N);
    vec2 u = 0.5 + dir * k;
    col.r += texture2D(tDiffuse, 0.5 + (u-0.5)*(1.0+ca)).r;
    col.g += texture2D(tDiffuse, u).g;
    col.b += texture2D(tDiffuse, 0.5 + (u-0.5)*(1.0-ca)).b;
  }
  col /= float(N);

  // --- edges of the world (what the code sees)
  vec2 e = 1.5 / uRes;
  float l0 = lum(texture2D(tDiffuse, uv).rgb);
  float gx = lum(texture2D(tDiffuse, uv+vec2(e.x,0.)).rgb) - lum(texture2D(tDiffuse, uv-vec2(e.x,0.)).rgb);
  float gy = lum(texture2D(tDiffuse, uv+vec2(0.,e.y)).rgb) - lum(texture2D(tDiffuse, uv-vec2(0.,e.y)).rgb);
  float edge = clamp(length(vec2(gx, gy))*4.0, 0.0, 1.0);

  // --- grade: white world drains into green, then inverts to black code space
  float L = lum(col);
  float green = smoothstep(0.08, 0.45, T) + 0.5*A;
  // after the crossing (T snaps back to 0) the new world is already dark: no inversion
  float invert = smoothstep(0.42, 0.7, T);
  float Lg = mix(L, 1.0 - L, invert);
  vec3 graded = mix(col, phosphor(Lg), clamp(green, 0.0, 1.0));
  float edgeAmt = edge * (smoothstep(0.2, 0.6, T) + 0.6*A) * 1.4;
  graded = mix(graded * (1.0 - edgeAmt * vec3(0.9, 0.3, 0.75)), graded + vec3(0.25, 1.0, 0.35) * edgeAmt, invert + A);

  // --- rain over everything; the scene breaks up into glyph cells
  float cell = max(12.0, uRes.y / 54.0);
  vec3 r1 = rain(px, cell, 0.6 + 2.4*T, 0.0);
  vec3 r2 = rain(px + vec2(cell*0.5, 0.0), cell*0.62, 0.9 + 3.0*T, 9.0);
  float rainAmt = smoothstep(0.18, 0.55, T) + A*0.9 + uCode;
  vec3 rainCol = vec3(0.12, 0.95, 0.35) * (r1.x*1.3 + r2.x*0.7) + vec3(0.85, 1.0, 0.9) * r1.z * 1.6;
  rainCol *= 1.0 + uBeat*0.8;

  // cells of the picture flip to code: probability grows with T
  vec2 cg = floor(px / cell);
  float flipP = smoothstep(0.5, 0.95, T) + A*0.5;
  float flipped = step(h2(cg + floor(uTime*8.0)*0.37), flipP*0.9);
  float cellGlyph = glyph(fract(px / cell), h2(cg + floor(uTime*12.0))*64.0);
  vec3 codeCell = phosphor(Lg) * cellGlyph * 1.6;
  graded = mix(graded, codeCell, flipped * (1.0 - A*0.6));
  // before the inversion the code prints itself dark onto the white; after it, it glows
  float ink = (r1.x*1.3 + r2.x*0.7 + r1.z) * rainAmt * 1.8;
  graded = mix(graded * (1.0 - clamp(ink, 0.0, 1.0) * vec3(0.95, 0.35, 0.8)), graded + rainCol * rainAmt, invert + A + uCode);

  // --- the tunnel of code at the end
  float tun = smoothstep(0.62, 0.95, T) + A*0.8*A;
  graded += vec3(0.25, 1.15, 0.45) * tunnel(vUv, 2.5 + 9.0*T) * tun * 1.4;

  // --- flicker frames, scanlines, vignette, flash
  float flick = step(0.93 - 0.18*T, h1(floor(uTime*20.0)*1.13)) * drive;
  graded = mix(graded, vec3(0.0, lum(graded)*1.4, lum(graded)*0.3), flick*0.85);
  float scan = 0.85 + 0.15*sin(px.y*3.14159*0.5);
  graded *= mix(1.0, scan, clamp(drive*1.5 + uCode*0.5, 0.0, 1.0));
  vec2 vc = vUv - 0.5;
  graded *= 1.0 - (0.25*drive + 0.15*uCode) * smoothstep(0.15, 0.6, dot(vc, vc)*2.2);
  graded = mix(graded, vec3(0.8, 1.6, 0.9), uFlash);

  // --- a hit taken: a ragged blood-red frame closing in from the edges, the picture drained toward red
  float ed = min(min(vUv.x, 1.0 - vUv.x) * uRes.x / uRes.y, min(vUv.y, 1.0 - vUv.y));
  vec2 nuv = vUv * vec2(uRes.x / uRes.y, 1.0);
  float rag = (vn(nuv * 7.0) - 0.5) * 0.09 + (vn(nuv * 26.0) - 0.5) * 0.035;
  float fr = smoothstep(0.03 + 0.13 * uHit + rag, -0.02, ed) * clamp(uHit * 1.5, 0.0, 1.0);
  graded = mix(graded, vec3(lum(graded)) * vec3(1.25, 0.45, 0.45), uHit * 0.3);
  vec3 blood = vec3(0.42, 0.0, 0.015) * (0.6 + 0.6 * vn(nuv * 60.0)) + vec3(0.25, 0.0, 0.0) * smoothstep(0.6, 0.9, vn(nuv * 14.0));
  graded = mix(graded, blood, fr);

  gl_FragColor = vec4(graded, 1.0);
}`;

export class Post {
  readonly composer: EffectComposer;
  readonly lens: ShaderPass;
  readonly bloom: UnrealBloomPass;
  private render: RenderPass;

  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, glyphs: THREE.Texture) {
    this.composer = new EffectComposer(renderer);
    this.render = new RenderPass(scene, camera);
    this.lens = new ShaderPass(new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null }, uGlyphs: { value: glyphs }, uRes: { value: new THREE.Vector2() },
        uTime: { value: 0 }, uTrans: { value: 0 }, uAfter: { value: 0 }, uFlash: { value: 0 }, uBeat: { value: 0 }, uCode: { value: 0 }, uHit: { value: 0 },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: frag,
    }));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.35, 0.5, 0.9);
    this.composer.addPass(this.render);
    this.composer.addPass(this.lens);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.resize();
  }

  set scene(s: THREE.Scene) { this.render.scene = s; }
  set camera(c: THREE.Camera) { this.render.camera = c; }

  /** The lens costs a full-screen pass; skip it while it would change nothing. */
  get lensIdle(): boolean {
    const u = this.lens.uniforms;
    return u.uTrans.value === 0 && u.uAfter.value === 0 && u.uFlash.value === 0 && u.uCode.value === 0 && u.uHit.value === 0;
  }

  resize(): void {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    const pr = this.renderer.getPixelRatio();
    (this.lens.uniforms.uRes.value as THREE.Vector2).set(w * pr, h * pr);
  }

  draw(time: number): void {
    this.lens.uniforms.uTime.value = time;
    this.lens.enabled = !this.lensIdle;
    this.composer.render();
  }
}
