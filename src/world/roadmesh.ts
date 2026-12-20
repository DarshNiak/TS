// Road geometry from tile data, as plain arrays: the drivable surface (paving, raised NH
// median kerb, sloped earth verges, junction discs) used by both the physics trimesh and the
// renderer, plus paint markings for the renderer. India drives on the left; markings follow
// IRC style (white dashes 3 m / 4.5 m, white edge lines, yellow next to a median).
import { WORLD } from '../data/navsari';
import { PROFILES, UNDER, VERGE } from './profiles';
import type { Disc, RoadPiece } from './tiles';

export interface Mesh {
  positions: number[];
  uvs: number[];
  indices: number[];
}

const empty = (): Mesh => ({ positions: [], uvs: [], indices: [] });
const KERB = 0.18;

/** Left-of-travel unit vector at each sample (x east, z south: left = (dz, -dx)). */
function lefts(p: number[]): { x: number; z: number }[] {
  const n = p.length / 3;
  const out: { x: number; z: number }[] = [];
  for (let k = 0; k < n; k++) {
    const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
    const dx = p[b * 3] - p[a * 3], dz = p[b * 3 + 2] - p[a * 3 + 2];
    const L = Math.hypot(dx, dz) || 1;
    out.push({ x: dz / L, z: -dx / L });
  }
  return out;
}

const inRanges = (k: number, r: [number, number][]) => r.some(([a, b]) => k >= a && k <= b);

/**
 * A strip across the road between sideways offsets (left positive) with heights relative to
 * the surface, for every sample. `cols` lists [offset, dy] from left to right.
 */
function strip(piece: RoadPiece, cols: (k: number) => [number, number][], out: Mesh, uScale = 1): void {
  const p = piece.p;
  const n = p.length / 3;
  const L = lefts(p);
  const base = out.positions.length / 3;
  const width = cols(0).length;
  let s = piece.s0;
  for (let k = 0; k < n; k++) {
    if (k > 0) s += Math.hypot(p[k * 3] - p[k * 3 - 3], p[k * 3 + 2] - p[k * 3 - 1]);
    const c = cols(k);
    for (let j = 0; j < width; j++) {
      const [off, dy] = c[j];
      out.positions.push(p[k * 3] + L[k].x * off, p[k * 3 + 1] + dy, p[k * 3 + 2] + L[k].z * off);
      out.uvs.push(s * uScale, j / (width - 1));
    }
    if (k < n - 1) for (let j = 0; j < width - 1; j++) {
      const a = base + k * width + j, b = a + 1, c2 = a + width, d = c2 + 1;
      // faces up: (left, right, next-left) winds anticlockwise seen from above
      out.indices.push(a, b, c2, b, d, c2);
    }
  }
}

/** Cross-section of the surface, left to right: [offset from centre, height above the road]. */
function section(piece: RoadPiece, k: number): [number, number][] {
  const prof = PROFILES[piece.cls];
  const H = prof.half;
  if (prof.divided) {
    // the median kerb is flat where there is a gap in it (junctions)
    const m = prof.median, kerb = inRanges(k, piece.plain) ? 0 : KERB;
    return [[H + VERGE, -UNDER + 0.05], [H, 0], [m, 0], [m - 0.12, kerb], [-m + 0.12, kerb], [-m, 0], [-H, 0], [-H - VERGE, -UNDER + 0.05]];
  }
  return [[H + VERGE, -UNDER + 0.05], [H, 0], [-H, 0], [-H - VERGE, -UNDER + 0.05]];
}

/** The drivable surface of road pieces and junction discs, as one triangle mesh. */
export function surface(pieces: RoadPiece[], discs: Disc[]): Mesh {
  const out = empty();
  for (const piece of pieces) strip(piece, (k) => section(piece, k), out);
  for (const d of discs) disc(d, out, true);
  return out;
}

/** A junction disc with its verge ring. */
function disc(d: Disc, out: Mesh, verge: boolean, dy = 0): void {
  const seg = 28;
  const base = out.positions.length / 3;
  out.positions.push(d.x, d.y + dy, d.z);
  out.uvs.push(0.5, 0.5);
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    out.positions.push(d.x + Math.cos(a) * d.r, d.y + dy, d.z + Math.sin(a) * d.r);
    out.uvs.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
  }
  // anticlockwise seen from above (+y): with z south, increasing a turns clockwise from above, so wind (centre, next, this)
  for (let i = 0; i < seg; i++) out.indices.push(base, base + i + 2, base + i + 1);
  if (!verge) return;
  const ring = out.positions.length / 3;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    out.positions.push(d.x + Math.cos(a) * d.r, d.y + dy, d.z + Math.sin(a) * d.r);
    out.positions.push(d.x + Math.cos(a) * (d.r + VERGE), d.y - UNDER + 0.05, d.z + Math.sin(a) * (d.r + VERGE));
    out.uvs.push(0, 0, 0, 1);
  }
  for (let i = 0; i < seg; i++) {
    const a = ring + i * 2, b = a + 1, c = a + 2, e = a + 3;
    out.indices.push(a, c, b, b, c, e);
  }
}

export interface RoadVisual {
  asphalt: Mesh;
  verge: Mesh;
  median: Mesh;
  white: Mesh;
  yellow: Mesh;
  /** bridge deck sides and piers */
  concrete: Mesh;
  /** footpaths: paver tops and kerb faces (drawn over the verge in built-up streets) */
  walk: Mesh;
}

/** Everything the renderer draws for the roads of one tile. */
export function roadVisual(pieces: RoadPiece[], discs: Disc[]): RoadVisual {
  const v: RoadVisual = { asphalt: empty(), verge: empty(), median: empty(), white: empty(), yellow: empty(), concrete: empty(), walk: empty() };
  for (const piece of pieces) {
    const prof = PROFILES[piece.cls];
    const H = prof.half;
    const plain = (k: number) => inRanges(k, piece.plain);
    strip(piece, () => [[H, 0], [-H, 0]], v.asphalt, 1 / 6);
    strip(piece, () => [[H + VERGE, -UNDER + 0.05], [H, 0]], v.verge, 1 / 4);
    strip(piece, () => [[-H, 0], [-H - VERGE, -UNDER + 0.05]], v.verge, 1 / 4);
    if (prof.divided) {
      const m = prof.median;
      medianStrip(piece, m, v.median, plain);
    }
    // paint
    const y = 0.015;
    const line = (off: number, w: number, mesh: Mesh, dashed: boolean) => paint(piece, off, w, y, mesh, dashed, plain);
    if (prof.divided) {
      const m = prof.median;
      for (const side of [1, -1]) {
        line(side * (m + 0.25), 0.15, v.yellow, false);
        line(side * (m + prof.laneW), 0.12, v.white, true);
        line(side * (m + 2 * prof.laneW + 0.1), 0.15, v.white, false);
      }
    } else if (piece.cls === 'major') {
      // four lanes, undivided: a double centre line, dashed lane lines, solid edges
      for (const side of [1, -1]) {
        line(side * 0.15, 0.12, v.white, false);
        line(side * prof.laneW, 0.12, v.white, true);
        line(side * (2 * prof.laneW - 0.05), 0.15, v.white, false);
      }
    } else if (piece.cls === 'sh') {
      line(0, 0.12, v.white, true);
      line(prof.laneW - 0.05, 0.15, v.white, false);
      line(-prof.laneW + 0.05, 0.15, v.white, false);
    }
    for (const [a, b] of piece.bridges) bridgeSides(piece, a, b, H, v.concrete);
    for (const [a, b] of piece.walk ?? []) {
      const sub = { ...piece, p: piece.p.slice(a * 3, (b + 1) * 3), s0: piece.s0 + a * 4 };
      // kerb face, then a paved footpath that covers the verge (its outer edge meets the ground)
      strip(sub, () => [[H + VERGE + 0.4, -UNDER], [H + VERGE + 0.4, 0.15], [H + 0.02, 0.15], [H, 0.005]], v.walk, 1 / 2);
      strip(sub, () => [[-H, 0.005], [-H - 0.02, 0.15], [-H - VERGE - 0.4, 0.15], [-H - VERGE - 0.4, -UNDER]], v.walk, 1 / 2);
    }
  }
  for (const d of discs) { disc(d, v.asphalt, false, 0.008); disc({ ...d }, v.verge, true, -0.001); }
  return v;
}

function medianStrip(piece: RoadPiece, m: number, out: Mesh, plain: (k: number) => boolean): void {
  const p = piece.p;
  const n = p.length / 3;
  const L = lefts(p);
  for (let k = 0; k < n - 1; k++) {
    if (plain(k) || plain(k + 1)) continue;
    const base = out.positions.length / 3;
    for (const kk of [k, k + 1]) {
      for (const [off, dy] of [[m, 0.01], [m - 0.12, KERB], [-m + 0.12, KERB], [-m, 0.01]] as [number, number][])
        out.positions.push(p[kk * 3] + L[kk].x * off, p[kk * 3 + 1] + dy, p[kk * 3 + 2] + L[kk].z * off);
      out.uvs.push(0, 0, 0.08, 0, 0.92, 0, 1, 0);
    }
    for (let j = 0; j < 3; j++) { const a = base + j, b = a + 1, c = base + 4 + j, d = c + 1; out.indices.push(a, b, c, b, d, c); }
  }
}

function paint(piece: RoadPiece, off: number, w: number, y: number, out: Mesh, dashed: boolean, plain: (k: number) => boolean): void {
  const p = piece.p;
  const n = p.length / 3;
  const L = lefts(p);
  let s = piece.s0;
  for (let k = 0; k < n - 1; k++) {
    const seg = Math.hypot(p[k * 3 + 3] - p[k * 3], p[k * 3 + 5] - p[k * 3 + 2]);
    const s0 = s;
    s += seg;
    if (plain(k) || plain(k + 1)) continue;
    // dashes: 3 m paint, 4.5 m gap, phased on the distance along the whole road
    const ranges: [number, number][] = dashed ? dashesIn(s0, s) : [[s0, s]];
    for (const [a, b] of ranges) {
      const ta = (a - s0) / seg, tb = (b - s0) / seg;
      const base = out.positions.length / 3;
      for (const t of [ta, tb]) {
        const x = p[k * 3] + (p[k * 3 + 3] - p[k * 3]) * t, yy = p[k * 3 + 1] + (p[k * 3 + 4] - p[k * 3 + 1]) * t, z = p[k * 3 + 2] + (p[k * 3 + 5] - p[k * 3 + 2]) * t;
        const lx = L[k].x + (L[k + 1].x - L[k].x) * t, lz = L[k].z + (L[k + 1].z - L[k].z) * t;
        out.positions.push(x + lx * (off + w / 2), yy + y, z + lz * (off + w / 2), x + lx * (off - w / 2), yy + y, z + lz * (off - w / 2));
        out.uvs.push(0, 0, 0, 1);
      }
      out.indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
}

function dashesIn(a: number, b: number): [number, number][] {
  const P = 7.5, D = 3;
  const out: [number, number][] = [];
  for (let k = Math.floor(a / P); k * P < b; k++) {
    const d0 = Math.max(a, k * P), d1 = Math.min(b, k * P + D);
    if (d1 > d0) out.push([d0, d1]);
  }
  return out;
}

/** Deck edges (a 1.2 m deep slab face each side) and piers down to the river bed every 24 m. */
function bridgeSides(piece: RoadPiece, a: number, b: number, H: number, out: Mesh): void {
  const p = piece.p;
  const L = lefts(p);
  for (const side of [1, -1]) {
    const base = out.positions.length / 3;
    for (let k = a; k <= b; k++) {
      const off = side * (H + 0.6);
      const x = p[k * 3] + L[k].x * off, y = p[k * 3 + 1], z = p[k * 3 + 2] + L[k].z * off;
      out.positions.push(x, y - 0.02, z, x, y - 1.2, z);
      out.uvs.push(k, 0, k, 1);
      if (k < b) {
        const i = base + (k - a) * 2;
        if (side > 0) out.indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
        else out.indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
      }
    }
  }
  // piers: a box under the deck centre line
  for (let k = a + 3; k < b - 2; k += 6) {
    const x = p[k * 3], y = p[k * 3 + 1] - 1.2, z = p[k * 3 + 2];
    const lx = L[k].x, lz = L[k].z;
    const fx = -lz, fz = lx;
    const hw = H * 0.7, hd = 0.8, bottom = WORLD.water - 3;
    const base = out.positions.length / 3;
    const corners = [[hw, hd], [-hw, hd], [-hw, -hd], [hw, -hd]];
    for (const [u, v] of corners) {
      out.positions.push(x + lx * u + fx * v, y, z + lz * u + fz * v, x + lx * u + fx * v, bottom, z + lz * u + fz * v);
      out.uvs.push(0, 0, 0, 1);
    }
    for (let i = 0; i < 4; i++) {
      const t0 = base + i * 2, t1 = base + ((i + 1) % 4) * 2;
      out.indices.push(t0, t1, t0 + 1, t1, t1 + 1, t0 + 1, t0, t0 + 1, t1, t1, t0 + 1, t1 + 1);
    }
  }
}
