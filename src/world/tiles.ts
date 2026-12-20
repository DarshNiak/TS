// World pipeline, stage 2: buildings, trees, signs, landmarks and the 1 km map tiles the game
// streams. Every real building stands where it is in the data; trees grow where the land cover
// says there are trees (the orchards of chikoo and mango that cover most of this country), in
// avenues along the state highways, and as coconut palms by the houses. A tile holds its terrain
// heights, ground classes and ground colours, the road pieces whose segments start in it, and
// everything placed in it. The same tiles feed the renderer and the physics, so what you see is
// what you hit. Deterministic. Runs in Node (the browser only reads tiles).
import { WORLD, type Names } from '../data/map';
import { Rng } from '../sim/rng';
import { b64 } from './codec';
import { fbm, hash1, realKm, SegmentGrid, smoothstep, type P2 } from './geo';
import { COVER, getWorld, STEP, VERGE, type Node, type Road, type World } from './pipeline';
import { RANK } from './profiles';

export { tileHeights, tileKey, unb64 } from './codec';

export const TILE_VERSION = 4;

export interface RoadPiece {
  id: string;
  cls: Road['cls'];
  /** index of the first sample on the whole road, and its distance along the road */
  i0: number;
  s0: number;
  /** x, y, z per sample */
  p: number[];
  /** local sample ranges [a, b] that are bridge decks */
  bridges: [number, number][];
  /** local sample ranges with no paint (junctions) */
  plain: [number, number][];
  /** local sample ranges with a raised footpath beside the paving (built-up streets) */
  walk?: [number, number][];
}

export interface Disc { x: number; y: number; z: number; r: number }

/** A sign. h is the heading of the traffic it faces (the panel looks back at them). */
export interface Sign {
  k: 'dir' | 'town' | 'mile' | 'edge' | 'toll';
  x: number; y: number; z: number; h: number;
  /** highway class of the road it stands by (colours) */
  cls: Road['cls'];
  ref?: string;
  rows: { n: Names; km?: number; a?: number }[];
}

/** A box: rendered, and solid when `solid`. rot is the yaw (heading of its local +x). */
export interface Box {
  k: 'solid' | 'pad' | 'canopy' | 'island' | 'booth' | 'container' | 'crane' | 'beam' | 'plinth' | 'pillar' | 'crystal' | 'barrier' | 'parapet';
  x: number; y: number; z: number;
  hx: number; hy: number; hz: number;
  rot: number;
  c?: number;
  solid: 0 | 1;
}

/** Building styles, in the colour number's upper bits (colour = palette + 16 · style). */
export const BUILDING_STYLE = { house: 0, shop: 1, shed: 2, tower: 3, tiled: 4 } as const;

export interface TileData {
  v: number;
  tx: number; tz: number;
  x0: number; z0: number;
  size: number;
  cells: number;
  /** (cells+1)² heights, row by row from z0, as Int16 centimetres, base64 */
  h: string;
  /** (cells+1)² ground classes, Uint8, base64 */
  g: string;
  /** (cells+1)² ground colours from the satellite image, RGB bytes (sRGB), base64 */
  c: string;
  roads: RoadPiece[];
  discs: Disc[];
  /** x, z, y, w, d, h, rot, colour — 8 numbers per building; these are solid */
  buildings: number[];
  /** the same for buildings set back from every road (drawn, not solid) */
  fill: number[];
  /** x, y, z, crown scale across, scale up, kind (0 broadleaf, 1 palm, 2 orchard, 3 shrub) — 6 per tree */
  trees: number[];
  /** railway pieces: x, y, z per point, every 8 m */
  rail: number[][];
  /** overhead power lines: x, y, z per pole, in order */
  wires: number[][];
  signs: Sign[];
  boxes: Box[];
}

export interface WorldIndex {
  v: number;
  tile: number;
  scale: number;
  water: number;
  tiles: [number, number][];
  bounds: World['bounds'];
  places: { id: string; n: Names; kind: string; x: number; z: number; r: number }[];
  /** roads every 8 m (lanes every 16 m): x, z pairs */
  roads: { id: string; cls: Road['cls']; ref?: string; n: Names; half: number; p: number[]; from: string; to: string }[];
  /** sea and inland water outlines: x, z pairs per ring */
  sea: number[][];
  lakes: number[][];
  rail: number[][];
  nodes: { id: string; x: number; z: number; kind: Node['kind'] }[];
  /** place id (and 'depot') to its node id */
  alias: Record<string, string>;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const headingOf = (a: P2, b: P2) => Math.atan2(-(b.z - a.z), b.x - a.x);
const left = (h: number) => ({ x: -Math.sin(h), z: -Math.cos(h) });
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------------------------------------------------------- props

interface Props { buildings: number[][]; fill: number[][]; trees: number[][]; signs: Sign[]; boxes: Box[]; wires: number[][][] }

let propsCache: Props | null = null;
/** Everything placed on the map (built once). */
export function getProps(): Props {
  if (!propsCache) propsCache = makeProps(getWorld());
  return propsCache;
}

function makeProps(w: World): Props {
  const buildings: number[][] = [];
  const fill: number[][] = [];
  const trees: number[][] = [];
  const signs: Sign[] = [];
  const boxes: Box[] = [];
  const wires: number[][][] = [];
  const occ = new Set<number>();
  const C = 2;
  const key = (cx: number, cz: number) => (cx + 50000) * 100000 + (cz + 50000);
  const roadById = new Map(w.roads.map((r) => [r.id, r]));
  const placeById = new Map(w.places.map((p) => [p.id, p]));
  const railGrid = new SegmentGrid<number>(32);
  w.rail.forEach((l, k) => { for (let i = 0; i < l.length - 1; i++) railGrid.add(l[i].x, l[i].z, l[i + 1].x, l[i + 1].z, k, i); });

  const rectCells = (x: number, z: number, hw: number, hd: number, rot: number, visit: (k: number) => boolean | void) => {
    const c = Math.cos(rot), s = Math.sin(rot);
    const R = Math.hypot(hw, hd);
    for (let cx = Math.floor((x - R) / C); cx <= Math.floor((x + R) / C); cx++)
      for (let cz = Math.floor((z - R) / C); cz <= Math.floor((z + R) / C); cz++) {
        const px = cx * C + C / 2 - x, pz = cz * C + C / 2 - z;
        // local axes: +x = (cos, -sin), +z = (sin, cos)
        const u = px * c - pz * s, v = px * s + pz * c;
        if (Math.abs(u) <= hw && Math.abs(v) <= hd && visit(key(cx, cz)) === false) return false;
      }
    return true;
  };
  const roadClear = (x: number, z: number, margin: number) => {
    let ok = true;
    w.roadGrid.near(x, z, 10 + margin + 2, (r, _i, _t, d) => { if (d < r.prof.half + margin) ok = false; });
    return ok;
  };
  const railClear = (x: number, z: number, margin: number) => {
    let ok = true;
    railGrid.near(x, z, margin, () => { ok = false; });
    return ok;
  };
  const nodeClear = (x: number, z: number, margin: number) => {
    let ok = true;
    w.nodesNear(x, z, 30 + margin, (n, d) => { if (n.r > 0 && d < n.r + margin) ok = false; });
    return ok;
  };
  const siteClear = (x: number, z: number, hw: number, hd: number, rot: number, roadMargin: number) => {
    const c = Math.cos(rot), s = Math.sin(rot);
    const pts = [[0, 0], [hw, hd], [hw, -hd], [-hw, hd], [-hw, -hd], [hw, 0], [-hw, 0], [0, hd], [0, -hd]].map(([u, v]) => ({ x: x + u * c + v * s, z: z - u * s + v * c }));
    for (const p of pts) {
      if (!roadClear(p.x, p.z, roadMargin)) return false;
      if (w.waterDist(p.x, p.z) < 8 || w.coastDist(p.x, p.z) < 30) return false;
      if (w.inYard(p.x, p.z, 15) || !nodeClear(p.x, p.z, 1.5) || !railClear(p.x, p.z, 7)) return false;
    }
    return rectCells(x, z, hw + 0.6, hd + 0.6, rot, (k) => !occ.has(k));
  };
  const place = (into: number[][], x: number, z: number, bw: number, bd: number, floors: number, rot: number, colour: number) => {
    rectCells(x, z, bw / 2 + 0.6, bd / 2 + 0.6, rot, (k) => { occ.add(k); });
    into.push([r1(x), r1(z), r2(w.terrain(x, z)), r1(bw), r1(bd), r1(floors * 3.1 + 0.7), r2(rot), colour]);
  };
  /** floors for a building here: the real typical count, varied, else from how dense the town is */
  const floorsHere = (x: number, z: number, rng: Rng) => {
    const real = w.floors(x, z), d = w.density(x, z);
    const f = real > 0 ? real + rng.int(-1, 1) : 1 + Math.floor(d * 7 * rng.next() + rng.next() * 1.3);
    return Math.max(1, Math.min(real > 8 ? 24 : 12, f));
  };
  const nearestRoad = (x: number, z: number, r: number) => {
    let best: { road: Road; i: number; d: number } | null = null;
    w.roadGrid.near(x, z, r, (road, i, _t, d) => { if (!best || d < best.d) best = { road, i, d }; });
    return best as { road: Road; i: number; d: number } | null;
  };

  // --- overhead power lines on wooden/concrete poles along the district roads and town streets
  const rngP = new Rng(5150);
  for (const road of w.roads) {
    if (road.cls === 'lane' || road.cls === 'nh' || road.id === 'depot-lane') continue;
    const len = road.s[road.s.length - 1];
    if (len < 60) continue;
    const side = rngP.next() < 0.5 ? 1 : -1;
    let line: number[][] = [];
    const flush = () => { if (line.length >= 2) wires.push(line); line = []; };
    for (let s = 12; s < len - 8; s += 30 + rngP.range(-3, 3)) {
      const i = Math.min(road.pts.length - 2, Math.round(s / STEP));
      if (road.deck[i]) { flush(); continue; }
      const h = headingOf(road.pts[i], road.pts[i + 1]), l = left(h);
      const off = road.prof.half + VERGE + 0.9;
      const x = road.pts[i].x + l.x * off * side, z = road.pts[i].z + l.z * off * side;
      if (!roadClear(x, z, VERGE + 0.5) || !nodeClear(x, z, 1) || w.waterDist(x, z) < 3 || w.inYard(x, z, 5)) { flush(); continue; }
      rectCells(x, z, 0.6, 0.6, 0, (k) => { occ.add(k); });
      line.push([r1(x), r2(w.terrain(x, z)), r1(z)]);
    }
    flush();
  }

  const rng = new Rng(9001);
  placeFootprints();

  /** Every real building, where it stands. The road centre lines and the footprints
   *  come from different surveys and can disagree by a few metres; a building that would stand
   *  on the paving (or, by a junction, within 2 m of it) has the side facing that road cut back;
   *  one too thin after that is moved back instead (up to 3.5 m), or left out if it cannot be. */
  function placeFootprints() {
    const intrusion = (x: number, z: number, hw: number, hd: number, rot: number, only?: Road) => {
      const c = Math.cos(rot), sn = Math.sin(rot);
      let worst = 0, push = { x: 0, z: 0 }, road: Road | null = null;
      // the whole outline, every 1.5 m or so (a long building can cross a bend between its corners),
      // and its two centre lines
      const nu = Math.max(1, Math.ceil(hw / 0.75)), nv = Math.max(1, Math.ceil(hd / 0.75));
      const pts: number[][] = [];
      for (let i = -nu; i <= nu; i++) pts.push([i / nu, 1], [i / nu, -1], [i / nu, 0]);
      for (let j = -nv + 1; j < nv; j++) pts.push([1, j / nv], [-1, j / nv], [0, j / nv]);
      for (const [u, v] of pts) {
        const px = x + u * hw * c + v * hd * sn, pz = z - u * hw * sn + v * hd * c;
        // near a junction the corners stay a little more open: a long truck turning there cuts in
        let margin = 0.4;
        w.nodesNear(px, pz, 30, (n, dn) => { if (n.r > 0 && n.arms.length >= 3 && dn < n.r + 14) margin = 2; });
        w.roadGrid.near(px, pz, 14, (r, i, t, d) => {
          if ((r.deck[i] && r.deck[i + 1]) || (only && r !== only)) return;
          const over = r.prof.half + margin - d;
          if (over <= worst) return;
          worst = over; road = r;
          // away from the road: from the nearest point on its centre line towards the corner
          const a = r.pts[i], bb = r.pts[i + 1];
          const qx = a.x + (bb.x - a.x) * t, qz = a.z + (bb.z - a.z) * t;
          const L = Math.hypot(px - qx, pz - qz);
          push = L > 1e-3 ? { x: (px - qx) / L, z: (pz - qz) / L } : { x: x - qx, z: z - qz };
        });
      }
      return { worst, push, road };
    };
    for (const f of w.footprints) {
      // a building stays where it is; where it reaches onto a road (the game's roads are built to
      // standard widths, often a little wider than the real ones) its road side is cut back to the
      // road edge. Only what is left too thin to be a building is left out.
      let { x, z } = f;
      let hw = f.w / 2, hd = f.d / 2;
      const c0 = Math.cos(f.rot), s0 = Math.sin(f.rot);
      // cut a strip of length k off one side: along u (a = 0) or v (a = 1), on the side sg
      const cutOff = (bx: number, bz: number, bhw: number, bhd: number, a: number, sg: number, k: number) =>
        a === 0
          ? { x: bx - sg * (k / 2) * c0, z: bz + sg * (k / 2) * s0, hw: bhw - k / 2, hd: bhd }
          : { x: bx - sg * (k / 2) * s0, z: bz - sg * (k / 2) * c0, hw: bhw, hd: bhd - k / 2 };
      for (let tries = 0; tries < 4; tries++) {
        const { worst, road } = intrusion(x, z, hw, hd, f.rot);
        if (worst <= 0 || !road) break;
        // of the four sides, cut back the one that clears this road with the least taken off
        let best: { x: number; z: number; hw: number; hd: number } | null = null, bestK = Infinity;
        for (const a of [0, 1]) for (const sg of [1, -1]) {
          const full = 2 * (a === 0 ? hw : hd) - 2.5;
          if (full <= 0) continue;
          const at = (k: number) => cutOff(x, z, hw, hd, a, sg, k);
          const clear = (k: number) => { const b = at(k); return intrusion(b.x, b.z, b.hw, b.hd, f.rot, road).worst <= 0; };
          if (!clear(full)) continue;
          let lo = 0, hi = full;
          for (let it = 0; it < 8; it++) { const mid = (lo + hi) / 2; if (clear(mid)) hi = mid; else lo = mid; }
          if (hi < bestK) { bestK = hi; best = at(Math.min(full, hi + 0.05)); }
        }
        if (!best) { hw = 0; break; }
        ({ x, z, hw, hd } = best);
        if (hw < 1.25 || hd < 1.25) break;
      }
      if (hw < 1.25 || hd < 1.25 || intrusion(x, z, hw, hd, f.rot).worst > 0) {
        // too little left: instead move the whole building back off the road, up to 3.5 m
        x = f.x; z = f.z; hw = f.w / 2; hd = f.d / 2;
        for (let tries = 0; tries < 3; tries++) {
          const { worst, push } = intrusion(x, z, hw, hd, f.rot);
          if (worst <= 0) break;
          const L = Math.hypot(push.x, push.z) || 1;
          x += (push.x / L) * (worst + 0.05);
          z += (push.z / L) * (worst + 0.05);
        }
        if (Math.hypot(x - f.x, z - f.z) > 3.5 || intrusion(x, z, hw, hd, f.rot).worst > 0) continue;
      }
      if (w.inYard(x, z, Math.hypot(hw, hd)) || w.waterDist(x, z) < 0) continue;
      const c = Math.cos(f.rot), sn = Math.sin(f.rot);
      let y0 = Infinity;
      for (const [u, v] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]]) y0 = Math.min(y0, w.terrain(x + u * hw * c + v * hd * sn, z - u * hw * sn + v * hd * c));
      rectCells(x, z, hw + 0.4, hd + 0.4, f.rot, (k) => { occ.add(k); });
      const near = nearestRoad(x, z, 40);
      const front = !!near && near.d < near.road.prof.half + 30;
      const colour = Math.floor(hash1(Math.round(x * 3) * 7919 + Math.round(z * 3)) * 10) + 16 * f.style;
      (front ? buildings : fill).push([r1(x), r1(z), r2(y0), r1(hw * 2), r1(hd * 2), r1(f.floors * 3.1 + 0.7), r2(f.rot), colour]);
    }
  }

  // --- trees: every real tree from the 1 m canopy height map, as tall and as wide as it is.
  // A crown can hang over a road or a roof; its trunk cannot stand on one: a trunk on the paving
  // moves to the road's edge, one inside a building is left out.
  const addTree = (x: number, z: number, sxz: number, sy: number, kind: number) => {
    trees.push([r1(x), r2(w.terrain(x, z)), r1(z), r2(sxz), r2(sy), kind]);
  };
  const RT = w.trees;
  for (let k = 0; k < RT.length; k += 4) {
    let x = RT[k], z = RT[k + 1];
    const h = RT[k + 2];
    let r = RT[k + 3];
    if (h < 1.5) continue;
    const near = nearestRoad(x, z, 14);
    if (near && near.d < near.road.prof.half + VERGE + 0.8) {
      const a = near.road.pts[near.i], c = near.road.pts[Math.min(near.i + 1, near.road.pts.length - 1)];
      const L = Math.hypot(c.x - a.x, c.z - a.z) || 1;
      const nx = -(c.z - a.z) / L, nz = (c.x - a.x) / L;
      const side = (x - a.x) * nx + (z - a.z) * nz >= 0 ? 1 : -1;
      const along = ((x - a.x) * (c.x - a.x) + (z - a.z) * (c.z - a.z)) / L;
      const off = near.road.prof.half + VERGE + 1;
      x = a.x + ((c.x - a.x) / L) * along + nx * off * side;
      z = a.z + ((c.z - a.z) / L) * along + nz * off * side;
      if (!roadClear(x, z, VERGE + 0.6)) continue;
    }
    if (w.waterDist(x, z) < 1 || w.inYard(x, z, 4) || !railClear(x, z, 4) || !nodeClear(x, z, 1)) continue;
    // a crown reaches no more than 1.5 m over the paving (trucks pass under the rest)
    const edge = nearestRoad(x, z, 14);
    if (edge) r = Math.min(r, Math.max(1.2, edge.d - edge.road.prof.half + 1.5));
    let inside = false;
    rectCells(x, z, 0.3, 0.3, 0, (c) => { if (occ.has(c)) inside = true; });
    if (inside) continue;
    // kinds by shape: a tall crown no wider than a palm's is a coconut or areca palm; a low bush
    // a shrub; up to 10 m the round chikoo and mango of the orchards; above that the big shade trees
    // (a crown is never flatter than 0.6 of its width: the low ones are young trees, not discs)
    const tree = (sxz: number, sy: number, kind: number) => addTree(x, z, sxz, Math.max(sy, sxz * 0.6), kind);
    if (h >= 8 && r <= 2.4) { const s = Math.min(1.7, Math.max(0.7, h / 8)); addTree(x, z, s, s, 1); }
    else if (h < 3.2 && r < 2) tree(r / 0.9, h / 1.4, 3);
    else if (h < 10) tree(r / 3, h / 5.74, 2);
    else tree(r / 2.6, h / 6.68, 0);
  }

  // --- signs at the junctions of the bigger roads: each approach lists where each exit goes
  /** towns in a direction from a point: the nearest town and the nearest city, real km */
  const named = w.places.filter((p) => p.kind !== 'village' || p.beyondKm);
  const destinations = (x: number, z: number, h: number): { n: Names; km: number }[] => {
    const cands: { p: typeof named[number]; km: number }[] = [];
    for (const p of named) {
      let px = p.x, pz = p.z, extra = 0;
      if (p.beyondKm) {
        const n = w.nodes.find((nd) => nd.id === w.alias[p.id]);
        if (!n) continue;
        px = n.x; pz = n.z; extra = p.beyondKm;
      }
      const d = Math.hypot(px - x, pz - z);
      if (d < Math.max(150, p.radius * 0.6)) continue;
      const bearing = Math.atan2(-(pz - z), px - x);
      if (Math.abs(wrap(bearing - h)) > 0.6) continue;
      cands.push({ p, km: Math.round(realKm(d) * 1.15 + extra) });
    }
    cands.sort((a, c) => a.km - c.km);
    const out = cands.slice(0, 1);
    const big = cands.find((c) => (c.p.kind === 'city' || c.p.beyondKm) && c !== out[0]);
    if (big) out.push(big);
    return out.map((c) => ({ n: c.p.names, km: Math.max(1, c.km) }));
  };
  const arrival = 120;
  for (const n of w.nodes) {
    if (n.kind !== 'junction' || n.arms.length < 3) continue;
    const big = n.arms.filter((a) => RANK[roadById.get(a.road)!.cls] >= RANK.sh);
    if (big.length < 2) continue;
    const dirs = n.arms.map((a) => {
      const road = roadById.get(a.road)!;
      return { road, i: a.i, dir: a.i === 0 ? 1 : -1 };
    }).filter((d) => d.road.cls !== 'lane');
    for (const app of dirs) {
      if (RANK[app.road.cls] < RANK.sh) continue;
      const len = app.road.s[app.road.s.length - 1];
      if (len < 70) continue;
      const back = Math.min(arrival, len * 0.6);
      const j = app.dir > 0 ? Math.round(back / STEP) : app.road.pts.length - 1 - Math.round(back / STEP);
      const k = j - app.dir;
      if (k < 0 || k >= app.road.pts.length) continue;
      const travel = headingOf(app.road.pts[j], app.road.pts[k]);
      const rows: Sign['rows'] = [];
      for (const ex of dirs) {
        if (ex === app) continue;
        const m = Math.min(ex.road.pts.length - 1, Math.max(0, ex.i + ex.dir * 6));
        const exitH = headingOf(ex.road.pts[ex.i], ex.road.pts[m]);
        const a = wrap(exitH - travel);
        for (const d of destinations(n.x, n.z, exitH)) if (!rows.some((r) => r.n.en === d.n.en)) rows.push({ n: d.n, km: d.km, a: r2(a) });
      }
      if (!rows.length) continue;
      rows.sort((p, q) => (q.a ?? 0) - (p.a ?? 0));
      const l = left(travel);
      const off = app.road.prof.half + VERGE + 2;
      const p = app.road.pts[j];
      const sx = p.x + l.x * off, sz = p.z + l.z * off;
      if (!roadClear(sx, sz, 0.8)) continue;
      signs.push({ k: 'dir', x: r1(sx), y: r2(w.terrain(sx, sz)), z: r1(sz), h: r2(travel), cls: app.road.cls, ref: app.road.ref, rows: rows.slice(0, 5) });
    }
  }

  // --- town name boards where the bigger roads enter a town
  for (const p of w.places) {
    if (p.radius <= 0) continue;
    const R = p.radius + 25;
    for (const road of w.roads) {
      if (RANK[road.cls] < RANK.sh) continue;
      for (let i = 1; i < road.pts.length; i++) {
        const a = road.pts[i - 1], c = road.pts[i];
        const ra = Math.hypot(a.x - p.x, a.z - p.z), rc = Math.hypot(c.x - p.x, c.z - p.z);
        if ((ra - R) * (rc - R) >= 0) continue;
        const dir = rc < ra ? 1 : -1; // travelling into town
        const travel = dir > 0 ? headingOf(a, c) : headingOf(c, a);
        const l = left(travel);
        const off = road.prof.half + VERGE + 1.5;
        const at = dir > 0 ? c : a;
        const sx = at.x + l.x * off, sz = at.z + l.z * off;
        if (roadClear(sx, sz, 0.5)) signs.push({ k: 'town', x: r1(sx), y: r2(w.terrain(sx, sz)), z: r1(sz), h: r2(travel), cls: road.cls, rows: [{ n: p.names }] });
      }
    }
  }

  // --- milestones every 5 real km on the long stretches, white with a yellow (NH) or green top
  const every = 5000 * WORLD.scale;
  for (const road of w.roads) {
    if (RANK[road.cls] < RANK.sh) continue;
    const len = road.s[road.s.length - 1];
    for (let s = 300; s < len - 200; s += every) {
      const i = Math.round(s / STEP);
      if (road.deck[i]) continue;
      for (const dir of [1, -1]) {
        const k = Math.min(road.pts.length - 1, Math.max(0, i + dir));
        const travel = headingOf(road.pts[i], road.pts[k]);
        const d = destinations(road.pts[i].x, road.pts[i].z, travel);
        if (!d.length) continue;
        const l = left(travel);
        const off = road.prof.half + VERGE + 0.8;
        const p = road.pts[i];
        const far = d[d.length - 1];
        signs.push({ k: 'mile', x: r1(p.x + l.x * off), y: r2(w.terrain(p.x + l.x * off, p.z + l.z * off)), z: r1(p.z + l.z * off), h: r2(travel), cls: road.cls, ref: road.ref, rows: [{ n: far.n, km: far.km }] });
      }
    }
  }

  // --- map edges: a barrier across the road and a sign
  const edgePlace = new Map(Object.entries(w.alias).map(([pid, nid]) => [nid, placeById.get(pid)]));
  for (const n of w.nodes) {
    if (n.kind !== 'edge') continue;
    const road = roadById.get(n.arms[0].road)!;
    const i = n.arms[0].i, j = i === 0 ? Math.min(3, road.pts.length - 1) : Math.max(0, i - 3);
    const back = headingOf(road.pts[i], road.pts[j]); // pointing back into the map
    const out = back + Math.PI;
    const f = { x: Math.cos(back), z: -Math.sin(back) };
    const p = { x: road.pts[i].x + f.x * 4, z: road.pts[i].z + f.z * 4 };
    boxes.push({ k: 'barrier', x: r1(p.x), y: r2(n.y + 0.6), z: r1(p.z), hx: 0.3, hy: 0.6, hz: road.prof.half + 2, rot: r2(out), solid: 1 });
    const pl = edgePlace.get(n.id);
    signs.push({ k: 'edge', x: r1(p.x + f.x * 12), y: r2(n.y), z: r1(p.z + f.z * 12), h: r2(out), cls: road.cls, ref: road.ref, rows: pl?.beyondKm ? [{ n: pl.names, km: pl.beyondKm }] : [] });
  }

  // --- bridge parapets
  // (only over the water and its banks, and never across a junction)
  const parapetAt = (road: Road, i: number) => w.waterDist(road.pts[i].x, road.pts[i].z) < road.prof.half + 6 && nodeClear(road.pts[i].x, road.pts[i].z, 5);
  for (const road of w.roads) for (const br of road.bridges) {
    for (let i = br.i0; i < br.i1; i++) {
      if (!parapetAt(road, i) || !parapetAt(road, i + 1)) continue;
      const a = road.pts[i], c = road.pts[i + 1];
      const h = headingOf(a, c), l = left(h);
      const mx = (a.x + c.x) / 2, mz = (a.z + c.z) / 2, my = (road.y[i] + road.y[i + 1]) / 2;
      const len = Math.hypot(c.x - a.x, c.z - a.z);
      for (const side of [1, -1]) {
        const off = road.prof.half + 0.35;
        boxes.push({ k: 'parapet', x: r2(mx + l.x * off * side), y: r2(my + 0.45), z: r2(mz + l.z * off * side), hx: r2(len / 2 + 0.05), hy: 0.5, hz: 0.25, rot: r2(h), solid: 1 });
      }
    }
  }

  // --- landmarks from the data: a name board by the road (by kind: the real ones are businesses),
  // platforms at the railway stations, a forecourt canopy at the petrol pumps
  const BOARD: Record<string, Names> = {
    station: { en: 'Railway Station', hi: 'रेलवे स्टेशन', gu: 'રેલવે સ્ટેશન' },
    fuel: { en: 'Petrol Pump', hi: 'पेट्रोल पंप', gu: 'પેટ્રોલ પંપ' },
    temple: { en: 'Mandir', hi: 'मंदिर', gu: 'મંદિર' },
    school: { en: 'School', hi: 'विद्यालय', gu: 'શાળા' },
    college: { en: 'College', hi: 'महाविद्यालय', gu: 'મહાવિદ્યાલય' },
    hospital: { en: 'Hospital', hi: 'अस्पताल', gu: 'દવાખાનું' },
  };
  for (const m of w.landmarks) {
    const near = nearestRoad(m.x, m.z, 80);
    if (!near) continue;
    const road = near.road, i = Math.min(near.i, road.pts.length - 2);
    const h = headingOf(road.pts[i], road.pts[i + 1]), l = left(h);
    const side = (m.x - road.pts[i].x) * l.x + (m.z - road.pts[i].z) * l.z > 0 ? 1 : -1;
    const off = road.prof.half + VERGE + 1.2;
    const sx = road.pts[i].x + l.x * off * side, sz = road.pts[i].z + l.z * off * side;
    if (roadClear(sx, sz, 0.5) && nodeClear(sx, sz, 2)) signs.push({ k: 'town', x: r1(sx), y: r2(w.terrain(sx, sz)), z: r1(sz), h: r2(side > 0 ? h : h + Math.PI), cls: 'lane', rows: [{ n: BOARD[m.k] }] });
    if (m.k === 'station') {
      // a platform each side of the line, 300 m long
      let best: { k: number; i: number; d: number } | null = null;
      w.rail.forEach((line, k) => line.forEach((p, j) => { const d = Math.hypot(p.x - m.x, p.z - m.z); if (d < 150 && (!best || d < best.d)) best = { k, i: j, d }; }));
      if (best) {
        const { k, i: j } = best as { k: number; i: number; d: number };
        const line = w.rail[k];
        for (let q = Math.max(1, j - 18); q < Math.min(line.length - 1, j + 18); q++) {
          const a = line[q - 1], c = line[q + 1];
          const hh = headingOf(a, c), ll = left(hh);
          for (const sd of [1, -1]) {
            const x = line[q].x + ll.x * 6.2 * sd, z = line[q].z + ll.z * 6.2 * sd;
            if (!roadClear(x, z, 3)) continue;
            boxes.push({ k: 'pad', x: r2(x), y: r2(w.terrain(line[q].x, line[q].z) + 0.45), z: r2(z), hx: 4.3, hy: 0.45, hz: 2.6, rot: r2(hh), solid: 1 });
            rectCells(x, z, 4.5, 2.8, hh, (kk) => { occ.add(kk); });
          }
        }
      }
    }
  }

  return { buildings, fill, trees, signs, boxes, wires };
}

// ---------------------------------------------------------------- tiles

const inTile = (x: number, z: number, tx: number, tz: number) => Math.floor(x / WORLD.tile) === tx && Math.floor(z / WORLD.tile) === tz;

/** Props bucketed by tile (built once per map). */
type TileProps = { buildings: number[][]; fill: number[][]; trees: number[][]; signs: Sign[]; boxes: Box[]; wires: number[][] };
let byTileCache: Map<string, TileProps> | null = null;
function tileProps(tx: number, tz: number) {
  let byTile = byTileCache;
  if (!byTile) {
    byTileCache = byTile = new Map();
    const pr = getProps();
    const get = (x: number, z: number) => {
      const k = `${Math.floor(x / WORLD.tile)},${Math.floor(z / WORLD.tile)}`;
      let t = byTile!.get(k);
      if (!t) byTile!.set(k, (t = { buildings: [], fill: [], trees: [], signs: [], boxes: [], wires: [] }));
      return t;
    };
    for (const b of pr.buildings) get(b[0], b[1]).buildings.push(b);
    for (const b of pr.fill) get(b[0], b[1]).fill.push(b);
    for (const t of pr.trees) get(t[0], t[2]).trees.push(t);
    for (const s of pr.signs) get(s.x, s.z).signs.push(s);
    for (const b of pr.boxes) get(b.x, b.z).boxes.push(b);
    // a power line is cut where it crosses into the next tile (the span across the edge goes with the first)
    for (const line of pr.wires) {
      let cur: number[] = [], key = '';
      for (let k = 0; k < line.length; k++) {
        const [x, , z] = line[k];
        const kk = `${Math.floor(x / WORLD.tile)},${Math.floor(z / WORLD.tile)}`;
        if (key && kk !== key) {
          cur.push(...line[k]);
          if (cur.length >= 6) get(cur[0], cur[2]).wires.push(cur);
          cur = [];
        }
        key = kk;
        cur.push(...line[k]);
      }
      if (cur.length >= 6) get(cur[0], cur[2]).wires.push(cur);
    }
  }
  return byTile.get(`${tx},${tz}`) ?? { buildings: [], fill: [], trees: [], signs: [], boxes: [], wires: [] };
}

/** Make one map tile. */
export function makeTile(tx: number, tz: number): TileData {
  const w = getWorld();
  const size = WORLD.tile, cells = WORLD.cells, step = size / cells;
  const x0 = tx * size, z0 = tz * size;
  const n = cells + 1;
  const h = new Int16Array(n * n);
  const g = new Uint8Array(n * n);
  const c = new Uint8Array(n * n * 3);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = x0 + i * step, z = z0 + j * step;
    h[j * n + i] = Math.round(w.terrain(x, z) * 100);
    g[j * n + i] = w.ground(x, z);
    const col = w.colour(x, z);
    for (let q = 0; q < 3; q++) c[(j * n + i) * 3 + q] = Math.round(col[q] * 255);
  }

  const roads: RoadPiece[] = [];
  const near = (pt: P2, extra: number) => {
    let hit = false;
    w.nodesNear(pt.x, pt.z, 40, (nd, d) => { if (nd.r > 0 && d < nd.r + extra) hit = true; });
    return hit;
  };
  for (const road of w.roads) {
    // quick reject: no sample of the road near this tile
    let any = false;
    for (let i = 0; i < road.pts.length && !any; i += 8) {
      const p = road.pts[i];
      any = p.x > x0 - 40 && p.x < x0 + size + 40 && p.z > z0 - 40 && p.z < z0 + size + 40;
    }
    const last = road.pts[road.pts.length - 1];
    if (!any && !(last.x > x0 - 40 && last.x < x0 + size + 40 && last.z > z0 - 40 && last.z < z0 + size + 40)) continue;
    let start = -1;
    const flush = (end: number) => {
      if (start < 0) return;
      const i0 = start, i1 = Math.min(road.pts.length - 1, end + 1);
      const p: number[] = [];
      for (let i = i0; i <= i1; i++) p.push(r2(road.pts[i].x), r2(road.y[i]), r2(road.pts[i].z));
      const bridges: [number, number][] = road.bridges.filter((b) => b.i1 >= i0 && b.i0 <= i1).map((b) => [Math.max(0, b.i0 - i0), Math.min(i1, b.i1) - i0]);
      const plain: [number, number][] = [];
      let a = -1;
      for (let i = i0; i <= i1; i++) {
        const off = road.id === 'depot-lane' || near(road.pts[i], 1);
        if (off && a < 0) a = i - i0;
        if ((!off || i === i1) && a >= 0) { plain.push([a, off ? i - i0 : i - i0 - 1]); a = -1; }
      }
      // footpaths where the street runs through the built-up town
      const walk: [number, number][] = [];
      // (paved footpaths only along the main streets of the town centres: elsewhere the road edge is earth)
      if (road.cls !== 'nh' && road.cls !== 'lane' && road.id !== 'depot-lane') {
        let wa = -1;
        for (let i = i0; i <= i1; i++) {
          const on = !road.deck[i] && w.density(road.pts[i].x, road.pts[i].z) > 0.22;
          if (on && wa < 0) wa = i - i0;
          if ((!on || i === i1) && wa >= 0) { const e = on ? i - i0 : i - i0 - 1; if (e - wa >= 2) walk.push([wa, e]); wa = -1; }
        }
      }
      roads.push({ id: road.id, cls: road.cls, i0, s0: r2(road.s[i0]), p, bridges, plain, ...(walk.length ? { walk } : {}) });
      start = -1;
    };
    for (let i = 0; i < road.pts.length - 1; i++) {
      const mx = (road.pts[i].x + road.pts[i + 1].x) / 2, mz = (road.pts[i].z + road.pts[i + 1].z) / 2;
      if (inTile(mx, mz, tx, tz)) { if (start < 0) start = i; }
      else flush(i - 1);
    }
    flush(road.pts.length - 2);
  }
  const discs: Disc[] = [];
  w.nodesNear(x0 + size / 2, z0 + size / 2, size, (nd) => { if (nd.r > 0 && inTile(nd.x, nd.z, tx, tz)) discs.push({ x: r2(nd.x), y: r2(nd.y), z: r2(nd.z), r: nd.r }); });
  // railway pieces whose points fall in the tile (one point of overlap each side)
  const rail: number[][] = [];
  for (const line of w.rail) {
    let cur: number[] = [];
    for (let i = 0; i < line.length; i++) {
      const inside = inTile(line[i].x, line[i].z, tx, tz);
      const prevIn = i > 0 && inTile(line[i - 1].x, line[i - 1].z, tx, tz);
      const nextIn = i < line.length - 1 && inTile(line[i + 1].x, line[i + 1].z, tx, tz);
      if (inside || prevIn || nextIn) cur.push(r1(line[i].x), r2(w.terrain(line[i].x, line[i].z)), r1(line[i].z));
      else if (cur.length) { if (cur.length >= 6) rail.push(cur); cur = []; }
    }
    if (cur.length >= 6) rail.push(cur);
  }
  const pr = tileProps(tx, tz);
  return {
    v: TILE_VERSION, tx, tz, x0, z0, size, cells,
    h: b64(new Uint8Array(h.buffer)), g: b64(g), c: b64(c), roads, discs,
    buildings: pr.buildings.flat(), fill: pr.fill.flat(), trees: pr.trees.flat(), rail, wires: pr.wires, signs: pr.signs, boxes: pr.boxes,
  };
}

/** The map's table of contents: tile list, places, roads, water and nodes for the map screen and routes. */
export function makeIndex(): WorldIndex {
  const w = getWorld();
  const every = (pts: P2[], k: number) => pts.filter((_, i) => i % k === 0 || i === pts.length - 1).flatMap((p) => [r1(p.x), r1(p.z)]);
  const ring = (pts: P2[]) => pts.flatMap((p) => [Math.round(p.x), Math.round(p.z)]);
  return {
    v: TILE_VERSION, tile: WORLD.tile, scale: WORLD.scale, water: WORLD.water, tiles: w.tiles, bounds: w.bounds,
    places: w.places.map((p) => ({ id: p.id, n: p.names, kind: p.kind, x: r1(p.x), z: r1(p.z), r: p.radius })),
    roads: w.roads.map((r) => ({ id: r.id, cls: r.cls, ref: r.ref, n: r.names, half: r.prof.half, p: every(r.pts, r.cls === 'lane' ? 4 : 2), from: r.from, to: r.to })),
    sea: w.sea.map(ring), lakes: w.water.map(ring), rail: w.rail.map((l) => every(l, 4)),
    nodes: w.nodes.map((n) => ({ id: n.id, x: r1(n.x), z: r1(n.z), kind: n.kind })),
    alias: w.alias,
  };
}

/** For checks: a building's footprint corner points. */
export function footprint(b: number[]): P2[] {
  const [x, z, , bw, bd, , rot] = b;
  const c = Math.cos(rot), s = Math.sin(rot);
  return [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([u, v]) => ({ x: x + (u * bw) / 2 * c + (v * bd) / 2 * s, z: z - (u * bw) / 2 * s + (v * bd) / 2 * c }));
}
