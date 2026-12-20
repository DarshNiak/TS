// Tile streaming: keeps the map tiles near the truck loaded. A tile's data is fetched first
// (from the tile files, or made on the spot in tests), then it gets physics colliders when the
// truck is near and a rendered mesh when it is in view. Far tiles are dropped again.
import { WORLD } from '../data/navsari';
import { RAPIER } from '../sim/physics';
import { surface } from './roadmesh';
import { tileHeights, tileKey } from './codec';
import type { TileData, WorldIndex } from './tiles';

export interface TileSource {
  /** a tile's data; synchronous sources return it directly */
  tile(tx: number, tz: number): Promise<TileData> | TileData;
}

/** Something that draws tiles (the renderer). */
export interface TileView {
  add(t: TileData): unknown;
  remove(handle: unknown): void;
}

interface Loaded {
  data: TileData;
  colliders: RAPIER.Collider[] | null;
  view: unknown;
  /** ms spent building physics and view */
  buildMs: number;
}

export interface StreamOptions {
  /** tiles get colliders within this distance of the truck, m */
  physics: number;
  /** and are drawn within this distance */
  render: number;
  /** most views built per update (spreads the work over frames) */
  viewsPerUpdate: number;
}

const yawQuat = (h: number) => ({ x: 0, y: Math.sin(h / 2), z: 0, w: Math.cos(h / 2) });

/** Rapier colliders for one tile: terrain heightfield, road surface, buildings and solid boxes. */
export function tileColliders(world: RAPIER.World, t: TileData): RAPIER.Collider[] {
  const out: RAPIER.Collider[] = [];
  const n = t.cells + 1;
  const h = tileHeights(t);
  // Rapier wants column-major heights: entry (row i along z, column j along x) at i + j·n
  const cm = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) cm[i + j * n] = h[i * n + j];
  out.push(world.createCollider(
    RAPIER.ColliderDesc.heightfield(t.cells, t.cells, cm, { x: t.size, y: 1, z: t.size })
      .setTranslation(t.x0 + t.size / 2, 0, t.z0 + t.size / 2).setFriction(0.9),
  ));
  const s = surface(t.roads, t.discs);
  if (s.indices.length) {
    out.push(world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(s.positions), new Uint32Array(s.indices)).setFriction(1),
    ));
  }
  const b = t.buildings;
  for (let k = 0; k < b.length; k += 8) {
    const [x, z, y, w, d, hh, rot] = [b[k], b[k + 1], b[k + 2], b[k + 3], b[k + 4], b[k + 5], b[k + 6]];
    out.push(world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, hh / 2, d / 2).setTranslation(x, y + hh / 2, z).setRotation(yawQuat(rot)).setFriction(0.5)));
  }
  for (const bx of t.boxes) {
    if (!bx.solid) continue;
    out.push(world.createCollider(RAPIER.ColliderDesc.cuboid(bx.hx, bx.hy, bx.hz).setTranslation(bx.x, bx.y, bx.z).setRotation(yawQuat(bx.rot)).setFriction(0.5)));
  }
  return out;
}

/** Invisible walls around the mapped area, so nobody drives off the edge of the world. */
export function edgeWalls(world: RAPIER.World, index: WorldIndex): RAPIER.Collider[] {
  const T = index.tile;
  const xs = index.tiles.map((t) => t[0]), zs = index.tiles.map((t) => t[1]);
  const x0 = Math.min(...xs) * T, x1 = (Math.max(...xs) + 1) * T, z0 = Math.min(...zs) * T, z1 = (Math.max(...zs) + 1) * T;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2;
  const wall = (x: number, z: number, a: number, b: number) => world.createCollider(RAPIER.ColliderDesc.cuboid(a, 60, b).setTranslation(x, 0, z));
  return [wall(cx, z0 + 2, hx, 2), wall(cx, z1 - 2, hx, 2), wall(x0 + 2, cz, 2, hz), wall(x1 - 2, cz, 2, hz)];
}

export class WorldStream {
  readonly loaded = new Map<string, Loaded>();
  private pending = new Set<string>();
  private failed = new Set<string>();
  private exists: Set<string>;
  /** times a tile under or right beside the truck had no colliders yet (should stay 0) */
  misses = 0;
  /** slowest tile build so far, ms */
  worstBuildMs = 0;
  readonly opts: StreamOptions;

  constructor(readonly index: WorldIndex, private source: TileSource, private world: RAPIER.World, private view: TileView | null = null, opts: Partial<StreamOptions> = {}) {
    this.exists = new Set(index.tiles.map(([x, z]) => tileKey(x, z)));
    this.opts = { physics: 450, render: 1600, viewsPerUpdate: 1, ...opts };
  }

  private dist(tx: number, tz: number, x: number, z: number): number {
    const T = this.index.tile;
    return Math.hypot(Math.max(0, tx * T - x, x - (tx + 1) * T), Math.max(0, tz * T - z, z - (tz + 1) * T));
  }

  /** Load, build and drop tiles for a truck at (x, z). */
  update(x: number, z: number): void {
    const T = this.index.tile, o = this.opts;
    const fetchR = o.render + 400;
    const r = Math.ceil(fetchR / T);
    const cx = Math.floor(x / T), cz = Math.floor(z / T);
    // request data, nearest first
    const want: [number, number, number][] = [];
    for (let tx = cx - r; tx <= cx + r; tx++) for (let tz = cz - r; tz <= cz + r; tz++) {
      const k = tileKey(tx, tz);
      if (!this.exists.has(k) || this.loaded.has(k) || this.pending.has(k) || this.failed.has(k)) continue;
      const d = this.dist(tx, tz, x, z);
      if (d <= fetchR) want.push([tx, tz, d]);
    }
    want.sort((a, b) => a[2] - b[2]);
    for (const [tx, tz] of want) this.request(tx, tz);
    // physics and views
    let views = 0;
    for (const [k, l] of this.loaded) {
      const d = this.dist(l.data.tx, l.data.tz, x, z);
      if (d <= o.physics && !l.colliders) {
        const t0 = performance.now();
        l.colliders = tileColliders(this.world, l.data);
        l.buildMs += performance.now() - t0;
      } else if (d > o.physics + 250 && l.colliders) {
        for (const c of l.colliders) this.world.removeCollider(c, false);
        l.colliders = null;
      }
      if (this.view) {
        if (d <= o.render && l.view == null && views < o.viewsPerUpdate) {
          const t0 = performance.now();
          l.view = this.view.add(l.data);
          l.buildMs += performance.now() - t0;
          views++;
        } else if (d > o.render + 300 && l.view != null) {
          this.view.remove(l.view);
          l.view = null;
        }
      }
      this.worstBuildMs = Math.max(this.worstBuildMs, l.buildMs);
      if (d > fetchR + 600 && !l.colliders && l.view == null) this.loaded.delete(k);
    }
    // a truck on a tile without colliders would fall through
    for (const [dx, dz] of [[0, 0], [-30, 0], [30, 0], [0, -30], [0, 30]]) {
      const k = tileKey(Math.floor((x + dx) / T), Math.floor((z + dz) / T));
      if (this.exists.has(k) && !this.loaded.get(k)?.colliders) { this.misses++; break; }
    }
  }

  private request(tx: number, tz: number): void {
    const k = tileKey(tx, tz);
    const got = this.source.tile(tx, tz);
    if (!(got instanceof Promise)) { this.loaded.set(k, { data: got, colliders: null, view: null, buildMs: 0 }); return; }
    this.pending.add(k);
    got.then((data) => { this.loaded.set(k, { data, colliders: null, view: null, buildMs: 0 }); })
      .catch(() => { this.failed.add(k); })
      .finally(() => this.pending.delete(k));
  }

  /** Are the tiles around (x, z) solid (colliders built), within r metres? */
  solidAround(x: number, z: number, r = 60): boolean {
    const T = this.index.tile;
    for (let tx = Math.floor((x - r) / T); tx <= Math.floor((x + r) / T); tx++)
      for (let tz = Math.floor((z - r) / T); tz <= Math.floor((z + r) / T); tz++) {
        const k = tileKey(tx, tz);
        if (this.exists.has(k) && !this.loaded.get(k)?.colliders) return false;
      }
    return true;
  }

  /** Number of tiles with data, colliders, views, and requests in flight. */
  counts() {
    let phys = 0, views = 0;
    for (const l of this.loaded.values()) { if (l.colliders) phys++; if (l.view != null) views++; }
    return { data: this.loaded.size, physics: phys, views, pending: this.pending.size };
  }

  /** Wait until every tile within `r` of (x, z) has data, then build what is needed there. */
  async preload(x: number, z: number, r: number, progress?: (done: number, total: number) => void): Promise<void> {
    const T = this.index.tile;
    const keys: [number, number][] = [];
    for (const [tx, tz] of this.index.tiles) if (this.dist(tx, tz, x, z) <= r) keys.push([tx, tz]);
    let done = 0;
    await Promise.all(keys.map(async ([tx, tz]) => {
      const k = tileKey(tx, tz);
      if (!this.loaded.has(k)) {
        const data = await this.source.tile(tx, tz);
        this.loaded.set(k, { data, colliders: null, view: null, buildMs: 0 });
      }
      progress?.(++done, keys.length);
    }));
    void T;
    this.update(x, z);
  }

  /** Terrain height at (x, z) from loaded tile data (null when the tile is not loaded). */
  heightAt(x: number, z: number): number | null {
    const T = this.index.tile;
    const l = this.loaded.get(tileKey(Math.floor(x / T), Math.floor(z / T)));
    if (!l) return null;
    const t = l.data, n = t.cells + 1, step = t.size / t.cells;
    const h = tileHeights(t);
    const fx = Math.min(t.cells - 1e-6, (x - t.x0) / step), fz = Math.min(t.cells - 1e-6, (z - t.z0) / step);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const a = h[j * n + i], b = h[j * n + i + 1], c = h[(j + 1) * n + i], d = h[(j + 1) * n + i + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  /** Remove every collider and view (leaving the world). */
  clear(): void {
    for (const l of this.loaded.values()) {
      if (l.colliders) for (const c of l.colliders) this.world.removeCollider(c, false);
      if (l.view != null) this.view?.remove(l.view);
    }
    this.loaded.clear();
  }
}

export const TILE_SIZE = WORLD.tile;
