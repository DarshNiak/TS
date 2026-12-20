// Routes on the road network: the graph of roads between junction nodes, the quickest path
// (big roads count as shorter, like a GPS), and a drivable line in the left-hand lane (India
// keeps left). Used by the autopilot now and the GPS later (M4). Works on the map index, so it
// runs in the browser and in tests alike.
import type { RoadClass } from '../data/navsari';
import { lengths, resample, type P2 } from './geo';
import { laneOffset, PROFILES } from './profiles';
import type { WorldIndex } from './tiles';

interface Edge { road: string; cls: RoadClass; from: string; to: string; /** points from `from` to `to` */ pts: P2[]; len: number; cost: number }

export interface Leg { road: string; from: string; to: string }

export interface Route {
  /** centre of the left lane, every 4 m */
  pts: P2[];
  s: number[];
  legs: Leg[];
  length: number;
}

/** How much longer a metre of each road class feels (slower roads cost more). */
const COST: Record<RoadClass, number> = { nh: 1, major: 1.2, sh: 1.3, town: 1.8, lane: 8 };

const pairs = (p: number[]): P2[] => {
  const out: P2[] = [];
  for (let i = 0; i < p.length; i += 2) out.push({ x: p[i], z: p[i + 1] });
  return out;
};

export class RoadGraph {
  private adj = new Map<string, Edge[]>();
  readonly nodes: Map<string, P2>;

  constructor(readonly index: WorldIndex) {
    this.nodes = new Map(index.nodes.map((n) => [n.id, { x: n.x, z: n.z }]));
    for (const r of index.roads) {
      const pts = pairs(r.p);
      if (pts.length < 2) continue;
      const len = lengths(pts)[pts.length - 1];
      const e = { road: r.id, cls: r.cls, from: r.from, to: r.to, pts, len, cost: len * COST[r.cls] };
      this.add(e);
      this.add({ ...e, from: r.to, to: r.from, pts: pts.slice().reverse() });
    }
  }

  private add(e: Edge): void {
    let l = this.adj.get(e.from);
    if (!l) this.adj.set(e.from, (l = []));
    l.push(e);
  }

  /** A node id for a place id, 'depot' or a node id. */
  resolve(id: string): string {
    return this.index.alias?.[id] ?? id;
  }

  /** Quickest path between two nodes (Dijkstra with a binary heap). */
  path(fromId: string, toId: string): Edge[] | null {
    const from = this.resolve(fromId), to = this.resolve(toId);
    const dist = new Map<string, number>([[from, 0]]);
    const prev = new Map<string, Edge>();
    const heap: [number, string][] = [[0, from]];
    const push = (d: number, n: string) => {
      heap.push([d, n]);
      for (let i = heap.length - 1; i > 0;) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    while (heap.length) {
      const [d, u] = pop();
      if (d > (dist.get(u) ?? Infinity)) continue;
      if (u === to) break;
      for (const e of this.adj.get(u) ?? []) {
        const nd = d + e.cost;
        if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, e); push(nd, e.to); }
      }
    }
    if (!prev.has(to) && from !== to) return null;
    const out: Edge[] = [];
    for (let n = to; n !== from; n = prev.get(n)!.from) out.unshift(prev.get(n)!);
    return out;
  }

  /** A drivable route in the left lane between two nodes (or places), optionally starting with a lead-in. */
  route(from: string, to: string, leadIn: P2[] = []): Route | null {
    const p = this.path(from, to);
    if (!p) return null;
    const pts: P2[] = [...leadIn];
    p.forEach((e, k) => {
      const lane = offsetLeft(resample(e.pts, 4), laneOffset(PROFILES[e.cls]));
      // leave the junctions in the middle of the route to the curve below
      const a = this.nodes.get(e.from)!, b = this.nodes.get(e.to)!;
      // (short pieces between close junctions give up less)
      const trim = Math.min(12, e.len * 0.3);
      const keep = lane.filter((q) => (k === 0 && !leadIn.length) || Math.hypot(q.x - a.x, q.z - a.z) > trim)
        .filter((q) => k === p.length - 1 || Math.hypot(q.x - b.x, q.z - b.z) > trim);
      // through the junction: a curve from where we left the last road to where we join this
      // one, pulled towards the junction's centre (on the paving even where the arms are staggered)
      if (k > 0 && pts.length && keep.length) {
        const A = pts[pts.length - 1], B = keep[0];
        const A0 = pts[pts.length - 2] ?? A, B1 = keep[1] ?? B;
        // control point: where the lane we leave and the lane we join would meet
        const da = { x: A.x - A0.x, z: A.z - A0.z }, db = { x: B1.x - B.x, z: B1.z - B.z };
        const den = da.x * db.z - da.z * db.x;
        let C = { x: (A.x + B.x) / 2, z: (A.z + B.z) / 2 };
        if (Math.abs(den) > 1e-6 * Math.hypot(da.x, da.z) * Math.hypot(db.x, db.z) * 1e3) {
          const t = ((B.x - A.x) * db.z - (B.z - A.z) * db.x) / den;
          const X = { x: A.x + da.x * t, z: A.z + da.z * t };
          if (t > 0 && Math.hypot(X.x - C.x, X.z - C.z) < 25) C = X;
        }
        const n = Math.max(2, Math.ceil(Math.hypot(B.x - A.x, B.z - A.z) / 3));
        for (let j = 1; j < n; j++) {
          const t = j / n, u = 1 - t;
          pts.push({ x: u * u * A.x + 2 * u * t * C.x + t * t * B.x, z: u * u * A.z + 2 * u * t * C.z + t * t * B.z });
        }
      }
      pts.push(...keep);
    });
    if (pts.length < 2) return null;
    const line = resample(pts, 4);
    const s = lengths(line);
    return { pts: line, s, legs: p.map((e) => ({ road: e.road, from: e.from, to: e.to })), length: s[s.length - 1] };
  }
}

/** Shift a polyline sideways to the left of travel. */
export function offsetLeft(pts: P2[], off: number): P2[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { x: p.x + ((b.z - a.z) / L) * off, z: p.z - ((b.x - a.x) / L) * off };
  });
}
