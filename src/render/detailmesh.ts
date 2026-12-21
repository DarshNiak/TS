// The ground drawn in three levels of detail: 1 m tiles near the camera (2 m on phones), 4 m
// tiles out to about a kilometre, and the 20 m ground beyond. Each finer level marks where it is
// loaded in a small coverage texture; the coarser levels skip their pixels there, so the levels
// never overlap. Where a tile meets a coarser level, its edge is lifted to at least the coarser
// surface and a skirt hangs below it, so no cracks show.
import * as THREE from 'three/webgpu';
import { attribute, float, fwidth, mix, positionWorld, smoothstep, texture, uv, vec2 } from 'three/tsl';
import { heightAt, type Ground } from '../world/ground';
import { MAT, type Lines } from '../world/lines';
import { DetailTiles, TileBuilder, tileCounts, type Level, type TileData } from '../world/detail';
import { buildGround, groundMaterial, tintAt } from './groundmesh';
import { noiseTexture } from './scene';

export interface DetailSetup {
  near: Level & { radius: number };
  far: Level & { radius: number };
}

export const DETAIL: Record<'high' | 'low', DetailSetup> = {
  high: { near: { size: 64, step: 1, radius: 200 }, far: { size: 640, step: 4, radius: 1500 } },
  low: { near: { size: 64, step: 2, radius: 140 }, far: { size: 640, step: 8, radius: 1000 } },
};

type RGB = [number, number, number];
// what roads and the railway are made of (multiplied by the ground's noise texture)
const COLOUR: Record<number, RGB> = {
  [MAT.asphalt]: [0.24, 0.24, 0.25],
  [MAT.earthRoad]: [0.6, 0.49, 0.36],
  [MAT.shoulder]: [0.56, 0.47, 0.36],
  [MAT.drain]: [0.32, 0.31, 0.29],
  [MAT.ballast]: [0.46, 0.43, 0.4],
  [MAT.kerb]: [0.46, 0.45, 0.42],
};
const SLOPE: RGB = [0.44, 0.46, 0.27];
const DITCH: RGB = [0.24, 0.3, 0.17];

function colourOf(mat: number, tint: RGB, out: RGB): RGB {
  const c = COLOUR[mat];
  if (c) { out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return out; }
  const [m, t] = mat === MAT.slope ? [SLOPE, 0.5] : mat === MAT.ditch ? [DITCH, 0.65] : [tint, 0];
  for (let k = 0; k < 3; k++) out[k] = tint[k] + (m[k] - tint[k]) * t;
  return out;
}

/** The shoulder's colour beside a carriageway of this surface. */
const shoulderOf = (surf: number) => COLOUR[surf === MAT.ballast ? MAT.ballast : surf === MAT.earthRoad ? MAT.earthRoad : MAT.shoulder];

/** The detailed ground's material. The road's edges are drawn per pixel from the distance to
 *  them (which the points carry, and which is straight between them), so they stay crisp at
 *  any spacing; the rest is coloured point by point. */
function detailMaterial(): THREE.MeshStandardNodeMaterial {
  const noise = noiseTexture([200, 200, 200], 0.35, 7);
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
  const edge = attribute('edge', 'float'), shw = attribute('shoulder', 'float');
  const aa = fwidth(edge).max(0.03);
  const onShoulder = float(1).sub(smoothstep(shw.sub(aa), shw.add(aa), edge));
  const onRoad = float(1).sub(smoothstep(aa.negate(), aa, edge));
  const ground = mix(attribute('color', 'vec3'), attribute('shoulderColour', 'vec3'), onShoulder);
  m.colorNode = mix(ground, attribute('surfColour', 'vec3'), onRoad).mul(texture(noise, uv()).rgb);
  return m;
}

function maskTexture(ntx: number, ntz: number): THREE.DataTexture {
  // one spare texel past the last tile, never set, for the strip of map beyond whole tiles
  const tex = new THREE.DataTexture(new Uint8Array((ntx + 1) * (ntz + 1)), ntx + 1, ntz + 1, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const SIDES = [[0, -1], [0, 1], [-1, 0], [1, 0]] as const; // north, south, west, east

interface Tile {
  data: TileData;
  mesh: THREE.Mesh;
  pos: THREE.BufferAttribute;
  /** for each side: the coarser surface along it */
  ref: Float32Array[];
}

class LevelMeshes {
  readonly ntx: number; readonly ntz: number;
  readonly mask: THREE.DataTexture;
  readonly tiles = new Map<number, Tile>();
  private job: { tx: number; tz: number; b: TileBuilder } | null = null;
  readonly group = new THREE.Group();

  constructor(
    readonly g: Ground, readonly lines: Lines, readonly lv: Level & { radius: number },
    readonly material: THREE.Material, readonly skirt: number,
    /** the next coarser level's spacing (0: the 20 m ground) */
    readonly coarser: number,
    readonly cache: DetailTiles | null,
  ) {
    ({ ntx: this.ntx, ntz: this.ntz } = tileCounts(g, lv));
    this.mask = maskTexture(this.ntx, this.ntz);
  }

  key(tx: number, tz: number): number { return tz * this.ntx + tx; }

  /** Distance from (x, z) to a tile's square. */
  dist(tx: number, tz: number, x: number, z: number): number {
    const x0 = this.g.x0 + tx * this.lv.size, z0 = this.g.z0 + tz * this.lv.size;
    return Math.hypot(Math.max(0, x0 - x, x - x0 - this.lv.size), Math.max(0, z0 - z, z - z0 - this.lv.size));
  }

  /** Drop tiles out of range; the nearest missing tile in range, if any. */
  plan(x: number, z: number, r = this.lv.radius): [number, number] | null {
    const s = this.lv.size;
    for (const [k, t] of this.tiles) if (this.dist(t.data.tx, t.data.tz, x, z) > this.lv.radius * 1.15 + s * 0.25) this.remove(k);
    let best: [number, number] | null = null, bd = Infinity;
    const [cx, cz] = [Math.floor((x - this.g.x0) / s), Math.floor((z - this.g.z0) / s)];
    const reach = Math.ceil(r / s) + 1;
    for (let tz = cz - reach; tz <= cz + reach; tz++) for (let tx = cx - reach; tx <= cx + reach; tx++) {
      if (tx < 0 || tz < 0 || tx >= this.ntx || tz >= this.ntz || this.tiles.has(this.key(tx, tz))) continue;
      const d = this.dist(tx, tz, x, z);
      if (d <= r && d < bd) { bd = d; best = [tx, tz]; }
    }
    return best;
  }

  /** Work on the nearest missing tile until the deadline; whether there was anything to do. */
  work(x: number, z: number, deadline: number): boolean {
    let want = this.plan(x, z);
    if (!want) { this.job = null; return false; }
    // carry on with a tile begun, while it is still wanted
    const j = this.job;
    if (j && !this.tiles.has(this.key(j.tx, j.tz)) && this.dist(j.tx, j.tz, x, z) <= this.lv.radius) want = [j.tx, j.tz];
    const have = this.cache?.peek(want[0], want[1]);
    if (have) { this.add(have); this.job = null; return true; }
    if (!this.job || this.job.tx !== want[0] || this.job.tz !== want[1]) {
      this.job = { tx: want[0], tz: want[1], b: new TileBuilder(this.lines, this.lv, want[0], want[1]) };
    }
    while (performance.now() < deadline) {
      if (this.job.b.run(1500)) {
        this.cache?.put(this.job.b.data);
        this.add(this.job.b.data);
        this.job = null;
        break;
      }
    }
    return true;
  }

  /** Everything within r now (at the start, behind the loading screen). */
  fill(x: number, z: number, r = this.lv.radius): void {
    for (let want = this.plan(x, z, r); want; want = this.plan(x, z, r)) {
      const b = new TileBuilder(this.lines, this.lv, want[0], want[1]);
      const d = this.cache?.peek(want[0], want[1]) ?? (b.run(), b.data);
      this.cache?.put(d);
      this.add(d);
    }
  }

  private add(d: TileData): void {
    const n = d.n, w = n + 1, nv = w * w;
    const all = nv + 4 * w;
    const pos = new Float32Array(all * 3), nrm = new Float32Array(all * 3), col = new Float32Array(all * 3), uv = new Float32Array(all * 2);
    const edge = new Float32Array(all), shw = new Float32Array(all), surf = new Float32Array(all * 3), shc = new Float32Array(all * 3);
    const tint: RGB = [0, 0, 0], a: RGB = [0, 0, 0];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const k = j * w + i, x = d.x0 + i * d.step, z = d.z0 + j * d.step;
      pos[k * 3] = x; pos[k * 3 + 1] = d.y[k]; pos[k * 3 + 2] = z;
      nrm[k * 3] = d.nrm[k * 3]; nrm[k * 3 + 1] = d.nrm[k * 3 + 1]; nrm[k * 3 + 2] = d.nrm[k * 3 + 2];
      tintAt(this.g, x, z, tint);
      // on the road the shader draws the road; the points there carry what is beside it
      const mt = d.mat[k];
      colourOf(mt === MAT.asphalt || mt === MAT.earthRoad || mt === MAT.shoulder || mt === MAT.ballast ? MAT.slope : mt, tint, a);
      col[k * 3] = a[0]; col[k * 3 + 1] = a[1]; col[k * 3 + 2] = a[2];
      edge[k] = d.edge[k]; shw[k] = d.shoulder[k];
      const sc = COLOUR[d.surf[k]] ?? COLOUR[MAT.asphalt], hc = shoulderOf(d.surf[k]);
      for (let c = 0; c < 3; c++) { surf[k * 3 + c] = sc[c]; shc[k * 3 + c] = hc[c]; }
      uv[k * 2] = x / 9; uv[k * 2 + 1] = z / 9;
    }
    const idx: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const p = j * w + i, q = p + 1, r = p + w, s = r + 1;
      // the physics' diagonal, from (i + 1, j) to (i, j + 1)
      idx.push(p, r, q, q, r, s);
    }
    // skirts: a copy of each side's points (lowered when the edges are set), facing out
    const ref: Float32Array[] = [];
    SIDES.forEach(([sx, sz], side) => {
      const base = nv + side * w;
      const along = (t: number) => (sx === 0 ? (sz < 0 ? 0 : n) * w + t : t * w + (sx < 0 ? 0 : n));
      const r = new Float32Array(w);
      for (let t = 0; t <= n; t++) {
        const k = along(t), v = base + t;
        for (let c = 0; c < 3; c++) {
          pos[v * 3 + c] = pos[k * 3 + c]; nrm[v * 3 + c] = nrm[k * 3 + c]; col[v * 3 + c] = col[k * 3 + c];
          surf[v * 3 + c] = surf[k * 3 + c]; shc[v * 3 + c] = shc[k * 3 + c];
        }
        edge[v] = edge[k]; shw[v] = shw[k];
        uv[v * 2] = uv[k * 2]; uv[v * 2 + 1] = uv[k * 2 + 1] + 0.05;
        r[t] = this.coarse(pos[k * 3], pos[k * 3 + 2]);
      }
      // the coarser level is straight between its own points: so is the reference
      if (this.coarser > d.step) {
        const every = Math.round(this.coarser / d.step);
        for (let t = 0; t <= n; t++) {
          const t0 = Math.floor(t / every) * every, t1 = Math.min(n, t0 + every), f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
          // (the coarser tiles sample the same shape at their own points, which are among ours)
          const y0 = d.y[along(t0)], y1 = d.y[along(t1)];
          r[t] = Math.max(r[t], y0 + (y1 - y0) * f);
        }
      }
      ref.push(r);
      for (let t = 0; t < n; t++) {
        const e0 = along(t), e1 = along(t + 1), s0 = base + t, s1 = base + t + 1;
        // north and east as written; south and west the other way round
        if ((sz < 0) || (sx > 0)) idx.push(e0, e1, s0, e1, s1, s0);
        else idx.push(e0, s0, e1, e1, s0, s1);
      }
    });
    const geo = new THREE.BufferGeometry();
    const pa = new THREE.BufferAttribute(pos, 3);
    geo.setAttribute('position', pa);
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('edge', new THREE.BufferAttribute(edge, 1));
    geo.setAttribute('shoulder', new THREE.BufferAttribute(shw, 1));
    geo.setAttribute('surfColour', new THREE.BufferAttribute(surf, 3));
    geo.setAttribute('shoulderColour', new THREE.BufferAttribute(shc, 3));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    const tile: Tile = { data: d, mesh, pos: pa, ref };
    this.tiles.set(this.key(d.tx, d.tz), tile);
    this.edges(tile);
    geo.computeBoundingSphere();
    this.group.add(mesh);
    for (const [sx, sz] of SIDES) { const t = this.tiles.get(this.key(d.tx + sx, d.tz + sz)); if (t) this.edges(t); }
    this.mark(d.tx, d.tz, 255);
  }

  /** The 20 m ground (under everything). */
  private coarse(x: number, z: number): number { return heightAt(this.g, x, z); }

  private remove(k: number): void {
    const t = this.tiles.get(k);
    if (!t) return;
    this.tiles.delete(k);
    this.group.remove(t.mesh);
    t.mesh.geometry.dispose();
    this.mark(t.data.tx, t.data.tz, 0);
    for (const [sx, sz] of SIDES) { const o = this.tiles.get(this.key(t.data.tx + sx, t.data.tz + sz)); if (o) this.edges(o); }
  }

  private mark(tx: number, tz: number, v: number): void {
    (this.mask.image.data as Uint8Array)[tz * (this.ntx + 1) + tx] = v;
    this.mask.needsUpdate = true;
  }

  /** A side shared with a tile of this level is left as sampled; a side next to a coarser level
   *  is lifted to it, and the skirt hangs from it. */
  private edges(t: Tile): void {
    const d = t.data, n = d.n, w = n + 1, pos = t.pos.array as Float32Array, nv = w * w;
    const open = SIDES.map(([sx, sz]) => !this.tiles.has(this.key(d.tx + sx, d.tz + sz)));
    // reset every edge point, then lift the open sides
    for (let t2 = 0; t2 <= n; t2++) for (const k of [t2, n * w + t2, t2 * w, t2 * w + n]) pos[k * 3 + 1] = d.y[k];
    SIDES.forEach(([sx, sz], side) => {
      for (let q = 0; q <= n; q++) {
        const k = sx === 0 ? (sz < 0 ? 0 : n) * w + q : q * w + (sx < 0 ? 0 : n);
        if (open[side]) pos[k * 3 + 1] = Math.max(pos[k * 3 + 1], t.ref[side][q]);
      }
    });
    SIDES.forEach(([sx, sz], side) => {
      for (let q = 0; q <= n; q++) {
        const k = sx === 0 ? (sz < 0 ? 0 : n) * w + q : q * w + (sx < 0 ? 0 : n);
        pos[(nv + side * w + q) * 3 + 1] = pos[k * 3 + 1] - this.skirt;
      }
    });
    t.pos.needsUpdate = true;
  }
}

export class DetailGround {
  readonly near: LevelMeshes;
  readonly far: LevelMeshes;

  constructor(scene: THREE.Scene, g: Ground, lines: Lines, readonly tiles: DetailTiles, setup: DetailSetup) {
    const matNear = detailMaterial(), matFar = detailMaterial(), matBase = groundMaterial();
    this.near = new LevelMeshes(g, lines, setup.near, matNear, 1.5, setup.far.step, tiles);
    this.far = new LevelMeshes(g, lines, setup.far, matFar, 4, 0, null);
    const coverUV = (lv: LevelMeshes) => positionWorld.xz.sub(vec2(g.x0, g.z0)).div(vec2((lv.ntx + 1) * lv.lv.size, (lv.ntz + 1) * lv.lv.size));
    const nearFree = texture(this.near.mask, coverUV(this.near)).r.lessThan(0.5);
    const farFree = texture(this.far.mask, coverUV(this.far)).r.lessThan(0.5);
    matFar.maskNode = nearFree;
    matBase.maskNode = nearFree.and(farFree);
    buildGround(scene, g, matBase);
    this.near.group.name = 'ground-near';
    this.far.group.name = 'ground-far';
    scene.add(this.near.group, this.far.group);
  }

  /** The near tiles and the nearer far ones, now (the rest load while driving). */
  fill(x: number, z: number): void {
    this.near.fill(x, z);
    this.far.fill(x, z, this.near.lv.radius + this.far.lv.size / 2);
  }

  /** Load what's in range of (x, z), nearest first, for up to ms milliseconds. */
  update(x: number, z: number, ms: number): void {
    const end = performance.now() + ms;
    if (!this.near.work(x, z, end)) this.far.work(x, z, end);
    const r = this.near.lv.radius * 1.3 + this.near.lv.size;
    this.tiles.drop((tx, tz) => this.near.dist(tx, tz, x, z) < r);
  }
}
