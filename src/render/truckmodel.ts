// The RTE Sarathi 4x2 tractor unit, built from simple shapes in the physics body frame
// (origin = centre of mass, +x forward, +y up, +z right). Cab-over, right-hand drive, Indian
// styling: orange cab, chrome bumper, "HORN OK PLEASE" plate. Real models replace this later.
import * as THREE from 'three/webgpu';
import type { TruckSpec } from '../data/trucks';
import type { WheelView } from '../sim/truck';

export interface TruckModel {
  root: THREE.Group;
  /** shown only from the driver's seat */
  interior: THREE.Group;
  steeringWheel: THREE.Object3D;
  /** driver's eye in body coordinates */
  eye: THREE.Vector3;
  /** brake and reversing lights */
  setLights(brake: boolean, reverse: boolean): void;
  update(wheels: WheelView[], steer: number): void;
}

/** Render layer of the cab's outer shell: hidden from the camera in the cab view, but still casting shadows. */
export const SHELL_LAYER = 1;

const std = (color: number, rough = 0.55, metal = 0.1) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });

export function buildTruck(spec: TruckSpec): TruckModel {
  const root = new THREE.Group();
  const g = -spec.comHeight; // ground level in body coordinates
  const paint = std(0xe8742a, 0.38, 0.15);
  const dark = std(0x1d1f22, 0.8);
  const chrome = std(0xd8dde2, 0.18, 0.95);
  const glass = new THREE.MeshStandardMaterial({ color: 0x1c2a36, roughness: 0.06, metalness: 0.7, transparent: true, opacity: 0.82 });

  const box = (parent: THREE.Object3D, mat: THREE.Material, x0: number, x1: number, h0: number, h1: number, z0: number, z1: number, shadow = true) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, h1 - h0, z1 - z0), mat);
    m.position.set((x0 + x1) / 2, g + (h0 + h1) / 2, (z0 + z1) / 2);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const cyl = (parent: THREE.Object3D, mat: THREE.Material, r: number, len: number, axis: 'x' | 'y' | 'z', x: number, h: number, z: number, seg = 18) => {
    const geo = new THREE.CylinderGeometry(r, r, len, seg);
    if (axis === 'x') geo.rotateZ(Math.PI / 2);
    if (axis === 'z') geo.rotateX(Math.PI / 2);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, g + h, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  };

  // chassis rails and cross members
  box(root, dark, -2.95, 3.0, 0.82, 1.08, -0.5, -0.38);
  box(root, dark, -2.95, 3.0, 0.82, 1.08, 0.38, 0.5);
  for (const x of [-2.6, -1.0, 0.6, 2.2]) box(root, dark, x - 0.06, x + 0.06, 0.85, 1.02, -0.45, 0.45);

  // cab (cab-over: driver sits above the front axle)
  const cx0 = 1.0, cx1 = 3.15, ch0 = 1.2, ch1 = 3.55, hw = 1.225;
  const shell = [
    box(root, paint, cx0, cx1, ch0, 2.3, -hw, hw), // lower cab and doors
    box(root, paint, cx0, cx1 - 0.12, 2.3, ch1, -hw, hw), // upper cab
    box(root, paint, cx0, cx1, 3.15, ch1, -hw, hw), // roof band over the windscreen
    box(root, paint, cx1 - 0.2, cx1 - 0.02, 2.3, 3.15, -hw, -hw + 0.12), // A-pillar left
    box(root, paint, cx1 - 0.2, cx1 - 0.02, 2.3, 3.15, hw - 0.12, hw), // A-pillar right
  ];
  for (const m of shell) m.layers.set(SHELL_LAYER);
  const ws = box(root, glass, cx1 - 0.14, cx1 - 0.1, 2.32, 3.13, -hw + 0.12, hw - 0.12, false); // windscreen
  ws.renderOrder = 2;
  for (const s of [-1, 1]) box(root, glass, 2.05, cx1 - 0.22, 2.38, 3.1, s * hw - 0.02, s * hw + 0.02, false); // door windows
  box(root, paint, cx0 + 0.1, cx1 - 0.25, ch1, ch1 + 0.45, -hw + 0.15, hw - 0.15); // roof deflector
  box(root, dark, cx1 - 0.05, cx1 + 0.12, 3.15, 3.25, -hw, hw); // sun visor
  box(root, dark, cx1, cx1 + 0.04, 1.45, 2.2, -0.75, 0.75); // grille
  for (let i = 0; i < 5; i++) box(root, chrome, cx1 + 0.03, cx1 + 0.06, 1.55 + i * 0.13, 1.6 + i * 0.13, -0.72, 0.72, false); // grille bars
  box(root, chrome, cx1 - 0.05, cx1 + 0.22, 0.95, 1.32, -1.25, 1.25); // bumper
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xfff1c0, emissiveIntensity: 0.6, roughness: 0.2 });
  for (const s of [-1, 1]) box(root, lamp, cx1 + 0.2, cx1 + 0.24, 1.05, 1.25, s * 0.95 - 0.18, s * 0.95 + 0.18, false); // headlights
  const indicator = new THREE.MeshStandardMaterial({ color: 0xffa020, emissive: 0xff8000, emissiveIntensity: 0.3 });
  for (const s of [-1, 1]) box(root, indicator, cx1 + 0.2, cx1 + 0.24, 1.05, 1.25, s * 1.18 - 0.05, s * 1.18 + 0.05, false);
  // steps under each door
  for (const s of [-1, 1]) {
    box(root, dark, 1.6, 2.6, 0.55, 0.62, s * hw - 0.25, s * hw);
    box(root, dark, 1.6, 2.6, 0.92, 0.99, s * hw - 0.2, s * hw);
  }
  // mirrors on arms
  for (const s of [-1, 1]) {
    box(root, dark, 2.9, 2.95, 2.95, 3.0, s * hw, s * (hw + 0.28), false);
    box(root, dark, 2.85, 2.95, 2.35, 3.05, s * (hw + 0.26), s * (hw + 0.34));
  }

  // fuel tank (left side), battery box (right), exhaust stack behind the cab (right)
  cyl(root, chrome, 0.32, 1.2, 'x', 0.3, 0.78, -0.92);
  box(root, dark, -0.1, 0.8, 0.55, 1.05, 0.62, 1.05);
  cyl(root, chrome, 0.08, 2.4, 'y', 0.82, 2.45, 0.95, 12);

  // rear mudguards and the fifth wheel
  for (const s of [-1, 1]) box(root, dark, spec.rearAxle - 0.65, spec.rearAxle + 0.65, 1.12, 1.17, s * 0.6, s * 1.25);
  const plate = cyl(root, std(0x2b2d31, 0.4, 0.6), 0.55, 0.12, 'y', -1.55, 1.27, 0, 24);
  plate.receiveShadow = true;
  box(root, dark, -1.9, -1.2, 1.1, 1.21, -0.6, 0.6);
  // "HORN OK PLEASE" plate across the back, under the fifth wheel
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.36), new THREE.MeshStandardMaterial({ map: signTexture(), roughness: 0.6 }));
  sign.position.set(-2.98, g + 0.95, 0);
  sign.rotation.y = -Math.PI / 2;
  root.add(sign);
  // tail lights (brake red, reverse white)
  const brakeMat = new THREE.MeshStandardMaterial({ color: 0x6a0d0d, emissive: 0xff1010, emissiveIntensity: 0.05 });
  const revMat = new THREE.MeshStandardMaterial({ color: 0xcfcfcf, emissive: 0xffffff, emissiveIntensity: 0 });
  for (const s of [-1, 1]) {
    box(root, brakeMat, -2.99, -2.93, 0.82, 1.0, s * 1.0 - 0.15, s * 1.0 + 0.05 * s, false);
    box(root, revMat, -2.99, -2.93, 0.82, 1.0, s * 0.8 - 0.07, s * 0.8 + 0.07, false);
  }

  // ---- wheels: front singles, rear duals; each is steer group → spin group
  const tyreMat = std(0x161616, 0.92);
  const rimMat = std(0xbfc4c9, 0.35, 0.8);
  const wheelGroups: { steer: THREE.Group; spin: THREE.Group }[] = [];
  for (let i = 0; i < 4; i++) {
    const steer = new THREE.Group();
    const spin = new THREE.Group();
    steer.add(spin);
    const rear = i >= 2;
    const side = i % 2 === 0 ? -1 : 1;
    const offsets = rear ? [-0.17, 0.17] : [0];
    for (const o of offsets) {
      const tyre = new THREE.Mesh(new THREE.CylinderGeometry(spec.wheelRadius, spec.wheelRadius, 0.3, 28).rotateX(Math.PI / 2), tyreMat);
      tyre.position.z = o * side;
      tyre.castShadow = true;
      spin.add(tyre);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.31, 10).rotateX(Math.PI / 2), rimMat);
      rim.position.z = o * side;
      spin.add(rim);
    }
    // a hub nut pattern so the spin can be seen
    for (let k = 0; k < 6; k++) {
      const nut = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.04), dark);
      const a = (k / 6) * Math.PI * 2;
      nut.position.set(Math.cos(a) * 0.15, Math.sin(a) * 0.15, side * (rear ? 0.33 : 0.17));
      spin.add(nut);
    }
    root.add(steer);
    wheelGroups.push({ steer, spin });
  }

  // ---- interior (right-hand drive: the driver sits on the right, +z)
  const interior = new THREE.Group();
  interior.visible = false;
  root.add(interior);
  const trim = std(0x6a6d72, 0.85);
  const fabric = std(0x8a6a4c, 0.95);
  box(interior, std(0x3a3c40, 0.8), 2.72, 3.02, 1.95, 2.36, -hw + 0.06, hw - 0.06, false); // dashboard
  box(interior, std(0x15161a, 0.5), 2.7, 2.74, 2.12, 2.34, 0.3, 0.85, false); // instrument binnacle face
  box(interior, trim, 1.0, 3.0, 1.25, 2.4, -hw + 0.02, -hw + 0.08, false); // door panel left
  box(interior, trim, 1.0, 3.0, 1.25, 2.4, hw - 0.08, hw - 0.02, false); // door panel right
  box(interior, trim, 1.0, 3.0, 3.4, 3.46, -hw, hw, false); // headliner
  box(interior, trim, 1.0, 1.06, 1.25, 3.46, -hw, hw, false); // back wall
  box(interior, std(0x1e1f22, 0.95), 1.0, 3.0, 1.22, 1.3, -hw, hw, false); // floor
  box(interior, trim, 1.4, 2.6, 1.3, 1.6, -0.25, 0.0, false); // engine tunnel
  box(interior, trim, 1.0, 2.05, 2.3, 3.4, -hw, -hw + 0.06, false); // side walls behind the door windows
  box(interior, trim, 1.0, 2.05, 2.3, 3.4, hw - 0.06, hw, false);
  box(interior, trim, 2.05, 3.0, 3.1, 3.4, -hw + 0.02, -hw + 0.08, false); // above the door windows
  box(interior, trim, 2.05, 3.0, 3.1, 3.4, hw - 0.08, hw - 0.02, false);
  box(interior, trim, 2.95, 3.03, 3.13, 3.4, -hw, hw, false); // above the windscreen
  box(interior, trim, 2.92, 3.02, 2.3, 3.15, -hw + 0.02, -hw + 0.14, false); // A-pillar trim left
  box(interior, trim, 2.92, 3.02, 2.3, 3.15, hw - 0.14, hw - 0.02, false); // A-pillar trim right
  box(interior, fabric, 1.65, 2.15, 1.6, 1.85, 0.3, 0.85, false); // driver seat base
  box(interior, fabric, 1.55, 1.7, 1.85, 2.75, 0.3, 0.85, false); // seat back
  box(interior, fabric, 1.65, 2.15, 1.6, 1.85, -0.85, -0.3, false); // passenger seat
  box(interior, trim, 1.95, 2.05, 1.3, 1.95, 0.05, 0.15, false); // gear lever housing
  cyl(interior, std(0x101010, 0.5), 0.025, 0.4, 'y', 2.0, 2.1, 0.1, 8); // gear lever
  const steeringWheel = new THREE.Group();
  const rimRing = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.022, 10, 36), std(0x151515, 0.6));
  steeringWheel.add(rimRing);
  for (let k = 0; k < 3; k++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.02), std(0x222222, 0.6));
    spoke.position.x = 0.11;
    const holder = new THREE.Group();
    holder.rotation.z = (k / 3) * Math.PI * 2 - Math.PI / 2;
    holder.add(spoke);
    steeringWheel.add(holder);
  }
  const column = new THREE.Group();
  column.position.set(2.45, g + 2.32, 0.575);
  // wheel faces the driver (towards -x), tilted back about 35°
  column.rotation.set(0, Math.PI / 2, 0);
  column.rotateX(-0.6);
  column.add(steeringWheel);
  interior.add(column);

  const cabLight = new THREE.PointLight(0xfff2e0, 1.2, 3.5, 1.5);
  cabLight.position.set(2.2, g + 3.1, 0);
  interior.add(cabLight);

  const eye = new THREE.Vector3(1.85, g + 2.64, 0.575);

  return {
    root,
    interior,
    steeringWheel,
    eye,
    setLights(brake, reverse) {
      brakeMat.emissiveIntensity = brake ? 1.6 : 0.05;
      revMat.emissiveIntensity = reverse ? 1.4 : 0;
    },
    update(wheels, steer) {
      for (let i = 0; i < 4; i++) {
        const w = wheels[i], wg = wheelGroups[i];
        wg.steer.position.set(w.x, w.y, w.z);
        wg.steer.rotation.y = w.steer;
        wg.spin.rotation.z = -w.spin;
      }
      // the steering wheel turns about 6× the road wheels
      steeringWheel.rotation.z = steer * spec.maxSteer * 6;
    },
  };
}

function signTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 116;
  const x = c.getContext('2d')!;
  x.fillStyle = '#f4d03f'; x.fillRect(0, 0, 512, 116);
  x.fillStyle = '#c0392b'; x.fillRect(0, 0, 512, 10); x.fillRect(0, 106, 512, 10);
  x.fillStyle = '#1a237e';
  x.font = 'bold 54px system-ui, sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('HORN OK PLEASE', 256, 60);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
