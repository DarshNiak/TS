import { describe, expect, it } from 'vitest';
import { SARATHI as S } from '../src/data/trucks';
import { drivenRpm, gearLabel, ignition, newDrivetrain, requestGear, shiftBy, stepDrivetrain, torqueAt, type DrivetrainEvent, type DrivetrainState } from '../src/sim/drivetrain';

const DT = 1 / 60;

/** Point-mass truck on a flat road: just enough to drive the drivetrain in tests. */
function run(s: DrivetrainState, seconds: number, throttle: number, opts: { clutch?: number; v?: number; brake?: number } = {}) {
  let v = opts.v ?? 0;
  const events: DrivetrainEvent[] = [];
  for (let i = 0; i < seconds * 60; i++) {
    stepDrivetrain(s, S, { throttle, clutch: opts.clutch ?? 0, wheelSpeed: v }, DT, events);
    const resist = S.rolling * S.mass * 9.81 * Math.sign(v) + 0.5 * 1.2 * S.dragArea * v * Math.abs(v);
    const brake = (opts.brake ?? 0) * S.brakeDecel * S.mass * Math.sign(v);
    v += ((s.driveForce - resist - brake) / S.mass) * DT;
  }
  return { v, events };
}

describe('engine', () => {
  it('interpolates the torque curve', () => {
    expect(torqueAt(S, 1200)).toBe(1250);
    expect(torqueAt(S, 1100)).toBeCloseTo(1175, 6);
    expect(torqueAt(S, 9999)).toBe(700);
  });

  it('idles at idle speed in neutral', () => {
    const s = newDrivetrain(S);
    run(s, 3, 0);
    expect(s.rpm).toBeGreaterThan(S.engine.idle - 40);
    expect(s.rpm).toBeLessThan(S.engine.idle + 40);
  });

  it('revs freely to the limiter in neutral and never past cut-off', () => {
    const s = newDrivetrain(S);
    run(s, 3, 1);
    expect(s.rpm).toBeGreaterThan(S.engine.governed);
    expect(s.rpm).toBeLessThanOrEqual(S.engine.cutoff + 1);
    expect(s.driveForce).toBe(0);
  });
});

describe('automatic gearbox', () => {
  it('pulls away, shifts up through the gears and holds the 80 km/h limiter', () => {
    const s = newDrivetrain(S, 'auto');
    requestGear(s, S, S.gearbox.autoStartGear, 1, []);
    const r = run(s, 120, 1);
    expect(r.events.filter((e) => e === 'shift').length).toBeGreaterThanOrEqual(5);
    expect(r.v * 3.6).toBeGreaterThan(76);
    expect(r.v * 3.6).toBeLessThan(81);
    expect(s.gear).toBeGreaterThanOrEqual(8);
    expect(r.events).not.toContain('stall');
  });

  it('reaches 50 km/h in a reasonable time for an unloaded tractor', () => {
    const s = newDrivetrain(S, 'auto');
    requestGear(s, S, S.gearbox.autoStartGear, 1, []);
    let v = 0, t = 0;
    while (v < 50 / 3.6 && t < 60) {
      stepDrivetrain(s, S, { throttle: 1, clutch: 0, wheelSpeed: v }, DT);
      v += ((s.driveForce - S.rolling * S.mass * 9.81 - 0.5 * 1.2 * S.dragArea * v * v) / S.mass) * DT;
      t += DT;
    }
    expect(t).toBeGreaterThan(8);
    expect(t).toBeLessThan(30);
  });

  it('shifts down when it slows and never stalls coming to a stop', () => {
    const s = newDrivetrain(S, 'auto');
    requestGear(s, S, S.gearbox.autoStartGear, 1, []);
    const fast = run(s, 60, 1);
    const top = s.gear;
    const stop = run(s, 20, 0, { v: fast.v, brake: 0.6 });
    expect(Math.abs(stop.v)).toBeLessThan(0.3);
    expect(s.gear).toBeLessThan(top);
    expect(s.running).toBe(true);
    expect(s.rpm).toBeGreaterThan(S.engine.idle - 60);
  });

  it('engine-brakes when lifting off in gear', () => {
    const s = newDrivetrain(S, 'auto');
    requestGear(s, S, 6, 1, []);
    run(s, 2, 0, { v: 15 }); // let the clutch close
    stepDrivetrain(s, S, { throttle: 0, clutch: 0, wheelSpeed: 15 }, DT);
    expect(s.driveForce).toBeLessThan(0);
  });
});

describe('manual gearbox with clutch pedal', () => {
  const manual = () => {
    const s = newDrivetrain(S, 'manual');
    s.autoClutch = false;
    return s;
  };

  it('grinds if you change gear without the clutch', () => {
    const s = manual();
    const ev: DrivetrainEvent[] = [];
    expect(requestGear(s, S, 1, 0, ev)).toBe(false);
    expect(ev).toContain('grind');
    expect(s.gear).toBe(0);
  });

  it('stalls when the clutch is dumped in a high gear at a standstill', () => {
    const s = manual();
    requestGear(s, S, 6, 1, []);
    run(s, 0.2, 0, { clutch: 1 });
    const r = run(s, 2, 0, { clutch: 0 });
    expect(r.events).toContain('stall');
    expect(s.running).toBe(false);
  });

  it('pulls away smoothly in 1st when the clutch is let out with some throttle', () => {
    const s = manual();
    requestGear(s, S, 1, 1, []);
    run(s, 0.2, 0, { clutch: 1 });
    // let the clutch out over 1.5 s with 40% throttle
    let v = 0;
    const ev: DrivetrainEvent[] = [];
    for (let i = 0; i < 90; i++) {
      stepDrivetrain(s, S, { throttle: 0.4, clutch: 1 - i / 90, wheelSpeed: v }, DT, ev);
      v += ((s.driveForce - S.rolling * S.mass * 9.81) / S.mass) * DT;
    }
    const r = run(s, 2, 0.4, { v });
    expect(ev).not.toContain('stall');
    expect(r.events).not.toContain('stall');
    expect(r.v).toBeGreaterThan(1);
    expect(s.rpm).toBeCloseTo(drivenRpm(S, 1, r.v), -1);
  });

  it('restarts with the key only in neutral or with the clutch pressed', () => {
    const s = manual();
    requestGear(s, S, 6, 1, []);
    run(s, 2, 0, { clutch: 0 }); // stall
    const ev: DrivetrainEvent[] = [];
    ignition(s, 0, ev);
    expect(ev).toContain('grind');
    ignition(s, 1, ev);
    run(s, 1.5, 0, { clutch: 1 });
    expect(s.running).toBe(true);
  });

  it('sequential shifting passes through neutral between 1st and reverse', () => {
    const s = manual();
    s.autoClutch = true;
    requestGear(s, S, 1, 1, []);
    run(s, 1, 0);
    shiftBy(s, S, -1, 1, []);
    run(s, 1, 0);
    expect(s.gear).toBe(0);
    shiftBy(s, S, -1, 1, []);
    run(s, 1, 0);
    expect(s.gear).toBe(-1);
    expect(gearLabel(s)).toBe('R');
  });

  it('automatic: braking to a stop with the accelerator still down does not stall', () => {
    // forward in 2nd and in reverse, hard and gentle stops
    for (const [gear, dir] of [[2, 1], [-1, -1]] as const) for (const decel of [7, 2.8]) {
      const s = newDrivetrain(S, 'auto');
      requestGear(s, S, gear, 1, []);
      const events: DrivetrainEvent[] = [];
      let v = 0;
      // get moving at about 2.3 m/s with part throttle
      for (let i = 0; i < 600 && Math.abs(v) < 2.3; i++) {
        stepDrivetrain(s, S, { throttle: 0.35, clutch: 0, wheelSpeed: v }, DT, events);
        v += (s.driveForce / S.mass) * DT;
      }
      expect(Math.abs(v)).toBeGreaterThan(2);
      // then the brakes pull the wheels down while the accelerator stays a little pressed
      while (Math.abs(v) > 0) {
        stepDrivetrain(s, S, { throttle: 0.15, clutch: 0, wheelSpeed: v }, DT, events);
        v = dir * Math.max(0, Math.abs(v) - decel * DT);
      }
      for (let i = 0; i < 60; i++) stepDrivetrain(s, S, { throttle: 0.15, clutch: 0, wheelSpeed: 0 }, DT, events);
      expect(events, `gear ${gear}, ${decel} m/s²`).not.toContain('stall');
      expect(s.running).toBe(true);
    }
  });
});
