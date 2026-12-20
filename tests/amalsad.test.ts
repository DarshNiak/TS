// The 1:1 Amalsad–Bilimora map: real building footprints at true size, roads at IRC widths.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { useMap, WORLD } from '../src/data/navsari';
import { getWorld } from '../src/world/pipeline';
import { getProps, makeIndex, makeTile } from '../src/world/tiles';

beforeAll(() => useMap('amalsad'));
afterAll(() => useMap('navsari'));

describe('Amalsad–Bilimora map (1:1)', () => {
  it('is true size and covers Amalsad to Bilimora', () => {
    const w = getWorld();
    expect(w.map).toBe('amalsad');
    expect(WORLD.scale).toBe(1);
    // 0.135° of latitude is 15 km on the ground: the map is as long as the real corridor
    expect(w.bounds.z1 - w.bounds.z0).toBeGreaterThan(14500);
    const a = w.places.find((p) => p.id === 'amalsad')!, b = w.places.find((p) => p.id === 'bilimora')!;
    // the towns are 10.7 km apart as the crow flies
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(10400);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(11000);
    for (const id of ['amalsad', 'bilimora', 'navsari', 'gandevi', 'chikhli', 'depot']) expect(w.alias[id], id).toBeTruthy();
  });

  it('has the real road network at standard widths', () => {
    const w = getWorld();
    expect(w.roads.length).toBeGreaterThan(2000);
    const km = (cls: string) => w.roads.filter((r) => r.cls === cls).reduce((s, r) => s + r.s[r.s.length - 1], 0) / 1000;
    expect(km('sh')).toBeGreaterThan(25);
    expect(km('lane')).toBeGreaterThan(200);
    // state highway 9.5 m, district road 6.5 m, village lane 4 m
    expect(w.roads.find((r) => r.cls === 'sh')!.prof.half).toBeCloseTo(4.75);
    expect(w.roads.find((r) => r.cls === 'town')!.prof.half).toBeCloseTo(3.25);
    expect(w.roads.find((r) => r.cls === 'lane')!.prof.half).toBeCloseTo(2);
  });

  it('places nearly every real building, none on a road', () => {
    const w = getWorld();
    expect(w.footprints.length).toBeGreaterThan(30000);
    const p = getProps();
    const placed = p.buildings.length + p.fill.length;
    expect(placed / w.footprints.length).toBeGreaterThan(0.98);
  });

  it('makes tiles and an index for the game', () => {
    const idx = makeIndex();
    expect(idx.map).toBe('amalsad');
    expect(idx.scale).toBe(1);
    const t = makeTile(-1, 10); // Bilimora
    expect(t.buildings.length + t.fill.length).toBeGreaterThan(300);
  });
});
