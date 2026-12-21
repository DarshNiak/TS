// The real ground as meshes: the 20 m height grid cut into 1 km pieces (so the ones out of view
// are skipped), on the same triangles as the physics, tinted by the land cover under each point.
import * as THREE from 'three/webgpu';
import { COVER, type Ground } from '../world/ground';
import { noiseTexture } from './scene';

const CHUNK = 50; // cells a side

// colours seen from a truck in the dry season: orchards dark, fields straw-green, towns dusty
const TINT: Record<number, [number, number, number]> = {
  [COVER.trees]: [0.25, 0.33, 0.17],
  [COVER.shrubs]: [0.42, 0.45, 0.25],
  [COVER.grass]: [0.5, 0.55, 0.3],
  [COVER.crops]: [0.56, 0.56, 0.34],
  [COVER.built]: [0.5, 0.48, 0.36],
  [COVER.bare]: [0.62, 0.55, 0.43],
  [COVER.water]: [0.24, 0.36, 0.42],
  [COVER.wetland]: [0.32, 0.42, 0.3],
  [COVER.mangroves]: [0.2, 0.3, 0.18],
};
const tintOf = (c: number) => TINT[c] ?? TINT[COVER.grass];

/** The land-cover colour at (x, z), blended between the grid points around it. */
export function tintAt(g: Ground, x: number, z: number, out: [number, number, number]): [number, number, number] {
  const fx = Math.min(g.nx - 1.000001, Math.max(0, (x - g.x0) / g.step));
  const fz = Math.min(g.nz - 1.000001, Math.max(0, (z - g.z0) / g.step));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  out[0] = out[1] = out[2] = 0;
  for (const [di, dj, w] of [[0, 0, (1 - u) * (1 - v)], [1, 0, u * (1 - v)], [0, 1, (1 - u) * v], [1, 1, u * v]]) {
    const t = tintOf(g.cover[(j + dj) * g.nx + i + di]);
    out[0] += t[0] * w; out[1] += t[1] * w; out[2] += t[2] * w;
  }
  return out;
}

/** The ground's material: lit, vertex-coloured, with a fine noise for texture. */
export function groundMaterial(): THREE.MeshStandardNodeMaterial {
  const tex = noiseTexture([200, 200, 200], 0.35, 7);
  return new THREE.MeshStandardNodeMaterial({ vertexColors: true, map: tex, roughness: 1, metalness: 0 });
}

export function buildGround(scene: THREE.Scene, g: Ground, mat: THREE.Material = groundMaterial()): THREE.Group {
  const group = new THREE.Group();
  group.name = 'ground';
  for (let cj = 0; cj < g.nz - 1; cj += CHUNK) for (let ci = 0; ci < g.nx - 1; ci += CHUNK) {
    const ni = Math.min(CHUNK, g.nx - 1 - ci), nj = Math.min(CHUNK, g.nz - 1 - cj);
    const vx = ni + 1, vz = nj + 1;
    const pos = new Float32Array(vx * vz * 3), col = new Float32Array(vx * vz * 3), uv = new Float32Array(vx * vz * 2);
    for (let j = 0; j < vz; j++) for (let i = 0; i < vx; i++) {
      const gi = ci + i, gj = cj + j, k = gj * g.nx + gi, v = j * vx + i;
      const x = g.x0 + gi * g.step, z = g.z0 + gj * g.step;
      pos[v * 3] = x; pos[v * 3 + 1] = g.y[k]; pos[v * 3 + 2] = z;
      // soften the class edges: average the point with its four neighbours
      let r = 0, gg = 0, b = 0, n = 0;
      for (const [di, dj, w] of [[0, 0, 2], [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1]]) {
        const a = gi + di, c = gj + dj;
        if (a < 0 || c < 0 || a >= g.nx || c >= g.nz) continue;
        const t = tintOf(g.cover[c * g.nx + a]);
        r += t[0] * w; gg += t[1] * w; b += t[2] * w; n += w;
      }
      col[v * 3] = r / n; col[v * 3 + 1] = gg / n; col[v * 3 + 2] = b / n;
      uv[v * 2] = x / 9; uv[v * 2 + 1] = z / 9;
    }
    const idx: number[] = [];
    for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
      const a = j * vx + i, b = a + 1, c = a + vx, d = c + 1;
      // the physics' diagonal, from (i + 1, j) to (i, j + 1); faces up
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  scene.add(group);
  return group;
}
