import { describe, expect, it } from 'vitest';
import { bakeCycle, SIX_TURBO } from '../src/audio/engine';
import { Rng } from '../src/sim/rng';

describe('baked engine cycle', () => {
  it('is a whole number of engine cycles long, normalised and centred', () => {
    const r = new Rng(7);
    const d = bakeCycle(48000, SIX_TURBO, 700, true, () => r.next(), 6);
    expect(d.length).toBe(Math.round((120 / 700) * 6 * 48000));
    let peak = 0, mean = 0;
    for (const x of d) { peak = Math.max(peak, Math.abs(x)); mean += x; }
    expect(peak).toBeCloseTo(0.9, 5);
    expect(Math.abs(mean / d.length)).toBeLessThan(1e-3);
  });

  it('is repeatable from a seed', () => {
    const a = new Rng(3), b = new Rng(3);
    expect(bakeCycle(22050, SIX_TURBO, 1600, false, () => a.next())).toEqual(bakeCycle(22050, SIX_TURBO, 1600, false, () => b.next()));
  });
});
