import { readFileSync } from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { TERRAIN } from '../src/data/terrain';
import { COVER, coverAt, groundBytes, groundColliders, heightAt, loadGround, type Ground } from '../src/world/ground';
import { GROUND_Y } from '../src/sim/physics';

let g: Ground;
beforeAll(async () => {
  await RAPIER.init();
  g = loadGround(groundBytes(JSON.parse(readFileSync('public/terrain/amalsad.json', 'utf8'))));
});

describe('real ground (Amalsad - Bilimora)', () => {
  it('covers both towns, at real heights above the sea', () => {
    expect(g.nx * g.nz * 3).toBe(groundBytes(JSON.parse(readFileSync('public/terrain/amalsad.json', 'utf8'))).byteLength);
    // Bilimora (20.7695 N, 72.9615 E) is about 5.3 km south and 1.6 km east of the depot
    const KX = 111320 * Math.cos((TERRAIN.origin[0] * Math.PI) / 180);
    const bx = (72.9615 - TERRAIN.origin[1]) * KX, bz = -(20.7695 - TERRAIN.origin[0]) * 110574;
    expect(bx > g.x0 && bx < g.x0 + (g.nx - 1) * g.step && bz > g.z0 && bz < g.z0 + (g.nz - 1) * g.step).toBe(true);
    let lo = Infinity, hi = -Infinity;
    for (const y of g.y) { lo = Math.min(lo, y - g.seaY); hi = Math.max(hi, y - g.seaY); }
    // a coastal plain: from the rivers near sea level to about 18 m
    expect(lo).toBeGreaterThan(-2);
    expect(lo).toBeLessThan(2);
    expect(hi).toBeGreaterThan(12);
    expect(hi).toBeLessThan(30);
  });

  it('levels the depot yard under its concrete and keeps the real ground beyond', () => {
    expect(Math.abs(heightAt(g, 0, 0) - (GROUND_Y - 0.05))).toBeLessThan(1e-6);
    expect(Math.abs(heightAt(g, 85, -50) - (GROUND_Y - 0.05))).toBeLessThan(1e-6);
    expect(coverAt(g, 0, 0)).toBe(COVER.built);
    // 2 km out the ground is the real one, not the yard's level
    let differs = 0;
    for (const [x, z] of [[2000, 0], [-2000, 0], [0, 2000], [0, -2000]]) if (Math.abs(heightAt(g, x, z) - heightAt(g, 0, 0)) > 0.3) differs++;
    expect(differs).toBeGreaterThan(1);
  });

  it('is gentle (no cliffs away from the river banks)', () => {
    let steep = 0, cells = 0;
    for (let j = 0; j < g.nz - 1; j++) for (let i = 0; i < g.nx - 1; i++) {
      const k = j * g.nx + i;
      const water = [k, k + 1, k + g.nx].some((q) => g.cover[q] === COVER.water || g.cover[q] === COVER.wetland);
      if (water) continue;
      cells++;
      const s = Math.max(Math.abs(g.y[k + 1] - g.y[k]), Math.abs(g.y[k + g.nx] - g.y[k])) / g.step;
      if (s > 0.1) steep++;
    }
    expect(steep / cells).toBeLessThan(0.002);
  });

  it('the physics surface is the one heightAt gives (same triangles)', () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    groundColliders(world, g);
    world.step();
    let worst = 0;
    for (let k = 0; k < 400; k++) {
      // spread over the map, at odd places inside cells
      const x = g.x0 + (((k * 37) % (g.nx - 2)) + 0.13 + 0.8 * ((k * 0.618) % 1)) * g.step;
      const z = g.z0 + (((k * 53) % (g.nz - 2)) + 0.11 + 0.8 * ((k * 0.414) % 1)) * g.step;
      const hit = world.castRay(new RAPIER.Ray({ x, y: 100, z }, { x: 0, y: -1, z: 0 }), 200, true);
      if (!hit) throw new Error(`no ground under ${x}, ${z}`);
      worst = Math.max(worst, Math.abs(100 - hit.timeOfImpact - heightAt(g, x, z)));
    }
    expect(worst).toBeLessThan(0.01);
    world.free();
  });
});
