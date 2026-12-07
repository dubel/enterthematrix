// All sound: footsteps (hard floor + echo tails), TV channel static (synthesised),
// the transition swell and the void music with an analyser that drives the visuals, the fight in the dojo.

import { decrypt } from './vault';

const A = `${import.meta.env.BASE_URL}assets/audio/`;
/** Recordings that are not ours to publish: shipped encrypted (tools/encrypt.mjs). */
const SEALED = ['transition', 'clubbed', 'knock', 'air', 'again'];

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
    names.push('hit-1', 'hit-2', 'hit-3', 'hit-4', 'punch1', 'punch2', 'punch3');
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

  /** Fade the void music to `level` (0..0.85) over `sec`. */
  musicTo(level: number, sec: number): void {
    const t = this.ctx.currentTime, g = this.musicGain.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(level, t + sec);
  }

  /** A line of Morpheus ('air', 'again'). Returns its length (s). */
  say(line: 'air' | 'again'): number { this.play(line, 1.1); return this.bufs.get(line)!.duration; }

  /** A tentacle lands: a wet impact over a low body thump. */
  hit(): void {
    this.play(`hit-${1 + Math.floor(Math.random() * 4)}`, 0.9, 0.9 + Math.random() * 0.2);
    this.thump(55, 0.7, 0.25);
  }

  /** A fist on flesh (`strong`: the hook, or Morpheus landing one). */
  punch(strong = false): void {
    this.play(`punch${1 + Math.floor(Math.random() * 3)}`, strong ? 1 : 0.75, 0.92 + Math.random() * 0.16);
    if (strong) this.thump(70, 0.5, 0.15);
  }

  /** Air cut by a fist or a limb: band-passed noise swept down. */
  whoosh(gain = 0.25, dur = 0.22): void {
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(2400, t); bp.frequency.exponentialRampToValueAtTime(500, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + dur * 0.3); g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(bp).connect(g).connect(this.sfx);
    src.start(t, Math.random() * 0.5, dur + 0.05);
  }

  /** A sentinel winding up: a metallic shriek rising, with a ragged tremolo. */
  screech(dur = 0.8): void {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(), o2 = this.ctx.createOscillator();
    o.type = 'sawtooth'; o2.type = 'square';
    o.frequency.setValueAtTime(320, t); o.frequency.exponentialRampToValueAtTime(1500, t + dur);
    o2.frequency.setValueAtTime(331, t); o2.frequency.exponentialRampToValueAtTime(1580, t + dur);
    const trem = this.ctx.createOscillator(), tg = this.ctx.createGain();
    trem.frequency.value = 23; tg.gain.value = 0.5;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 2.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.09, t + dur * 0.8); g.gain.linearRampToValueAtTime(0, t + dur + 0.15);
    trem.connect(tg).connect(g.gain);
    o.connect(bp); o2.connect(bp); bp.connect(g).connect(this.sfx);
    for (const x of [o, o2, trem]) { x.start(t); x.stop(t + dur + 0.2); }
    this.whoosh(0.18, dur + 0.2);
  }

  /** A plain electronic ring (two alternating tones in bursts) until the returned stop() is called. */
  ring(): () => void {
    const g = this.ctx.createGain(); g.gain.value = 0; g.connect(this.sfx);
    const o = this.ctx.createOscillator(); o.type = 'square'; o.connect(g); o.start();
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
    o.disconnect(); o.connect(lp).connect(g);
    let t = this.ctx.currentTime + 0.05, alive = true;
    const plan = () => { // schedule a burst ahead every 2 s
      if (!alive) return;
      for (let i = 0; i < 8; i++) {
        const at = t + i * 0.11;
        o.frequency.setValueAtTime(i % 2 ? 1320 : 1760, at);
        g.gain.setValueAtTime(0.06, at); g.gain.setValueAtTime(0, at + 0.09);
      }
      t += 2.0;
      window.setTimeout(plan, 1500);
    };
    plan();
    return () => { alive = false; g.gain.cancelScheduledValues(this.ctx.currentTime); g.gain.setValueAtTime(0, this.ctx.currentTime); o.stop(this.ctx.currentTime + 0.05); };
  }

  /** The phone's screen printing a character. */
  chirp(): void {
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = 'square'; o.frequency.value = 2400 + Math.random() * 300;
    g.gain.setValueAtTime(0.012, t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.03);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + 0.04);
  }

  /** Seen: a low swell with a bright edge. */
  alarm(): void {
    const t = this.ctx.currentTime;
    for (const [f, k] of [[110, 0.16], [221, 0.06], [1760, 0.012]] as const) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = f > 1000 ? 'sine' : 'sawtooth'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(k, t + 0.08); g.gain.exponentialRampToValueAtTime(0.0005, t + 1.4);
      o.connect(g).connect(this.sfx); o.start(t); o.stop(t + 1.5);
    }
    this.whoosh(0.2, 0.5);
  }

  private thump(freq: number, gain: number, dur: number): void {
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.setValueAtTime(freq * 2, t); o.frequency.exponentialRampToValueAtTime(freq, t + dur * 0.5);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + dur + 0.02);
  }

  /** Low / mid / high energy of the music, each 0..1. */
  bands(): [number, number, number] {
    if (!this.music) return [0, 0, 0];
    this.analyser.getByteFrequencyData(this.freq);
    const f = this.freq, avg = (a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += f[i]; return s / ((b - a) * 255); };
    return [avg(1, 6), avg(6, 40), avg(40, 160)];
  }
}
