import { beforeAll, describe, expect, it } from 'vitest';
import { SARATHI as S } from '../src/data/trucks';
import { BAY_HEADING, YARD } from '../src/data/yard';
import { GROUND_Y, initPhysics } from '../src/sim/physics';
import { Session, type GameEvent, type SessionCommand } from '../src/sim/session';
import { checkBay } from '../src/sim/yard';
import { wrapAngle } from '../src/sim/hitch';
import { requestGear } from '../src/sim/drivetrain';
import type { RawInput } from '../src/sim/assist';

const DT = 1 / 60;
beforeAll(async () => { await initPhysics(); });

const raw = (r: Partial<RawInput> = {}): RawInput => ({ steer: 0, steerAnalog: true, accel: 0, brake: 0, clutch: 0, ...r });
function run(s: Session, seconds: number, r: Partial<RawInput> = {}, cmds: SessionCommand[] = []) {
  const events: GameEvent[] = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) s.step(raw(r), i === 0 ? cmds : [], events);
  return events;
}

/** Truck and trailer coupled, trailer nose-out in the job's bay with its tail `back` m from the wall. */
function placeInBay(s: Session, back = 1.5) {
  const bay = s.job.bay, t = s.trailer.spec;
  const kz = bay.z0 + back + (t.length - t.kingpinFromNose);
  s.trailer.reset({ x: bay.x, z: kz, heading: BAY_HEADING, groundY: GROUND_Y });
  // fifth wheel over the kingpin: truck centre is ahead of it (south, +z)
  s.truck.reset({ x: bay.x, z: kz - S.fifthWheel.x, heading: BAY_HEADING, groundY: GROUND_Y });
  run(s, 1);
}

describe('bay check', () => {
  const bay = YARD.bays[0];
  const box = (cx: number, zTail: number, zNose: number) => [{ x: cx - 1.25, z: zNose }, { x: cx + 1.25, z: zNose }, { x: cx + 1.25, z: zTail }, { x: cx - 1.25, z: zTail }];
  it('accepts a trailer squarely in the bay', () => {
    const c = checkBay(bay, box(bay.x, bay.z0 + 1, bay.z0 + 13.5), BAY_HEADING);
    expect(c.inside && c.aligned).toBe(true);
    expect(c.offset).toBeCloseTo(0, 6);
  });
  it('rejects one sticking out, off to the side, or skewed', () => {
    expect(checkBay(bay, box(bay.x, bay.z0 + 5, bay.z0 + 17.5), BAY_HEADING).inside).toBe(false); // nose out of the mouth
    expect(checkBay(bay, box(bay.x + 1.5, bay.z0 + 1, bay.z0 + 13.5), BAY_HEADING).cornersIn).toBe(2);
    expect(checkBay(bay, box(bay.x, bay.z0 + 1, bay.z0 + 13.5), BAY_HEADING + 0.3).aligned).toBe(false);
  });
});

describe('session', () => {
  it('starts with the truck ahead of the job trailer, parked', () => {
    const s = new Session(S, DT);
    run(s, 1);
    expect(s.job.stage).toBe('pickup');
    expect(s.couple?.reason).toBe('Back the fifth wheel under the kingpin');
    expect(s.couple!.distance).toBeGreaterThan(YARD.startGap - 1);
    expect(s.assist.parkingBrake).toBe(true);
  });

  it('couples on command once backed under, and the job moves on', () => {
    const s = new Session(S, DT);
    run(s, 0.5);
    expect(run(s, DT, {}, [{ k: 'couple' }])).toContain('cannotCouple');
    s.assist.parkingBrake = false;
    requestGear(s.truck.dt, S, -1, 1, []);
    s.assist.dir = -1;
    let t = 0;
    while (!s.couple?.ok && t < 40) {
      // creep back: aim for a speed that falls off near the kingpin
      const d = s.couple?.distance ?? 99;
      const want = Math.min(2, 0.5 * d + 0.15), v = -s.truck.speed;
      run(s, DT, v < want ? { brake: 0.3 } : { accel: 0.5 }); // reversing in automatic: S drives, W brakes
      t += DT;
    }
    run(s, 0.5, { accel: 1 });
    const ev = run(s, DT, {}, [{ k: 'couple' }]);
    expect(ev).toContain('coupled');
    expect(s.job.stage).toBe('deliver');
  });

  it('delivers when the trailer is parked in the bay with the parking brake on', () => {
    const s = new Session(S, DT);
    placeInBay(s);
    s.assist.parkingBrake = false;
    run(s, DT, {}, [{ k: 'couple' }]);
    expect(s.job.stage).toBe('deliver');
    expect(s.bayCheck?.inside).toBe(true);
    run(s, 0.5);
    expect(s.job.stage).toBe('deliver'); // not until the parking brake is set
    const ev = run(s, 0.5, {}, [{ k: 'parking' }]);
    expect(ev).toContain('delivered');
    expect(s.job.stage).toBe('delivered');
    expect(s.job.result!.cargoDamage).toBe(0);
    // next job: a new load waits at the pick-up
    const first = s.job.cargo.id;
    expect(run(s, DT, {}, [{ k: 'nextJob' }])).toContain('nextJob');
    expect(s.job.stage).toBe('pickup');
    expect(s.job.cargo.id).not.toBe(first);
    expect(Math.hypot(s.trailer.kingpin().x - YARD.pickup.x, s.trailer.kingpin().z - YARD.pickup.z)).toBeLessThan(0.1);
  });

  it('hitting the bay wall damages the truck and costs power', () => {
    const s = new Session(S, DT);
    const bay = YARD.bays[1];
    s.truck.reset({ x: bay.x, z: bay.z0 + 25, heading: Math.PI / 2, groundY: GROUND_Y }); // facing the wall
    run(s, 0.5);
    s.assist.parkingBrake = false;
    const ev = run(s, 8, { accel: 1 });
    expect(ev).toContain('impact');
    expect(s.damage.truck).toBeGreaterThan(0.01);
    expect(s.damage.truck).toBeLessThan(0.6);
    expect(s.truck.power).toBeLessThan(1);
    expect(s.truck.pose().z).toBeGreaterThan(bay.z0); // the wall held
  });

  // The milestone's "done": reverse a coupled trailer into the bay. A simple driver: aim the
  // trailer back at the bay's centre line, choose the articulation that turns the trailer
  // that way, and steer the truck to get that articulation (reversing, the trailer turns
  // towards the side it is already angled to, so it has to be held there actively).
  for (const [off, ang] of [[1.2, 0.12], [-2.5, -0.2]]) {
    it(`reverses the trailer into the bay and delivers (start ${off} m, ${Math.round(ang * 57.3)}° off)`, () => {
      const s = new Session(S, DT);
      const bay = s.job.bay, kz = bay.z1 + 9;
      s.trailer.reset({ x: bay.x + off, z: kz, heading: BAY_HEADING + ang, groundY: GROUND_Y });
      s.truck.reset({ x: bay.x + off + 1.55 * Math.sin(ang), z: kz + 1.55 * Math.cos(ang), heading: BAY_HEADING + ang, groundY: GROUND_Y });
      run(s, 1);
      s.assist.parkingBrake = false;
      run(s, DT, {}, [{ k: 'couple' }]);
      expect(s.hitch.coupled).toBe(true);
      s.assist.dir = -1;
      let t = 0;
      while (t < 60) {
        const tailZ = Math.min(...s.trailer.corners().map((c) => c.z));
        if (tailZ < bay.z0 + 1.0) break;
        const k = s.trailer.kingpin(), th = s.trailer.heading();
        const axleX = k.x + Math.cos(th) * -8.2; // middle of the trailer's axles
        const ey = axleX - bay.x;
        const eh = wrapAngle(th - BAY_HEADING);
        const hDes = Math.max(-0.35, Math.min(0.35, 0.15 * ey));
        const aDes = Math.max(-0.5, Math.min(0.5, 2 * (hDes - eh)));
        const steer = Math.max(-1, Math.min(1, -3 * (s.hitch.angle() - aDes)));
        const v = -s.truck.speed;
        run(s, DT, { steer, accel: v > 1.4 ? 0.4 : 0, brake: v < 1.2 ? 0.35 : 0 }); // reversing: S drives, W brakes
        t += DT;
      }
      run(s, 1, { accel: 1 }); // stop
      expect(s.bayCheck!.inside).toBe(true);
      expect(s.bayCheck!.aligned).toBe(true);
      const ev = run(s, 0.2, {}, [{ k: 'parking' }]);
      expect(ev).toContain('delivered');
      expect(s.damage.truck).toBe(0);
    });
  }
});
