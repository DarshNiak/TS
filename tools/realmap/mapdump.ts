// Dump the game's map (what the game draws: roads, the buildings and trees as placed, water,
// railway, places, landmarks) to JSON for tools/realmap/sheets.py, which draws the large map
// sheets to mark buildings on. Run from the repo root:
//   node_modules/.bin/rolldown tools/realmap/mapdump.ts --platform node --format esm -o /tmp/mapdump.mjs
//   node /tmp/mapdump.mjs tools/realmap/cache/mapdump.json
import { writeFileSync } from 'node:fs';
import { WORLD } from '../../src/data/map';
import { getWorld } from '../../src/world/pipeline';
import { getProps } from '../../src/world/tiles';

const out = process.argv[2] ?? 'tools/realmap/cache/mapdump.json';
const w = getWorld();
const p = getProps();
const r1 = (v: number) => Math.round(v * 10) / 10;
const line = (pts: { x: number; z: number }[]) => pts.map((q) => [r1(q.x), r1(q.z)]);
const trees: number[][] = [];
for (let i = 0; i < w.trees.length; i += 4) trees.push([r1(w.trees[i]), r1(w.trees[i + 1]), r1(w.trees[i + 3])]);
writeFileSync(out, JSON.stringify({
  origin: WORLD.origin,
  scale: WORLD.scale,
  bounds: w.bounds,
  roads: w.roads.map((r) => ({ id: r.id, cls: r.cls, ref: r.ref ?? '', name: r.names.en, half: r.prof.half, pts: line(r.pts) })),
  rail: w.rail.map(line),
  water: w.water.map(line),
  sea: w.sea.map(line),
  // as placed in the game: x, z, base height, width, depth, height, rotation, colour code (style << 4 | shade)
  buildings: [...p.buildings, ...p.fill].map((b) => b.map(r1)),
  // x, z, crown radius
  trees,
  places: w.places.map((q) => ({ id: q.id, name: q.names.en, kind: q.kind, x: r1(q.x), z: r1(q.z) })),
  landmarks: w.landmarks.map((l) => ({ k: l.k, x: r1(l.x), z: r1(l.z) })),
}));
console.log(`${out}: ${w.roads.length} roads, ${p.buildings.length + p.fill.length} buildings, ${trees.length} trees`);
