// The real ground of Amalsad - Bilimora: heights every 20 m from tools/terrain/build.py (the
// Copernicus 30 m height model with the trees and roofs taken off), as a Rapier heightfield and
// the same surface for the renderer. x east and z south in metres from the depot; y is metres
// above the depot's yard (sea level = -TERRAIN.depot). Nothing else is on it yet.
import RAPIER from '@dimforge/rapier3d-compat';
import { TERRAIN } from '../data/terrain';
import { YARD } from '../data/yard';
import { GROUND_Y } from '../sim/physics';

/** ESA WorldCover classes (the land cover under each grid point). */
export const COVER = { trees: 10, shrubs: 20, grass: 30, crops: 40, built: 50, bare: 60, water: 80, wetland: 90, mangroves: 95 } as const;

export interface Ground {
  nx: number; nz: number; x0: number; z0: number; step: number;
  /** y of each grid point, row by row from the north-west corner (z rows, x columns) */
  y: Float32Array;
  cover: Uint8Array;
  /** sea level in game y */
  seaY: number;
}

const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Distance outside the depot yard (pad and apron), m; 0 inside. */
function yardDistance(x: number, z: number): number {
  let d = Infinity;
  for (const r of [YARD.pad, YARD.apron]) {
    const dx = Math.max(r.x0 - x, 0, x - r.x1), dz = Math.max(r.z0 - z, 0, z - r.z1);
    d = Math.min(d, Math.hypot(dx, dz));
  }
  return d;
}

/** The bytes of public/terrain/amalsad.json ({ data: base64 }). */
export function groundBytes(json: { data: string }): ArrayBuffer {
  const s = atob(json.data);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

/** Read the ground data (heights in cm, then land cover). The yard is levelled (as a real one is): flat just under its
 *  concrete, blending into the real ground over 60 m around it. */
export function loadGround(buf: ArrayBuffer): Ground {
  const { nx, nz, x0, z0, step, depot } = TERRAIN;
  const n = nx * nz;
  const cm = new Int16Array(buf.slice(0, n * 2));
  const cover = new Uint8Array(buf.slice(n * 2, n * 3));
  const y = new Float32Array(n);
  const level = GROUND_Y - 0.05;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    const real = cm[k] / 100 - depot + level;
    const d = yardDistance(x0 + i * step, z0 + j * step);
    const t = smooth(10, 70, d);
    y[k] = level + (real - level) * t;
    if (d < 12) cover[k] = COVER.built;
  }
  return { nx, nz, x0, z0, step, y, cover, seaY: -depot + level };
}

/** Ground height at (x, z), on the same two triangles per cell that the physics uses. */
export function heightAt(g: Ground, x: number, z: number): number {
  const fx = Math.min(g.nx - 1.000001, Math.max(0, (x - g.x0) / g.step));
  const fz = Math.min(g.nz - 1.000001, Math.max(0, (z - g.z0) / g.step));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const k = j * g.nx + i;
  const h00 = g.y[k], h10 = g.y[k + 1], h01 = g.y[k + g.nx], h11 = g.y[k + g.nx + 1];
  // Rapier splits each cell along its diagonal from (i + 1, j) to (i, j + 1)
  return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
}

export function coverAt(g: Ground, x: number, z: number): number {
  const i = Math.round((x - g.x0) / g.step), j = Math.round((z - g.z0) / g.step);
  if (i < 0 || j < 0 || i >= g.nx || j >= g.nz) return 0;
  return g.cover[j * g.nx + i];
}

/** Whether (x, z) is on the map (with a margin from its edge). */
export const onGround = (g: Ground, x: number, z: number, margin = 0) =>
  x >= g.x0 + margin && x <= g.x0 + (g.nx - 1) * g.step - margin && z >= g.z0 + margin && z <= g.z0 + (g.nz - 1) * g.step - margin;

/** The ground as one Rapier heightfield, and walls round the edge of the map. With the detailed
 *  ground near the truck, this one is a net a few metres under it (dy), in case anything gets
 *  ahead of the detail. */
export function groundColliders(world: RAPIER.World, g: Ground, dy = 0): void {
  const { nx, nz, step } = g;
  // Rapier: (nrows + 1) x (ncols + 1) heights, column-major; rows run along z, columns along x
  const rows = nz - 1, cols = nx - 1;
  const h = new Float32Array(nx * nz);
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) h[i * nz + j] = g.y[j * nx + i];
  const sx = cols * step, sz = rows * step;
  world.createCollider(
    RAPIER.ColliderDesc.heightfield(rows, cols, h, { x: sx, y: 1, z: sz })
      .setTranslation(g.x0 + sx / 2, dy, g.z0 + sz / 2)
      .setFriction(1),
  );
  const cx = g.x0 + sx / 2, cz = g.z0 + sz / 2;
  for (const [x, z, hx, hz] of [[cx, g.z0 - 1, sx / 2 + 2, 1], [cx, g.z0 + sz + 1, sx / 2 + 2, 1], [g.x0 - 1, cz, 1, sz / 2 + 2], [g.x0 + sx + 1, cz, 1, sz / 2 + 2]]) {
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx, 40, hz).setTranslation(x, 0, z));
  }
}
