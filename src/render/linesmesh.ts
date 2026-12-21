// What stands on the shaped ground: bridge decks with parapets and piers, and the rails.
import * as THREE from 'three/webgpu';
import { DECK_THICK, PARAPET, deckOffset, deckPieces, deckRotation } from '../world/detail';
import { smoothGround, type Lines } from '../world/lines';
import { noiseTexture } from './scene';

/** Broad gauge, m between the rails' centres (1676 mm between their inner faces). */
const GAUGE = 1.676 + 0.07;
const RAIL = { w: 0.07, h: 0.17 };

export function buildLines(scene: THREE.Scene, lines: Lines): THREE.Group {
  const group = new THREE.Group();
  group.name = 'lines';
  const concrete = new THREE.MeshStandardNodeMaterial({ color: 0x9a968e, map: noiseTexture([215, 215, 215], 0.3, 41), roughness: 0.95 });
  const deckTop = new THREE.MeshStandardNodeMaterial({ color: 0x55565a, map: noiseTexture([200, 200, 200], 0.3, 43), roughness: 0.9 });

  // decks, parapets and piers: one box each, as instances
  const pieces = lines.decks.flatMap((d) => deckPieces(d).map((p) => ({ p, rail: d.line.kind === 'rail' })));
  const box = new THREE.BoxGeometry(1, 1, 1);
  const deck = new THREE.InstancedMesh(box, deckTop, Math.max(1, pieces.length));
  const parapet = new THREE.InstancedMesh(box, concrete, Math.max(1, pieces.length * 2));
  const piers = pieces.filter((_, i) => i % 3 === 1);
  const pier = new THREE.InstancedMesh(box, concrete, Math.max(1, piers.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  let np = 0;
  pieces.forEach(({ p }, i) => {
    const r = deckRotation(p);
    q.set(r.x, r.y, r.z, r.w);
    const [ax, ay, az] = deckOffset(p, 0, -DECK_THICK / 2, 0);
    deck.setMatrixAt(i, m.compose(v.set(p.x + ax, p.y + ay, p.z + az), q, s.set(p.len, DECK_THICK, p.half * 2)));
    for (const side of [-1, 1]) {
      const [bx, by, bz] = deckOffset(p, 0, PARAPET.h / 2, side * (p.half + PARAPET.w / 2));
      parapet.setMatrixAt(np++, m.compose(v.set(p.x + bx, p.y + by, p.z + bz), q, s.set(p.len, PARAPET.h, PARAPET.w)));
    }
  });
  const flat = new THREE.Quaternion();
  piers.forEach(({ p }, i) => {
    const bottom = smoothGround(lines.ground, p.x, p.z) - 1, top = p.y - DECK_THICK;
    flat.setFromAxisAngle(v.set(0, 1, 0), p.yaw);
    pier.setMatrixAt(i, m.compose(v.set(p.x, (bottom + top) / 2, p.z), flat, s.set(1.2, Math.max(0.1, top - bottom), p.half * 2 - 1)));
  });
  for (const im of [deck, parapet, pier]) {
    im.count = im === deck ? pieces.length : im === parapet ? np : piers.length;
    im.castShadow = true; im.receiveShadow = true;
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  }

  // the rails: two steel bars along each track, on the ballast (or a bridge deck)
  const pos: number[] = [], idx: number[] = [];
  for (const ln of lines.lines) {
    if (ln.kind !== 'rail') continue;
    const n = ln.x.length;
    for (const off of [-GAUGE / 2, GAUGE / 2]) {
      const first = pos.length / 3;
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
        const tx = ln.x[b] - ln.x[a], tz = ln.z[b] - ln.z[a], L = Math.hypot(tx, tz) || 1;
        const nx = -tz / L, nz = tx / L; // to the left
        const cx = ln.x[i] + nx * off, cz = ln.z[i] + nz * off, y = ln.y[i] + 0.08;
        // the bar's cross-section: bottom left, top left, top right, bottom right
        for (const [o, h] of [[-RAIL.w / 2, 0], [-RAIL.w / 2, RAIL.h], [RAIL.w / 2, RAIL.h], [RAIL.w / 2, 0]]) pos.push(cx + nx * o, y + h, cz + nz * o);
      }
      for (let i = 0; i < n - 1; i++) {
        const p0 = first + i * 4, p1 = p0 + 4;
        // left side, top, right side
        for (const [a, b] of [[0, 1], [1, 2], [2, 3]]) idx.push(p0 + a, p1 + a, p0 + b, p0 + b, p1 + a, p1 + b);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const rails = new THREE.Mesh(geo, new THREE.MeshStandardNodeMaterial({ color: 0x8a8580, roughness: 0.45, metalness: 0.7, side: THREE.DoubleSide }));
  rails.receiveShadow = true;
  group.add(rails);
  scene.add(group);
  return group;
}
