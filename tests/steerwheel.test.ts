import { describe, expect, it } from 'vitest';
import { nextSteerLock, STEER_LOCKS, WheelModel } from '../src/ui/steerwheel';

describe('on-screen steering wheel', () => {
  it('turns around its centre, clockwise = right, up to half the lock either way', () => {
    const w = new WheelModel(720);
    w.grab(1, -90); // finger on top of the rim
    for (let a = -90; a <= 270; a += 10) w.move(1, a); // a full clockwise turn
    expect(w.deg).toBeCloseTo(360, 5);
    expect(w.steer).toBeCloseTo(-1, 5); // full right lock
    for (let a = 270; a <= 450; a += 10) w.move(1, ((a + 180) % 360) - 180); // half a turn more, across the ±180 seam
    expect(w.deg).toBe(360); // stops at full lock
    for (let a = 90; a >= -270; a -= 10) w.move(1, a); // a full turn back anticlockwise
    expect(w.deg).toBeCloseTo(0, 5);
  });

  it('720° needs two full turns to go lock to lock; 90° only a quarter', () => {
    const big = new WheelModel(720), small = new WheelModel(90);
    for (const w of [big, small]) { w.grab(1, 0); for (let a = 0; a >= -45; a -= 5) w.move(1, a); }
    expect(big.steer).toBeCloseTo(45 / 360, 5);
    expect(small.steer).toBeCloseTo(1, 5);
  });

  it('ignores the hub, springs back when let go, and tells a tap from a turn', () => {
    const w = new WheelModel(720);
    w.grab(7, 0);
    w.move(7, 120, true); // finger crossed the hub: no turn
    expect(w.deg).toBe(0);
    w.move(7, 60); // back on the rim, from where the finger is now
    expect(w.deg).toBeCloseTo(-60, 5);
    expect(w.travel).toBeCloseTo(60, 5);
    w.move(9, 0); // another finger does nothing
    expect(w.release(9)).toBe(false);
    expect(w.release(7)).toBe(true);
    for (let i = 0; i < 60; i++) w.step(1 / 60);
    expect(Math.abs(w.deg)).toBeLessThan(1);
    for (let i = 0; i < 60; i++) w.step(1 / 60);
    expect(w.active).toBe(false);
  });

  it('lock options cycle and a smaller lock clamps the wheel', () => {
    expect(STEER_LOCKS.map(nextSteerLock)).toEqual([180, 360, 720, 90]);
    const w = new WheelModel(720);
    w.grab(1, 0); for (let a = 0; a <= 170; a += 10) w.move(1, a);
    w.setLock(180);
    expect(w.deg).toBe(90);
    expect(w.steer).toBe(-1);
  });
});
