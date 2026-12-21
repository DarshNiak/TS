// Roads and railways shaped into the ground, metre by metre.
//
// Positions are the real ones (public/map/roads.json, from OpenStreetMap via Overture); the
// shapes are how roads are built here, since no survey of this area is public: in open country
// a road sits on a low embankment above the fields, with an earth shoulder, a side slope and a
// ditch beside it; in a town it sits just above the ground with an open drain along each side.
// The railway runs on its own embankment. Roads climb over it at level crossings, and long
// bridges have approach embankments. A road's level follows the real ground (smoothed along the
// road) plus its embankment.
import { COVER, type Ground } from './ground';

export type Kind = 'major' | 'district' | 'village' | 'service' | 'track' | 'rail';

export interface KindSpec {
  /** half the carriageway (or the ballast top), m */
  w: number;
  /** earth shoulder beyond it, m */
  sh: number;
  /** embankment above the ground in open country, and in town, m */
  lift: number; liftTown: number;
  /** side slope, horizontal per vertical */
  slope: number;
  /** steepest grade along the line */
  grade: number;
  paved: boolean;
  ditch: boolean;
  rank: number;
}

// widths: Indian Roads Congress (state highway 7 m two-lane, district road 5.5 m, village road
// 3.75 m single lane); broad-gauge ballast about 5 m across the top
export const KINDS: Record<Kind, KindSpec> = {
  major: { w: 3.5, sh: 1.5, lift: 0.9, liftTown: 0.25, slope: 2, grade: 1 / 30, paved: true, ditch: true, rank: 5 },
  district: { w: 2.75, sh: 1.0, lift: 0.6, liftTown: 0.2, slope: 2, grade: 1 / 25, paved: true, ditch: true, rank: 4 },
  village: { w: 1.875, sh: 0.75, lift: 0.35, liftTown: 0.15, slope: 2, grade: 1 / 15, paved: true, ditch: true, rank: 3 },
  service: { w: 1.5, sh: 0.5, lift: 0.2, liftTown: 0.1, slope: 2, grade: 1 / 12, paved: true, ditch: false, rank: 2 },
  track: { w: 1.5, sh: 0.3, lift: 0.05, liftTown: 0.05, slope: 2, grade: 1 / 10, paved: false, ditch: false, rank: 1 },
  rail: { w: 2.5, sh: 0.6, lift: 2.0, liftTown: 1.3, slope: 1.5, grade: 1 / 150, paved: false, ditch: true, rank: 6 },
};

/** What the ground is made of at a point (for its colour). */
export const MAT = { ground: 0, asphalt: 1, earthRoad: 2, shoulder: 3, slope: 4, ditch: 5, drain: 6, ballast: 7, kerb: 8 } as const;

export interface Line {
  kind: Kind;
  spec: KindSpec;
  x: Float32Array; z: Float32Array; s: Float32Array;
  /** level of the carriageway's centre (rail: the ballast top) */
  y: Float32Array;
  /** 1 where the sample is on a bridge deck */
  deck: Uint8Array;
  /** 1 where the line runs through a town (built-up land around) */
  town: Uint8Array;
  /** how far from its centre line it shapes the ground, m */
  reach: number;
}

export interface Deck { line: Line; i0: number; i1: number }

export interface RoadsJson { lines: { k: Kind; p: number[]; b?: [number, number][]; u?: [number, number][] }[] }

const STEP = 4;
const CELL = 32;
const CAMBER = 0.025;

/** Smooth ground: the 20 m grid through a Catmull-Rom spline (no 20 m facets at 1 m). */
export function smoothGround(g: Ground, x: number, z: number): number {
  const fx = Math.min(g.nx - 1.000001, Math.max(0, (x - g.x0) / g.step));
  const fz = Math.min(g.nz - 1.000001, Math.max(0, (z - g.z0) / g.step));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const cr = (p0: number, p1: number, p2: number, p3: number, t: number) =>
    p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  const at = (a: number, b: number) => g.y[Math.min(g.nz - 1, Math.max(0, b)) * g.nx + Math.min(g.nx - 1, Math.max(0, a))];
  const row = (b: number) => cr(at(i - 1, b), at(i, b), at(i + 1, b), at(i + 2, b), u);
  return cr(row(j - 1), row(j), row(j + 1), row(j + 2), v);
}

function resample(pts: number[][], step: number): number[][] {
  const out = [pts[0]];
  let carry = 0;
  for (let k = 1; k < pts.length; k++) {
    const [ax, az] = pts[k - 1], [bx, bz] = pts[k];
    const L = Math.hypot(bx - ax, bz - az);
    let t = step - carry;
    while (t < L) { out.push([ax + ((bx - ax) * t) / L, az + ((bz - az) * t) / L]); t += step; }
    carry = L - (t - step);
  }
  const last = pts[pts.length - 1], prev = out[out.length - 1];
  if (Math.hypot(last[0] - prev[0], last[1] - prev[1]) > step * 0.3) out.push(last);
  else out[out.length - 1] = last;
  return out;
}

/** A smooth dip across 0..1, deepest (1) in the middle. */
const dip = (t: number) => (t <= 0 || t >= 1 ? 0 : 0.5 - 0.5 * Math.cos(2 * Math.PI * t));

export interface Sample {
  y: number;
  mat: number;
  /** distance from the nearest carriageway's edge (negative on it), m, and what it is made of:
   *  for drawing road edges smoothly at any spacing */
  edge: number;
  surf: number;
  /** that road's shoulder, m (its outer edge is at edge = shoulder) */
  shoulder: number;
}

export const newSample = (): Sample => ({ y: 0, mat: 0, edge: Infinity, surf: 0, shoulder: 0 });

export class Lines {
  readonly lines: Line[] = [];
  readonly decks: Deck[] = [];
  // cell -> piece ids (line * 65536 + i), grouped by line
  private grid = new Map<number, number[]>();
  private done = new Set<Line>();
  // candidates of one sample() call
  private cand = { n: 0, line: [] as Line[], d: [] as number[], y: [] as number[], mat: [] as number[], kind: [] as number[] };
  private gx0: number; private gz0: number; private gnx: number; private gnz: number;

  constructor(json: RoadsJson, readonly ground: Ground, depotGate?: { x: number; z: number; y: number }) {
    const g = ground;
    this.gx0 = g.x0 - 100; this.gz0 = g.z0 - 100;
    this.gnx = Math.ceil(((g.nx - 1) * g.step + 200) / CELL) + 1;
    this.gnz = Math.ceil(((g.nz - 1) * g.step + 200) / CELL) + 1;
    const src = json.lines.map((l) => {
      const pts: number[][] = [];
      for (let k = 0; k < l.p.length; k += 2) pts.push([l.p[k] / 10, l.p[k + 1] / 10]);
      return { kind: l.k, pts, b: l.b ?? [] };
    });
    // the depot's lane: from the yard's gate to the nearest road
    if (depotGate) {
      let best: number[] | null = null, bd = Infinity;
      for (const l of src) if (l.kind !== 'rail' && l.kind !== 'track') for (const p of l.pts) {
        const d = Math.hypot(p[0] - depotGate.x, p[1] - depotGate.z);
        if (d < bd) { bd = d; best = p; }
      }
      if (best && bd < 1500) src.push({ kind: 'service', pts: [[depotGate.x, depotGate.z - 12], [depotGate.x, depotGate.z], best], b: [] });
    }
    for (const l of src) {
      const pts = resample(l.pts, STEP);
      const n = pts.length;
      if (n < 2) continue;
      const line: Line = {
        kind: l.kind, spec: KINDS[l.kind],
        x: Float32Array.from(pts, (p) => p[0]), z: Float32Array.from(pts, (p) => p[1]), s: new Float32Array(n),
        y: new Float32Array(n), deck: new Uint8Array(n), town: new Uint8Array(n), reach: 0,
      };
      for (let i = 1; i < n; i++) line.s[i] = line.s[i - 1] + Math.hypot(line.x[i] - line.x[i - 1], line.z[i] - line.z[i - 1]);
      for (const [a, b] of l.b) for (let i = 0; i < n; i++) if (line.s[i] >= a - 0.5 && line.s[i] <= b + 0.5) line.deck[i] = 1;
      this.lines.push(line);
    }
    // positions into the grid first (with a generous reach), so the profiles can look around
    for (const ln of this.lines) ln.reach = ln.spec.w + ln.spec.sh + 6;
    this.index();
    // rails first: roads climb over them
    for (const ln of this.lines) if (ln.kind === 'rail') this.profile(ln);
    for (const ln of this.lines) if (ln.kind !== 'rail') this.profile(ln);
    this.joinEnds();
    if (depotGate) {
      // the lane leaves the yard at the level of its concrete
      const lane = this.lines[this.lines.length - 1];
      for (let i = 0; i < lane.x.length && lane.s[i] < 14; i++) lane.y[i] = depotGate.y;
      this.limitGrades(lane);
    }
    // how far each line shapes the ground, from its tallest embankment or deepest cut
    for (const ln of this.lines) {
      let drop = 0;
      for (let i = 0; i < ln.x.length; i++) if (!ln.deck[i]) drop = Math.max(drop, Math.abs(ln.y[i] - smoothGround(g, ln.x[i], ln.z[i])));
      ln.reach = Math.min(60, ln.spec.w + ln.spec.sh + ln.spec.slope * drop + 4);
    }
    this.grid.clear();
    this.index();
    // bridge decks
    for (const ln of this.lines) {
      let i0 = -1;
      for (let i = 0; i <= ln.x.length; i++) {
        const on = i < ln.x.length && ln.deck[i] === 1;
        if (on && i0 < 0) i0 = i;
        if (!on && i0 >= 0) { this.decks.push({ line: ln, i0: Math.max(0, i0 - 1), i1: Math.min(ln.x.length - 1, i) }); i0 = -1; }
      }
    }
  }

  private index(): void {
    this.lines.forEach((ln, li) => {
      for (let i = 0; i < ln.x.length - 1; i++) {
        const r = ln.reach;
        const x0 = Math.min(ln.x[i], ln.x[i + 1]) - r, x1 = Math.max(ln.x[i], ln.x[i + 1]) + r;
        const z0 = Math.min(ln.z[i], ln.z[i + 1]) - r, z1 = Math.max(ln.z[i], ln.z[i + 1]) + r;
        // (cells off the grid are left out: nothing samples there)
        for (let cz = Math.max(0, Math.floor((z0 - this.gz0) / CELL)); cz <= Math.min(this.gnz - 1, Math.floor((z1 - this.gz0) / CELL)); cz++)
          for (let cx = Math.max(0, Math.floor((x0 - this.gx0) / CELL)); cx <= Math.min(this.gnx - 1, Math.floor((x1 - this.gx0) / CELL)); cx++) {
            const key = cz * this.gnx + cx;
            let a = this.grid.get(key);
            if (!a) this.grid.set(key, (a = []));
            a.push(li * 65536 + i);
          }
      }
    });
  }

  /** Nearest point of each line near (x, z): calls back with the line, the piece, the
   *  fraction along it and the distance. */
  private near(x: number, z: number, cb: (ln: Line, i: number, t: number, d: number) => void, only?: (ln: Line) => boolean): void {
    const cx = Math.floor((x - this.gx0) / CELL), cz = Math.floor((z - this.gz0) / CELL);
    if (cx < 0 || cz < 0 || cx >= this.gnx || cz >= this.gnz) return;
    const ids = this.grid.get(cz * this.gnx + cx);
    if (!ids) return;
    let lastLine = -1, bd = Infinity, bi = 0, bt = 0;
    const flush = () => { if (lastLine >= 0 && bd < this.lines[lastLine].reach) cb(this.lines[lastLine], bi, bt, bd); };
    // ids are grouped by line (indexed line by line)
    for (const id of ids) {
      const li = Math.floor(id / 65536), i = id - li * 65536;
      if (li !== lastLine) { flush(); lastLine = li; bd = Infinity; }
      const ln = this.lines[li];
      if (only && !only(ln)) continue;
      const ax = ln.x[i], az = ln.z[i], dx = ln.x[i + 1] - ax, dz = ln.z[i + 1] - az;
      const L2 = dx * dx + dz * dz || 1;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / L2));
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
      if (d < bd) { bd = d; bi = i; bt = t; }
    }
    flush();
  }

  private profile(ln: Line): void {
    const g = this.ground, sp = ln.spec, n = ln.x.length;
    const base = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      base[i] = smoothGround(g, ln.x[i], ln.z[i]);
      // a town: built-up land within about 40 m
      let built = 0, all = 0;
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const a = Math.round((ln.x[i] - g.x0) / g.step) + di, b = Math.round((ln.z[i] - g.z0) / g.step) + dj;
        if (a < 0 || b < 0 || a >= g.nx || b >= g.nz) continue;
        all++;
        if (g.cover[b * g.nx + a] === COVER.built) built++;
      }
      ln.town[i] = all && built / all > 0.3 ? 1 : 0;
    }
    // town or country by the majority over 80 m along the line, so the drains don't come and go
    const raw = ln.town.slice(), tw = Math.round(40 / STEP);
    for (let i = 0; i < n; i++) {
      let t = 0, c = 0;
      for (let k = Math.max(0, i - tw); k <= Math.min(n - 1, i + tw); k++) { t += raw[k]; c++; }
      ln.town[i] = t * 2 > c ? 1 : 0;
    }
    // follow the ground, smoothed along the line (the rail much more: its grades are gentle)
    const win = Math.max(1, Math.round((ln.kind === 'rail' ? 120 : 24) / STEP));
    const sm = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let a = 0, c = 0;
      for (let k = Math.max(0, i - win); k <= Math.min(n - 1, i + win); k++) { if (ln.deck[k]) continue; a += base[k]; c++; }
      sm[i] = c ? a / c : base[i];
    }
    for (let i = 0; i < n; i++) ln.y[i] = sm[i] + (ln.town[i] ? sp.liftTown : sp.lift);
    // a road crossing the railway climbs onto the rail level
    if (ln.kind !== 'rail') for (let i = 0; i < n; i++) {
      if (ln.deck[i]) continue;
      this.near(ln.x[i], ln.z[i], (r, k, t, d) => {
        if (d < r.spec.w + 2 && !r.deck[k]) ln.y[i] = Math.max(ln.y[i], r.y[k] + (r.y[k + 1] - r.y[k]) * t + 0.05);
      }, (r) => r.kind === 'rail');
    }
    // bridge decks: level between their ends, clear of the water (3 m), or of a road or the
    // railway beneath (6.5 m)
    for (let i = 0; i < n;) {
      if (!ln.deck[i]) { i++; continue; }
      let j = i;
      while (j + 1 < n && ln.deck[j + 1]) j++;
      const a = Math.max(0, i - 1), b = Math.min(n - 1, j + 1);
      let need = -Infinity;
      for (let k = i; k <= j; k++) {
        need = Math.max(need, base[k] + 3);
        this.near(ln.x[k], ln.z[k], (o, q, t, d) => {
          if (o === ln || d > o.spec.w + 1 || o.deck[q]) return;
          // (a line not shaped yet: the ground there and its embankment)
          const oy = this.done.has(o) ? o.y[q] + (o.y[q + 1] - o.y[q]) * t : smoothGround(g, ln.x[k], ln.z[k]) + o.spec.lift;
          need = Math.max(need, oy + 6.5);
        });
      }
      for (let k = i; k <= j; k++) {
        const t = (ln.s[k] - ln.s[a]) / Math.max(1, ln.s[b] - ln.s[a]);
        ln.y[k] = Math.max(ln.y[a] + (ln.y[b] - ln.y[a]) * t, need);
      }
      i = j + 1;
    }
    this.limitGrades(ln);
    this.done.add(ln);
  }

  /** No steeper than the kind's grade: lower stretches are raised (approach embankments). */
  private limitGrades(ln: Line): void {
    const n = ln.x.length, m = ln.spec.grade;
    for (let i = 1; i < n; i++) ln.y[i] = Math.max(ln.y[i], ln.y[i - 1] - (ln.s[i] - ln.s[i - 1]) * m);
    for (let i = n - 2; i >= 0; i--) ln.y[i] = Math.max(ln.y[i], ln.y[i + 1] - (ln.s[i + 1] - ln.s[i]) * m);
  }

  /** Lines that meet at a junction meet at one level (the highest of them). */
  private joinEnds(): void {
    for (let pass = 0; pass < 2; pass++) {
      const nodes = new Map<string, { ln: Line; i: number }[]>();
      for (const ln of this.lines) for (const i of [0, ln.x.length - 1]) {
        const key = `${Math.round(ln.x[i] / 2)},${Math.round(ln.z[i] / 2)}`;
        let a = nodes.get(key);
        if (!a) nodes.set(key, (a = []));
        a.push({ ln, i });
      }
      for (const ends of nodes.values()) {
        if (ends.length < 2) continue;
        const top = Math.max(...ends.map((e) => e.ln.y[e.i]));
        for (const e of ends) e.ln.y[e.i] = top;
      }
      for (const ln of this.lines) this.limitGrades(ln);
    }
  }

  /** The ground at (x, z) with the roads and railway shaped into it. */
  sample(x: number, z: number, out: Sample): Sample {
    const g = smoothGround(this.ground, x, z);
    const c = this.cand;
    c.n = 0;
    out.edge = Infinity;
    out.surf = MAT.asphalt;
    // each line near the point gives what it would make of the ground there: on its
    // carriageway (kind 2), raised (1) or lowered (-1, a ditch or drain), or nothing (0)
    this.near(x, z, (ln, i, t, d) => {
      if (ln.deck[i] && ln.deck[i + 1]) return; // under a bridge: the ground as it is
      const sp = ln.spec;
      const yR = ln.y[i] + (ln.y[i + 1] - ln.y[i]) * t;
      const town = ln.town[t < 0.5 ? i : i + 1] === 1 && ln.kind !== 'rail';
      const e = d - sp.w;
      if (e < out.edge) { out.edge = e; out.shoulder = sp.sh; out.surf = ln.kind === 'rail' ? MAT.ballast : sp.paved ? MAT.asphalt : MAT.earthRoad; }
      let y = g, mat: number = MAT.ground, kind = 0;
      if (e <= sp.sh) {
        kind = 2;
        y = e <= 0 ? yR - (ln.kind === 'rail' ? 0 : CAMBER * d) : yR - CAMBER * sp.w - 0.03 * e;
        mat = ln.kind === 'rail' ? MAT.ballast : e > 0 ? MAT.shoulder : sp.paved ? MAT.asphalt : MAT.earthRoad;
      } else {
        const edge = yR - CAMBER * sp.w - 0.03 * sp.sh;
        const e2 = e - sp.sh;
        if (town) {
          // a kerb, then a drain along the road (a smooth dip three metres across, so that the
          // 1 m ground draws it cleanly at any angle), out to the ground
          if (e2 <= 0.3) { y = edge; mat = MAT.kerb; }
          else if (e2 <= 3.3) {
            const t = (e2 - 0.3) / 3;
            y = edge + (g - edge) * t - 0.35 * dip(t);
            mat = dip(t) > 0.3 ? MAT.drain : MAT.kerb;
          }
        } else if (edge >= g) {
          // on an embankment: the side slope down to the ground, then the ditch
          const toe = (edge - g) * sp.slope;
          if (e2 <= toe) { y = edge - e2 / sp.slope; mat = MAT.slope; }
          else if (sp.ditch && e2 <= toe + 3) { y = g - 0.6 * dip((e2 - toe) / 3); mat = MAT.ditch; }
        } else {
          // in a cutting: the ditch at its edge, then the side slope up to the ground
          const dw = sp.ditch ? 2.4 : 0;
          if (e2 <= dw) { y = edge - 0.5 * dip(e2 / dw); mat = MAT.ditch; }
          else { y = Math.min(g, edge + (e2 - dw) / sp.slope); mat = MAT.slope; }
        }
        kind = y > g + 0.005 ? 1 : y < g - 0.005 ? -1 : 0;
      }
      const k = c.n++;
      c.line[k] = ln; c.d[k] = e - sp.sh; c.y[k] = y; c.mat[k] = mat; c.kind[k] = kind;
    });
    // a carriageway wins (the higher class, then the nearer); then embankments; then ditches,
    // except where another road's edge is within 2.5 m (the mouth of a junction is filled in)
    let best = -1;
    for (let k = 0; k < c.n; k++) if (c.kind[k] === 2) {
      if (best < 0 || c.line[k].spec.rank > c.line[best].spec.rank || (c.line[k].spec.rank === c.line[best].spec.rank && c.d[k] < c.d[best])) best = k;
    }
    if (best < 0) for (let k = 0; k < c.n; k++) if (c.kind[k] === 1 && (best < 0 || c.y[k] > c.y[best])) best = k;
    if (best < 0) for (let k = 0; k < c.n; k++) {
      if (c.kind[k] !== -1 || (best >= 0 && c.y[k] >= c.y[best])) continue;
      let mouth = false;
      for (let q = 0; q < c.n; q++) if (q !== k && c.line[q] !== c.line[k] && c.d[q] < 2.5) mouth = true;
      if (!mouth) best = k;
    }
    if (best >= 0) { out.y = c.y[best]; out.mat = c.mat[best]; } else { out.y = g; out.mat = MAT.ground; }
    return out;
  }
}
