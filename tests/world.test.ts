import { beforeAll, describe, expect, it } from 'vitest';
import { WORLD } from '../src/data/navsari';
import { YARD } from '../src/data/yard';
import { createWorld, initPhysics, RAPIER } from '../src/sim/physics';
import { getWorld, UNDER } from '../src/world/pipeline';
import { surface } from '../src/world/roadmesh';
import { tileColliders } from '../src/world/stream';
import { getProps, makeIndex, makeTile, tileHeights } from '../src/world/tiles';

beforeAll(() => initPhysics());

const down = (world: RAPIER.World, x: number, z: number) => {
  const hit = world.castRay(new RAPIER.Ray({ x, y: 200, z }, { x: 0, y: -1, z: 0 }), 400, true);
  return hit ? 200 - hit.timeOfImpact : null;
};

describe('world pipeline', () => {
  const w = getWorld();

  it('joins every road to its junctions at the same height', () => {
    for (const n of w.nodes) for (const a of n.arms) {
      const r = w.roads.find((r) => r.id === a.road)!;
      expect(Math.abs(r.y[a.i] - n.y), `${n.id}/${r.id}`).toBeLessThan(0.05);
      expect(Math.hypot(r.pts[a.i].x - n.x, r.pts[a.i].z - n.z), `${n.id}/${r.id}`).toBeLessThan(3);
    }
  });

  it('has gentle roads: no step over 0.6 m in 4 m, no gradient over 5%', () => {
    for (const r of w.roads) for (let i = 1; i < r.pts.length; i++) {
      const d = Math.hypot(r.pts[i].x - r.pts[i - 1].x, r.pts[i].z - r.pts[i - 1].z);
      expect(d, r.id).toBeLessThan(6);
      expect(Math.abs(r.y[i] - r.y[i - 1]) / d, `${r.id} at ${i}`).toBeLessThan(0.05);
    }
  });

  it('is built from the real map: thousands of roads, the big rivers bridged', () => {
    expect(w.roads.length).toBeGreaterThan(3000);
    expect(w.nodes.filter((n) => n.arms.length >= 3).length).toBeGreaterThan(1800);
    const km = (cls: string) => w.roads.filter((r) => r.cls === cls).reduce((a, r) => a + r.s[r.s.length - 1], 0) / 1000;
    expect(km('nh')).toBeGreaterThan(50);
    expect(km('lane')).toBeGreaterThan(25);
    // NH 48 crosses the Purna, the Ambika and the Mindhola on bridges
    const nh48 = w.roads.filter((r) => r.ref === 'NH 48');
    expect(nh48.reduce((a, r) => a + r.bridges.length, 0)).toBeGreaterThanOrEqual(3);
    for (const r of w.roads) for (const b of r.bridges) {
      const mid = Math.round((b.i0 + b.i1) / 2);
      expect(r.y[mid], r.id).toBeGreaterThan(WORLD.water + 4);
    }
    // no road runs through water without a bridge (short culverts aside)
    let wet = 0;
    for (const r of w.roads) r.pts.forEach((p, i) => { if (w.waterDist(p.x, p.z) < -1 && !r.deck[i]) wet++; });
    expect(wet).toBeLessThan(20);
    // every place resolves to a junction for routes
    for (const p of w.places) expect(w.alias[p.id], p.id).toBeTruthy();
  });

  it('puts the terrain just under the road surface and the depot level with the yard', () => {
    // (where a real flyover ramp passes right beside another road the two meet the ground differently)
    let n = 0, off = 0;
    for (const r of w.roads) for (let i = 0; i < r.pts.length; i += 7) {
      if (r.bridges.some((b) => i >= b.i0 - 2 && i <= b.i1 + 2)) continue;
      const t = w.terrain(r.pts[i].x, r.pts[i].z);
      n++;
      if (Math.abs(r.y[i] - t - UNDER) > 0.05) off++;
      expect(r.y[i] - t, `${r.id} at ${i}`).toBeGreaterThan(-0.05);
    }
    expect(off / n).toBeLessThan(0.01);
    expect(Math.abs(w.terrain(0, 0) - (WORLD.lift - UNDER - 0.02))).toBeLessThan(0.01);
  });

  it('places buildings, trees and signs in three languages, none on a road', () => {
    const w = getWorld();
    const p = getProps();
    expect(p.buildings.length + p.fill.length).toBeGreaterThan(20000);
    expect(p.trees.length).toBeGreaterThan(20000);
    const dir = p.signs.filter((s) => s.k === 'dir');
    expect(dir.length).toBeGreaterThan(200);
    // Navsari is built up, the fields east of the depot are not
    const nav = w.places.find((q) => q.id === 'navsari')!;
    expect(w.density(nav.x, nav.z)).toBeGreaterThan(0.15);
    for (const s of p.signs) for (const r of s.rows) {
      expect(r.n.hi).toMatch(/[\u0900-\u097F]/);
      expect(r.n.gu).toMatch(/[\u0A80-\u0AFF]/);
    }
    // Navsari's junction sign going north names Surat
    expect(p.signs.some((s) => s.k === 'dir' && s.rows.some((r) => r.n.en === 'Surat'))).toBe(true);
    for (let k = 0; k < p.buildings.length; k += 3) {
      const [x, z] = p.buildings[k];
      w.roadGrid.near(x, z, 12, (r, _i, _t, d) => expect(d, `building at ${x},${z} on ${r.id}`).toBeGreaterThan(r.prof.half));
    }
  });

  it('cuts tiles that meet without seams and lists them in the index', () => {
    const a = makeTile(0, 0), b = makeTile(1, 0);
    const ha = tileHeights(a), hb = tileHeights(b);
    const n = a.cells + 1;
    for (let j = 0; j < n; j++) expect(ha[j * n + n - 1]).toBe(hb[j * n]);
    const idx = makeIndex();
    expect(idx.tiles.length).toBe(w.tiles.length);
    expect(JSON.parse(JSON.stringify(a)).h).toBe(a.h);
  });
});

describe('tile physics', () => {
  it('matches the terrain heights and road surface', () => {
    const world = createWorld(1 / 60, false);
    const w = getWorld();
    for (const [tx, tz] of [[0, 0], [-1, 0], [-1, -1], [-2, -2]]) tileColliders(world, makeTile(tx, tz));
    world.step();
    // open ground: within a few cm of the terrain function at random spots
    let checked = 0;
    for (let k = 0; k < 60; k++) {
      const x = -1900 + ((k * 397) % 2800), z = -1900 + ((k * 631) % 2800);
      if (Math.floor(x / 1000) !== Math.floor(z / 1000)) continue;
      let onRoad = false;
      w.roadGrid.near(x, z, 30, () => { onRoad = true; });
      const y = down(world, x, z);
      if (onRoad || y == null || getProps().buildings.some((b) => Math.hypot(b[0] - x, b[1] - z) < 20)) continue;
      expect(Math.abs(y - w.terrain(x, z)), `at ${x},${z}`).toBeLessThan(0.25);
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
    // the depot lane, on its road surface
    const lane = w.roads.find((r) => r.id === 'depot-lane')!;
    for (let i = 2; i < lane.pts.length - 2; i += 3) {
      const y = down(world, lane.pts[i].x, lane.pts[i].z)!;
      expect(Math.abs(y - lane.y[i]), `lane ${i}/${lane.pts.length} ${y} ${lane.y[i]} ${lane.pts[i].x},${lane.pts[i].z}`).toBeLessThan(0.03);
    }
    expect(lane.pts[0].z).toBeCloseTo(YARD.apron.z1);
  });

  it('builds a closed road surface mesh', () => {
    const t = makeTile(0, 0);
    const m = surface(t.roads, t.discs);
    expect(m.indices.length % 3).toBe(0);
    expect(Math.max(...m.indices)).toBeLessThan(m.positions.length / 3);
  });
});
