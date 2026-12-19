import { describe, expect, it } from 'vitest';
import { newSim, pacePose, step } from '../src/sim/world';
import { ovalLength } from '../src/sim/track';
import { TRACK } from '../src/data/track';

describe('M0 sim', () => {
  it('is deterministic: two runs give identical state', () => {
    const a = newSim(), b = newSim();
    for (let i = 0; i < 6000; i++) { step(a, 1 / 60); step(b, 1 / 60); }
    expect(a).toEqual(b);
  });

  it('pace car laps at 60 km/h', () => {
    const s = newSim();
    for (let i = 0; i < 60 * 60; i++) step(s, 1 / 60); // one minute
    const travelled = 1000; // 60 km/h for 1 minute = 1 km
    expect(s.paceS).toBeCloseTo(travelled % ovalLength(TRACK), 3);
    expect(s.tick).toBe(3600);
  });

  it('interpolates across the lap line without jumping backwards', () => {
    const L = ovalLength(TRACK);
    const a = pacePose(L - 0.1, 0.2, 0.5);
    const ref = pacePose(0.05, 0.05, 0);
    expect(Math.hypot(a.x - ref.x, a.z - ref.z)).toBeLessThan(0.01);
  });
});
