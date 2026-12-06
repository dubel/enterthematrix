// All sound: footsteps (hard floor + echo tails), TV channel static (synthesised),
// the transition swell and the void music with an analyser that drives the visuals.

import { decrypt } from './vault';

const A = `${import.meta.env.BASE_URL}assets/audio/`;
/** Recordings that are not ours to publish: shipped encrypted (tools/encrypt.mjs). */
const SEALED = ['transition', 'clubbed', 'knock'];

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.arrayBuffer();
}

export class Audio {
  readonly ctx = new AudioContext();
  private master = this.ctx.createGain();
  private sfx = this.ctx.createGain();
  private bufs = new Map<string, AudioBuffer>();
  private noise: AudioBuffer;
  private music?: AudioBufferSourceNode;
  private musicGain = this.ctx.createGain();
  private analyser = this.ctx.createAnalyser();
  private freq = new Uint8Array(this.analyser.frequencyBinCount);
  private lastStep = -1;

  constructor() {
    this.master.connect(this.ctx.destination);
    this.sfx.connect(this.master);
    this.musicGain.connect(this.analyser);
    this.analyser.connect(this.master);
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.6;
    const n = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, n, n);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  }

  /** Our own sounds: plain files. */
  async load(): Promise<void> {
    const names: string[] = [];
    for (let i = 0; i < 6; i++) names.push(`step-hard-${i}`, `step-hard-${i}-echo`, `step-hard-run-${i}`);
    await Promise.all(names.map(async (n) => this.bufs.set(n, await this.ctx.decodeAudioData(await fetchBytes(`${A}${n}.mp3`)))));
  }

  // the borrowed recordings arrive as ciphertext; fetched early, opened by the password
  private sealed = Promise.all(SEALED.map((n) => fetchBytes(`${A}${n}.enc`)));

  /** Opens the sealed recordings. False if the password is wrong (nothing is kept then). */
  async unlock(password: string): Promise<boolean> {
    const enc = await this.sealed;
    let plain: ArrayBuffer[];
    try { plain = await Promise.all(enc.map((b) => decrypt(b, password))); } catch { return false; }
    const bufs = await Promise.all(plain.map((b) => this.ctx.decodeAudioData(b)));
    SEALED.forEach((n, i) => this.bufs.set(n, bufs[i]));
    return true;
  }

  resume(): void { if (this.ctx.state !== 'running') void this.ctx.resume(); }

  private play(name: string, gain: number, rate = 1, dest: AudioNode = this.sfx, when = 0): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.bufs.get(name)!;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(dest);
    src.start(when || this.ctx.currentTime);
    return src;
  }

  /** One footfall on concrete; the empty white space gives back a long echo. */
  step(running: boolean, echo: boolean): void {
    let i = Math.floor(Math.random() * 6);
    if (i === this.lastStep) i = (i + 1) % 6;
    this.lastStep = i;
    const rate = 0.94 + Math.random() * 0.12;
    if (running) this.play(`step-hard-run-${i}`, 0.75, rate);
    else this.play(`step-hard-${i}`, 0.6, rate);
    if (echo) this.play(`step-hard-${i}-echo`, running ? 0.32 : 0.26, rate * 0.98, this.sfx, this.ctx.currentTime + 0.02);
  }

  /** Old-CRT channel flip: a burst of band-passed static with a click. */
  tvStatic(dur = 0.22, gain = 0.16): void {
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.setValueAtTime(gain * 0.8, t + dur * 0.7);
    g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(bp).connect(g).connect(this.sfx);
    src.start(t, Math.random() * 0.5, dur + 0.05);
  }

  /** One key of an old mechanical keyboard: a bright clack and a low thump of the case. */
  key(strong = false): void {
    const t = this.ctx.currentTime, g0 = (strong ? 0.5 : 0.3) * (0.7 + Math.random() * 0.4);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.5;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass'; hp.frequency.value = 2400 + Math.random() * 1800; hp.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(g0, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
    src.connect(hp).connect(g).connect(this.sfx);
    src.start(t, Math.random() * 0.5, 0.05);
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(170 + Math.random() * 40, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.05);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(g0 * 0.6, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(og).connect(this.sfx);
    o.start(t); o.stop(t + 0.07);
  }

  /** Two knocks on a wooden door. */
  knock(): void { this.play('knock', 1.0); }

  /** The swell that carries the jump between worlds. Returns its length (s). */
  transition(): number {
    this.play('transition', 1.0);
    return this.bufs.get('transition')!.duration;
  }

  startMusic(fadeIn = 3): void {
    if (this.music) return;
    const t = this.ctx.currentTime;
    this.musicGain.gain.setValueAtTime(0, t);
    this.musicGain.gain.linearRampToValueAtTime(0.85, t + fadeIn);
    const src = this.ctx.createBufferSource();
    src.buffer = this.bufs.get('clubbed')!;
    src.loop = true;
    src.connect(this.musicGain);
    src.start(t);
    this.music = src;
  }

  /** Low / mid / high energy of the music, each 0..1. */
  bands(): [number, number, number] {
    if (!this.music) return [0, 0, 0];
    this.analyser.getByteFrequencyData(this.freq);
    const f = this.freq, avg = (a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += f[i]; return s / ((b - a) * 255); };
    return [avg(1, 6), avg(6, 40), avg(40, 160)];
  }
}
