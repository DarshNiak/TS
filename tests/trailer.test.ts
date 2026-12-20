import { beforeAll, describe, expect, it } from 'vitest';
import { SARATHI as S } from '../src/data/trucks';
import { CARGOS, TRAILERS } from '../src/data/trailers';
import { createWorld, GROUND_Y, initPhysics } from '../src/sim/physics';
import { Truck, type DriveControls } from '../src/sim/truck';
import { Trailer, massProperties } from '../src/sim/trailer';
import { Hitch, canCouple, JACKKNIFE, type HitchEvent } from '../src/sim/hitch';
import { requestGear } from '../src/sim/drivetrain';

const DT = 1 / 60;
beforeAll(async () => { await initPhysics(); });

/** Trailer with its kingpin at the origin facing +x, truck `gap` metres ahead of it. */
function setup(cargoIdx = 0, gap = 10, truckHeading = 0) {
  const cargo = CARGOS[cargoIdx];
  const world = createWorld(DT);
  const trailer = new Trailer(world, TRAILERS[cargo.trailer], cargo, { x: 0, z: 0, heading: 0, groundY: GROUND_Y });
  const fx = S.fifthWheel.x;
  const truck = new Truck(world, S, { x: gap - fx * Math.cos(truckHeading), z: fx * Math.sin(truckHeading), heading: truckHeading, groundY: GROUND_Y });
  const hitch = new Hitch(world, truck);
  const events: HitchEvent[] = [];
  const run = (seconds: number, c: Partial<DriveControls> = {}) => {
    const full: DriveControls = { steer: 0, throttle: 0, brake: 0, clutch: 0, parkingBrake: false, ...c };
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      hitch.step(DT, events);
      trailer.step(full.brake, hitch.coupled, DT);
      truck.step(full, DT);
      world.step();
    }
  };
  run(1, { parkingBrake: true });
  return { world, trailer, truck, hitch, events, run };
}

/** Back straight under the trailer and couple. */
function backIn(w: ReturnType<typeof setup>) {
  requestGear(w.truck.dt, S, -1, 1, []);
  let t = 0;
  while (!canCouple(w.truck, w.trailer).ok && t < 30) {
    const d = canCouple(w.truck, w.trailer).distance;
    w.run(DT, { throttle: d > 3 ? 0.35 : 0.15, brake: d < 0.6 ? 0.3 : 0 });
    if (d < 0.5) w.run(0.5, { brake: 1 });
    t += DT;
  }
  return w.hitch.couple(w.trailer, w.events);
}

const kmh = (t: Truck) => t.speed * 3.6;

describe('trailer', () => {
  it('combines the load into mass and centre of mass', () => {
    const empty = massProperties(TRAILERS.container, CARGOS[0]);
    const steel = massProperties(TRAILERS.flatbed, CARGOS[2]);
    expect(empty.mass).toBe(TRAILERS.container.mass);
    expect(steel.mass).toBe(TRAILERS.flatbed.mass + CARGOS[2].mass);
    // the load sits ahead of the axles, so part of it rests on the kingpin
    expect(steel.com.x).toBeGreaterThan(TRAILERS.flatbed.axles[0]);
    expect(steel.com.x).toBeLessThan(0);
  });

  it('stands level on its legs and wheels with the plate at fifth-wheel height', () => {
    const w = setup();
    w.run(2, { parkingBrake: true });
    const p = w.trailer.pose();
    expect(p.y - GROUND_Y).toBeCloseTo(TRAILERS.container.plateHeight, 1);
    expect(Math.abs(p.qz)).toBeLessThan(0.01);
  });

  it('couples when the truck backs under it, not when lined up wrong or far away', () => {
    expect(canCouple(setup().truck, setup().trailer).ok).toBe(false); // 10 m away
    const skew = setup(0, 0.1, (40 * Math.PI) / 180);
    expect(canCouple(skew.truck, skew.trailer).reason).toBe('Line up with the trailer');
    const w = setup();
    expect(backIn(w)).toBe(true);
    expect(w.hitch.coupled).toBe(true);
    expect(w.truck.towedMass).toBe(w.trailer.mass);
    expect(w.events).toContain('coupled');
  });

  it('pulls the trailer straight and it follows', () => {
    const w = setup();
    backIn(w);
    requestGear(w.truck.dt, S, 2, 1, []);
    w.run(15, { throttle: 1 });
    expect(kmh(w.truck)).toBeGreaterThan(30);
    expect(Math.abs(w.hitch.angle())).toBeLessThan(0.02);
    expect(Math.abs(w.trailer.speed - w.truck.speed)).toBeLessThan(0.2);
  });

  it('a heavy load accelerates slower and stops longer', () => {
    const results = [0, 2].map((ci) => {
      const w = setup(ci);
      backIn(w);
      requestGear(w.truck.dt, S, 2, 1, []);
      let t = 0;
      while (kmh(w.truck) < 50 && t < 90) { w.run(0.1, { throttle: 1 }); t += 0.1; }
      const x0 = w.truck.pose().x;
      while (w.truck.speed > 0.1) w.run(DT, { brake: 1 });
      return { accel: t, stop: w.truck.pose().x - x0 };
    });
    expect(results[1].accel).toBeGreaterThan(results[0].accel * 1.5);
    expect(results[1].stop).toBeGreaterThan(results[0].stop * 1.2);
  });

  it('jack-knifes no further than the tractor allows, and says so', () => {
    const w = setup();
    backIn(w);
    requestGear(w.truck.dt, S, -1, 1, []);
    let max = 0;
    for (let i = 0; i < 12 * 60; i++) { w.run(DT, { throttle: 0.5, steer: 0.6 }); max = Math.max(max, Math.abs(w.hitch.angle())); }
    expect(max).toBeGreaterThan(JACKKNIFE);
    expect(max).toBeLessThan(JACKKNIFE + (10 * Math.PI) / 180);
    expect(w.events).toContain('jackknife');
  });

  it('uncoupled, it stays on its legs while the truck drives away', () => {
    const w = setup();
    backIn(w);
    w.run(0.5, { brake: 1 });
    expect(w.hitch.uncouple(w.events)).toBe(true);
    const before = w.trailer.pose();
    requestGear(w.truck.dt, S, 2, 1, []);
    w.run(5, { throttle: 0.6 });
    const after = w.trailer.pose();
    expect(w.truck.pose().x).toBeGreaterThan(before.x + 8);
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(0.1);
    expect(after.y - GROUND_Y).toBeCloseTo(TRAILERS.container.plateHeight, 1);
  });

  it('is repeatable: two coupled runs end in the same state', () => {
    const go = () => {
      const w = setup(1);
      backIn(w);
      requestGear(w.truck.dt, S, 2, 1, []);
      w.run(6, { throttle: 1, steer: 0.2 });
      return [w.truck.pose(), w.trailer.pose()];
    };
    expect(go()).toEqual(go());
  });
});
