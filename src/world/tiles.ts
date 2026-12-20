// World pipeline, stage 2: buildings, trees, signs, landmarks and the 1 km map tiles the game
// streams. A tile holds its terrain heights and ground classes, the road pieces whose
// segments start in it, and everything placed in it. The same tiles feed the renderer and the
// physics, so what you see is what you hit. Deterministic.
import { PLACES, WORLD, type Names } from '../data/navsari';
import { YARD } from '../data/yard';
import { Rng } from '../sim/rng';
import { fbm, hash1, realKm, type P2 } from './geo';
import { getWorld, GROUND, PROFILES, STEP, VERGE, type Node, type Road, type World } from './pipeline';

export const TILE_VERSION = 1;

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
  roads: RoadPiece[];
  discs: Disc[];
  /** x, z, y, w, d, h, rot, colour — 8 numbers per building */
  buildings: number[];
  /** x, y, z, scale, kind (0 broadleaf, 1 palm, 2 orchard) — 5 per tree */
  trees: number[];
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
  /** roads every 8 m: x, z pairs */
  roads: { id: string; cls: Road['cls']; ref?: string; n: Names; half: number; p: number[]; from: string; to: string }[];
  rivers: { id: string; n: Names; w: number; p: number[] }[];
  coast: number[];
  nodes: { id: string; x: number; z: number; kind: Node['kind'] }[];
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const headingOf = (a: P2, b: P2) => Math.atan2(-(b.z - a.z), b.x - a.x);
const left = (h: number) => ({ x: -Math.sin(h), z: -Math.cos(h) });
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------------------------------------------------------- props

interface Props { buildings: number[][]; trees: number[][]; signs: Sign[]; boxes: Box[] }

let props: Props | null = null;
export function getProps(): Props {
  if (!props) props = makeProps(getWorld());
  return props;
}

function makeProps(w: World): Props {
  const buildings: number[][] = [];
  const trees: number[][] = [];
  const signs: Sign[] = [];
  const boxes: Box[] = [];
  const occ = new Set<number>();
  const C = 2;
  const key = (cx: number, cz: number) => (cx + 50000) * 100000 + (cz + 50000);
  const roadById = new Map(w.roads.map((r) => [r.id, r]));
  const placeById = new Map(w.places.map((p) => [p.id, p]));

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
  const siteClear = (x: number, z: number, hw: number, hd: number, rot: number, roadMargin: number) => {
    const c = Math.cos(rot), s = Math.sin(rot);
    const pts = [[0, 0], [hw, hd], [hw, -hd], [-hw, hd], [-hw, -hd]].map(([u, v]) => ({ x: x + u * c + v * s, z: z - u * s + v * c }));
    for (const p of pts) {
      if (!roadClear(p.x, p.z, roadMargin)) return false;
      if (w.coastDist(p.x, p.z) < 40) return false;
      let wet = false;
      w.riverGrid.near(p.x, p.z, 60, (rv, _i, _t, d) => { if (d < rv.w / 2 + 12) wet = true; });
      if (wet) return false;
      if (p.x > YARD.pad.x0 - 15 && p.x < YARD.pad.x1 + 15 && p.z > YARD.pad.z0 - 15 && p.z < YARD.apron.z1 + 15) return false;
      for (const n of w.nodes) if (n.r > 0 && Math.hypot(p.x - n.x, p.z - n.z) < n.r + 6) return false;
      const dx = p.x - w.port.x, dz = p.z - w.port.z;
      const u = dx * w.port.ax + dz * w.port.az, v = -dx * w.port.az + dz * w.port.ax;
      if (Math.abs(u) < w.port.halfLen + 30 && Math.abs(v) < w.port.halfDepth + 30) return false;
    }
    return rectCells(x, z, hw + 0.6, hd + 0.6, rot, (k) => !occ.has(k));
  };
  const place = (x: number, z: number, bw: number, bd: number, floors: number, rot: number, colour: number) => {
    rectCells(x, z, bw / 2 + 0.6, bd / 2 + 0.6, rot, (k) => { occ.add(k); });
    buildings.push([r1(x), r1(z), r2(w.terrain(x, z)), r1(bw), r1(bd), r1(floors * 3.1 + 0.7), r2(rot), colour]);
  };

  // --- buildings: shop-lined frontage along the roads through each town, then the lanes behind
  for (const p of w.places) {
    if (p.radius <= 0) continue;
    const rng = new Rng(hash1([...p.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 3) & 0xffffff) * 4294967296);
    const floorsAt = (r: number) => 1 + Math.round((p.floors - 1) * Math.pow(Math.max(0, 1 - r / p.radius), 1.3) * rng.range(0.45, 1));
    for (const road of w.roads) {
      for (const side of [1, -1]) {
        let s = 0;
        const len = road.s[road.s.length - 1];
        while (s < len) {
          const bw = rng.range(7, 13);
          const i = Math.min(road.pts.length - 2, Math.round(s / STEP));
          const pt = road.pts[i];
          const r = Math.hypot(pt.x - p.x, pt.z - p.z);
          s += bw + rng.range(0.4, 2.5);
          if (r > p.radius) { s += Math.max(0, (r - p.radius) * 0.5); continue; }
          if (rng.next() > 0.95 - 0.55 * (r / p.radius) ** 1.5) continue;
          const h = headingOf(road.pts[i], road.pts[i + 1]);
          const bd = rng.range(9, 16);
          const off = road.prof.half + VERGE + rng.range(2, 4.5) + bd / 2;
          const l = left(h);
          const x = pt.x + l.x * off * side, z = pt.z + l.z * off * side;
          if (siteClear(x, z, bw / 2, bd / 2, h, VERGE + 1)) place(x, z, bw, bd, floorsAt(r), h, rng.int(0, 9));
        }
      }
    }
    const grid = rng.range(0, Math.PI / 2);
    for (let gx = -p.radius; gx <= p.radius; gx += 15) for (let gz = -p.radius; gz <= p.radius; gz += 15) {
      const x = p.x + gx + rng.range(-4, 4), z = p.z + gz + rng.range(-4, 4);
      const r = Math.hypot(x - p.x, z - p.z);
      if (r > p.radius || rng.next() > 0.85 * (1 - (r / p.radius) ** 2)) continue;
      const bw = rng.range(8, 14), bd = rng.range(8, 14), rot = grid + rng.range(-0.08, 0.08);
      if (siteClear(x, z, bw / 2, bd / 2, rot, VERGE + 5)) place(x, z, bw, bd, Math.max(1, floorsAt(r) - 1), rot, rng.int(0, 9));
    }
  }

  // --- trees: roadside avenues, chikoo and mango orchards near Gandevi and Amalsad, palms by the sea
  const rng = new Rng(4242);
  const inTown = (x: number, z: number) => w.places.some((p) => p.radius > 0 && Math.hypot(x - p.x, z - p.z) < p.radius + 20);
  const treeOk = (x: number, z: number, rad: number) => {
    if (!roadClear(x, z, VERGE + 2.5 + rad)) return false;
    let wet = false;
    w.riverGrid.near(x, z, 60, (rv, _i, _t, d) => { if (d < rv.w / 2 + 6) wet = true; });
    if (wet) return false;
    if (x > YARD.pad.x0 - 8 && x < YARD.pad.x1 + 8 && z > YARD.pad.z0 - 8 && z < YARD.apron.z1 + 8) return false;
    for (const n of w.nodes) if (n.r > 0 && Math.hypot(x - n.x, z - n.z) < n.r + 4) return false;
    const dx = x - w.port.x, dz = z - w.port.z;
    if (Math.abs(dx * w.port.ax + dz * w.port.az) < w.port.halfLen + 15 && Math.abs(-dx * w.port.az + dz * w.port.ax) < w.port.halfDepth + 15) return false;
    let free = true;
    rectCells(x, z, rad, rad, 0, (k) => { if (occ.has(k)) free = false; });
    return free;
  };
  const addTree = (x: number, z: number, scale: number, kind: number) => {
    rectCells(x, z, 1, 1, 0, (k) => { occ.add(k); });
    trees.push([r1(x), r2(w.terrain(x, z)), r1(z), r2(scale), kind]);
  };
  // avenues
  for (const road of w.roads) {
    if (road.cls === 'town') continue;
    for (const side of [1, -1]) for (let i = 0; i < road.pts.length - 1; i += 3 + (i % 2)) {
      if (rng.next() > 0.55) continue;
      const pt = road.pts[i];
      if (inTown(pt.x, pt.z)) continue;
      const l = left(headingOf(road.pts[i], road.pts[i + 1]));
      const off = road.prof.half + VERGE + rng.range(4, 7);
      const x = pt.x + l.x * off * side, z = pt.z + l.z * off * side;
      if (treeOk(x, z, 1.5)) addTree(x, z, rng.range(0.8, 1.3), w.coastDist(x, z) < 400 ? 1 : 0);
    }
  }
  // orchards: patches of rows
  const orchardTowns = ['amalsad', 'gandevi', 'bilimora', 'eru'].map((id) => placeById.get(id)!);
  for (const t of orchardTowns) {
    for (let k = 0; k < 7; k++) {
      const a = rng.range(0, Math.PI * 2), d = rng.range(t.radius + 60, t.radius + 520);
      const cx = t.x + Math.cos(a) * d, cz = t.z + Math.sin(a) * d;
      const rot = rng.range(0, Math.PI), c = Math.cos(rot), s = Math.sin(rot);
      const nu = rng.int(5, 11), nv = rng.int(4, 8);
      for (let u = 0; u < nu; u++) for (let v = 0; v < nv; v++) {
        const lu = (u - nu / 2) * 8, lv = (v - nv / 2) * 8;
        const x = cx + lu * c + lv * s, z = cz - lu * s + lv * c;
        if (w.coastDist(x, z) > 60 && treeOk(x, z, 1.2)) addTree(x, z, rng.range(0.75, 0.95), 2);
      }
    }
  }
  // scattered trees and coconut palms
  const b = w.bounds;
  for (let x = b.x0; x < b.x1; x += 26) for (let z = b.z0; z < b.z1; z += 26) {
    const jx = x + rng.range(-11, 11), jz = z + rng.range(-11, 11);
    const cd = w.coastDist(jx, jz);
    if (cd < 30) continue;
    const coastal = cd < 450;
    const p = (coastal ? 0.35 : 0.07) + 0.3 * Math.max(0, fbm(jx / 300, jz / 300, 9, 2) - 0.55) * 4;
    if (rng.next() > p) continue;
    if (inTown(jx, jz) && rng.next() > 0.25) continue;
    if (treeOk(jx, jz, 1.5)) addTree(jx, jz, rng.range(0.7, 1.4), coastal && rng.next() < 0.8 ? 1 : 0);
  }

  // --- signs at junctions: one on each approach, listing where each exit goes
  const arrivalSamples = Math.ceil(120 / STEP);
  const destOf = (road: Road, i: number, dir: number) => {
    const out: { n: Names; km: number }[] = [];
    const stops = road.stops.filter((st) => (st.i - i) * dir > 0).sort((a, b) => (a.i - b.i) * dir);
    const endNode = dir > 0 ? road.to : road.from;
    const endIdx = dir > 0 ? road.pts.length - 1 : 0;
    const list = [...stops];
    if (!list.some((st) => st.place === endNode) && placeById.has(endNode)) list.push({ place: endNode, i: endIdx });
    for (const st of list) {
      const pl = placeById.get(st.place)!;
      if (pl.kind === 'village' && !pl.beyondKm && pl.names.en !== 'NH 48') continue;
      out.push({ n: pl.names, km: Math.round(realKm(Math.abs(road.s[st.i] - road.s[i])) + (pl.beyondKm ?? 0)) });
    }
    if (out.length > 2) return [out[0], out[out.length - 1]];
    return out;
  };
  for (const n of w.nodes) {
    if (n.kind !== 'junction') continue;
    const dirs: { road: Road; i: number; dir: number }[] = [];
    for (const a of n.arms) {
      const road = roadById.get(a.road)!;
      if (a.i < road.pts.length - 1) dirs.push({ road, i: a.i, dir: 1 });
      if (a.i > 0) dirs.push({ road, i: a.i, dir: -1 });
    }
    for (const app of dirs) {
      const j = app.i + app.dir * arrivalSamples;
      if (j < 0 || j >= app.road.pts.length) continue;
      const k = Math.min(app.road.pts.length - 1, Math.max(0, j - app.dir));
      const travel = headingOf(app.road.pts[j], app.road.pts[k]);
      const rows: Sign['rows'] = [];
      for (const ex of dirs) {
        if (ex === app) continue;
        const m = Math.min(ex.road.pts.length - 1, Math.max(0, ex.i + ex.dir * 6));
        const a = wrap(headingOf(ex.road.pts[ex.i], ex.road.pts[m]) - travel);
        for (const d of destOf(ex.road, ex.i, ex.dir)) rows.push({ n: d.n, km: d.km, a: r2(a) });
      }
      if (!rows.length) continue;
      rows.sort((p, q) => (q.a ?? 0) - (p.a ?? 0));
      const l = left(travel);
      const off = app.road.prof.half + VERGE + 2;
      const p = app.road.pts[j];
      signs.push({ k: 'dir', x: r1(p.x + l.x * off), y: r2(w.terrain(p.x + l.x * off, p.z + l.z * off)), z: r1(p.z + l.z * off), h: r2(travel), cls: app.road.cls, ref: app.road.ref, rows: rows.slice(0, 5) });
    }
  }

  // --- town name boards where each road enters a town
  for (const p of w.places) {
    if (p.radius <= 0) continue;
    const R = p.radius + 25;
    for (const road of w.roads) {
      if (road.cls === 'town') continue;
      for (let i = 1; i < road.pts.length; i++) {
        const a = road.pts[i - 1], c = road.pts[i];
        const ra = Math.hypot(a.x - p.x, a.z - p.z), rc = Math.hypot(c.x - p.x, c.z - p.z);
        if ((ra - R) * (rc - R) >= 0) continue;
        const dir = rc < ra ? 1 : -1; // travelling into town
        const j = i;
        const travel = dir > 0 ? headingOf(a, c) : headingOf(c, a);
        const l = left(travel);
        const off = road.prof.half + VERGE + 1.5;
        const at = dir > 0 ? c : a;
        signs.push({ k: 'town', x: r1(at.x + l.x * off), y: r2(w.terrain(at.x + l.x * off, at.z + l.z * off)), z: r1(at.z + l.z * off), h: r2(travel), cls: road.cls, rows: [{ n: p.names }] });
        void j;
      }
    }
  }

  // --- milestones every 5 real km, white with a yellow (NH) or green (SH) top
  const every = 5000 * WORLD.scale;
  for (const road of w.roads) {
    if (road.cls === 'town') continue;
    for (let s = every; s < road.s[road.s.length - 1] - 60; s += every) {
      const i = Math.round(s / STEP);
      if (w.nodes.some((n) => Math.hypot(road.pts[i].x - n.x, road.pts[i].z - n.z) < n.r + 60)) continue;
      for (const dir of [1, -1]) {
        const d = destOf(road, i, dir);
        if (!d.length) continue;
        const k = Math.min(road.pts.length - 1, Math.max(0, i + dir));
        const travel = headingOf(road.pts[i], road.pts[k]);
        const l = left(travel);
        const off = road.prof.half + VERGE + 0.8;
        const p = road.pts[i];
        const far = d[d.length - 1];
        signs.push({ k: 'mile', x: r1(p.x + l.x * off), y: r2(w.terrain(p.x + l.x * off, p.z + l.z * off)), z: r1(p.z + l.z * off), h: r2(travel), cls: road.cls, ref: road.ref, rows: [{ n: far.n, km: far.km }] });
      }
    }
  }

  // --- map edges: a barrier across the road and a sign
  for (const n of w.nodes) {
    if (n.kind !== 'edge') continue;
    const road = roadById.get(n.arms[0].road)!;
    const i = n.arms[0].i, j = i === 0 ? 1 : i - 1;
    const back = headingOf(road.pts[i], road.pts[j]); // pointing back into the map
    const out = back + Math.PI;
    const p = road.pts[i];
    boxes.push({ k: 'barrier', x: r1(p.x), y: r2(n.y + 0.6), z: r1(p.z), hx: 0.3, hy: 0.6, hz: road.prof.half + 2, rot: r2(out), solid: 1 });
    const f = { x: Math.cos(back), z: -Math.sin(back) };
    const place = w.places.find((pl) => pl.id === (i === 0 ? road.from : road.to));
    signs.push({ k: 'edge', x: r1(p.x + f.x * 12), y: r2(n.y), z: r1(p.z + f.z * 12), h: r2(out), cls: road.cls, ref: road.ref, rows: place ? [{ n: place.names, km: place.beyondKm }] : [] });
  }

  // --- bridge parapets
  for (const road of w.roads) for (const br of road.bridges) {
    for (let i = br.i0; i < br.i1; i++) {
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

  // --- toll plaza on NH48: canopy, islands with booths (traffic lanes stay open)
  {
    const road = roadById.get(w.toll.road)!;
    const i = w.toll.i;
    const h = headingOf(road.pts[i], road.pts[i + 1]), l = left(h);
    const p = road.pts[i], y = road.y[i];
    const prof = PROFILES.nh;
    boxes.push({ k: 'canopy', x: r1(p.x), y: r2(y + 6.8), z: r1(p.z), hx: 9, hy: 0.6, hz: prof.half + 3, rot: r2(h), solid: 0 });
    for (const off of [0, prof.half - 0.6, -(prof.half - 0.6)]) {
      const x = p.x + l.x * off, z = p.z + l.z * off;
      const hw = off === 0 ? prof.median - 0.2 : 0.6;
      boxes.push({ k: 'island', x: r2(x), y: r2(y + 0.15), z: r2(z), hx: 8, hy: 0.15, hz: r2(hw), rot: r2(h), solid: 1 });
      boxes.push({ k: 'booth', x: r2(x), y: r2(y + 1.5), z: r2(z), hx: 1.4, hy: 1.2, hz: r2(Math.min(hw, 0.6)), rot: r2(h), solid: 1 });
      boxes.push({ k: 'pillar', x: r2(x + Math.cos(h) * 6), y: r2(y + 3.4), z: r2(z - Math.sin(h) * 6), hx: 0.3, hy: 3.4, hz: 0.3, rot: r2(h), solid: 1 });
    }
    const f = { x: Math.cos(h), z: -Math.sin(h) };
    for (const dir of [1, -1]) {
      const sx = p.x - f.x * 70 * dir + l.x * (prof.half + 3) * dir, sz = p.z - f.z * 70 * dir + l.z * (prof.half + 3) * dir;
      signs.push({ k: 'toll', x: r1(sx), y: r2(w.terrain(sx, sz)), z: r1(sz), h: r2(dir > 0 ? h : h + Math.PI), cls: 'nh', ref: 'NH 48', rows: [{ n: w.toll.names }] });
    }
  }

  // --- Hazira port: container stacks behind the quay, ship-to-shore cranes on it
  {
    const P = w.port;
    const rng2 = new Rng(77);
    const hz = placeById.get('hazira')!;
    const toLocal = (x: number, z: number) => { const dx = x - P.x, dz = z - P.z; return { u: dx * P.ax + dz * P.az, v: -dx * P.az + dz * P.ax }; };
    const toWorld = (u: number, v: number) => ({ x: P.x + u * P.ax - v * P.az, z: P.z + u * P.az + v * P.ax });
    const quayV = Math.sign(toLocal(hz.x, hz.z).v) * -P.halfDepth; // quay edge is opposite the road
    const inV = -Math.sign(quayV);
    const roadU = toLocal(hz.x, hz.z).u;
    const rot = Math.atan2(-P.az, P.ax); // heading of +u
    boxes.push({ k: 'pad', x: r2(P.x), y: r2(P.y - 0.5), z: r2(P.z), hx: P.halfLen, hy: 0.5, hz: r2(P.halfDepth), rot: r2(rot), solid: 1 });
    for (let bu = -P.halfLen + 20; bu < P.halfLen - 30; bu += 64) {
      if (Math.abs(bu + 26 - roadU) < 44) continue;
      for (let bv = 0; bv < 3; bv++) {
        const v0 = quayV + inV * (60 + bv * 32);
        if (Math.abs(v0) > P.halfDepth - 12) continue;
        for (let row = 0; row < 8; row++) for (let col = 0; col < 4; col++) {
          const u = bu + col * 13, v = v0 + inV * row * 2.6;
          const n = rng2.int(1, 4);
          const c = toWorld(u + 6.1, v);
          for (let k = 0; k < n; k++) boxes.push({ k: 'container', x: r2(c.x), y: r2(P.y + 1.3 + k * 2.6), z: r2(c.z), hx: 6.1, hy: 1.29, hz: 1.21, rot: r2(rot), c: rng2.int(0, 7), solid: 0 });
          // one invisible solid box covers the whole stack
          boxes.push({ k: 'solid', x: r2(c.x), y: r2(P.y + 1.3 * n), z: r2(c.z), hx: 6.1, hy: r2(1.3 * n), hz: 1.21, rot: r2(rot), solid: 1 });
        }
      }
    }
    for (const cu of [-140, -40, 60, 160]) {
      const legs = [[-9, 0], [9, 0], [-9, 16], [9, 16]];
      for (const [du, dv] of legs) {
        const c = toWorld(cu + du, quayV + inV * (4 + dv));
        boxes.push({ k: 'crane', x: r2(c.x), y: r2(P.y + 20), z: r2(c.z), hx: 0.7, hy: 20, hz: 0.7, rot: r2(rot), c: 0, solid: 1 });
      }
      for (const du of [-9, 9]) {
        const c = toWorld(cu + du, quayV + inV * 4 - inV * 14);
        boxes.push({ k: 'beam', x: r2(c.x), y: r2(P.y + 40), z: r2(c.z), hx: 0.8, hy: 0.9, hz: 34, rot: r2(rot), c: 0, solid: 0 });
      }
      const c = toWorld(cu, quayV + inV * 12);
      boxes.push({ k: 'beam', x: r2(c.x), y: r2(P.y + 30), z: r2(c.z), hx: 10, hy: 1.2, hz: 9, rot: r2(rot), c: 1, solid: 0 });
    }
  }

  // --- Dandi: a salt-march memorial (an original design) at the end of the Dandi road
  {
    const road = roadById.get('dandi-road')!;
    const n = road.pts.length - 1;
    const h = headingOf(road.pts[n - 3], road.pts[n]);
    const at = { x: road.pts[n].x + Math.cos(h) * 40, z: road.pts[n].z - Math.sin(h) * 40 };
    const y = w.terrain(at.x, at.z);
    boxes.push({ k: 'plinth', x: r1(at.x), y: r2(y + 0.6), z: r1(at.z), hx: 7, hy: 0.6, hz: 7, rot: r2(h), solid: 1 });
    boxes.push({ k: 'plinth', x: r1(at.x), y: r2(y + 1.6), z: r1(at.z), hx: 4, hy: 0.4, hz: 4, rot: r2(h), solid: 1 });
    boxes.push({ k: 'pillar', x: r1(at.x), y: r2(y + 2 + 9), z: r1(at.z), hx: 1.1, hy: 9, hz: 1.1, rot: r2(h), solid: 1 });
    boxes.push({ k: 'crystal', x: r1(at.x), y: r2(y + 2 + 18 + 2.2), z: r1(at.z), hx: 2.2, hy: 2.2, hz: 2.2, rot: r2(h), solid: 0 });
  }

  return { buildings, trees, signs, boxes };
}

// ---------------------------------------------------------------- tiles

// Node's Buffer when there is one (the build), else atob/btoa (the browser)
const NodeBuffer = (globalThis as { Buffer?: { from(a: unknown, b?: unknown, c?: unknown): { toString(e: string): string } & ArrayLike<number> } }).Buffer;

const b64 = (bytes: Uint8Array) => {
  if (NodeBuffer) return NodeBuffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};

/** Decode a base64 string to bytes (browser and Node). */
export function unb64(s: string): Uint8Array {
  if (NodeBuffer) return new Uint8Array(NodeBuffer.from(s, 'base64'));
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A tile's heights as metres. */
export function tileHeights(t: TileData): Float32Array {
  const b = unb64(t.h);
  const i16 = new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2);
  const out = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) out[i] = i16[i] / 100;
  return out;
}

export const tileKey = (tx: number, tz: number) => `${tx},${tz}`;
const inTile = (x: number, z: number, tx: number, tz: number) => Math.floor(x / WORLD.tile) === tx && Math.floor(z / WORLD.tile) === tz;

/** Make one map tile. */
export function makeTile(tx: number, tz: number): TileData {
  const w = getWorld();
  const pr = getProps();
  const size = WORLD.tile, cells = WORLD.cells, step = size / cells;
  const x0 = tx * size, z0 = tz * size;
  const n = cells + 1;
  const h = new Int16Array(n * n);
  const g = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = x0 + i * step, z = z0 + j * step;
    h[j * n + i] = Math.round(w.terrain(x, z) * 100);
    g[j * n + i] = w.ground(x, z);
  }

  const roads: RoadPiece[] = [];
  for (const road of w.roads) {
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
        const pt = road.pts[i];
        const off = w.nodes.some((nd) => nd.r > 0 && Math.hypot(pt.x - nd.x, pt.z - nd.z) < nd.r + 1) || (road.id === 'depot-lane');
        if (off && a < 0) a = i - i0;
        if ((!off || i === i1) && a >= 0) { plain.push([a, off ? i - i0 : i - i0 - 1]); a = -1; }
      }
      roads.push({ id: road.id, cls: road.cls, i0, s0: r2(road.s[i0]), p, bridges, plain });
      start = -1;
    };
    for (let i = 0; i < road.pts.length - 1; i++) {
      const mx = (road.pts[i].x + road.pts[i + 1].x) / 2, mz = (road.pts[i].z + road.pts[i + 1].z) / 2;
      if (inTile(mx, mz, tx, tz)) { if (start < 0) start = i; }
      else flush(i - 1);
    }
    flush(road.pts.length - 2);
  }
  const discs = w.nodes.filter((nd) => nd.r > 0 && inTile(nd.x, nd.z, tx, tz)).map((nd) => ({ x: r2(nd.x), y: r2(nd.y), z: r2(nd.z), r: nd.r }));
  const buildings = pr.buildings.filter((b) => inTile(b[0], b[1], tx, tz)).flat();
  const trees = pr.trees.filter((t) => inTile(t[0], t[2], tx, tz)).flat();
  const signs = pr.signs.filter((s) => inTile(s.x, s.z, tx, tz));
  const boxes = pr.boxes.filter((b) => inTile(b.x, b.z, tx, tz));
  return {
    v: TILE_VERSION, tx, tz, x0, z0, size, cells,
    h: b64(new Uint8Array(h.buffer)), g: b64(g), roads, discs, buildings, trees, signs, boxes,
  };
}

/** The map's table of contents: tile list, places, roads, rivers and coast for the map screen. */
export function makeIndex(): WorldIndex {
  const w = getWorld();
  const every = (pts: P2[], k: number) => pts.filter((_, i) => i % k === 0 || i === pts.length - 1).flatMap((p) => [r1(p.x), r1(p.z)]);
  return {
    v: TILE_VERSION, tile: WORLD.tile, scale: WORLD.scale, water: WORLD.water, tiles: w.tiles, bounds: w.bounds,
    places: w.places.filter((p) => !p.id.startsWith('nh48')).map((p) => ({ id: p.id, n: p.names, kind: p.kind, x: r1(p.x), z: r1(p.z), r: p.radius })),
    roads: w.roads.map((r) => ({ id: r.id, cls: r.cls, ref: r.ref, n: r.names, half: r.prof.half, p: every(r.pts, 2), from: r.from, to: r.to })),
    rivers: w.rivers.map((r) => ({ id: r.id, n: r.names, w: r.w, p: every(r.pts, 3) })),
    coast: w.coast.flatMap((p) => [r1(p.x), r1(p.z)]),
    nodes: w.nodes.map((n) => ({ id: n.id, x: r1(n.x), z: r1(n.z), kind: n.kind })),
  };
}

export { GROUND, PLACES };
