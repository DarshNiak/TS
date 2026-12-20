import { beforeAll, describe, expect, it } from 'vitest';
import { SARATHI } from '../src/data/trucks';
import { Autopilot } from '../src/sim/autopilot';
import { initPhysics } from '../src/sim/physics';
import { Session } from '../src/sim/session';
import { RoadGraph } from '../src/world/route';
import { edgeWalls, WorldStream } from '../src/world/stream';
import { makeIndex, makeTile } from '../src/world/tiles';

beforeAll(() => initPhysics());
const DT = 1 / 60;

describe('Amalsad – Bilimora world', () => {
  it('drives from the Amalsad depot down the state highway to Bilimora on streamed tiles', () => {
    const index = makeIndex();
    const s = new Session(SARATHI, DT, 0, true);
    const stream = new WorldStream(index, { tile: makeTile }, s.world);
    edgeWalls(s.world, index);
    const graph = new RoadGraph(index);
    const t0 = s.truck.pose();
    // out of the yard: round to the gate, then the depot lane to the road, south over the Kaveri
    const lead = [{ x: t0.x, z: t0.z }, { x: t0.x + 20, z: t0.z }, { x: -8, z: 30 }, { x: -2, z: 60 }];
    const route = graph.route('depot', 'bilimora', lead)!;
    expect(route.legs[0].road).toBe('depot-lane');
    const cls = new Map(index.roads.map((r) => [r.id, r.cls]));
    expect(route.legs.some((l) => cls.get(l.road) === 'sh')).toBe(true);
    const ap = new Autopilot(route.pts);
    s.step({ steer: 0, steerAnalog: true, accel: 0, brake: 0, clutch: 0 }, [{ k: 'parking' }]);
    let top = 0, fastFor = 0, minY = Infinity, ticks = 0, maxPitchRate = 0;
    while (!ap.done && ticks < 60 * 700) {
      const p = s.truck.pose();
      stream.update(p.x, p.z);
      s.step(ap.drive(s.truck), []);
      ticks++;
      const v = s.truck.speed * 3.6;
      top = Math.max(top, v);
      if (v > 76) fastFor += DT;
      const av = s.truck.body.angvel();
      // pitch: turning about the truck's right axis (seams and steps show up here)
      const hh = s.truck.heading(), pitch = Math.abs(av.x * Math.sin(hh) + av.z * Math.cos(hh));
      maxPitchRate = Math.max(maxPitchRate, pitch);
      minY = Math.min(minY, p.y);
    }
    const end = s.truck.pose();
    const goal = index.nodes.find((n) => n.id === index.alias.bilimora)!;
    expect(ap.done).toBe(true);
    expect(Math.hypot(end.x - goal.x, end.z - goal.z)).toBeLessThan(25);
    expect(top).toBeGreaterThan(78);
    expect(fastFor).toBeGreaterThan(40); // most of the open road at the limiter
    expect(ap.maxOff).toBeLessThan(4);
    expect(stream.misses).toBe(0);
    expect(minY).toBeGreaterThan(-1);
    expect(maxPitchRate).toBeLessThan(1.2); // no jolts from seams or steps
    expect(s.damage.truck).toBe(0);
  }, 480000);
});
