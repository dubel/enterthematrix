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

  /** A pay phone's bell: two strikes of a double gong, every 3 s, until the returned function stops it. */
  bell(): () => void {
    const g = this.ctx.createGain(); g.gain.value = 0; g.connect(this.sfx);
    const trem = this.ctx.createGain(); trem.gain.value = 0; trem.connect(g);
    const os = [1046, 1568, 2093, 2637].map((f, i) => {
      const o = this.ctx.createOscillator(); o.frequency.value = f;
      const k = this.ctx.createGain(); k.gain.value = [0.5, 0.3, 0.2, 0.08][i];
      o.connect(k).connect(trem); o.start(); return o;
    });
    // the striker: a fast flutter on the gongs
    const lfo = this.ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 22;
    const depth = this.ctx.createGain(); depth.gain.value = 0.5; lfo.connect(depth).connect(trem.gain); lfo.start();
    trem.gain.value = 0.5;
    let t = this.ctx.currentTime + 0.05, alive = true;
    const plan = () => {
      if (!alive) return;
      for (const at of [t, t + 0.55]) {
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.07, at + 0.01);
        g.gain.setValueAtTime(0.07, at + 0.38); g.gain.exponentialRampToValueAtTime(0.0005, at + 0.5);
      }
      t += 3.0;
      window.setTimeout(plan, 2500);
    };
    plan();
    return () => {
      alive = false;
      const now = this.ctx.currentTime;
      g.gain.cancelScheduledValues(now); g.gain.setValueAtTime(0, now);
      for (const o of [...os, lfo]) o.stop(now + 0.05);
    };
  }

  /** A train in the tunnel: rumble, the clack of the rail joints and the squeal of the wheels, all of it set each
   * frame by `level` (0 far, 1 passing) and `speed` (m/s); a horn on demand. */
  train(): { level: (k: number, speed: number) => void; horn: () => void; stop: () => void } {
    const t0 = this.ctx.currentTime;
    const out = this.ctx.createGain(); out.gain.value = 0; out.connect(this.sfx);
    const noise = (): AudioBufferSourceNode => { const s = this.ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; s.start(t0, Math.random()); return s; };
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180;
    const rumble = this.ctx.createGain(); rumble.gain.value = 1.4;
    noise().connect(lp).connect(rumble).connect(out);
    const sq = this.ctx.createBiquadFilter(); sq.type = 'bandpass'; sq.frequency.value = 3100; sq.Q.value = 14;
    const squeal = this.ctx.createGain(); squeal.gain.value = 0;
    noise().connect(sq).connect(squeal).connect(out);
    const clackBus = this.ctx.createGain(); clackBus.gain.value = 0.9; clackBus.connect(out);
    let speed = 20, alive = true, next = t0;
    const clacks = () => { // a pair of wheel sets over a joint, at the train's pace
      if (!alive) return;
      const now = this.ctx.currentTime;
      while (next < now + 0.3) {
        for (const d of [0, 0.09]) {
          const at = next + d, src = this.ctx.createBufferSource(); src.buffer = this.noise;
          const bp = this.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 2;
          const k = this.ctx.createGain(); k.gain.setValueAtTime(0.5, at); k.gain.exponentialRampToValueAtTime(0.001, at + 0.06);
          src.connect(bp).connect(k).connect(clackBus); src.start(at, Math.random() * 0.5, 0.08);
        }
        next += Math.max(0.12, 12 / Math.max(speed, 1));
      }
      window.setTimeout(clacks, 120);
    };
    clacks();
    return {
      level: (k, v) => {
        speed = v;
        const now = this.ctx.currentTime;
        out.gain.setTargetAtTime(0.5 * k * k, now, 0.08);
        lp.frequency.setTargetAtTime(140 + 500 * k, now, 0.1);
        squeal.gain.setTargetAtTime(0.25 * k * k * Math.min(1, v / 25), now, 0.1);
      },
      horn: () => {
        const t = this.ctx.currentTime;
        for (const f of [311, 370, 466]) {
          const o = this.ctx.createOscillator(), k = this.ctx.createGain(), f2 = this.ctx.createBiquadFilter();
          o.type = 'sawtooth'; o.frequency.value = f; f2.type = 'lowpass'; f2.frequency.value = 1600;
          k.gain.setValueAtTime(0, t); k.gain.linearRampToValueAtTime(0.06, t + 0.05);
          k.gain.setValueAtTime(0.06, t + 1.1); k.gain.linearRampToValueAtTime(0, t + 1.3);
          o.connect(f2).connect(k).connect(this.sfx); o.start(t); o.stop(t + 1.35);
        }
      },
      stop: () => { alive = false; out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3); window.setTimeout(() => out.disconnect(), 2000); },
    };
  }

  /** A body taken over: a fall through the registers under a hail of digital crackle, `dur` seconds. */
  takeover(dur = 3): void {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(1400, t); o.frequency.exponentialRampToValueAtTime(48, t + dur);
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.07, t + 0.2); g.gain.setValueAtTime(0.07, t + dur * 0.8); g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(lp).connect(g).connect(this.sfx); o.start(t); o.stop(t + dur + 0.05);
    // the crackle: short square blips and noise grains at random, densest in the middle
    for (let i = 0; i < dur * 40; i++) {
      const at = t + Math.random() * dur, k = Math.sin(Math.PI * (at - t) / dur);
      if (Math.random() > 0.3 + 0.7 * k) continue;
      if (Math.random() < 0.5) {
        const b = this.ctx.createOscillator(), bg = this.ctx.createGain();
        b.type = 'square'; b.frequency.value = 200 + Math.random() * 3000;
        bg.gain.setValueAtTime(0.025 * k + 0.01, at); bg.gain.setValueAtTime(0, at + 0.02 + Math.random() * 0.03);
        b.connect(bg).connect(this.sfx); b.start(at); b.stop(at + 0.06);
      } else this.tvStaticAt(at, 0.03 + Math.random() * 0.05, 0.08 * k + 0.02);
    }
    this.thump(40, 0.6, 0.6);
  }

  private tvStaticAt(at: number, dur: number, gain: number): void {
    const src = this.ctx.createBufferSource(); src.buffer = this.noise;
    const hp = this.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(gain, at); g.gain.setValueAtTime(0, at + dur);
    src.connect(hp).connect(g).connect(this.sfx); src.start(at, Math.random() * 0.5, dur + 0.02);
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
