import { describe, expect, it } from 'vitest';
import { FixedStep } from '../src/sim/fixed';

describe('FixedStep', () => {
  it('takes one step per 1/60 s regardless of how frames are sliced', () => {
    const a = new FixedStep(60);
    const b = new FixedStep(60);
    let na = 0, nb = 0;
    for (let i = 0; i < 60; i++) a.advance(1 / 60, () => na++);
    for (let i = 0; i < 144; i++) b.advance(1 / 144, () => nb++);
    expect(na).toBe(60);
    expect(nb).toBeGreaterThanOrEqual(59);
    expect(nb).toBeLessThanOrEqual(60);
  });

  it('reports alpha as the leftover fraction of a step', () => {
    const c = new FixedStep(10);
    const r = c.advance(0.25, () => {});
    expect(r.steps).toBe(2);
    expect(r.alpha).toBeCloseTo(0.5, 6);
  });

  it('drops time after a long stall instead of spiralling', () => {
    const c = new FixedStep(60, 0.25);
    let n = 0;
    const r = c.advance(10, () => n++);
    expect(r.dropped).toBe(true);
    expect(n).toBe(15);
  });

  it('ignores negative frame times', () => {
    const c = new FixedStep(60);
    expect(c.advance(-1, () => {}).steps).toBe(0);
  });
});
