// The M0 scene: sky, sun, grass, the oval test track with Indian-style markings, a
// placeholder truck (the pace car), cones at the start line and trees for depth.
import * as THREE from 'three/webgpu';
import { TRACK } from '../data/track';
import { Rng } from '../sim/rng';
import { ovalPoint } from '../sim/track';
import { dashedLine, mergeStrips, ribbon, type Strip } from './trackmesh';

const SKY = 0xbfd8ee;

function stripGeometry(s: Strip): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(s.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(s.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(s.uvs, 2));
  g.setIndex(new THREE.BufferAttribute(s.indices, 1));
  g.computeBoundingSphere();
  return g;
}

/** Small tiling noise texture so flat colours don't look like plastic. */
function noiseTexture(base: [number, number, number], spread: number, seed: number): THREE.DataTexture {
  const n = 128;
  const data = new Uint8Array(n * n * 4);
  const rng = new Rng(seed);
  for (let i = 0; i < n * n; i++) {
    const k = 1 + (rng.next() - 0.5) * spread;
    data[i * 4] = Math.min(255, base[0] * k);
    data[i * 4 + 1] = Math.min(255, base[1] * k);
    data[i * 4 + 2] = Math.min(255, base[2] * k);
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, n, n);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export interface GameScene {
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  truck: THREE.Group;
}

export function buildScene(): GameScene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 250, 1400);

  scene.add(new THREE.HemisphereLight(0xdfeeff, 0x6b5a3a, 1.1));
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
  sun.position.set(120, 180, 80);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -60; sc.near = 10; sc.far = 500;
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);

  // grass
  const grassTex = noiseTexture([92, 128, 60], 0.35, 11);
  grassTex.repeat.set(TRACK.ground / 8, TRACK.ground / 8);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(TRACK.ground, TRACK.ground),
    new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // road: two lanes each way plus paved shoulders
  const carriage = TRACK.lanes * TRACK.laneWidth;
  const half = carriage + TRACK.shoulder;
  const asphaltTex = noiseTexture([70, 70, 74], 0.25, 23);
  asphaltTex.repeat.set(1 / 4, 1);
  const road = new THREE.Mesh(
    stripGeometry(ribbon(TRACK, half, -half, 0.06, 2)),
    new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.92 }),
  );
  road.receiveShadow = true;
  scene.add(road);

  // dirt verge either side
  const verge = new THREE.Mesh(
    stripGeometry(mergeStrips([ribbon(TRACK, half + 2.5, half, 0.04, 4), ribbon(TRACK, -half, -half - 2.5, 0.04, 4)])),
    new THREE.MeshStandardMaterial({ color: 0x9a7b55, roughness: 1 }),
  );
  verge.receiveShadow = true;
  scene.add(verge);

  // markings: solid yellow centre (no overtaking on the test track), dashed white lane
  // lines, solid white edge lines
  const y = 0.09;
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.6 });
  const lw = 0.15;
  const lanesDashed: Strip[] = [];
  for (let k = 1; k < TRACK.lanes; k++) {
    lanesDashed.push(dashedLine(TRACK, k * TRACK.laneWidth, lw, TRACK.dash, TRACK.gap, y));
    lanesDashed.push(dashedLine(TRACK, -k * TRACK.laneWidth, lw, TRACK.dash, TRACK.gap, y));
  }
  const edges = mergeStrips([ribbon(TRACK, carriage + lw / 2, carriage - lw / 2, y), ribbon(TRACK, -carriage + lw / 2, -carriage - lw / 2, y)]);
  const centre = mergeStrips([ribbon(TRACK, 0.2 + lw / 2, 0.2 - lw / 2, y), ribbon(TRACK, -0.2 + lw / 2, -0.2 - lw / 2, y)]);
  scene.add(new THREE.Mesh(stripGeometry(mergeStrips([...lanesDashed, edges])), white));
  scene.add(new THREE.Mesh(stripGeometry(centre), yellow));

  // start line across our half of the road, plus cones
  const start = new THREE.Mesh(stripGeometry(ribbon(TRACK, carriage, 0.35, y + 0.001, 0.5, 0, 0.5)), white);
  scene.add(start);
  const coneGeo = new THREE.ConeGeometry(0.22, 0.7, 12);
  coneGeo.translate(0, 0.35, 0);
  const coneMat = new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.5 });
  for (let i = -3; i <= 3; i++) {
    const p = ovalPoint(TRACK, i * 4, half + 0.8);
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.set(p.x, 0, p.z);
    cone.castShadow = true;
    scene.add(cone);
  }

  // trees around the track (one instanced draw call for trunks, one for crowns)
  const rng = new Rng(7);
  const count = 600;
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.25, 3, 6);
  trunkGeo.translate(0, 1.5, 0);
  const crownGeo = new THREE.IcosahedronGeometry(2.2, 1);
  crownGeo.translate(0, 4.2, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5a4030, roughness: 1 }), count);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ color: 0x3f6b2c, roughness: 0.9, flatShading: true }), count);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  let placed = 0;
  while (placed < count) {
    const x = rng.range(-700, 700);
    const z = rng.range(-500, 500);
    if (Math.abs(x) < TRACK.straight / 2 + TRACK.radius + 25 && Math.abs(z) < TRACK.radius + 25) continue; // clear of the track
    const sc = rng.range(0.7, 1.4);
    q.setFromAxisAngle(up, rng.range(0, Math.PI * 2));
    m.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(sc, sc, sc));
    trunks.setMatrixAt(placed, m);
    crowns.setMatrixAt(placed, m);
    placed++;
  }
  trunks.castShadow = crowns.castShadow = true;
  scene.add(trunks, crowns);

  const truck = buildPlaceholderTruck();
  scene.add(truck);
  return { scene, sun, truck };
}

/** A box truck in Indian colours: orange cab, blue cargo body. Replaced by real models in M1. */
function buildPlaceholderTruck(): THREE.Group {
  const g = new THREE.Group();
  const mat = (color: number, rough = 0.55) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.1 });
  const box = (w: number, h: number, l: number, color: number, x: number, y: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(l, h, w), mat(color));
    mesh.position.set(x, y, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };
  // local axes: +x forward, y up, z right
  box(2.4, 2.3, 2.0, 0xe8742a, 3.0, 1.95); // cab
  box(2.3, 0.6, 1.9, 0x222222, 3.05, 2.55).scale.set(0.98, 0.5, 1.01); // windscreen band
  box(2.5, 2.7, 6.4, 0x2f5fa8, -1.4, 2.25); // cargo body
  box(2.2, 0.35, 9.0, 0x333333, 0.4, 0.75); // chassis
  const wheelGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.35, 20);
  wheelGeo.rotateX(Math.PI / 2);
  const wheelMat = mat(0x151515, 0.9);
  for (const x of [3.2, -1.2, -2.6]) {
    for (const z of [-1.05, 1.05]) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.set(x, 0.5, z);
      w.castShadow = true;
      g.add(w);
    }
  }
  return g;
}
