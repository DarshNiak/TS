// Builds the oval's road surface and road markings as plain vertex arrays (no GPU
// objects), so the geometry can be unit-tested and reused by any renderer.
import { ovalLength, ovalPoint, type OvalSpec } from '../sim/track';

export interface Strip {
  /** xyz per vertex */
  positions: Float32Array;
  /** xyz per vertex, always up */
  normals: Float32Array;
  /** u along the strip in metres, v across 0..1 */
  uvs: Float32Array;
  indices: Uint32Array;
}

/**
 * A ribbon that follows the oval between two sideways offsets (left = positive).
 * `from`/`to` are distances along the centre line; `step` is the sample spacing in metres.
 */
export function ribbon(t: OvalSpec, left: number, right: number, y: number, step = 2, from = 0, to = ovalLength(t)): Strip {
  const len = to - from;
  const n = Math.max(1, Math.ceil(len / step));
  const verts = (n + 1) * 2;
  const positions = new Float32Array(verts * 3);
  const normals = new Float32Array(verts * 3);
  const uvs = new Float32Array(verts * 2);
  const indices = new Uint32Array(n * 6);
  for (let i = 0; i <= n; i++) {
    const s = from + (len * i) / n;
    const a = ovalPoint(t, s, left);
    const b = ovalPoint(t, s, right);
    positions.set([a.x, y, a.z, b.x, y, b.z], i * 6);
    normals.set([0, 1, 0, 0, 1, 0], i * 6);
    uvs.set([s - from, 0, s - from, 1], i * 4);
    if (i < n) {
      const k = i * 2;
      // winding so the face points up (+y) for anticlockwise travel with left > right
      indices.set([k, k + 1, k + 2, k + 1, k + 3, k + 2], i * 6);
    }
  }
  return { positions, normals, uvs, indices };
}

/** Joins several strips into one (one draw call). */
export function mergeStrips(strips: Strip[]): Strip {
  const vCount = strips.reduce((a, s) => a + s.positions.length / 3, 0);
  const iCount = strips.reduce((a, s) => a + s.indices.length, 0);
  const out: Strip = {
    positions: new Float32Array(vCount * 3),
    normals: new Float32Array(vCount * 3),
    uvs: new Float32Array(vCount * 2),
    indices: new Uint32Array(iCount),
  };
  let v = 0, i = 0;
  for (const s of strips) {
    out.positions.set(s.positions, v * 3);
    out.normals.set(s.normals, v * 3);
    out.uvs.set(s.uvs, v * 2);
    for (let j = 0; j < s.indices.length; j++) out.indices[i + j] = s.indices[j] + v;
    v += s.positions.length / 3;
    i += s.indices.length;
  }
  return out;
}

/** A dashed line along the oval: dashes of `dash` metres separated by `gap`. */
export function dashedLine(t: OvalSpec, offset: number, width: number, dash: number, gap: number, y: number): Strip {
  const L = ovalLength(t);
  const period = dash + gap;
  const count = Math.floor(L / period);
  const strips: Strip[] = [];
  for (let k = 0; k < count; k++) {
    const s0 = k * period;
    strips.push(ribbon(t, offset + width / 2, offset - width / 2, y, 1, s0, s0 + dash));
  }
  return mergeStrips(strips);
}
