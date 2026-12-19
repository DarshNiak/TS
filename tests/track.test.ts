import { describe, expect, it } from 'vitest';
import { TRACK } from '../src/data/track';
import { ovalLength, ovalPoint } from '../src/sim/track';
import { dashedLine, ribbon } from '../src/render/trackmesh';

const L = ovalLength(TRACK);

describe('oval track', () => {
  it('has the expected lap length', () => {
    expect(L).toBeCloseTo(2 * 400 + 2 * Math.PI * 80, 6);
  });

  it('is continuous: neighbouring samples are about one step apart', () => {
    const step = 0.5;
    let prev = ovalPoint(TRACK, 0);
    for (let s = step; s <= L; s += step) {
      const p = ovalPoint(TRACK, s);
      const d = Math.hypot(p.x - prev.x, p.z - prev.z);
      expect(d).toBeGreaterThan(step * 0.99);
      expect(d).toBeLessThan(step * 1.01);
      prev = p;
    }
  });

  it('closes the loop and wraps distances', () => {
    const a = ovalPoint(TRACK, 0), b = ovalPoint(TRACK, L), c = ovalPoint(TRACK, -L / 2), d = ovalPoint(TRACK, L / 2);
    expect(b.x).toBeCloseTo(a.x, 6);
    expect(b.z).toBeCloseTo(a.z, 6);
    expect(c.x).toBeCloseTo(d.x, 6);
  });

  it('heading matches the direction of travel', () => {
    for (const s of [0, 250, 400, 700, 1000, 1200]) {
      const p = ovalPoint(TRACK, s), q = ovalPoint(TRACK, s + 0.01);
      const dir = Math.atan2(-(q.z - p.z), q.x - p.x);
      const diff = Math.atan2(Math.sin(dir - p.heading), Math.cos(dir - p.heading));
      expect(Math.abs(diff)).toBeLessThan(1e-3);
    }
  });

  it('positive offset is left of travel, towards the inside of the oval', () => {
    for (const s of [0, 300, 700, 1100]) {
      const c = ovalPoint(TRACK, s), l = ovalPoint(TRACK, s, 5);
      expect(Math.hypot(l.x, l.z)).toBeLessThan(Math.hypot(c.x, c.z));
      expect(Math.hypot(l.x - c.x, l.z - c.z)).toBeCloseTo(5, 6);
    }
  });
});

describe('track mesh', () => {
  it('builds an upward-facing ribbon', () => {
    const r = ribbon(TRACK, 8, -8, 0, 2);
    expect(r.indices.length % 3).toBe(0);
    const p = r.positions;
    const [i0, i1, i2] = [r.indices[0], r.indices[1], r.indices[2]];
    const ax = p[i1 * 3] - p[i0 * 3], az = p[i1 * 3 + 2] - p[i0 * 3 + 2];
    const bx = p[i2 * 3] - p[i0 * 3], bz = p[i2 * 3 + 2] - p[i0 * 3 + 2];
    expect(az * bx - ax * bz).toBeGreaterThan(0); // y of (a × b)
  });

  it('dashes the lane line by the dash/gap pattern', () => {
    const d = dashedLine(TRACK, 3.5, 0.15, TRACK.dash, TRACK.gap, 0);
    const dashes = Math.floor(L / (TRACK.dash + TRACK.gap));
    expect(d.indices.length).toBe(dashes * 3 * 6); // 3 samples (1 m) per 3 m dash, 6 indices each
  });
});
