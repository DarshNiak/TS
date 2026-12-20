// World pipeline, stage 1: from real map data (src/data/real/<map>.json, made by
// tools/realmap from Overture Maps / OpenStreetMap) to a finished road network and terrain
// model, at the active map's scale (see src/data/navsari.ts). Roads are projected, their corners rounded to a radius a truck can take, joined
// at junction nodes, and raised onto bridges where they cross water. The terrain is a function
// of position: a low coastal plain, the sea, rivers and ponds carved below the water line,
// flattened corridors under the roads, the depot and the port. Deterministic: the same data
// gives the same world. Runs in Node only (the build, the dev server and tests); the browser
// gets the finished tiles. Stage 2 (src/world/tiles.ts) cuts this into 1 km tiles.
import { readFileSync } from 'node:fs';
import { activeMap, WORLD, type LatLon, type MapId, type Names, type PlaceSrc, type RoadClass } from '../data/navsari';
import { YARD } from '../data/yard';
import { unb64 } from './codec';
import { fbm, lengths, lerp, nearestOnLine, project, resample, SegmentGrid, smoothstep, type P2 } from './geo';
import { GROUND, PROFILES, RANK, STEP, UNDER, VERGE, type RoadProfile } from './profiles';

export { GROUND, PROFILES, RANK, STEP, UNDER, VERGE };
export type { RoadProfile };

/** Bridge deck height above the water, and the steepest ramp. */
const DECK = WORLD.water + 4.6;
const GRADE = 0.04;

export interface Road {
  id: string;
  cls: RoadClass;
  ref?: string;
  names: Names;
  prof: RoadProfile;
  pts: P2[];
  /** distance along the road at each sample */
  s: number[];
  /** road surface height at each sample */
  y: number[];
  /** sample ranges that are bridge decks (with parapets) */
  bridges: { i0: number; i1: number }[];
  /** per sample: on a bridge deck (no earth under it) */
  deck: Uint8Array;
  /** node id at each end */
  from: string;
  to: string;
}

export interface Node {
  id: string;
  x: number;
  z: number;
  y: number;
  /** radius of the paved junction disc (0 = none) */
  r: number;
  /** arms: road and sample index at the node */
  arms: { road: string; i: number }[];
  /** 'edge' = the road leaves the map here; 'end' = a dead end */
  kind: 'junction' | 'end' | 'edge';
}

export interface Port {
  /** centre of the paved area, its axis along the quay (unit), and half sizes; v (inland) is (-az, ax) */
  x: number; z: number; ax: number; az: number; halfLen: number; halfDepth: number; y: number;
}

export interface Place extends PlaceSrc { x: number; z: number }

/** Land use classes from the data. */
export const LANDUSE = { none: 0, industry: 1, commerce: 2, park: 3, trees: 4 } as const;

/** A real building footprint (one of its fitted rectangles), in game metres. */
export interface Footprint {
  x: number; z: number; w: number; d: number; rot: number;
  /** estimated storeys (sheds: a height in storeys) */
  floors: number;
  /** 0 house, 1 shop, 2 shed (see BUILDING_STYLE in tiles.ts) */
  style: number;
}

export interface World {
  /** which map this is */
  map: MapId;
  /** real building footprints (1:1 maps); empty where buildings follow the town density */
  footprints: Footprint[];
  places: Place[];
  roads: Road[];
  nodes: Node[];
  /** railway lines, points every 8 m */
  rail: P2[][];
  /** sea and inland water outlines (simplified, for the map) */
  sea: P2[][];
  water: P2[][];
  port: Port | null;
  toll: { road: string; i: number; x: number; z: number; names: Names } | null;
  bounds: { x0: number; x1: number; z0: number; z1: number };
  /** tiles that exist */
  tiles: [number, number][];
  /** place id (and 'depot') to the node a route to it ends at */
  alias: Record<string, string>;
  /** base height (the plain), m */
  baseHeight(x: number, z: number): number;
  /** the finished terrain height, m */
  terrain(x: number, z: number): number;
  /** ground class for colouring, see GROUND */
  ground(x: number, z: number): number;
  /** signed distance to the sea, m (positive on land) */
  coastDist(x: number, z: number): number;
  /** signed distance to rivers, ponds and the sea, m (positive on land) */
  waterDist(x: number, z: number): number;
  /** share of the ground covered by buildings in the real town, 0..1 */
  density(x: number, z: number): number;
  /** typical number of floors there (0 = unknown) */
  floors(x: number, z: number): number;
  landuse(x: number, z: number): number;
  /** within a paved yard (depot or port), with a margin */
  inYard(x: number, z: number, margin: number): boolean;
  roadGrid: SegmentGrid<Road>;
  /** nodes within r of a point */
  nodesNear(x: number, z: number, r: number, visit: (n: Node, d: number) => void): void;
}

interface RealData {
  bounds: { south: number; north: number; west: number; east: number };
  scale: number;
  q: number;
  depot: LatLon;
  depotRoad: LatLon;
  roads: { cls: RoadClass; ref: string | null; name: string | null; oneway: boolean; a: string; b: string; p: number[] }[];
  rail: number[][];
  sea: number[][][];
  water: number[][][];
  landuse: Record<string, number[][][]>;
  buildings: { cell: number; nx: number; nz: number; north: number; west: number; cover: string; floors: string };
  /** 1:1 maps: footprint rectangles, 7 numbers each: Δlat, Δlon (1/q degrees), w, d (dm), rot (mrad), floors × 10, style */
  footprints?: number[];
}

const cached = new Map<MapId, World>();
/** The finished world of the active map (built once per map). */
export function getWorld(): World {
  const id = activeMap().id;
  let w = cached.get(id);
  if (!w) cached.set(id, (w = buildWorld(JSON.parse(readFileSync(`src/data/real/${id}.json`, 'utf8')) as RealData)));
  return w;
}

// ------------------------------------------------------------------ decoding

function decode(p: number[], q: number): P2[] {
  const out: P2[] = [];
  let lat = 0, lon = 0;
  for (let i = 0; i < p.length; i += 2) {
    lat += p[i]; lon += p[i + 1];
    out.push(project([lat / q, lon / q]));
  }
  return out;
}

const NH_HI = 'राष्ट्रीय राजमार्ग', NH_GU = 'રાષ્ટ્રીય ધોરીમાર્ગ', SH_HI = 'राज्य राजमार्ग', SH_GU = 'રાજ્ય ધોરીમાર્ગ';

function namesOf(cls: RoadClass, ref: string | null, name: string | null): Names {
  const num = ref?.split(' ')[1];
  if (ref && !name) {
    if (ref.startsWith('NH')) return { en: `National Highway ${num}`, hi: `${NH_HI} ${num}`, gu: `${NH_GU} ${num}` };
    return { en: `State Highway ${num}`, hi: `${SH_HI} ${num}`, gu: `${SH_GU} ${num}` };
  }
  if (name) return { en: name, hi: name, gu: name };
  const generic: Record<RoadClass, Names> = {
    nh: { en: 'Highway', hi: 'राजमार्ग', gu: 'ધોરીમાર્ગ' },
    major: { en: 'Main Road', hi: 'मुख्य मार्ग', gu: 'મુખ્ય માર્ગ' },
    sh: { en: 'District Road', hi: 'जिला मार्ग', gu: 'જિલ્લા માર્ગ' },
    town: { en: 'Street', hi: 'गली', gu: 'શેરી' },
    lane: { en: 'Lane', hi: 'गली', gu: 'ગલી' },
  };
  return generic[cls];
}

// ------------------------------------------------------------------ polylines

/** Douglas–Peucker simplification (ends kept). */
function simplify(pts: P2[], tol: number): P2[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const A = pts[a], B = pts[b];
    const dx = B.x - A.x, dz = B.z - A.z, L = Math.hypot(dx, dz);
    let best = -1, bd = tol;
    for (let i = a + 1; i < b; i++) {
      const d = L < 1e-9 ? Math.hypot(pts[i].x - A.x, pts[i].z - A.z) : Math.abs((pts[i].x - A.x) * dz - (pts[i].z - A.z) * dx) / L;
      if (d > bd) { bd = d; best = i; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Round every corner with an arc of radius up to R (less where the legs are short). */
function fillet(pts: P2[], R: number): P2[] {
  if (pts.length < 3) return pts.slice();
  const out: P2[] = [pts[0]];
  // each leg gives at most half its length to each of its two corners (all of it at the ends)
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const l1 = Math.hypot(b.x - a.x, b.z - a.z), l2 = Math.hypot(c.x - b.x, c.z - b.z);
    if (l1 < 1e-6 || l2 < 1e-6) continue;
    const u = { x: (b.x - a.x) / l1, z: (b.z - a.z) / l1 }, v = { x: (c.x - b.x) / l2, z: (c.z - b.z) / l2 };
    const turn = Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.z * v.z)));
    if (turn < 0.02 || turn > 3.0) { out.push(b); continue; }
    const tanHalf = Math.tan(turn / 2);
    const t = Math.min(R * tanHalf, l1 * (i === 1 ? 0.9 : 0.5), l2 * (i === pts.length - 2 ? 0.9 : 0.5));
    const r = t / tanHalf;
    const p0 = { x: b.x - u.x * t, z: b.z - u.z * t };
    // centre: from p0, perpendicular to u towards the inside of the turn
    const cross = u.x * v.z - u.z * v.x;
    const nx = cross > 0 ? -u.z : u.z, nz = cross > 0 ? u.x : -u.x;
    const cx = p0.x + nx * r, cz = p0.z + nz * r;
    const n = Math.max(2, Math.ceil((turn * r) / 1.5));
    const a0 = Math.atan2(p0.z - cz, p0.x - cx);
    const dir = cross > 0 ? 1 : -1;
    for (let k = 0; k <= n; k++) {
      const ang = a0 + dir * turn * (k / n);
      out.push({ x: cx + Math.cos(ang) * r, z: cz + Math.sin(ang) * r });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// ------------------------------------------------------------------ rasters

/** A grid over the map (values at cell centres) with bilinear sampling. */
class Raster {
  readonly data: Float32Array;
  constructor(readonly x0: number, readonly z0: number, readonly cell: number, readonly nx: number, readonly nz: number) {
    this.data = new Float32Array(nx * nz);
  }
  sample(x: number, z: number): number {
    const fx = Math.min(this.nx - 1.001, Math.max(0, (x - this.x0) / this.cell - 0.5));
    const fz = Math.min(this.nz - 1.001, Math.max(0, (z - this.z0) / this.cell - 0.5));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const d = this.data, n = this.nx, k = j * n + i;
    return (d[k] * (1 - u) + d[k + 1] * u) * (1 - v) + (d[k + n] * (1 - u) + d[k + n + 1] * u) * v;
  }
  at(x: number, z: number): number {
    const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return 0;
    return this.data[j * this.nx + i];
  }
}

/** Fill polygons (rings, even-odd) into a grid, sampling cell centres. */
function fill(rings: P2[][], x0: number, z0: number, cell: number, nx: number, nz: number, value = 1, into?: Uint8Array): Uint8Array {
  const out = into ?? new Uint8Array(nx * nz);
  const edges: [number, number, number, number][] = [];
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    if (a.z !== b.z) edges.push([a.x, a.z, b.x, b.z]);
  }
  const rows: number[][] = Array.from({ length: nz }, () => []);
  edges.forEach((e, k) => {
    const j0 = Math.max(0, Math.ceil((Math.min(e[1], e[3]) - z0) / cell - 0.5)), j1 = Math.min(nz - 1, Math.floor((Math.max(e[1], e[3]) - z0) / cell - 0.5));
    for (let j = j0; j <= j1; j++) rows[j].push(k);
  });
  const xs: number[] = [];
  for (let j = 0; j < nz; j++) {
    const z = z0 + (j + 0.5) * cell;
    xs.length = 0;
    for (const k of rows[j]) {
      const [ax, az, bx, bz] = edges[k];
      if ((az <= z) !== (bz <= z)) xs.push(ax + ((z - az) / (bz - az)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - x0) / cell - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / cell - 0.5));
      for (let i = i0; i <= i1; i++) out[j * nx + i] = value;
    }
  }
  return out;
}

/** Squared distance transform (Felzenszwalb–Huttenlocher), in cells, to the cells equal to `want`. */
function edt(src: Uint8Array, nx: number, nz: number, want: number): Float32Array {
  const INF = 1e20;
  const g = new Float64Array(nx * nz);
  for (let k = 0; k < g.length; k++) g[k] = src[k] === want ? 0 : INF;
  const n = Math.max(nx, nz);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), zz = new Float64Array(n + 1);
  const pass = (len: number) => {
    let k = 0;
    v[0] = 0; zz[0] = -INF; zz[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= zz[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; zz[k] = s; zz[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (zz[k + 1] < q) k++;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) f[j] = g[j * nx + i];
    pass(nz);
    for (let j = 0; j < nz; j++) g[j * nx + i] = d[j];
  }
  const out = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) f[i] = g[j * nx + i];
    pass(nx);
    for (let i = 0; i < nx; i++) out[j * nx + i] = Math.min(d[i], 1e12);
  }
  return out;
}

/** Signed distance field (positive outside the polygons) on a grid. */
function sdf(rings: P2[][], x0: number, z0: number, cell: number, nx: number, nz: number): Raster {
  const mask = fill(rings, x0, z0, cell, nx, nz);
  const toWater = edt(mask, nx, nz, 1), toLand = edt(mask, nx, nz, 0);
  const r = new Raster(x0, z0, cell, nx, nz);
  for (let k = 0; k < mask.length; k++) r.data[k] = mask[k] ? -(Math.sqrt(toLand[k]) - 0.5) * cell : (Math.sqrt(toWater[k]) - 0.5) * cell;
  return r;
}

// ------------------------------------------------------------------ the world

function buildWorld(data: RealData): World {
  const Q = data.q;
  const MAP = activeMap();
  const BOUNDS = MAP.bounds;
  const b0 = project([BOUNDS.north, BOUNDS.west]), b1 = project([BOUNDS.south, BOUNDS.east]);
  const bounds = { x0: b0.x, x1: b1.x, z0: b0.z, z1: b1.z };
  const dep = project(data.depot);
  if (Math.hypot(dep.x, dep.z) > 1) throw new Error(`WORLD.origin must be the depot ${data.depot} (is ${WORLD.origin})`);

  // ---- water: signed distance to the sea, and to all water (rivers, ponds, sea) ----
  const sea = data.sea.flatMap((poly) => poly.map((ring) => decode(ring, Q)));
  const inland = data.water.flatMap((poly) => poly.map((ring) => decode(ring, Q)));
  const pad = 200;
  const SC = 8, WC = 4;
  const gx0 = bounds.x0 - pad, gz0 = bounds.z0 - pad;
  const W = bounds.x1 - bounds.x0 + 2 * pad, H = bounds.z1 - bounds.z0 + 2 * pad;
  const seaF = sdf(sea, gx0, gz0, SC, Math.ceil(W / SC), Math.ceil(H / SC));
  const waterF = sdf([...sea, ...inland], gx0, gz0, WC, Math.ceil(W / WC), Math.ceil(H / WC));
  const coastDist = (x: number, z: number) => seaF.sample(x, z);
  const waterDist = (x: number, z: number) => waterF.sample(x, z);

  // ---- land use and town density ----
  const LC = 8;
  const lnx = Math.ceil(W / LC), lnz = Math.ceil(H / LC);
  const luMask = new Uint8Array(lnx * lnz);
  for (const [k, v] of [['trees', LANDUSE.trees], ['park', LANDUSE.park], ['commerce', LANDUSE.commerce], ['industry', LANDUSE.industry]] as const) {
    const rings = (data.landuse[k] ?? []).flatMap((poly) => poly.map((ring) => decode(ring, Q)));
    fill(rings, gx0, gz0, LC, lnx, lnz, v, luMask);
  }
  const landuse = (x: number, z: number) => {
    const i = Math.floor((x - gx0) / LC), j = Math.floor((z - gz0) / LC);
    return i < 0 || j < 0 || i >= lnx || j >= lnz ? 0 : luMask[j * lnx + i];
  };
  const B = data.buildings;
  const bc = B.cell * WORLD.scale;
  const bo = project([B.north, B.west]);
  const cover = new Raster(bo.x, bo.z, bc, B.nx, B.nz);
  const floorsR = new Raster(bo.x, bo.z, bc, B.nx, B.nz);
  {
    const c = unb64(B.cover), f = unb64(B.floors);
    for (let k = 0; k < B.nx * B.nz; k++) { cover.data[k] = (c[k] / 255) ** 2; floorsR.data[k] = f[k]; }
  }
  const density = (x: number, z: number) => cover.sample(x, z);
  const floors = (x: number, z: number) => floorsR.at(x, z);

  const baseHeight = (x: number, z: number) => {
    const nat = 0.6 + 3.0 * fbm(x / 1600, z / 1600, 3, 2);
    let h = lerp(0.35, nat, smoothstep(-20, 350, coastDist(x, z)));
    h = lerp(0, h, smoothstep(150, 550, Math.hypot(x, z)));
    return h;
  };

  // ---- roads: projected, with the depot lane spliced in ----
  interface Src { cls: RoadClass; ref?: string; names: Names; a: string; b: string; pts: P2[] }
  const srcs: Src[] = data.roads.map((r) => ({ cls: r.cls, ref: r.ref ?? undefined, names: namesOf(r.cls, r.ref, r.name), a: r.a, b: r.b, pts: decode(r.p, Q) }));
  // shared ends meet exactly
  const ends = new Map<string, { x: number; z: number; n: number }>();
  for (const s of srcs) for (const [id, p] of [[s.a, s.pts[0]], [s.b, s.pts[s.pts.length - 1]]] as [string, P2][]) {
    const e = ends.get(id) ?? { x: 0, z: 0, n: 0 };
    e.x += p.x; e.z += p.z; e.n++;
    ends.set(id, e);
  }
  // ends that lie on top of each other (under 2 m apart) are one junction
  const same = new Map<string, string>();
  {
    const cell = new Map<string, string[]>();
    const ck = (x: number, z: number) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`;
    for (const [id, e] of ends) {
      const x = e.x / e.n, z = e.z / e.n;
      let to = id;
      for (let dx = -1; dx <= 1 && to === id; dx++) for (let dz = -1; dz <= 1 && to === id; dz++) {
        for (const o of cell.get(ck(x + dx * 4, z + dz * 4)) ?? []) {
          const f = ends.get(o)!;
          if (Math.hypot(f.x / f.n - x, f.z / f.n - z) < 2 && !id.startsWith('e') && !o.startsWith('e')) { to = same.get(o) ?? o; break; }
        }
      }
      if (to !== id) same.set(id, to);
      const k = ck(x, z);
      const l = cell.get(k) ?? [];
      l.push(id);
      cell.set(k, l);
    }
  }
  for (const s of srcs) { s.a = same.get(s.a) ?? s.a; s.b = same.get(s.b) ?? s.b; }
  for (const s of srcs) {
    const a = ends.get(s.a)!, b = ends.get(s.b)!;
    s.pts[0] = { x: a.x / a.n, z: a.z / a.n };
    s.pts[s.pts.length - 1] = { x: b.x / b.n, z: b.z / b.n };
  }
  // drop what merging left as a dot, and spurs that go out and come back to the same junction
  for (let k = srcs.length - 1; k >= 0; k--) {
    const s = srcs[k];
    if (s.a !== s.b) continue;
    const far = Math.max(...s.pts.map((p) => Math.hypot(p.x - s.pts[0].x, p.z - s.pts[0].z)));
    if (far < 25) srcs.splice(k, 1);
  }
  // the depot lane: from the gate south to the nearest proper road, which is split there
  {
    const gate: P2 = { x: 0, z: YARD.apron.z1 };
    const target = project(data.depotRoad);
    let best = -1, bn = { d: Infinity, i: 0, t: 0, x: 0, z: 0 };
    srcs.forEach((s, k) => {
      if (s.cls === 'lane') return;
      const n = nearestOnLine(s.pts, target.x, target.z);
      if (n.d < bn.d) { bn = n; best = k; }
    });
    const s = srcs[best];
    const L = lengths(s.pts), at = L[bn.i] + bn.t * (L[bn.i + 1] - L[bn.i]), total = L[L.length - 1];
    let join: string;
    let jp: P2;
    if (at < 15) { join = s.a; jp = s.pts[0]; }
    else if (total - at < 15) { join = s.b; jp = s.pts[s.pts.length - 1]; }
    else {
      join = 'depot-j';
      jp = { x: bn.x, z: bn.z };
      const first = [...s.pts.slice(0, bn.i + 1), jp], second = [jp, ...s.pts.slice(bn.i + 1)];
      srcs.splice(best, 1, { ...s, b: join, pts: first }, { ...s, a: join, pts: second });
    }
    srcs.push({ cls: 'town', names: { en: 'RTE Depot', hi: 'आरटीई डिपो', gu: 'આરટીઈ ડેપો' }, a: 'depot', b: join, pts: [gate, { x: gate.x, z: gate.z + 12 }, jp] });
  }

  const roads: Road[] = srcs.map((s, k) => {
    const prof = PROFILES[s.cls];
    let pts = fillet(simplify(s.pts.filter((p, i) => i === 0 || Math.hypot(p.x - s.pts[i - 1].x, p.z - s.pts[i - 1].z) > 0.05), 0.6), prof.minRadius);
    pts = pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) > 0.05);
    pts = resample(pts, STEP);
    pts[0] = { ...s.pts[0] };
    pts[pts.length - 1] = { ...s.pts[s.pts.length - 1] };
    return {
      id: s.a === 'depot' ? 'depot-lane' : `r${k}`, cls: s.cls, ref: s.ref, names: s.names, prof, pts, s: lengths(pts),
      y: pts.map((p) => baseHeight(p.x, p.z) + WORLD.lift), bridges: [], deck: new Uint8Array(pts.length), from: s.a, to: s.b,
    };
  });
  const byId = new Map(roads.map((r) => [r.id, r]));

  // ---- junction nodes ----
  const nodeMap = new Map<string, Node>();
  for (const r of roads) for (const [id, i] of [[r.from, 0], [r.to, r.pts.length - 1]] as [string, number][]) {
    let n = nodeMap.get(id);
    if (!n) nodeMap.set(id, (n = { id, x: r.pts[i].x, z: r.pts[i].z, y: 0, r: 0, arms: [], kind: 'junction' }));
    n.arms.push({ road: r.id, i });
  }
  const nodes = [...nodeMap.values()];
  for (const n of nodes) {
    const arms = n.arms.map((a) => byId.get(a.road)!);
    const halfMax = Math.max(...arms.map((r) => r.prof.half));
    n.kind = n.id.startsWith('e') ? 'edge' : n.arms.length === 1 ? 'end' : 'junction';
    if (n.id === 'depot' || n.kind === 'edge') n.r = 0;
    else if (n.arms.length >= 3) n.r = halfMax + 4;
    else if (n.arms.length === 2) n.r = arms[0].cls === arms[1].cls ? halfMax : halfMax + 0.5;
    else n.r = halfMax + 1.5;
    n.y = baseHeight(n.x, n.z) + WORLD.lift;
  }

  // ---- bridges: where a road crosses water for more than a few metres ----
  for (const r of roads) {
    const n = r.pts.length;
    const wet = r.pts.map((p) => waterDist(p.x, p.z) < 3);
    const ext = Math.ceil((r.prof.half + 14) / STEP);
    for (let i = 0; i < n; i++) {
      if (!wet[i]) continue;
      let j = i;
      while (j + 1 < n && wet[j + 1]) j++;
      const len = (j - i + 1) * STEP;
      if (len >= 3 * STEP && len < 1200) {
        const i0 = Math.max(0, i - ext), i1 = Math.min(n - 1, j + ext);
        for (let k = i0; k <= i1; k++) { r.y[k] = Math.max(r.y[k], DECK + WORLD.lift); r.deck[k] = 1; }
        r.bridges.push({ i0, i1 });
      }
      i = j;
    }
  }
  // ramps: nothing steeper than GRADE, and every road meets its nodes at the node's height
  const relax = () => {
    for (let iter = 0, changed = true; changed && iter < 300; iter++) {
      changed = false;
      for (const r of roads) {
        const a = nodeMap.get(r.from)!, b = nodeMap.get(r.to)!, last = r.pts.length - 1;
        // flat across the junction disc: every sample on it at the node's height
        for (let i = 0; i <= last && r.s[i] <= a.r; i++) {
          if (r.y[i] > a.y + 1e-6) { a.y = r.y[i]; changed = true; }
          r.y[i] = a.y;
        }
        for (let i = last; i >= 0 && r.s[last] - r.s[i] <= b.r; i--) {
          if (r.y[i] > b.y + 1e-6) { b.y = r.y[i]; changed = true; }
          r.y[i] = b.y;
        }
        for (let i = 1; i <= last; i++) r.y[i] = Math.max(r.y[i], r.y[i - 1] - GRADE * (r.s[i] - r.s[i - 1]));
        for (let i = last - 1; i >= 0; i--) r.y[i] = Math.max(r.y[i], r.y[i + 1] - GRADE * (r.s[i + 1] - r.s[i]));
        if (r.y[0] > a.y + 1e-6) { a.y = r.y[0]; changed = true; }
        if (r.y[last] > b.y + 1e-6) { b.y = r.y[last]; changed = true; }
      }
    }
    for (const r of roads) {
      r.y[0] = nodeMap.get(r.from)!.y;
      r.y[r.pts.length - 1] = nodeMap.get(r.to)!.y;
    }
  };
  relax();
  // round the kinks at the top and foot of each ramp (vertical curves), then make it all meet again
  for (const r of roads) {
    const base = r.pts.map((p) => baseHeight(p.x, p.z) + WORLD.lift);
    const raised = r.y.map((v, i) => v > base[i] + 1e-6);
    if (!raised.some(Boolean)) continue;
    const k = 6, src = r.y.slice(), n = src.length;
    for (let i = 1; i < n - 1; i++) {
      let near = false;
      for (let j = Math.max(0, i - k); j <= Math.min(n - 1, i + k) && !near; j++) near = raised[j];
      if (!near) continue;
      const kk = Math.min(k, i, n - 1 - i);
      let sum = 0;
      for (let j = i - kk; j <= i + kk; j++) sum += src[j];
      r.y[i] = Math.max(sum / (2 * kk + 1), src[i]);
    }
  }
  relax();

  const roadGrid = new SegmentGrid<Road>(32);
  for (const r of roads) for (let i = 0; i < r.pts.length - 1; i++) roadGrid.add(r.pts[i].x, r.pts[i].z, r.pts[i + 1].x, r.pts[i + 1].z, r, i);
  const NC = 64;
  const nodeCells = new Map<number, Node[]>();
  const nkey = (cx: number, cz: number) => (cx + 4096) * 8192 + (cz + 4096);
  for (const n of nodes) {
    const k = nkey(Math.floor(n.x / NC), Math.floor(n.z / NC));
    let l = nodeCells.get(k);
    if (!l) nodeCells.set(k, (l = []));
    l.push(n);
  }
  const nodesNear = (x: number, z: number, r: number, visit: (n: Node, d: number) => void) => {
    for (let cx = Math.floor((x - r) / NC); cx <= Math.floor((x + r) / NC); cx++)
      for (let cz = Math.floor((z - r) / NC); cz <= Math.floor((z + r) / NC); cz++)
        for (const n of nodeCells.get(nkey(cx, cz)) ?? []) {
          const d = Math.hypot(n.x - x, n.z - z);
          if (d <= r) visit(n, d);
        }
  };

  // ---- places, and the nodes routes to them end at ----
  const places: Place[] = MAP.places.map((p) => ({ ...p, ...project(p.at) }));
  const alias: Record<string, string> = { depot: 'depot' };
  for (const p of places) {
    let best: Node | null = null, bd = Infinity;
    for (const n of nodes) {
      const d = Math.hypot(n.x - p.x, n.z - p.z);
      if (d >= bd) continue;
      if (p.beyondKm) {
        // the map edge nearest the place, on its biggest road there (the NH where it has one)
        if (n.kind !== 'edge') continue;
        const cls = byId.get(n.arms[0].road)!.cls;
        const hasNh = nodes.some((m) => m.kind === 'edge' && byId.get(m.arms[0].road)!.cls === 'nh');
        if (hasNh ? cls === 'nh' : cls !== 'lane') { best = n; bd = d; }
      } else if (n.kind === 'junction' && n.arms.length >= 3 && n.arms.some((a) => byId.get(a.road)!.cls !== 'lane')) { best = n; bd = d; }
    }
    if (best) alias[p.id] = best.id;
  }

  // ---- the depot pad ----
  const rect = (r: { x0: number; x1: number; z0: number; z1: number }, x: number, z: number) => Math.hypot(Math.max(0, r.x0 - x, x - r.x1), Math.max(0, r.z0 - z, z - r.z1));
  const depotDist = (x: number, z: number) => Math.min(rect(YARD.pad, x, z), rect(YARD.apron, x, z));

  /** nearest road (by distance beyond its half width): surface height and distance; bridge decks skipped unless asked */
  const nearRoad = (x: number, z: number, decks = false) => {
    let by = 0, bdist = 0, bhalf = 0, bover = Infinity;
    roadGrid.near(x, z, 52, (r, i, t, d) => {
      if (!decks && r.deck[i] && r.deck[i + 1]) return;
      const over = d - r.prof.half;
      if (over >= bover) return;
      bover = over; bdist = d; bhalf = r.prof.half; by = lerp(r.y[i], r.y[i + 1], t);
    });
    return bover === Infinity ? null : { y: by, d: bdist, half: bhalf, over: bover };
  };

  // ---- Hazira port: a paved yard on the shore near the port, clear of roads ----
  const portPlace = MAP.port ? places.find((p) => p.id === MAP.port) : undefined;
  const port = portPlace ? findPort(portPlace, coastDist, waterDist, roadGrid, baseHeight) : null;
  const portDist = (x: number, z: number) => {
    if (!port) return Infinity;
    const dx = x - port.x, dz = z - port.z;
    const u = dx * port.ax + dz * port.az, v = -dx * port.az + dz * port.ax;
    return Math.hypot(Math.max(0, Math.abs(u) - port.halfLen), Math.max(0, Math.abs(v) - port.halfDepth));
  };
  const inYard = (x: number, z: number, margin: number) => depotDist(x, z) < margin || portDist(x, z) < margin;

  // ---- toll plaza on NH 48: the sample nearest the real plaza, clear of junctions ----
  let toll: World['toll'] = null;
  const TOLL = MAP.toll;
  if (TOLL) {
    const tp = project(TOLL.at);
    let bd = 1500;
    for (const r of roads) {
      if (r.cls !== 'nh' || r.ref !== TOLL.ref) continue;
      for (let i = 30; i < r.pts.length - 30; i++) {
        const d = Math.hypot(r.pts[i].x - tp.x, r.pts[i].z - tp.z);
        if (d >= bd || r.deck[i]) continue;
        let clear = true;
        nodesNear(r.pts[i].x, r.pts[i].z, 110, () => { clear = false; });
        if (clear) { bd = d; toll = { road: r.id, i, x: r.pts[i].x, z: r.pts[i].z, names: TOLL.names }; }
      }
    }
  }

  const natural = (x: number, z: number) => {
    const cd = coastDist(x, z);
    const h = baseHeight(x, z);
    if (cd < 0) return lerp(h, -4.5, smoothstep(0, 150, -cd));
    const detail = (fbm(x / 230, z / 230, 5, 3) - 0.5) * 1.1 * smoothstep(150, 400, Math.hypot(x, z));
    let t = h + detail * smoothstep(0, 200, cd);
    // rivers and ponds: carved below the water line, with muddy banks
    const wd = waterDist(x, z);
    if (wd < 22) {
      const bed = wd < 0 ? WORLD.water - 0.6 - Math.min(2.2, -wd * 0.3) : lerp(WORLD.water - 0.6, t, smoothstep(0, 22, wd));
      if (bed < t) t = bed;
    }
    return t;
  };

  const terrain = (x: number, z: number) => {
    let t = natural(x, z);
    // roads: flat beside the paving, then blend back to the land
    const r = nearRoad(x, z);
    if (r) {
      const flat = r.half + 12;
      t = lerp(r.y - UNDER, t, smoothstep(flat, flat + 26, r.d));
    }
    if (!r || r.d >= r.half + 12) {
      let best: Node | null = null, bo = Infinity;
      nodesNear(x, z, 60, (n, d) => { if (n.r > 0 && d - n.r < bo) { bo = d - n.r; best = n; } });
      if (best && bo < 40) t = lerp((best as Node).y - UNDER, t, smoothstep(14, 40, bo));
    }
    // the depot and the port are flat paved yards
    const dd = depotDist(x, z);
    if (dd < 24) t = lerp(-UNDER + WORLD.lift - 0.02, t, smoothstep(3, 24, dd));
    if (port) {
      const pd = portDist(x, z);
      if (pd < 30) t = lerp(port.y - UNDER, t, smoothstep(0, 30, pd));
    }
    return t;
  };

  const ground = (x: number, z: number) => {
    if (depotDist(x, z) < 2 || portDist(x, z) < 2) return GROUND.concrete;
    const cd = coastDist(x, z);
    if (cd < 30) return GROUND.sand;
    if (waterDist(x, z) < 6) return GROUND.mud;
    const r = nearRoad(x, z, true);
    if (r && r.over < VERGE + 3) return GROUND.dirt;
    const lu = landuse(x, z);
    if (lu === LANDUSE.industry) return GROUND.concrete;
    if (lu === LANDUSE.commerce) return GROUND.town;
    if (lu === LANDUSE.park) return GROUND.park;
    if (lu === LANDUSE.trees) return GROUND.orchard;
    if (density(x, z) > 0.1) return GROUND.town;
    if (r && r.over < 14) return GROUND.grass;
    // fields: a rotated patchwork of plots
    const u = x * 0.94 + z * 0.34, v = -x * 0.34 + z * 0.94;
    const cell = Math.floor(u / 40) * 7919 + Math.floor(v / 28) * 104729;
    const k = ((cell * 2654435761) >>> 0) / 4294967296;
    return k < 0.38 ? GROUND.cropGreen : k < 0.62 ? GROUND.cropDry : GROUND.grass;
  };

  // tiles: every 1 km square of the box that is not open sea
  const tiles: [number, number][] = [];
  const T = WORLD.tile;
  for (let tx = Math.floor(bounds.x0 / T); tx <= Math.floor((bounds.x1 - 1) / T); tx++)
    for (let tz = Math.floor(bounds.z0 / T); tz <= Math.floor((bounds.z1 - 1) / T); tz++) {
      let land = false;
      for (let i = 0; i <= 8 && !land; i++) for (let j = 0; j <= 8 && !land; j++) land = coastDist(tx * T + (i * T) / 8, tz * T + (j * T) / 8) > -250;
      if (land) tiles.push([tx, tz]);
    }

  const outline = (rings: P2[][], tol: number, minArea: number) => rings.map((r) => simplify([...r, r[0]], tol)).filter((r) => {
    let a = 0;
    for (let i = 0; i < r.length - 1; i++) a += r[i].x * r[i + 1].z - r[i + 1].x * r[i].z;
    return Math.abs(a / 2) > minArea;
  });

  // ---- real building footprints (1:1 maps) ----
  const footprints: Footprint[] = [];
  if (data.footprints) {
    const f = data.footprints;
    let lat = 0, lon = 0;
    for (let k = 0; k < f.length; k += 7) {
      lat += f[k]; lon += f[k + 1];
      const p = project([lat / Q, lon / Q]);
      footprints.push({ x: p.x, z: p.z, w: (f[k + 2] / 10) * WORLD.scale, d: (f[k + 3] / 10) * WORLD.scale, rot: f[k + 4] / 1000, floors: f[k + 5] / 10, style: f[k + 6] });
    }
  }

  return {
    map: MAP.id, footprints,
    places, roads, nodes, rail: data.rail.map((p) => resample(decode(p, Q), 8)),
    sea: outline(sea, 6, 4000), water: outline(inland, 3, 300),
    port, toll, bounds, tiles, alias,
    baseHeight, terrain, ground, coastDist, waterDist, density, floors, landuse, inYard, roadGrid, nodesNear,
  };
}

/** A container yard by the water near Hazira: land, no roads on it, the quay side on the water. */
function findPort(hz: Place, coastDist: (x: number, z: number) => number, waterDist: (x: number, z: number) => number, roadGrid: SegmentGrid<Road>, baseHeight: (x: number, z: number) => number): Port | null {
  const halfLen = 170, halfDepth = 65;
  for (let r = 0; r < 2500; r += 30) {
    const n = Math.max(1, Math.round((2 * Math.PI * r) / 30));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const x = hz.x + Math.cos(a) * r, z = hz.z + Math.sin(a) * r;
      // the shore direction: up the slope of the distance to the water is inland
      const e = 20;
      const gx = waterDist(x + e, z) - waterDist(x - e, z), gz = waterDist(x, z + e) - waterDist(x, z - e);
      const gl = Math.hypot(gx, gz);
      if (gl < 1e-3) continue;
      const vx = gx / gl, vz = gz / gl;
      // u axis with v = (-az, ax): ax = vz, az = -vx
      const ax = vz, az = -vx;
      const quay = waterDist(x - vx * halfDepth, z - vz * halfDepth);
      if (quay > 25 || quay < 2) continue;
      let ok = true;
      for (let u = -halfLen; u <= halfLen && ok; u += 20) for (let v = -halfDepth + 8; v <= halfDepth && ok; v += 16) {
        const px = x + u * ax + v * vx, pz = z + u * az + v * vz;
        if (waterDist(px, pz) < 6 || coastDist(px, pz) < 6) ok = false;
        else roadGrid.near(px, pz, 22, (rd, _i, _t, d) => { if (d < rd.prof.half + 10) ok = false; });
      }
      if (!ok) continue;
      return { x, z, ax, az, halfLen, halfDepth, y: baseHeight(x, z) + WORLD.lift };
    }
  }
  return null;
}

/** Index of the sample nearest to a point. */
export function nearestIndex(pts: P2[], p: P2): number {
  let best = 0, bd = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const d = (pts[i].x - p.x) ** 2 + (pts[i].z - p.z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
