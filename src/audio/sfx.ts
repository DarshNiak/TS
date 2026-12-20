// One-shot sounds for the yard: fifth-wheel jaws closing, the air lines, impacts, the
// trailer slamming into the cab on a jack-knife, and the delivery chime.
import { bus, ctx, noise, tone } from './core';

export function coupleClunk(): void {
  if (!ctx) return;
  tone(bus.sfx, 90, 0.18, 'sine', 0.35, 0, 50); // jaws slam shut
  noise(bus.sfx, 0.12, 0.25, 900, 1.5, 0, 'bandpass');
  tone(bus.sfx, 1400, 0.05, 'square', 0.04, 0.18); // locking pin
  noise(bus.sfx, 0.6, 0.1, 3800, 0.7, 0.35, 'highpass'); // air lines charge
}

export function uncoupleClunk(): void {
  if (!ctx) return;
  noise(bus.sfx, 0.4, 0.12, 2600, 0.9, 0, 'highpass'); // air lines vent
  tone(bus.sfx, 120, 0.15, 'sine', 0.25, 0.25, 70);
}

export function impactThud(strength = 1): void {
  if (!ctx) return;
  const v = Math.min(1, strength);
  tone(bus.sfx, 70, 0.35, 'sine', 0.5 * v, 0, 38);
  noise(bus.sfx, 0.3, 0.35 * v, 500, 0.8, 0, 'lowpass');
  noise(bus.sfx, 0.2, 0.15 * v, 2500, 1, 0.02, 'bandpass'); // sheet metal
}

export function jackknifeBang(): void {
  impactThud(0.9);
  if (!ctx) return;
  noise(bus.sfx, 0.5, 0.12, 1800, 4, 0.04, 'bandpass', 900);
}

export function deliveredChime(): void {
  if (!ctx) return;
  [660, 880, 1320].forEach((f, i) => tone(bus.sfx, f, 0.5, 'triangle', 0.12, i * 0.12));
}

export function refuse(): void {
  if (!ctx) return;
  tone(bus.sfx, 220, 0.12, 'square', 0.05, 0);
  tone(bus.sfx, 180, 0.16, 'square', 0.05, 0.13);
}
