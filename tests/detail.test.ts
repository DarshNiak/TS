import { readFileSync } from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { SARATHI } from '../src/data/trucks';
import { Autopilot } from '../src/sim/autopilot';
import { GROUND_Y, initPhysics } from '../src/sim/physics';
import { Session } from '../src/sim/session';
import { deckColliders, deckPieces, DetailPhysics, DetailTiles, TileBuilder, type TileData } from '../src/world/detail';
import { groundBytes, groundColliders, loadGround, onGround, type Ground } from '../src/world/ground';
import { Lines, MAT, newSample, smoothGround, type Line, type RoadsJson } from '../src/world/lines';

let g: Ground;
let lines: Lines;
const NEAR = { size: 64, step: 1 };
beforeAll(async () => {
  await initPhysics();
  g = loadGround(groundBytes(JSON.parse(readFileSync('public/terrain/amalsad.json', 'utf8'))));
  lines = new Lines(JSON.parse(readFileSync('public/map/roads.json', 'utf8')) as RoadsJson, g, { x: 0, z: 72, y: GROUND_Y });
});

/** Height of a tile at (x, z) on its triangles (the physics' diagonal). */
function tileHeight(d: TileData, x: number, z: number): number {
  const fx = (x - d.x0) / d.step, fz = (z - d.z0) / d.step, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, w = d.n + 1;
  const h00 = d.y[j * w + i], h10 = d.y[j * w + i + 1], h01 = d.y[(j + 1) * w + i], h11 = d.y[(j + 1) * w + i + 1];
  return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
}

const down = (world: RAPIER.World, x: number, z: number, from = 60) => {
  const hit = world.castRay(new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 }), 200, true);
  return hit ? from - hit.timeOfImpact : NaN;
};

/** The major road that bridges the railway east of the depot. */
function overbridge(): { ln: Line; i0: number; i1: number } {
  const d = lines.decks.find((k) => k.line.kind === 'major' && Math.hypot(k.line.x[k.i0] - 1200, k.line.z[k.i0] - 900) < 200)!;
  expect(d).toBeTruthy();
  return { ln: d.line, i0: d.i0, i1: d.i1 };
}

describe('roads and railway shaped into the ground', () => {
  it('reads every road and the railway, with bridges', () => {
    const kinds = new Map<string, number>();
    for (const l of lines.lines) kinds.set(l.kind, (kinds.get(l.kind) ?? 0) + 1);
    expect(kinds.get('village')!).toBeGreaterThan(2000);
    expect(kinds.get('major')!).toBeGreaterThan(200);
    expect(kinds.get('rail')!).toBeGreaterThan(20);
    expect(lines.decks.length).toBeGreaterThan(30);
  });

  it('puts the carriageway on every road, raised over the fields in open country', () => {
    const s = newSample();
    let on = 0, all = 0, raised = 0, open = 0;
    for (const ln of lines.lines) {
      if (ln.kind !== 'major' && ln.kind !== 'district') continue;
      for (let i = 2; i < ln.x.length - 3; i += 5) {
        if (ln.deck[i] || ln.deck[i + 1]) continue;
        lines.sample(ln.x[i], ln.z[i], s);
        all++;
        if (s.mat === MAT.asphalt) on++;
        if (!ln.town[i]) { open++; if (s.y > smoothGround(g, ln.x[i], ln.z[i]) + 0.3) raised++; }
      }
    }
    // (the rest: where another road crosses or a railway is level with it)
    expect(on / all).toBeGreaterThan(0.95);
    expect(raised / open).toBeGreaterThan(0.9);
  });

  it('runs the railway on an embankment', () => {
    const s = newSample();
    let ok = 0, n = 0;
    for (const rail of lines.lines) {
      if (rail.kind !== 'rail') continue;
      for (let i = 0; i < rail.x.length; i += 25) {
        if (rail.deck[i] || !onGround(g, rail.x[i], rail.z[i], 100)) continue;
        lines.sample(rail.x[i], rail.z[i], s);
        n++;
        if (s.mat === MAT.ballast && s.y > smoothGround(g, rail.x[i], rail.z[i]) + 1) ok++;
      }
    }
    expect(n).toBeGreaterThan(200);
    expect(ok / n).toBeGreaterThan(0.9);
  });

  it('builds the same tile in one go or a few rows at a time', () => {
    const a = new TileBuilder(lines, NEAR, 50, 47), b = new TileBuilder(lines, NEAR, 50, 47);
    a.run();
    let steps = 0;
    while (!b.run(500)) steps++;
    expect(steps).toBeGreaterThan(5);
    expect(b.data.y).toEqual(a.data.y);
    expect(b.data.nrm).toEqual(a.data.nrm);
  });

  it('has physics tiles exactly where the drawn ground is', () => {
    const s = new Session(SARATHI, 1 / 60, 0, true);
    const tiles = new DetailTiles(lines, NEAR);
    const phys = new DetailPhysics(s.world, tiles);
    const { ln, i0 } = overbridge();
    const x = ln.x[i0] - 60, z = ln.z[i0];
    phys.update([{ x, z }]);
    expect(phys.solid.length).toBe(9);
    s.world.step();
    let worst = 0;
    for (let k = 0; k < 400; k++) {
      const px = x - 90 + ((k * 37.13) % 180), pz = z - 90 + ((k * 53.71) % 180);
      const [tx, tz] = tiles.at(px, pz);
      if (Math.abs(tx - tiles.at(x, z)[0]) > 1 || Math.abs(tz - tiles.at(x, z)[1]) > 1) continue;
      worst = Math.max(worst, Math.abs(down(s.world, px, pz) - tileHeight(tiles.get(tx, tz), px, pz)));
    }
    expect(worst).toBeLessThan(0.01);
  });

  it('makes bridge decks solid at the road level', () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const n = deckColliders(world, lines);
    world.step();
    expect(n).toBeGreaterThan(100);
    let worst = 0;
    for (const d of lines.decks.slice(0, 10)) for (const p of deckPieces(d)) worst = Math.max(worst, Math.abs(down(world, p.x, p.z) - p.y));
    expect(worst).toBeLessThan(0.1);
  });

  it('drives along the highway, up the approach, over the railway bridge and down again', () => {
    const s = new Session(SARATHI, 1 / 60, 0, true);
    groundColliders(s.world, g, -3);
    deckColliders(s.world, lines);
    const phys = new DetailPhysics(s.world, new DetailTiles(lines, NEAR));
    const { ln, i0, i1 } = overbridge();
    // 250 m before the bridge to 250 m after it
    const a = Math.max(0, i0 - 62), b = Math.min(ln.x.length - 1, i1 + 62);
    const pts = [];
    for (let i = a; i <= b; i++) pts.push({ x: ln.x[i], z: ln.z[i] });
    const sm = newSample();
    const head = Math.atan2(-(pts[1].z - pts[0].z), pts[1].x - pts[0].x);
    s.teleport(pts[0].x, pts[0].z, head, lines.sample(pts[0].x, pts[0].z, sm).y + 0.05);
    phys.update([{ x: pts[0].x, z: pts[0].z }]);
    const ap = new Autopilot(pts, { cruise: 50 / 3.6 });
    s.step({ steer: 0, steerAnalog: true, accel: 0, brake: 0, clutch: 0 }, [{ k: 'parking' }]);
    let ticks = 0, top = -Infinity, low = Infinity, maxPitchRate = 0;
    const deckY = Math.max(...Array.from(ln.y.subarray(i0, i1 + 1)));
    while (!ap.done && ticks < 60 * 120) {
      const p = s.truck.pose();
      phys.update([{ x: p.x, z: p.z }]);
      s.step(ap.drive(s.truck), []);
      ticks++;
      top = Math.max(top, p.y);
      // how far the truck sits above the shaped ground (on the deck: above the deck)
      low = Math.min(low, p.y - Math.max(lines.sample(p.x, p.z, sm).y, 0));
      const av = s.truck.body.angvel(), hh = s.truck.heading();
      if (ticks > 120) maxPitchRate = Math.max(maxPitchRate, Math.abs(av.x * Math.sin(hh) + av.z * Math.cos(hh)));
    }
    expect(ap.done).toBe(true);
    expect(ap.maxOff).toBeLessThan(3);
    // over the deck (the truck's body is above its wheels' contact)
    expect(top).toBeGreaterThan(deckY);
    expect(low).toBeGreaterThan(-0.5);
    expect(maxPitchRate).toBeLessThan(1.2); // no jolts at the tile seams or the deck's ends
    expect(s.damage.truck).toBe(0);
  }, 240000);
});
