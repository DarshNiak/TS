// Rigid goods trucks (no trailer): each one settles, drives, turns and brakes, empty and full,
// and the rigid job loop loads in one bay and unloads in another.
import { beforeAll, describe, expect, it } from 'vitest';
import { BHIM, CHHOTA, GAJA, SAATHI, TRUCKS, VAYU, type TruckSpec } from '../src/data/trucks';
import { BAY_HEADING, YARD } from '../src/data/yard';
import { createWorld, GROUND_Y, initPhysics } from '../src/sim/physics';
import { Truck, type DriveControls } from '../src/sim/truck';
import { requestGear } from '../src/sim/drivetrain';
import { Session, type GameEvent } from '../src/sim/session';
import type { RawInput } from '../src/sim/assist';

const DT = 1 / 60;
beforeAll(async () => { await initPhysics(); });

function setup(spec: TruckSpec) {
  const world = createWorld(DT);
  const truck = new Truck(world, spec, { x: 0, z: 0, heading: 0, groundY: GROUND_Y });
  return { world, truck };
}
function drive(w: ReturnType<typeof setup>, seconds: number, c: Partial<DriveControls>) {
  const full: DriveControls = { steer: 0, throttle: 0, brake: 0, clutch: 0, parkingBrake: false, ...c };
  let maxTilt = 0;
  for (let i = 0; i < seconds * 60; i++) {
    w.truck.step(full, DT); w.world.step();
    const q = w.truck.body.rotation();
    maxTilt = Math.max(maxTilt, Math.abs(2 * (q.w * q.x + q.y * q.z)), Math.abs(2 * (q.w * q.z - q.x * q.y)));
  }
  return maxTilt;
}
const kmh = (t: Truck) => t.speed * 3.6;

describe('truck specs', () => {
  it('every truck is consistent', () => {
    for (const s of TRUCKS) {
      expect(s.rearAxles.length).toBeGreaterThan(0);
      const mid = s.rearAxles.reduce((a, b) => a + b, 0) / s.rearAxles.length;
      expect(mid).toBeCloseTo(s.rearAxle, 5);
      expect(s.frontAxle).toBeGreaterThan(s.rearAxle);
      if (s.kind === 'tractor') expect(s.fifthWheel).toBeTruthy();
      else {
        expect(s.bed && s.payload > 0).toBeTruthy();
        expect(s.bed!.x0).toBeLessThan(Math.min(...s.rearAxles));
        expect(s.look.cabFront - 2.15 * (s.look.cabScale ?? 1)).toBeGreaterThan(s.bed!.x1 - 0.2); // cab clear of the body
      }
    }
  });
});

describe.each([VAYU, BHIM, GAJA, SAATHI, CHHOTA])('$name', (spec) => {
  it('settles on all its wheels', () => {
    const w = setup(spec);
    drive(w, 3, { parkingBrake: true });
    expect(w.truck.wheels().length).toBe(2 + 2 * spec.rearAxles.length);
    const y = w.truck.pose().y;
    expect(y).toBeGreaterThan(GROUND_Y + spec.comHeight - 0.15);
    expect(y).toBeLessThan(GROUND_Y + spec.comHeight + 0.1);
  });

  it('drives to the limiter empty and full, turns, and brakes', () => {
    for (const load of [0, spec.payload]) {
      const w = setup(spec);
      w.truck.setCargo(load);
      drive(w, 2, { parkingBrake: true });
      expect(w.truck.body.mass()).toBeCloseTo(spec.mass + load, -1);
      requestGear(w.truck.dt, spec, spec.gearbox.autoStartGear, 1, []);
      const tilt = drive(w, 90, { throttle: 1 }); // (the little pickups take their time when loaded)
      expect(kmh(w.truck)).toBeGreaterThan(spec.speedLimit - (load ? 10 : 4));
      expect(kmh(w.truck)).toBeLessThan(spec.speedLimit + 2);
      expect(Math.abs(w.truck.pose().z)).toBeLessThan(2);
      expect(tilt).toBeLessThan(0.08);
      // slow down, then a steady turn at about 25 km/h stays upright
      drive(w, 6, { brake: 0.6 });
      drive(w, 6, { throttle: 0.25, steer: 0.5 });
      const q = w.truck.body.rotation();
      expect(1 - 2 * (q.x * q.x + q.z * q.z)).toBeGreaterThan(0.95);
      // full brake to a stop within a sane distance
      const x0 = w.truck.pose().x, z0 = w.truck.pose().z;
      drive(w, 8, { brake: 1 });
      expect(Math.abs(w.truck.speed)).toBeLessThan(0.3);
      expect(Math.hypot(w.truck.pose().x - x0, w.truck.pose().z - z0)).toBeLessThan(40);
    }
  });
});

describe('rigid job loop', () => {
  const raw = (r: Partial<RawInput> = {}): RawInput => ({ steer: 0, steerAnalog: true, accel: 0, brake: 0, clutch: 0, ...r });
  const run = (s: Session, seconds: number) => { const ev: GameEvent[] = []; for (let i = 0; i < seconds * 60; i++) s.step(raw(), [], ev); return ev; };
  /** truck reversed into a bay, nose out, its tail `back` m from the wall */
  const park = (s: Session, bay: { x: number; z0: number }, back = 1) => {
    const tail = -Math.min(...s.spec.colliders.map((c) => c.x0));
    s.truck.reset({ x: bay.x, z: bay.z0 + back + tail, heading: BAY_HEADING, groundY: GROUND_Y });
  };

  it('has no trailer, loads in the loading bay and unloads in the delivery bay', () => {
    const s = new Session(BHIM, DT);
    expect(s.trailer).toBeNull();
    run(s, 1);
    const j = s.job;
    expect(j.stage).toBe('pickup');
    expect(j.load).toBeTruthy();
    expect(j.load!.id).not.toBe(j.bay.id);
    // parked in the wrong bay: nothing happens
    park(s, j.bay);
    expect(run(s, 1)).not.toContain('loaded');
    park(s, j.load!);
    const ev = run(s, 1);
    expect(ev).toContain('loaded');
    expect(s.job.stage).toBe('deliver');
    expect(s.truck.cargoMass).toBe(j.cargo.mass);
    expect(j.cargo.mass).toBeGreaterThan(0);
    expect(j.cargo.mass).toBeLessThanOrEqual(BHIM.payload);
    // reset keeps the load on the truck
    s.reset();
    expect(s.job.stage).toBe('deliver');
    park(s, j.bay);
    expect(run(s, 1)).toContain('delivered');
    expect(s.truck.cargoMass).toBe(0);
    // the next job: a new load and a new pair of bays
    s.step(raw(), [{ k: 'nextJob' }]);
    expect(s.job.n).toBe(1);
    expect(s.job.stage).toBe('pickup');
    expect(s.job.cargo.id).not.toBe(j.cargo.id);
  });

  it('the pickups carry small loads that fit their payload and deck', () => {
    for (const spec of [SAATHI, CHHOTA]) {
      const s = new Session(spec, DT);
      expect(s.trailer).toBeNull();
      for (let n = 0; n < 4; n++) {
        const j = s.job;
        expect(j.cargo.mass).toBeGreaterThan(0);
        expect(j.cargo.mass).toBeLessThanOrEqual(spec.payload);
        expect(j.cargo.com.height).toBeLessThanOrEqual(spec.bed!.sides);
        park(s, j.load!);
        expect(run(s, 1)).toContain('loaded');
        park(s, j.bay);
        expect(run(s, 1)).toContain('delivered');
        s.step(raw(), [{ k: 'nextJob' }]);
      }
      // small and light: well under the big trucks
      expect(spec.mass + spec.payload).toBeLessThan(2500);
      expect(spec.body.length).toBeLessThan(4.5);
      expect(spec.look.singleRear).toBe(true);
    }
  });

  it('a rigid truck cannot couple', () => {
    const s = new Session(VAYU, DT);
    const ev: GameEvent[] = [];
    s.step(raw(), [{ k: 'couple' }], ev);
    expect(s.hitch.coupled).toBe(false);
    expect(s.couple).toBeNull();
  });
});
