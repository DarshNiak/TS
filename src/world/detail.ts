// The ground near the truck in detail: square tiles sampled every metre (or 4 m further out)
// from the roads-and-ground shape in lines.ts. Tiles are laid on the 20 m height grid from its
// north-west corner. A tile is built a few rows at a time so the frame rate holds while driving;
// the physics needs the tiles under the truck and trailer at once and builds them on the spot.
import RAPIER from '@dimforge/rapier3d-compat';
import type { Ground } from './ground';
import { Lines, newSample, type Deck } from './lines';

export interface Level {
  /** tile side, m */
  size: number;
  /** sample spacing, m */
  step: number;
}

export interface TileData {
  tx: number; tz: number; n: number; x0: number; z0: number; step: number;
  /** (n + 1)^2 points, row by row (z rows, x columns): height, surface, smooth road edges, normal */
  y: Float32Array;
  mat: Uint8Array;
  edge: Float32Array;
  surf: Uint8Array;
  shoulder: Float32Array;
  nrm: Float32Array;
}

/** Tiles of one level that fit whole on the map. */
export function tileCounts(g: Ground, lv: Level): { ntx: number; ntz: number } {
  return { ntx: Math.floor(((g.nx - 1) * g.step) / lv.size), ntz: Math.floor(((g.nz - 1) * g.step) / lv.size) };
}

/** Builds one tile in pieces: run() samples up to the given number of points and says whether
 *  the tile is done. */
export class TileBuilder {
  private readonly m: number;
  private readonly h: Float32Array;
  private row = 0;
  readonly data: TileData;

  constructor(private readonly lines: Lines, lv: Level, tx: number, tz: number) {
    const g = lines.ground, n = Math.round(lv.size / lv.step), v = (n + 1) * (n + 1);
    this.data = {
      tx, tz, n, step: lv.step, x0: g.x0 + tx * lv.size, z0: g.z0 + tz * lv.size,
      y: new Float32Array(v), mat: new Uint8Array(v), edge: new Float32Array(v), surf: new Uint8Array(v), shoulder: new Float32Array(v), nrm: new Float32Array(v * 3),
    };
    // heights one point beyond each side too, for the normals at the edge
    this.m = n + 3;
    this.h = new Float32Array(this.m * this.m);
  }

  run(budget = Infinity): boolean {
    const d = this.data, m = this.m, n = d.n, s = newSample();
    let left = budget;
    while (this.row < m && left > 0) {
      const j = this.row - 1, z = d.z0 + j * d.step;
      for (let a = 0; a < m; a++) {
        const i = a - 1;
        this.lines.sample(d.x0 + i * d.step, z, s);
        this.h[this.row * m + a] = s.y;
        if (i >= 0 && j >= 0 && i <= n && j <= n) {
          const k = j * (n + 1) + i;
          d.y[k] = s.y; d.mat[k] = s.mat; d.edge[k] = Math.min(50, s.edge); d.surf[k] = s.surf; d.shoulder[k] = s.shoulder;
        }
      }
      this.row++;
      left -= m;
    }
    if (this.row < m) return false;
    if (this.row === m) {
      const h = this.h, two = 2 * d.step;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
        const c = (j + 1) * m + i + 1;
        const gx = (h[c + 1] - h[c - 1]) / two, gz = (h[c + m] - h[c - m]) / two;
        const l = Math.hypot(gx, 1, gz), k = (j * (n + 1) + i) * 3;
        d.nrm[k] = -gx / l; d.nrm[k + 1] = 1 / l; d.nrm[k + 2] = -gz / l;
      }
      this.row++;
    }
    return true;
  }
}

/** The finest tiles, kept while near the truck or the camera; shared by the physics and the
 *  renderer so each is sampled once. */
export class DetailTiles {
  readonly ntx: number; readonly ntz: number;
  private cache = new Map<number, TileData>();

  constructor(readonly lines: Lines, readonly level: Level) {
    ({ ntx: this.ntx, ntz: this.ntz } = tileCounts(lines.ground, level));
  }

  key(tx: number, tz: number): number { return tz * this.ntx + tx; }
  has(tx: number, tz: number): boolean { return this.cache.has(this.key(tx, tz)); }
  peek(tx: number, tz: number): TileData | undefined { return this.cache.get(this.key(tx, tz)); }
  put(d: TileData): void { this.cache.set(this.key(d.tx, d.tz), d); }
  inside(tx: number, tz: number): boolean { return tx >= 0 && tz >= 0 && tx < this.ntx && tz < this.ntz; }

  /** The tile, built now if it isn't yet. */
  get(tx: number, tz: number): TileData {
    let d = this.peek(tx, tz);
    if (!d) {
      const b = new TileBuilder(this.lines, this.level, tx, tz);
      b.run();
      this.put((d = b.data));
    }
    return d;
  }

  /** Which tile (x, z) is on. */
  at(x: number, z: number): [number, number] {
    const g = this.lines.ground;
    return [Math.floor((x - g.x0) / this.level.size), Math.floor((z - g.z0) / this.level.size)];
  }

  /** Forget tiles that nothing has used for a while. */
  drop(keep: (tx: number, tz: number) => boolean): void {
    for (const [k, d] of this.cache) if (!keep(d.tx, d.tz)) this.cache.delete(k);
  }
}

/** Heightfields of the detailed ground under the truck and trailer. */
export class DetailPhysics {
  private colliders = new Map<number, RAPIER.Collider>();

  constructor(private readonly world: RAPIER.World, readonly tiles: DetailTiles) {}

  /** Make sure the tiles around each point (and their neighbours) are solid; free the rest. */
  update(points: { x: number; z: number }[]): void {
    const t = this.tiles, want = new Set<number>(), keep = new Set<number>();
    for (const p of points) {
      const [cx, cz] = t.at(p.x, p.z);
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
        const tx = cx + dx, tz = cz + dz;
        if (!t.inside(tx, tz)) continue;
        keep.add(t.key(tx, tz));
        if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) want.add(t.key(tx, tz));
      }
    }
    for (const k of want) if (!this.colliders.has(k)) this.colliders.set(k, this.make(t.get(k % t.ntx, Math.floor(k / t.ntx))));
    for (const [k, c] of this.colliders) if (!keep.has(k)) { this.world.removeCollider(c, false); this.colliders.delete(k); }
  }

  /** Tile keys with a heightfield now. */
  get solid(): number[] { return [...this.colliders.keys()]; }

  private make(d: TileData): RAPIER.Collider {
    const n = d.n, w = n + 1, size = n * d.step;
    // Rapier: column-major, rows along z, columns along x
    const h = new Float32Array(w * w);
    for (let i = 0; i < w; i++) for (let j = 0; j < w; j++) h[i * w + j] = d.y[j * w + i];
    return this.world.createCollider(
      RAPIER.ColliderDesc.heightfield(n, n, h, { x: size, y: 1, z: size }).setTranslation(d.x0 + size / 2, 0, d.z0 + size / 2).setFriction(1),
    );
  }
}

/** A bridge's pieces: deck slabs and parapets, one per 4 m along it, and piers below. */
export interface DeckPiece {
  /** centre, length along, half width, yaw (about y, from +x towards -z) and pitch */
  x: number; y: number; z: number; len: number; half: number; yaw: number; pitch: number;
}

export const DECK_THICK = 0.7;
export const PARAPET = { h: 0.9, w: 0.25 };

export function deckPieces(d: Deck): DeckPiece[] {
  const ln = d.line, out: DeckPiece[] = [];
  const half = ln.spec.w + 0.6;
  for (let i = d.i0; i < d.i1; i++) {
    const dx = ln.x[i + 1] - ln.x[i], dz = ln.z[i + 1] - ln.z[i], dy = ln.y[i + 1] - ln.y[i];
    const L = Math.hypot(dx, dz);
    if (L < 0.01) continue;
    out.push({
      x: (ln.x[i] + ln.x[i + 1]) / 2, y: (ln.y[i] + ln.y[i + 1]) / 2, z: (ln.z[i] + ln.z[i + 1]) / 2,
      len: Math.hypot(L, dy) + 0.3, half, yaw: Math.atan2(-dz, dx), pitch: Math.atan2(dy, L),
    });
  }
  return out;
}

/** Rotation of a deck piece: yaw about y, then pitch about the piece's own z. */
export function deckRotation(p: DeckPiece): { x: number; y: number; z: number; w: number } {
  const cy = Math.cos(p.yaw / 2), sy = Math.sin(p.yaw / 2), cp = Math.cos(p.pitch / 2), sp = Math.sin(p.pitch / 2);
  // q = qy * qz
  return { x: sy * sp, y: sy * cp, z: cy * sp, w: cy * cp };
}

/** Rotate a local offset (x along, y up, z across) by a piece's rotation. */
export function deckOffset(p: DeckPiece, ox: number, oy: number, oz: number): [number, number, number] {
  const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch), cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
  // pitch about z: (x, y) -> (x cp - y sp, x sp + y cp); then yaw about y: (x, z) -> (x cy + z sy, -x sy + z cy)
  const x1 = ox * cp - oy * sp, y1 = ox * sp + oy * cp;
  return [x1 * cy + oz * sy, y1, -x1 * sy + oz * cy];
}

/** Solid decks and parapets for every bridge. */
export function deckColliders(world: RAPIER.World, lines: Lines): number {
  let n = 0;
  for (const d of lines.decks) for (const p of deckPieces(d)) {
    const q = deckRotation(p);
    const [ax, ay, az] = deckOffset(p, 0, -DECK_THICK / 2, 0);
    world.createCollider(RAPIER.ColliderDesc.cuboid(p.len / 2, DECK_THICK / 2, p.half).setTranslation(p.x + ax, p.y + ay, p.z + az).setRotation(q).setFriction(1));
    for (const side of [-1, 1]) {
      const [bx, by, bz] = deckOffset(p, 0, PARAPET.h / 2, side * (p.half + PARAPET.w / 2));
      world.createCollider(RAPIER.ColliderDesc.cuboid(p.len / 2, PARAPET.h / 2, PARAPET.w / 2).setTranslation(p.x + bx, p.y + by, p.z + bz).setRotation(q).setFriction(0.4));
    }
    n++;
  }
  return n;
}
