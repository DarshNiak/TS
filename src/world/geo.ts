// Geometry helpers for the world pipeline: projection from latitude/longitude to game metres,
// deterministic noise, polyline smoothing and resampling, and a spatial grid for "nearest
// segment" queries. Pure functions, no randomness that is not seeded.
import { WORLD, type LatLon } from '../data/navsari';

export interface P2 { x: number; z: number }

const M_PER_DEG_LAT = 110574;

/** Latitude/longitude to game metres (x east, z south) around the active map's origin, scaled by WORLD.scale. */
export function project([lat, lon]: LatLon): P2 {
  const o = WORLD.origin, mPerDegLon = 111320 * Math.cos((o[0] * Math.PI) / 180);
  return {
    x: (lon - o[1]) * mPerDegLon * WORLD.scale,
    z: -(lat - WORLD.origin[0]) * M_PER_DEG_LAT * WORLD.scale,
  };
}

/** Game metres to real kilometres (for signs and the map). */
export const realKm = (gameMetres: number) => gameMetres / WORLD.scale / 1000;

// ---- noise ----

function hash2(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * (3 - 2 * t);

/** Smooth value noise, 0..1. */
export function noise2(x: number, z: number, seed = 1): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = fade(x - ix), fz = fade(z - iz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

/** Fractal noise, 0..1 (roughly). */
export function fbm(x: number, z: number, seed = 1, octaves = 3): number {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += noise2(x * f, z * f, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

/** A seeded hash for one integer key, 0..1 (for picking per-object variations). */
export const hash1 = (k: number, seed = 7) => hash2(k, k * 31 + 5, seed);

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ---- polylines ----

/** Centripetal Catmull-Rom through the points, `perSeg` samples per segment. Passes through every point. */
export function catmull(pts: P2[], perSeg = 24): P2[] {
  if (pts.length < 3) return pts.slice();
  const out: P2[] = [];
  const ext = [
    { x: 2 * pts[0].x - pts[1].x, z: 2 * pts[0].z - pts[1].z },
    ...pts,
    { x: 2 * pts[pts.length - 1].x - pts[pts.length - 2].x, z: 2 * pts[pts.length - 1].z - pts[pts.length - 2].z },
  ];
  const tj = (a: P2, b: P2, t: number) => t + Math.sqrt(Math.hypot(b.x - a.x, b.z - a.z)) + 1e-6;
  for (let i = 1; i < ext.length - 2; i++) {
    const p0 = ext[i - 1], p1 = ext[i], p2 = ext[i + 1], p3 = ext[i + 2];
    const t0 = 0, t1 = tj(p0, p1, t0), t2 = tj(p1, p2, t1), t3 = tj(p2, p3, t2);
    for (let k = 0; k < perSeg; k++) {
      const t = t1 + ((t2 - t1) * k) / perSeg;
      const L = (pa: P2, pb: P2, ta: number, tb: number) => ({
        x: ((tb - t) / (tb - ta)) * pa.x + ((t - ta) / (tb - ta)) * pb.x,
        z: ((tb - t) / (tb - ta)) * pa.z + ((t - ta) / (tb - ta)) * pb.z,
      });
      const a1 = L(p0, p1, t0, t1), a2 = L(p1, p2, t1, t2), a3 = L(p2, p3, t2, t3);
      const b1 = L(a1, a2, t0, t2), b2 = L(a2, a3, t1, t3);
      out.push(L(b1, b2, t1, t2));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Cumulative length at each point. */
export function lengths(pts: P2[]): number[] {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  return s;
}

/** Points every `step` metres along the polyline (first and last kept exactly). */
export function resample(pts: P2[], step: number): P2[] {
  const s = lengths(pts);
  const total = s[s.length - 1];
  const n = Math.max(1, Math.round(total / step));
  const out: P2[] = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const d = (total * i) / n;
    while (j < pts.length - 2 && s[j + 1] < d) j++;
    const seg = s[j + 1] - s[j] || 1;
    const t = Math.min(1, Math.max(0, (d - s[j]) / seg));
    out.push({ x: pts[j].x + (pts[j + 1].x - pts[j].x) * t, z: pts[j].z + (pts[j + 1].z - pts[j].z) * t });
  }
  return out;
}

export interface Nearest { d: number; i: number; t: number; x: number; z: number }

/** Nearest point on a polyline: distance, segment index and fraction along it. */
export function nearestOnLine(pts: P2[], x: number, z: number): Nearest {
  let best: Nearest = { d: Infinity, i: 0, t: 0, x: pts[0].x, z: pts[0].z };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const L2 = dx * dx + dz * dz || 1;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / L2));
    const px = a.x + dx * t, pz = a.z + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = { d, i, t, x: px, z: pz };
  }
  return best;
}

/** Signed side of point relative to a polyline: > 0 on the left of travel (seen from above). */
export function sideOf(pts: P2[], n: Nearest, x: number, z: number): number {
  const a = pts[n.i], b = pts[n.i + 1];
  // forward (dx, dz); left of travel seen from above, x east and z south, is (dz, -dx)
  const dx = b.x - a.x, dz = b.z - a.z;
  return (x - n.x) * dz - (z - n.z) * dx;
}

/** Bucketed line segments for fast nearest-segment queries. */
export class SegmentGrid<T> {
  private cells = new Map<number, number[]>();
  private segs: { ax: number; az: number; bx: number; bz: number; data: T; i: number }[] = [];
  private stamp = new Uint32Array(0);
  private query = 0;
  constructor(readonly cell: number) {}
  private key(cx: number, cz: number) { return (cx + 4096) * 8192 + (cz + 4096); }
  add(ax: number, az: number, bx: number, bz: number, data: T, i: number): void {
    const id = this.segs.length;
    this.segs.push({ ax, az, bx, bz, data, i });
    const c = this.cell;
    const x0 = Math.floor(Math.min(ax, bx) / c), x1 = Math.floor(Math.max(ax, bx) / c);
    const z0 = Math.floor(Math.min(az, bz) / c), z1 = Math.floor(Math.max(az, bz) / c);
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      const k = this.key(cx, cz);
      let l = this.cells.get(k);
      if (!l) this.cells.set(k, (l = []));
      l.push(id);
    }
  }
  /** Every segment within `r` of the point, with its distance and fraction along it. */
  near(x: number, z: number, r: number, visit: (data: T, i: number, t: number, d: number) => void): void {
    const c = this.cell;
    const x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c);
    const z0 = Math.floor((z - r) / c), z1 = Math.floor((z + r) / c);
    // a segment spanning several cells is visited once: stamp it with this query's number
    if (this.stamp.length < this.segs.length) { const s = new Uint32Array(this.segs.length * 2); s.set(this.stamp); this.stamp = s; }
    const q = ++this.query;
    const single = x0 === x1 && z0 === z1;
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      const l = this.cells.get(this.key(cx, cz));
      if (!l) continue;
      for (const id of l) {
        if (!single) {
          if (this.stamp[id] === q) continue;
          this.stamp[id] = q;
        }
        const s = this.segs[id];
        const dx = s.bx - s.ax, dz = s.bz - s.az;
        const L2 = dx * dx + dz * dz || 1;
        const t = Math.min(1, Math.max(0, ((x - s.ax) * dx + (z - s.az) * dz) / L2));
        const d = Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t));
        if (d <= r) visit(s.data, s.i, t, d);
      }
    }
  }
}
