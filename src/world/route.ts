// Routes on the road network: the graph of roads between junction nodes, shortest paths, and a
// drivable line in the left-hand lane (India keeps left). Used by the autopilot now and the
// GPS later (M4). Works on the map index, so it runs in the browser and in tests alike.
import { PROFILES } from './pipeline';
import { lengths, resample, type P2 } from './geo';
import type { WorldIndex } from './tiles';

interface Edge { road: string; from: string; to: string; /** points from `from` to `to` */ pts: P2[]; len: number }

export interface Leg { road: string; from: string; to: string }

export interface Route {
  /** centre of the left lane, every 4 m */
  pts: P2[];
  s: number[];
  legs: Leg[];
  length: number;
}

const pairs = (p: number[]): P2[] => {
  const out: P2[] = [];
  for (let i = 0; i < p.length; i += 2) out.push({ x: p[i], z: p[i + 1] });
  return out;
};

export class RoadGraph {
  private edges: Edge[] = [];
  private adj = new Map<string, Edge[]>();
  readonly nodes: Map<string, P2>;

  constructor(readonly index: WorldIndex) {
    this.nodes = new Map(index.nodes.map((n) => [n.id, { x: n.x, z: n.z }]));
    for (const r of index.roads) {
      const pts = pairs(r.p);
      const on: { i: number; id: string }[] = [];
      for (const n of index.nodes) {
        let bi = -1, bd = 6;
        pts.forEach((p, i) => { const d = Math.hypot(p.x - n.x, p.z - n.z); if (d < bd) { bd = d; bi = i; } });
        if (bi >= 0) on.push({ i: bi, id: n.id });
      }
      on.sort((a, b) => a.i - b.i);
      for (let k = 0; k < on.length - 1; k++) {
        const seg = pts.slice(on[k].i, on[k + 1].i + 1);
        if (seg.length < 2) continue;
        const len = lengths(seg)[seg.length - 1];
        this.add({ road: r.id, from: on[k].id, to: on[k + 1].id, pts: seg, len });
        this.add({ road: r.id, from: on[k + 1].id, to: on[k].id, pts: seg.slice().reverse(), len });
      }
    }
  }

  private add(e: Edge): void {
    this.edges.push(e);
    let l = this.adj.get(e.from);
    if (!l) this.adj.set(e.from, (l = []));
    l.push(e);
  }

  /** Shortest path between two nodes (Dijkstra on road length). */
  path(from: string, to: string): Edge[] | null {
    const dist = new Map<string, number>([[from, 0]]);
    const prev = new Map<string, Edge>();
    const open = new Set([from]);
    while (open.size) {
      let u = '', best = Infinity;
      for (const n of open) { const d = dist.get(n)!; if (d < best) { best = d; u = n; } }
      open.delete(u);
      if (u === to) break;
      for (const e of this.adj.get(u) ?? []) {
        const d = best + e.len;
        if (d < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, d); prev.set(e.to, e); open.add(e.to); }
      }
    }
    if (!prev.has(to) && from !== to) return null;
    const out: Edge[] = [];
    for (let n = to; n !== from; n = prev.get(n)!.from) out.unshift(prev.get(n)!);
    return out;
  }

  /** A drivable route in the left lane between two nodes, optionally starting with a lead-in. */
  route(from: string, to: string, leadIn: P2[] = []): Route | null {
    const p = this.path(from, to);
    if (!p) return null;
    const cls = new Map(this.index.roads.map((r) => [r.id, r.cls]));
    const pts: P2[] = [...leadIn];
    p.forEach((e, k) => {
      const prof = PROFILES[cls.get(e.road)!];
      const off = prof.divided ? prof.median + prof.laneW * 1.5 : prof.laneW / 2;
      const lane = offsetLeft(resample(e.pts, 4), off);
      // trim the corners at the junctions in the middle of the route
      const a = this.nodes.get(e.from)!, b = this.nodes.get(e.to)!;
      const keep = lane.filter((q) => (k === 0 && !leadIn.length) || Math.hypot(q.x - a.x, q.z - a.z) > 12)
        .filter((q) => k === p.length - 1 || Math.hypot(q.x - b.x, q.z - b.z) > 12);
      pts.push(...keep);
    });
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
