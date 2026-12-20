// Semi-trailer models in the trailer's body frame (origin at the kingpin on the underside of
// the coupling plate; +x towards the nose, +y up, +z right). A 40 ft container on a skeletal
// chassis, or a flatbed carrying steel coils. Simple shapes for now; real models come in M7.
import * as THREE from 'three/webgpu';
import type { Cargo, TrailerSpec } from '../data/trailers';
import type { WheelView } from '../sim/truck';

export interface TrailerModel {
  root: THREE.Group;
  setLights(brake: boolean, reverse: boolean): void;
  update(wheels: WheelView[], legsDown: boolean): void;
  dispose(): void;
}

const std = (color: number, rough = 0.6, metal = 0.1) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });

/** Container colours by load (shipping-line style liveries, all made up). */
const CONTAINER: Record<string, { color: string; text: string }> = {
  empty: { color: '#8e2f25', text: 'RTE LINES' },
  textiles: { color: '#1f4f8a', text: 'SURAT TEXTILE CO.' },
};

export function buildTrailer(spec: TrailerSpec, cargo: Cargo | null): TrailerModel {
  const root = new THREE.Group();
  const g = -spec.plateHeight; // ground level
  const nose = spec.kingpinFromNose, tail = nose - spec.length, hw = spec.width / 2;
  const dark = std(0x1d1f22, 0.8, 0.3);
  const steel = std(0x50555c, 0.55, 0.5);
  const box = (mat: THREE.Material, x0: number, x1: number, h0: number, h1: number, z0: number, z1: number, parent: THREE.Object3D = root) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, h1 - h0, z1 - z0), mat);
    m.position.set((x0 + x1) / 2, g + (h0 + h1) / 2, (z0 + z1) / 2);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const P = spec.plateHeight, D = spec.deckHeight;

  // chassis: coupling plate, two main rails, cross members, rear under-run bar
  box(steel, -1.6, nose - 0.05, P, P + 0.05, -0.7, 0.7);
  for (const z of [-0.5, 0.5]) box(dark, tail + 0.1, nose - 0.1, P, D - 0.02, z - 0.08, z + 0.08);
  for (let x = tail + 0.6; x < nose; x += 1.6) box(dark, x - 0.05, x + 0.05, P + 0.02, P + 0.14, -hw + 0.1, hw - 0.1);
  box(dark, tail + 0.05, tail + 0.2, 0.45, 0.62, -hw + 0.1, hw - 0.1);
  const kp = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 10), steel);
  kp.position.set(0, g + P - 0.04, 0);
  root.add(kp);

  // load
  if (spec.kind === 'container') {
    const liv = CONTAINER[cargo?.id ?? 'empty'] ?? CONTAINER.empty;
    const side = new THREE.MeshStandardMaterial({ map: containerTexture(liv.color, liv.text), roughness: 0.55, metalness: 0.25 });
    const plain = std(new THREE.Color(liv.color).getHex(), 0.6, 0.25);
    const top = D + spec.bodyHeight;
    const c = box(plain, tail + 0.05, nose - 0.05, D, top, -hw, hw);
    (c as unknown as { material: THREE.Material[] }).material = [plain, plain, plain, plain, side, side]; // ±x ends plain, ±z sides with the livery
    // door end: vertical bars
    for (const z of [-0.6, -0.25, 0.25, 0.6]) box(steel, tail + 0.02, tail + 0.05, D + 0.1, top - 0.1, z - 0.03, z + 0.03);
    // corner castings
    for (const x of [tail + 0.15, nose - 0.15]) for (const z of [-hw + 0.1, hw - 0.1]) for (const h of [D + 0.08, top - 0.08]) box(dark, x - 0.12, x + 0.12, h - 0.08, h + 0.08, z - 0.12, z + 0.12);
  } else {
    // flatbed deck with wooden boards, side rails and stake pockets
    box(std(0x7a5a3a, 0.9), tail + 0.05, nose - 0.05, D - 0.08, D, -hw, hw);
    for (const z of [-hw, hw - 0.08]) box(dark, tail + 0.05, nose - 0.05, D - 0.22, D + 0.02, z, z + 0.08);
    if (cargo && cargo.id === 'steel') {
      const coilMat = std(0xa8adb3, 0.3, 0.9);
      const eyeMat = std(0x2a2c2f, 0.6, 0.6);
      const R = 0.78, W = 1.35;
      for (const dx of [-1.9, 0, 1.9]) {
        const x = cargo.com.x + dx;
        const coil = new THREE.Mesh(new THREE.CylinderGeometry(R, R, W, 32, 1, true).rotateX(Math.PI / 2), coilMat);
        coil.position.set(x, g + D + R + 0.08, 0);
        coil.castShadow = true;
        root.add(coil);
        for (const s of [-1, 1]) {
          const face = new THREE.Mesh(new THREE.RingGeometry(0.28, R, 32), coilMat);
          face.position.set(x, g + D + R + 0.08, (s * W) / 2);
          face.rotation.y = s > 0 ? 0 : Math.PI;
          root.add(face);
          const eye = new THREE.Mesh(new THREE.CircleGeometry(0.28, 20), eyeMat);
          eye.position.copy(face.position);
          eye.position.z -= s * 0.01;
          eye.rotation.y = face.rotation.y;
          root.add(eye);
        }
        // cradle and a strap over the top
        box(std(0x5a3d22, 0.9), x - 0.9, x + 0.9, D, D + 0.2, -0.7, 0.7);
        box(std(0xe0a020, 0.7), x - 0.04, x + 0.04, D, D + 2 * R + 0.12, -0.72, 0.72);
      }
    }
  }

  // wheels: dual tyres on each axle end, mudguards
  const tyreMat = std(0x161616, 0.92);
  const rimMat = std(0xbfc4c9, 0.35, 0.8);
  const spins: THREE.Group[] = [];
  for (let i = 0; i < spec.axles.length * 2; i++) {
    const grp = new THREE.Group();
    const side = i % 2 === 0 ? -1 : 1;
    for (const o of [-0.16, 0.16]) {
      const tyre = new THREE.Mesh(new THREE.CylinderGeometry(spec.wheelRadius, spec.wheelRadius, 0.28, 26).rotateX(Math.PI / 2), tyreMat);
      tyre.position.z = o * side;
      tyre.castShadow = true;
      grp.add(tyre);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.29, 10).rotateX(Math.PI / 2), rimMat);
      rim.position.z = o * side;
      grp.add(rim);
    }
    for (let k = 0; k < 6; k++) {
      const nut = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.04), dark);
      const a = (k / 6) * Math.PI * 2;
      nut.position.set(Math.cos(a) * 0.14, Math.sin(a) * 0.14, side * 0.31);
      grp.add(nut);
    }
    root.add(grp);
    spins.push(grp);
  }
  const ax = spec.axles;
  for (const side of [-1, 1]) box(dark, Math.min(...ax) - 0.7, Math.max(...ax) + 0.7, P + 0.02, P + 0.07, side > 0 ? hw - 0.55 : -hw, side > 0 ? hw : -hw + 0.55);

  // landing legs: outer sleeve fixed, inner leg and foot slide down when parked
  const legs = new THREE.Group();
  root.add(legs);
  for (const side of [-1, 1]) {
    const z = side * spec.legs.halfSpacing;
    box(steel, spec.legs.x - 0.1, spec.legs.x + 0.1, 0.75, P, z - 0.1, z + 0.1);
    box(steel, spec.legs.x - 0.07, spec.legs.x + 0.07, 0.1, 0.8, z - 0.07, z + 0.07, legs);
    box(dark, spec.legs.x - 0.18, spec.legs.x + 0.18, 0.0, 0.1, z - 0.18, z + 0.18, legs);
  }
  box(steel, spec.legs.x - 0.04, spec.legs.x + 0.04, 0.9, 0.98, -spec.legs.halfSpacing, spec.legs.halfSpacing); // cross brace

  // lights: tail and brake (red), reverse (white), side markers (amber)
  const brakeMat = new THREE.MeshStandardMaterial({ color: 0x6a0d0d, emissive: 0xff1010, emissiveIntensity: 0.05 });
  const revMat = new THREE.MeshStandardMaterial({ color: 0xcfcfcf, emissive: 0xffffff, emissiveIntensity: 0 });
  const amber = new THREE.MeshStandardMaterial({ color: 0xffa020, emissive: 0xff8000, emissiveIntensity: 0.4 });
  for (const s of [-1, 1]) {
    box(brakeMat, tail - 0.02, tail + 0.04, 0.7, 0.9, s * (hw - 0.35) - 0.12, s * (hw - 0.35) + 0.12);
    box(revMat, tail - 0.02, tail + 0.04, 0.7, 0.9, s * (hw - 0.7) - 0.07, s * (hw - 0.7) + 0.07);
    for (let x = tail + 1.5; x < nose - 1; x += 3) box(amber, x - 0.06, x + 0.06, P + 0.02, P + 0.1, s * hw - 0.02, s * hw + 0.02);
  }
  // reflective chevron strip across the under-run bar
  box(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xff4040, emissiveIntensity: 0.15 }), tail + 0.02, tail + 0.04, 0.47, 0.6, -hw + 0.15, hw - 0.15);

  return {
    root,
    setLights(brake, reverse) {
      brakeMat.emissiveIntensity = brake ? 1.6 : 0.05;
      revMat.emissiveIntensity = reverse ? 1.4 : 0;
    },
    update(wheels, legsDown) {
      wheels.forEach((w, i) => {
        spins[i].position.set(w.x, w.y, w.z);
        spins[i].rotation.z = -w.spin;
      });
      // legs wound up 0.35 m when coupled
      const want = legsDown ? 0 : 0.35;
      legs.position.y += (want - legs.position.y) * 0.15;
    },
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
            (mat as THREE.MeshStandardMaterial).map?.dispose();
            mat.dispose();
          }
        }
      });
    },
  };
}

function containerTexture(color: string, text: string): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const x = c.getContext('2d')!;
  x.fillStyle = color; x.fillRect(0, 0, 1024, 256);
  // corrugations
  for (let i = 0; i < 1024; i += 12) {
    x.fillStyle = 'rgba(0,0,0,0.16)'; x.fillRect(i, 0, 4, 256);
    x.fillStyle = 'rgba(255,255,255,0.07)'; x.fillRect(i + 6, 0, 3, 256);
  }
  x.fillStyle = 'rgba(255,255,255,0.92)';
  x.font = 'bold 64px system-ui, sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 512, 128);
  x.font = '22px monospace';
  x.textAlign = 'left';
  x.fillText('RTEU 204518 2   45G1', 40, 226);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
