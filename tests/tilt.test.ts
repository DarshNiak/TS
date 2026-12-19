import { describe, expect, it } from 'vitest';
import { tiltAngle, tiltSteer } from '../src/input/tilt';

const deg = (r: number | null) => (r === null ? null : (r * 180) / Math.PI);

describe('tilt steering', () => {
  it('reads zero for a phone held upright, any way round', () => {
    expect(deg(tiltAngle(90, 0, 0))).toBeCloseTo(0, 6); // portrait
    expect(deg(tiltAngle(0, -90, 90))).toBeCloseTo(0, 6); // landscape, top edge to the left
    expect(deg(tiltAngle(0, 90, 270))).toBeCloseTo(0, 6); // landscape, top edge to the right
  });

  it('turning the phone anticlockwise (left) reads positive', () => {
    // landscape (90): rotating the screen 20° anticlockwise tips the top edge (left side) down
    expect(deg(tiltAngle(-20, -90, 90))).toBeCloseTo(20, 4);
    expect(deg(tiltAngle(20, -90, 90))).toBeCloseTo(-20, 4);
    expect(deg(tiltAngle(20, 90, 270))).toBeCloseTo(20, 4);
    // portrait: anticlockwise = right edge up = gamma negative... seen via up leaning right
    expect(deg(tiltAngle(70, -30, 0))!).toBeGreaterThan(0);
  });

  it('does not care how far the phone is tilted back', () => {
    // landscape at 90, tipped back 50° from upright, then turned 15° left
    const back = 50, turn = 15;
    // up vector in screen coordinates: (sin t, cos t) scaled by cos(back), plus a z part
    const D = Math.PI / 180;
    const sx = Math.sin(turn * D) * Math.cos(back * D), sy = Math.cos(turn * D) * Math.cos(back * D), z = Math.sin(back * D);
    // device coords for angle 90: x = sy, y = -sx
    const ux = sy, uy = -sx;
    const beta = Math.asin(uy) / D;
    const gamma = Math.atan2(-ux, z) / D;
    expect(deg(tiltAngle(beta, gamma, 90))).toBeCloseTo(turn, 4);
  });

  it('gives up when the phone lies flat', () => {
    expect(tiltAngle(2, 3, 90)).toBeNull();
  });

  it('maps to steering with a small dead zone and full lock at 35°', () => {
    const D = Math.PI / 180;
    expect(tiltSteer(1 * D)).toBe(0);
    expect(tiltSteer(35 * D)).toBe(1);
    expect(tiltSteer(-60 * D)).toBe(-1);
    expect(tiltSteer(15 * D)).toBeGreaterThan(0.2);
    expect(tiltSteer(15 * D)).toBeLessThan(0.5);
  });
});
