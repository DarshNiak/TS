// Audio core, adapted from Rooftop Acres: one AudioContext unlocked on the first real
// gesture, master → compressor → out, with an engines and an effects bus. All sound is
// synthesised: no audio files to download.

export interface AudioSettings { master: number; engines: number; sfx: number; muted: boolean }
const KEY = 'rte.audio';
export const settings: AudioSettings = (() => {
  const base = { master: 0.8, engines: 0.7, sfx: 0.8, muted: false };
  try { return { ...base, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return base; }
})();

export let ctx: AudioContext | null = null;
export const bus = {} as { master: GainNode; engines: GainNode; sfx: GainNode };
let noiseBuf: AudioBuffer;

export function initAudio(): void {
  if (ctx) { if (ctx.state !== 'running') ctx.resume().catch(() => {}); return; }
  try { const as = (navigator as unknown as { audioSession?: { type: string } }).audioSession; if (as) as.type = 'playback'; } catch { /* not supported */ }
  try { ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)(); } catch { return; }
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 3;
  comp.connect(ctx.destination);
  bus.master = ctx.createGain(); bus.master.connect(comp);
  bus.engines = ctx.createGain(); bus.engines.connect(bus.master);
  bus.sfx = ctx.createGain(); bus.sfx.connect(bus.master);
  applySettings();
  const n = ctx.sampleRate * 2;
  noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
  const w = noiseBuf.getChannelData(0);
  for (let i = 0; i < n; i++) w[i] = Math.random() * 2 - 1;
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
}

if (typeof document !== 'undefined') {
  for (const ev of ['click', 'keydown', 'mousedown', 'touchend'] as const) document.addEventListener(ev, () => initAudio(), { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {}); else ctx.resume().catch(() => {});
  });
}

export function applySettings(): void {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  if (!ctx) return;
  const t = ctx.currentTime;
  bus.master.gain.setTargetAtTime(settings.muted ? 0 : settings.master, t, 0.05);
  bus.engines.gain.setTargetAtTime(settings.engines, t, 0.05);
  bus.sfx.gain.setTargetAtTime(settings.sfx, t, 0.05);
}

export function toggleMute(): boolean {
  settings.muted = !settings.muted;
  applySettings();
  return settings.muted;
}

/** Enveloped oscillator. */
export function tone(dest: AudioNode, freq: number, dur: number, type: OscillatorType, vol: number, when = 0, slideTo = 0, attack = 0.006): void {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
}

/** Filtered noise burst; freqTo sweeps the filter. */
export function noise(dest: AudioNode, dur: number, vol: number, freq: number, q = 1, when = 0, type: BiquadFilterType = 'bandpass', freqTo = 0): void {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const s = ctx.createBufferSource(); s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + Math.min(0.02, dur / 3)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(dest); s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
}

export function noiseLoop(): AudioBufferSourceNode | null {
  if (!ctx) return null;
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  return s;
}
