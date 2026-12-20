// World pipeline, stage 1: from the source map (src/data/navsari.ts) to a finished road
// network and terrain model. Roads are projected, smoothed, given a gentle meander, joined at
// junction nodes, raised onto bridges where they cross rivers. The terrain is a function of
// position: low coastal plain, the sea west of the coast, river channels, flattened corridors
// under the roads, the depot and the port. Deterministic: the same source gives the same world.
// Stage 2 (src/world/tiles.ts) cuts this into 1 km tiles with buildings, trees and signs.
import { BOUNDS, COAST, PLACES, RIVERS, ROADS, TOLL, WORLD, type Names, type PlaceSrc, type RoadClass, type RoadSrc } from '../data/navsari';
import { YARD } from '../data/yard';
import { catmull, fbm, lengths, lerp, nearestOnLine, project, resample, SegmentGrid, sideOf, smoothstep, type P2 } from './geo';

export interface RoadProfile {
  /** half the paved width, m */
  half: number;
  /** lanes each way */
  lanes: number;
  laneW: number;
  /** half the median width (divided highways), m */
  median: number;
  divided: boolean;
  /** largest sideways wander added between waypoints, m */
  meander: number;
}

export const PROFILES: Record<RoadClass, RoadProfile> = {
  nh: { half: 10, lanes: 2, laneW: 3.5, median: 1.5, divided: true, meander: 10 },
  sh: { half: 4.75, lanes: 1, laneW: 3.5, median: 0, divided: false, meander: 16 },
  town: { half: 3.75, lanes: 1, laneW: 3.25, median: 0, divided: false, meander: 0 },
};

/** Width of the sloped earth verge beside the paving, m. */
export const VERGE = 1.5;
/** The terrain under and beside a road sits this far below the road surface. */
export const UNDER = 0.35;
/** Road centre-line sample spacing, m. */
export const STEP = 4;
/** Bridge deck clearance above the water, and ramp grade. */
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
  bridges: { i0: number; i1: number; river: string }[];
  /** places this road runs through, with their sample index (in order) */
  stops: { place: string; i: number }[];
  /** node id at each end */
  from: string;
  to: string;
}

export interface Node {
  id: string;
  x: number;
  z: number;
  y: number;
  /** radius of the paved junction disc */
  r: number;
  /** arms: road and sample index at the node */
  arms: { road: string; i: number }[];
  /** 'edge' = the road leaves the map here; 'end' = a dead end with a turning circle */
  kind: 'junction' | 'end' | 'edge';
}

export interface River { id: string; names: Names; pts: P2[]; w: number }

export interface Port {
  /** centre of the paved area, its axis along the quay (unit), and half sizes */
  x: number; z: number; ax: number; az: number; halfLen: number; halfDepth: number; y: number;
}

export interface Place extends PlaceSrc { x: number; z: number }

export interface World {
  places: Place[];
  roads: Road[];
  nodes: Node[];
  rivers: River[];
  coast: P2[];
  port: Port;
  toll: { road: string; i: number; x: number; z: number; names: Names };
  bounds: { x0: number; x1: number; z0: number; z1: number };
  /** tiles that exist: keys "tx,tz" */
  tiles: [number, number][];
  /** base height (the plain), m */
  baseHeight(x: number, z: number): number;
  /** the finished terrain height, m */
  terrain(x: number, z: number): number;
  /** ground class for colouring, see GROUND */
  ground(x: number, z: number): number;
  /** signed distance to the coast, m (positive inland) */
  coastDist(x: number, z: number): number;
  roadGrid: SegmentGrid<Road>;
  riverGrid: SegmentGrid<River>;
}

/** Ground classes for the terrain colour. */
export const GROUND = { grass: 0, cropGreen: 1, cropDry: 2, sand: 3, dirt: 4, town: 5, concrete: 6, mud: 7 } as const;

const placeById = new Map(PLACES.map((p) => [p.id, p]));

let cached: World | null = null;
/** The finished world (built once). */
export function getWorld(): World {
  if (!cached) cached = buildWorld();
  return cached;
}

function buildWorld(): World {
  const coast = COAST.map(project);
  const places: Place[] = PLACES.map((p) => ({ ...p, ...project(p.at) }));
  const pl = new Map(places.map((p) => [p.id, p]));
  const coastDist = (x: number, z: number) => {
    const n = nearestOnLine(coast, x, z);
    return sideOf(coast, n, x, z) >= 0 ? n.d : -n.d;
  };
  const rivers: River[] = RIVERS.map((r) => ({ id: r.id, names: r.names, w: r.width, pts: resample(catmull(r.path.map(project), 12), 10) }));
  const riverGrid = new SegmentGrid<River>(64);
  for (const r of rivers) for (let i = 0; i < r.pts.length - 1; i++) riverGrid.add(r.pts[i].x, r.pts[i].z, r.pts[i + 1].x, r.pts[i + 1].z, r, i);

  const baseHeight = (x: number, z: number) => {
    const nat = 0.6 + 3.0 * fbm(x / 1600, z / 1600, 3, 2);
    let h = lerp(0.35, nat, smoothstep(-20, 350, coastDist(x, z)));
    h = lerp(0, h, smoothstep(150, 550, Math.hypot(x, z)));
    return h;
  };

  // ---- roads ----
  const roads: Road[] = [];
  const byId = new Map<string, Road>();
  const gate: P2 = { x: 0, z: YARD.apron.z1 };
  const ordered = [...ROADS].sort((a, b) => Number(a.path.some((p) => typeof p === 'string' && p.startsWith('@'))) - Number(b.path.some((p) => typeof p === 'string' && p.startsWith('@'))));
  const snaps: { node: string; road: string; at: P2 }[] = [];
  for (const src of ordered) {
    const ctrl: P2[] = [];
    const fixed: P2[] = [];
    const stops: string[] = [];
    for (const w of src.path) {
      let p: P2;
      if (typeof w !== 'string') p = project(w);
      else if (w === 'depot') { p = gate; fixed.push(p); }
      else if (w.startsWith('@')) {
        const target = byId.get(w.slice(1))!;
        const prev = ctrl[ctrl.length - 1];
        const n = nearestOnLine(target.pts, prev.x, prev.z);
        p = target.pts[n.t < 0.5 ? n.i : n.i + 1];
        fixed.push(p);
        snaps.push({ node: `${src.id}@${target.id}`, road: target.id, at: p });
      } else { p = pl.get(w)!; fixed.push(p); stops.push(w); }
      ctrl.push({ x: p.x, z: p.z });
    }
    fixed.push(ctrl[0], ctrl[ctrl.length - 1]);
    const prof = PROFILES[src.cls];
    let pts = resample(catmull(ctrl, 32), STEP);
    if (prof.meander > 0) pts = meander(pts, fixed, prof.meander, src.id);
    pts[0] = { ...ctrl[0] };
    pts[pts.length - 1] = { ...ctrl[ctrl.length - 1] };
    const s = lengths(pts);
    const road: Road = {
      id: src.id, cls: src.cls, ref: src.ref, names: src.names, prof, pts, s,
      y: pts.map((p) => baseHeight(p.x, p.z) + WORLD.lift),
      bridges: [], stops: [], from: '', to: '',
    };
    road.stops = stops.map((id) => ({ place: id, i: nearestIndex(pts, pl.get(id)!) }));
    roads.push(road);
    byId.set(src.id, road);
  }

  // ---- junction nodes ----
  const nodes = new Map<string, Node>();
  const addArm = (id: string, p: P2, road: Road, i: number, kind: Node['kind'] = 'junction') => {
    let n = nodes.get(id);
    if (!n) nodes.set(id, (n = { id, x: p.x, z: p.z, y: 0, r: 0, arms: [], kind }));
    n.arms.push({ road: road.id, i });
  };
  const usage = new Map<string, number>();
  for (const src of ROADS) for (const w of src.path) if (typeof w === 'string' && placeById.has(w)) usage.set(w, (usage.get(w) ?? 0) + 1);
  for (const src of ROADS) {
    const road = byId.get(src.id)!;
    const last = road.pts.length - 1;
    // ends
    const endId = (w: unknown, i: number): string => {
      if (typeof w === 'string') return w.startsWith('@') ? `${src.id}@${w.slice(1)}` : w;
      return `${src.id}:${i === 0 ? 'start' : 'end'}`;
    };
    road.from = endId(src.path[0], 0);
    road.to = endId(src.path[src.path.length - 1], last);
    for (const [id, i] of [[road.from, 0], [road.to, last]] as [string, number][]) {
      const p = road.pts[i];
      const place = pl.get(id);
      const shared = (usage.get(id) ?? 0) > 1 || snaps.some((sn) => sn.node === id);
      const edge = !!place?.beyondKm;
      addArm(id, p, road, i, edge ? 'edge' : id === 'depot' ? 'end' : shared ? 'junction' : 'end');
    }
    // places it passes through that other roads also use: a junction in the middle
    for (const st of road.stops) {
      if (st.i === 0 || st.i === last) continue;
      if ((usage.get(st.place) ?? 0) > 1) addArm(st.place, road.pts[st.i], road, st.i);
    }
  }
  for (const sn of snaps) {
    const target = byId.get(sn.road)!;
    addArm(sn.node, sn.at, target, nearestIndex(target.pts, sn.at));
  }
  for (const n of nodes.values()) {
    const halfMax = Math.max(...n.arms.map((a) => byId.get(a.road)!.prof.half));
    n.r = n.kind === 'junction' ? halfMax + 5 : n.id === 'depot' ? 0 : 18;
    n.y = baseHeight(n.x, n.z) + WORLD.lift;
  }

  // ---- bridges ----
  for (const road of roads) {
    const crossings: { i: number; river: River; sin: number }[] = [];
    for (let i = 0; i < road.pts.length - 1; i++) {
      const a = road.pts[i], b = road.pts[i + 1];
      for (const r of rivers) for (let j = 0; j < r.pts.length - 1; j++) {
        const c = r.pts[j], d = r.pts[j + 1];
        if (!segX(a, b, c, d)) continue;
        const ux = b.x - a.x, uz = b.z - a.z, vx = d.x - c.x, vz = d.z - c.z;
        const sin = Math.abs(ux * vz - uz * vx) / (Math.hypot(ux, uz) * Math.hypot(vx, vz));
        crossings.push({ i, river: r, sin });
      }
    }
    if (!crossings.length) continue;
    const prof = road.y.slice();
    for (const c of crossings) {
      const sc = road.s[c.i];
      const halfSpan = (c.river.w / 2 + 24) / Math.max(0.45, c.sin);
      let i0 = c.i, i1 = c.i;
      for (let i = 0; i < road.pts.length; i++) {
        const off = Math.abs(road.s[i] - sc);
        const want = DECK + WORLD.lift - GRADE * Math.max(0, off - halfSpan);
        if (want > prof[i]) prof[i] = want;
        if (off <= halfSpan) { i0 = Math.min(i0, i); i1 = Math.max(i1, i); }
      }
      road.bridges.push({ i0, i1, river: c.river.id });
    }
    // round the kinks at the top and foot of each ramp (vertical curves)
    const k = 6;
    const raised = prof.map((v, i) => v > road.y[i] + 1e-6);
    road.y = prof.map((v, i) => {
      let near = false;
      for (let j = Math.max(0, i - k); j <= Math.min(prof.length - 1, i + k) && !near; j++) near = raised[j];
      if (!near) return v;
      let sum = 0, n = 0;
      for (let j = Math.max(0, i - k); j <= Math.min(prof.length - 1, i + k); j++) { sum += prof[j]; n++; }
      return Math.max(sum / n, road.y[i]);
    });
  }

  const roadGrid = new SegmentGrid<Road>(48);
  for (const r of roads) for (let i = 0; i < r.pts.length - 1; i++) roadGrid.add(r.pts[i].x, r.pts[i].z, r.pts[i + 1].x, r.pts[i + 1].z, r, i);

  // ---- the port: a paved yard along the Tapi, from the quay to the end of the road ----
  const hz = pl.get('hazira')!;
  const tapi = rivers.find((r) => r.id === 'tapi')!;
  const tn = nearestOnLine(tapi.pts, hz.x, hz.z);
  const ta = tapi.pts[tn.i], tb = tapi.pts[tn.i + 1];
  const tl = Math.hypot(tb.x - ta.x, tb.z - ta.z);
  const ax = (tb.x - ta.x) / tl, az = (tb.z - ta.z) / tl;
  const quay = tapi.w / 2 + 2;
  const inward = { x: (hz.x - tn.x) / tn.d, z: (hz.z - tn.z) / tn.d };
  const depth = tn.d - quay + 14;
  const port: Port = {
    x: tn.x + inward.x * (quay + depth / 2), z: tn.z + inward.z * (quay + depth / 2), ax, az,
    halfLen: 230, halfDepth: depth / 2, y: baseHeight(hz.x, hz.z) + WORLD.lift,
  };
  const portLocal = (x: number, z: number) => {
    const dx = x - port.x, dz = z - port.z;
    return { u: dx * port.ax + dz * port.az, v: -dx * port.az + dz * port.ax };
  };
  const portDist = (x: number, z: number) => {
    const { u, v } = portLocal(x, z);
    return Math.hypot(Math.max(0, Math.abs(u) - port.halfLen), Math.max(0, Math.abs(v) - port.halfDepth));
  };

  // the road into the port runs level with the paving
  for (const r of roads) for (let i = 0; i < r.pts.length; i++) {
    const d = portDist(r.pts[i].x, r.pts[i].z);
    if (d < 40) r.y[i] = lerp(port.y, r.y[i], smoothstep(0, 40, d));
  }

  // ---- toll plaza ----
  const nh = byId.get(TOLL.road)!;
  const tp = project(TOLL.at);
  const ti = nearestIndex(nh.pts, tp);
  const toll = { road: nh.id, i: ti, x: nh.pts[ti].x, z: nh.pts[ti].z, names: TOLL.names };

  // ---- the depot pad ----
  const depotDist = (x: number, z: number) => {
    const rect = (r: { x0: number; x1: number; z0: number; z1: number }) => Math.hypot(Math.max(0, r.x0 - x, x - r.x1), Math.max(0, r.z0 - z, z - r.z1));
    return Math.min(rect(YARD.pad), rect(YARD.apron));
  };
  const nodeList = [...nodes.values()];

  const natural = (x: number, z: number) => {
    const cd = coastDist(x, z);
    const h = baseHeight(x, z);
    if (cd < 0) return lerp(h, -4.5, smoothstep(0, 150, -cd));
    const detail = (fbm(x / 230, z / 230, 5, 3) - 0.5) * 1.1 * smoothstep(150, 400, Math.hypot(x, z));
    return h + detail * smoothstep(0, 200, cd);
  };

  /** nearest road (by distance beyond its half width): surface height and distance from the centre */
  const nearRoad = (x: number, z: number) => {
    let best: { y: number; d: number; half: number; over: number } | null = null;
    roadGrid.near(x, z, 52, (r, i, t, d) => {
      const over = d - r.prof.half;
      if (best && over >= best.over) return;
      best = { y: lerp(r.y[i], r.y[i + 1], t), d, half: r.prof.half, over };
    });
    return best as { y: number; d: number; half: number; over: number } | null;
  };

  const terrain = (x: number, z: number) => {
    let t = natural(x, z);
    // roads: flat beside the paving, then blend back to the land
    const r = nearRoad(x, z);
    if (r) {
      const flat = r.half + 14;
      t = lerp(r.y - UNDER, t, smoothstep(flat, flat + 26, r.d));
    }
    for (const n of nodeList) {
      if (n.r <= 0 || (r && r.d < r.half + 14)) continue;
      const d = Math.hypot(x - n.x, z - n.z);
      if (d < n.r + 40) t = lerp(n.y - UNDER, t, smoothstep(n.r + 14, n.r + 40, d));
    }
    // rivers carve their channels (under bridges too)
    riverGrid.near(x, z, 80, (rv, _i, _t, d) => {
      const half = rv.w / 2;
      if (d > half + 24) return;
      const bed = d < half ? WORLD.water - 2.6 + 2.0 * (d / half) ** 2 : lerp(WORLD.water - 0.6, t, smoothstep(half, half + 22, d));
      if (bed < t) t = bed;
    });
    // the depot and the port are flat paved yards
    const dd = depotDist(x, z);
    if (dd < 24) t = lerp(-UNDER + WORLD.lift - 0.02, t, smoothstep(3, 24, dd));
    const pd = portDist(x, z);
    if (pd < 30) t = lerp(port.y - UNDER, t, smoothstep(0, 30, pd));
    return t;
  };

  const ground = (x: number, z: number) => {
    if (depotDist(x, z) < 2 || portDist(x, z) < 2) return GROUND.concrete;
    const cd = coastDist(x, z);
    if (cd < 60) return GROUND.sand;
    let nearRiver = false;
    riverGrid.near(x, z, 60, (rv, _i, _t, d) => { if (d < rv.w / 2 + 14) nearRiver = true; });
    if (nearRiver) return GROUND.mud;
    const r = nearRoad(x, z);
    if (r && r.over < VERGE + 5) return GROUND.dirt;
    for (const p of places) if (p.radius > 0 && Math.hypot(x - p.x, z - p.z) < p.radius * 0.9) return GROUND.town;
    if (r && r.over < 14) return GROUND.grass;
    // fields: a rotated patchwork of plots
    const u = x * 0.94 + z * 0.34, v = -x * 0.34 + z * 0.94;
    const cell = Math.floor(u / 70) * 7919 + Math.floor(v / 46) * 104729;
    const k = ((cell * 2654435761) >>> 0) / 4294967296;
    return k < 0.38 ? GROUND.cropGreen : k < 0.62 ? GROUND.cropDry : GROUND.grass;
  };

  const b0 = project([BOUNDS.north, BOUNDS.west]), b1 = project([BOUNDS.south, BOUNDS.east]);
  const bounds = { x0: b0.x, x1: b1.x, z0: b0.z, z1: b1.z };
  const tiles: [number, number][] = [];
  const T = WORLD.tile;
  for (let tx = Math.floor(bounds.x0 / T); tx <= Math.floor(bounds.x1 / T); tx++)
    for (let tz = Math.floor(bounds.z0 / T); tz <= Math.floor(bounds.z1 / T); tz++) tiles.push([tx, tz]);

  return { places, roads, nodes: nodeList, rivers, coast, port, toll, bounds, tiles, baseHeight, terrain, ground, coastDist, roadGrid, riverGrid };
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

function segX(a: P2, b: P2, c: P2, d: P2): boolean {
  const o = (p: P2, q: P2, r: P2) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/** Sideways wander, faded to nothing near the fixed points (junctions and towns). */
function meander(pts: P2[], fixed: P2[], amp: number, id: string): P2[] {
  const s = lengths(pts);
  const seed = [...id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) & 0xffff;
  const fixedS = fixed.map((f) => s[nearestIndex(pts, f)]);
  const out = pts.map((p, i) => {
    const f = Math.min(...fixedS.map((fs) => smoothstep(0, 260, Math.abs(s[i] - fs))));
    const m = (fbm(s[i] / 420, 0.5, seed, 2) - 0.5) * 2 * amp * f;
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    // left of travel is (dz, -dx)
    return { x: p.x + ((b.z - a.z) / L) * m, z: p.z - ((b.x - a.x) / L) * m };
  });
  return resample(out, STEP);
}

export type { RoadSrc };
