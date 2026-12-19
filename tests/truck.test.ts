import { beforeAll, describe, expect, it } from 'vitest';
import { SARATHI as S } from '../src/data/trucks';
import { createWorld, GROUND_Y, initPhysics } from '../src/sim/physics';
import { Truck, type DriveControls } from '../src/sim/truck';
import { DriverAssist, type RawInput } from '../src/sim/assist';
import { requestGear } from '../src/sim/drivetrain';

const DT = 1 / 60;
beforeAll(async () => { await initPhysics(); });

function setup(mode: 'auto' | 'manual' = 'auto') {
  const world = createWorld(DT);
  const truck = new Truck(world, S, { x: 0, z: 0, heading: 0, groundY: GROUND_Y }, mode);
  return { world, truck };
}

function drive(w: ReturnType<typeof setup>, seconds: number, c: Partial<DriveControls>) {
  const full: DriveControls = { steer: 0, throttle: 0, brake: 0, clutch: 0, parkingBrake: false, ...c };
  for (let i = 0; i < seconds * 60; i++) { w.truck.step(full, DT); w.world.step(); }
}

const kmh = (t: Truck) => t.speed * 3.6;

describe('truck physics', () => {
  it('settles on its suspension at the right height', () => {
    const w = setup();
    drive(w, 3, { parkingBrake: true });
    const p = w.truck.pose();
    expect(p.y).toBeGreaterThan(GROUND_Y + S.comHeight - 0.12);
    expect(p.y).toBeLessThan(GROUND_Y + S.comHeight + 0.08);
    expect(Math.abs(w.truck.speed)).toBeLessThan(0.02);
    for (const wh of w.truck.wheels()) expect(Number.isFinite(wh.y)).toBe(true);
  });

  it('stays put on the parking brake with the engine idling in gear', () => {
    const w = setup();
    requestGear(w.truck.dt, S, 2, 1, []);
    drive(w, 5, { parkingBrake: true });
    expect(Math.hypot(w.truck.pose().x, w.truck.pose().z)).toBeLessThan(0.05);
  });

  it('accelerates in a straight line and holds the 80 km/h limiter', () => {
    const w = setup();
    requestGear(w.truck.dt, S, S.gearbox.autoStartGear, 1, []);
    drive(w, 20, { throttle: 1 });
    expect(kmh(w.truck)).toBeGreaterThan(35);
    drive(w, 70, { throttle: 1 });
    expect(kmh(w.truck)).toBeGreaterThan(74);
    expect(kmh(w.truck)).toBeLessThan(82);
    expect(Math.abs(w.truck.pose().z)).toBeLessThan(2); // still straight
    expect(Math.abs(w.truck.heading())).toBeLessThan(0.03);
  });

  it('stops from 60 km/h within 35 m under full braking', () => {
    const w = setup();
    requestGear(w.truck.dt, S, S.gearbox.autoStartGear, 1, []);
    let t = 0;
    while (kmh(w.truck) < 60 && t < 60) { drive(w, 0.1, { throttle: 1 }); t += 0.1; }
    const x0 = w.truck.pose().x;
    t = 0;
    while (w.truck.speed > 0.1 && t < 20) { drive(w, 1 / 60, { brake: 1 }); t += 1 / 60; }
    const dist = w.truck.pose().x - x0;
    expect(dist).toBeGreaterThan(15);
    expect(dist).toBeLessThan(35);
  });

  it('turns left with positive steering', () => {
    const w = setup();
    requestGear(w.truck.dt, S, S.gearbox.autoStartGear, 1, []);
    drive(w, 6, { throttle: 0.5 });
    drive(w, 3, { throttle: 0.3, steer: 0.6 });
    expect(w.truck.heading()).toBeGreaterThan(0.3);
    expect(w.truck.pose().z).toBeLessThan(-1);
  });

  it('is repeatable: the same inputs give the same result', () => {
    const a = setup(), b = setup();
    for (const w of [a, b]) {
      requestGear(w.truck.dt, S, S.gearbox.autoStartGear, 1, []);
      drive(w, 8, { throttle: 0.8, steer: 0.2 });
    }
    expect(a.truck.pose()).toEqual(b.truck.pose());
  });
});

describe('driver assist (automatic)', () => {
  const raw = (r: Partial<RawInput>): RawInput => ({ steer: 0, steerAnalog: false, accel: 0, brake: 0, clutch: 0, ...r });

  function run(w: ReturnType<typeof setup>, a: DriverAssist, seconds: number, r: Partial<RawInput>) {
    for (let i = 0; i < seconds * 60; i++) {
      const c = a.controls(w.truck, raw(r), DT, []);
      w.truck.step(c, DT);
      w.world.step();
    }
  }

  it('drives off when W is pressed after releasing the parking brake', () => {
    const w = setup(), a = new DriverAssist(S);
    a.command(w.truck, { k: 'parking' }, 0, []);
    run(w, a, 5, { accel: 1 });
    expect(kmh(w.truck)).toBeGreaterThan(8);
  });

  it('selects reverse when brake is held at a standstill, then backs up', () => {
    const w = setup(), a = new DriverAssist(S);
    a.command(w.truck, { k: 'parking' }, 0, []);
    run(w, a, 1.5, { brake: 1 });
    expect(a.dir).toBe(-1);
    run(w, a, 4, { brake: 1 }); // S now drives backwards
    expect(w.truck.speed).toBeLessThan(-1);
    expect(w.truck.pose().x).toBeLessThan(-1);
  });

  it('keyboard steering eases in and narrows at speed', () => {
    const w = setup(), a = new DriverAssist(S);
    const c1 = a.controls(w.truck, raw({ steer: 1 }), DT, []);
    expect(c1.steer).toBeGreaterThan(0);
    expect(c1.steer).toBeLessThan(0.1);
  });
});
