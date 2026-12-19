// The truck's engine voice, adapted from Rooftop Acres's engines: not a buzzing oscillator but
// baked firing cycles. Each cylinder's combustion pulse rings the exhaust (a damped low
// resonance, an overtone and a breath of noise); a few cycles are baked into loops at a low and
// a high rpm, on load and off load, and crossfaded by rpm and load like a sample-based engine,
// played faster as the revs rise. On top: a sub thump at the firing rate, turbo whistle, a
// blow-off when lifting after boost, gear-change clunks, an air-brake hiss, starter and run-down.
import { bus, ctx, noise, noiseLoop, settings, tone } from './core';

export interface EngineFeed {
  running: boolean;
  /** cranking on the starter */
  cranking: boolean;
  rpm: number;
  idle: number;
  rated: number;
  /** 0..1 share of torque in use */
  load: number;
  throttle: number;
  gearKey: string;
  speed: number;
  /** inside the cab (muffled, more body) */
  inside: boolean;
}

/** How an engine is built: cylinders, firing offsets (fractions of a cycle), exhaust resonances, grit. */
export interface Character { cyl: number; offsets: number[]; res: number; res2: number; grit: number; turbo: number }
export const SIX_TURBO: Character = { cyl: 6, offsets: [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6], res: 84, res2: 225, grit: 0.2, turbo: 0.9 };

/**
 * Bake `cycles` engine cycles at `rpm` into a seamless loop. A cycle is two crankshaft turns;
 * each cylinder fires once in it. `rand` is any 0..1 source (seeded in tests).
 */
export function bakeCycle(sr: number, ch: Character, rpm: number, onLoad: boolean, rand: () => number = Math.random, cycles = 6): Float32Array {
  const cyc = 120 / rpm, n = Math.round(cyc * cycles * sr), d = new Float32Array(n);
  const bias = ch.offsets.map(() => (rand() - 0.5) * 0.24);
  const dec = onLoad ? 30 : 46, len = Math.min(Math.round(sr * 0.16), n);
  const w1 = (2 * Math.PI * ch.res) / sr, w2 = (2 * Math.PI * ch.res2) / sr;
  for (let c = 0; c < cycles; c++) {
    ch.offsets.forEach((off, k) => {
      const jitter = ((rand() - 0.5) * 0.02) / ch.cyl;
      const t0 = Math.round((c + off + jitter) * cyc * sr);
      const a = (1 + bias[k] + (rand() - 0.5) * 0.1) * (onLoad ? 1 : 0.8);
      const ph = rand() * 0.6;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const att = 1 - Math.exp(-t * 700);
        const s = Math.sin(w1 * i + ph) * Math.exp(-t * dec)
          + (onLoad ? 0.5 : 0.3) * Math.sin(w2 * i + 1 + ph) * Math.exp(-t * dec * 2.1)
          + ch.grit * (onLoad ? 1.3 : 0.6) * (rand() * 2 - 1) * Math.exp(-t * 120);
        d[(t0 + i) % n] += a * att * s;
      }
    });
  }
  const cut = onLoad ? 2200 : 1300, k = 1 - Math.exp((-2 * Math.PI * cut) / sr);
  for (let pass = 0; pass < 2; pass++) {
    let y = 0;
    for (let r = 0; r < 2; r++) for (let i = 0; i < n; i++) { y += (d[i] - y) * k; if (r) d[i] = y; }
  }
  let mean = 0; for (let i = 0; i < n; i++) mean += d[i]; mean /= n;
  let peak = 1e-6; for (let i = 0; i < n; i++) { d[i] -= mean; peak = Math.max(peak, Math.abs(d[i])); }
  for (let i = 0; i < n; i++) d[i] *= 0.9 / peak;
  return d;
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const warm = (() => {
  const n = 1024, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * 1.3) / Math.tanh(1.3); }
  return c;
})();

export class EngineVoice {
  private src: AudioBufferSourceNode[] = [];
  private mix: GainNode[] = [];
  private lowRpm: number;
  private highRpm: number;
  private lp: BiquadFilterNode;
  private body: BiquadFilterNode;
  private vol: GainNode;
  private sub: OscillatorNode;
  private subG: GainNode;
  private whistle: OscillatorNode;
  private whistleF: BiquadFilterNode;
  private whistleG: GainNode;
  private roadG: GainNode;
  private roadF: BiquadFilterNode;
  private boost = 0;
  private load = 0;
  private lastKey = '';
  private lastThrottle = 0;
  private lastBlow = 0;
  private peakSpeed = 0;
  private wasRunning = false;

  constructor(idle: number, rated: number, private ch: Character = SIX_TURBO) {
    const c = ctx!, t = c.currentTime, sr = c.sampleRate;
    this.lowRpm = idle * 1.05;
    this.highRpm = idle + (rated - idle) * 0.75;
    this.vol = c.createGain(); this.vol.gain.value = 0.0001;
    this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 900; this.lp.Q.value = 0.5;
    this.body = c.createBiquadFilter(); this.body.type = 'lowshelf'; this.body.frequency.value = 140;
    const ws = c.createWaveShaper(); ws.curve = warm;
    const sum = c.createGain(); sum.gain.value = 0.8;
    const bake = (rpm: number, on: boolean) => { const d = bakeCycle(sr, ch, rpm, on); const b = c.createBuffer(1, d.length, sr); b.getChannelData(0).set(d); return b; };
    for (const b of [bake(this.lowRpm, true), bake(this.lowRpm, false), bake(this.highRpm, true), bake(this.highRpm, false)]) {
      const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = 0.2;
      const g = c.createGain(); g.gain.value = 0;
      s.connect(g); g.connect(sum); s.start(t, Math.random() * b.duration);
      this.src.push(s); this.mix.push(g);
    }
    this.sub = c.createOscillator(); this.sub.type = 'sine'; this.sub.frequency.value = 30;
    this.subG = c.createGain(); this.subG.gain.value = 0;
    this.sub.connect(this.subG); this.subG.connect(sum); this.sub.start(t);
    sum.connect(this.body); this.body.connect(this.lp); this.lp.connect(ws); ws.connect(this.vol); this.vol.connect(bus.engines);
    // turbo
    this.whistle = c.createOscillator(); this.whistle.type = 'sine'; this.whistle.frequency.value = 2200;
    const air = noiseLoop()!; this.whistleF = c.createBiquadFilter(); this.whistleF.type = 'bandpass'; this.whistleF.Q.value = 9;
    this.whistleG = c.createGain(); this.whistleG.gain.value = 0;
    const wg = c.createGain(); wg.gain.value = 0.25;
    this.whistle.connect(wg); wg.connect(this.whistleG); air.connect(this.whistleF); this.whistleF.connect(this.whistleG);
    this.whistleG.connect(bus.engines); this.whistle.start(t); air.start(t);
    // tyre and wind roar, rising with road speed
    const road = noiseLoop()!; this.roadF = c.createBiquadFilter(); this.roadF.type = 'lowpass'; this.roadF.frequency.value = 400;
    this.roadG = c.createGain(); this.roadG.gain.value = 0;
    road.connect(this.roadF); this.roadF.connect(this.roadG); this.roadG.connect(bus.sfx); road.start(t);
  }

  update(e: EngineFeed, dt: number): void {
    const c = ctx!, t = c.currentTime;
    if (settings.muted) return;
    if (e.cranking && !this.wasRunning) {
      if (Math.random() < dt * 9) noise(bus.engines, 0.09, 0.06, 340, 1.2, 0, 'bandpass'); // starter turning
    }
    const rpm = e.running || e.cranking ? Math.max(60, e.rpm) : 0;
    this.load += (clamp(e.load, 0.04, 1) - this.load) * (1 - Math.exp(-dt * 7));
    // gear changes clunk
    if (this.lastKey && e.gearKey !== this.lastKey && e.running) this.clunk(e.gearKey === 'N');
    this.lastKey = e.gearKey;
    // turbo spools slowly up, dumps on lift-off
    const bT = e.running ? clamp(this.load * (0.25 + (rpm - e.idle) / (e.rated - e.idle)), 0, 1) : 0;
    this.boost += (bT - this.boost) * (1 - Math.exp(-dt * (bT > this.boost ? 1.1 : 3.5)));
    if (this.lastThrottle - e.throttle > 0.35 && this.boost > 0.35 && t - this.lastBlow > 1.5) { this.blowOff(); this.lastBlow = t; }
    this.lastThrottle = e.throttle;
    // air brakes hiss when the truck comes to rest
    this.peakSpeed = Math.max(this.peakSpeed, Math.abs(e.speed));
    if (Math.abs(e.speed) < 0.15 && this.peakSpeed > 2) { this.airHiss(); this.peakSpeed = 0; }
    // run-down when switched off
    if (this.wasRunning && !e.running) tone(bus.engines, 40, 0.6, 'sine', 0.15, 0, 22);
    this.wasRunning = e.running;

    const xHigh = clamp((rpm - this.lowRpm) / (this.highRpm - this.lowRpm), 0, 1);
    const eqHi = Math.sin((xHigh * Math.PI) / 2), eqLo = Math.cos((xHigh * Math.PI) / 2);
    const on = Math.sin((this.load * Math.PI) / 2), off = Math.cos((this.load * Math.PI) / 2);
    const rates = [rpm / this.lowRpm, rpm / this.lowRpm, rpm / this.highRpm, rpm / this.highRpm];
    const gains = [eqLo * on, eqLo * off, eqHi * on, eqHi * off];
    for (let i = 0; i < 4; i++) {
      this.src[i].playbackRate.setTargetAtTime(clamp(rates[i], 0.05, 3), t, 0.04);
      this.mix[i].gain.setTargetAtTime(gains[i], t, 0.06);
    }
    const rn = clamp((rpm - e.idle) / (e.rated - e.idle), 0, 1.2);
    this.sub.frequency.setTargetAtTime(Math.max(4, ((rpm / 60) * this.ch.cyl) / 2), t, 0.05);
    this.subG.gain.setTargetAtTime((e.inside ? 0.3 : 0.18) * (0.6 + 0.4 * this.load), t, 0.1);
    const muffle = e.inside ? 0.55 : 1;
    this.lp.frequency.setTargetAtTime((650 + 1500 * this.load + 900 * rn) * muffle, t, 0.08);
    this.body.gain.setTargetAtTime((e.inside ? 7 : 4) + 4 * this.load * clamp(1 - rn, 0.3, 1), t, 0.2);
    const level = rpm > 0 ? 0.5 + 0.28 * rn + 0.32 * this.load : 0;
    this.vol.gain.setTargetAtTime(Math.max(0.0001, 0.42 * level), t, 0.08);
    this.whistle.frequency.setTargetAtTime(1900 + 2600 * this.boost, t, 0.15);
    this.whistleF.frequency.setTargetAtTime(2100 + 2800 * this.boost, t, 0.15);
    this.whistleG.gain.setTargetAtTime(this.ch.turbo * 0.05 * this.boost * this.boost * (e.inside ? 0.6 : 1), t, 0.12);
    const v = Math.abs(e.speed);
    this.roadG.gain.setTargetAtTime(clamp(v / 22, 0, 1) * (e.inside ? 0.05 : 0.09), t, 0.2);
    this.roadF.frequency.setTargetAtTime(300 + v * 25, t, 0.2);
  }

  private clunk(neutral: boolean): void {
    tone(bus.engines, 72, 0.07, 'sine', 0.08, 0, 46);
    noise(bus.engines, 0.04, 0.035, 520, 1, 0, 'lowpass');
    if (!neutral) noise(bus.engines, 0.15, 0.014, 3800, 0.8, 0.02, 'highpass'); // air shift valve
  }

  private blowOff(): void {
    noise(bus.engines, 0.42, 0.1 * this.boost, 2600, 0.8, 0, 'bandpass', 1100);
    noise(bus.engines, 0.25, 0.05 * this.boost, 5200, 0.7, 0.02, 'highpass');
  }

  /** Air brakes letting go: a sharp "pssht" that tails off. */
  airHiss(gain = 1): void {
    noise(bus.sfx, 0.7, 0.14 * gain, 4200, 0.6, 0.05, 'highpass');
    noise(bus.sfx, 0.5, 0.08 * gain, 2200, 1.2, 0.05, 'bandpass', 900);
  }

  grind(): void {
    noise(bus.engines, 0.35, 0.09, 2400, 6, 0, 'bandpass', 1500);
    tone(bus.engines, 160, 0.3, 'sawtooth', 0.03, 0, 120);
  }
}
