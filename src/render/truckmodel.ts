// Every truck in the garage, built from simple shapes in the physics body frame (origin =
// centre of mass, +x forward, +y up, +z right). One cab-over, right-hand-drive cab design is
// moved, narrowed, painted and (for the small pickups) shrunk per truck (TruckSpec.look). A tractor unit gets the fifth wheel;
// a rigid truck gets its cargo body (painted wooden planks with a crown over the cab, or plain
// steel), a tandem rear bogie on the 10-wheeler, and a load that shows once it is loaded.
// Indian styling throughout: chrome bumper, HORN OK PLEASE. Real models replace this later.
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
  /** rigid trucks: show a load on the bed (filling `fill` 0..1 of the body height), or none */
  setLoad(look: 'sacks' | 'crates' | 'bales' | null, fill?: number): void;
  update(wheels: WheelView[], steer: number): void;
}

/** Render layer of the cab's outer shell: hidden from the camera in the cab view, but still casting shadows. */
export const SHELL_LAYER = 1;

const std = (color: number, rough = 0.55, metal = 0.1) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });

export function buildTruck(spec: TruckSpec): TruckModel {
  const root = new THREE.Group();
  const g = -spec.comHeight; // ground level in body coordinates
  const look = spec.look, bed = spec.bed;
  const rigid = spec.kind === 'rigid' && !!bed;
  const paint = std(look.paint, 0.38, 0.15);
  const accent = std(look.accent, 0.45, 0.15);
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

  const back = Math.min(...spec.colliders.map((c) => c.x0));
  const front = look.cabFront;
  const cs = look.cabScale ?? 1;
  const r = spec.wheelRadius;
  // running gear sized to the wheels (1 on the big trucks, about 0.6 on a mini truck)
  const kw = Math.min(1, Math.max(0.5, r / 0.45));
  // chassis rails and cross members (on a rigid truck, just under the load floor)
  const railTop = rigid ? bed.floor - 0.06 : 1.08, railBot = railTop - 0.26 * kw;
  // (a small cab sits lower than the rails: stop them under its back wall, out of the footwell)
  const railEnd = cs < 1 ? front - 2.15 * cs + 0.1 : front - 0.15;
  box(root, dark, back, railEnd, railBot, railTop, -0.5, -0.38);
  box(root, dark, back, railEnd, railBot, railTop, 0.38, 0.5);
  for (let x = back + 0.35; x < railEnd - 0.45; x += 1.6) box(root, dark, x - 0.06, x + 0.06, railBot + 0.03, railTop - 0.06, -0.45, 0.45);

  // ---- cab: the reference design (front face at x = 3.15, floor at 1.2 m), moved into place
  // and scaled about its front face at ground level: (3.15, ground) lands on (cabFront, ground + cabLift)
  const cab = new THREE.Group();
  cab.scale.setScalar(cs);
  cab.position.set(front - 3.15 * cs, g * (1 - cs) + look.cabLift, 0);
  root.add(cab);
  const cx0 = 1.0, cx1 = 3.15, ch0 = 1.2, ch1 = 3.55, hw = look.cabHalf / cs;
  const shell = [
    box(cab, paint, cx0, cx1, ch0, 2.3, -hw, hw), // lower cab and doors
    box(cab, paint, cx0, cx1 - 0.12, 2.3, ch1, -hw, hw), // upper cab
    box(cab, paint, cx0, cx1, 3.15, ch1, -hw, hw), // roof band over the windscreen
    box(cab, paint, cx1 - 0.2, cx1 - 0.02, 2.3, 3.15, -hw, -hw + 0.12), // A-pillar left
    box(cab, paint, cx1 - 0.2, cx1 - 0.02, 2.3, 3.15, hw - 0.12, hw), // A-pillar right
  ];
  for (const m of shell) m.layers.set(SHELL_LAYER);
  for (const z of [-1, 1]) box(cab, accent, cx0 + 0.05, cx1 + 0.005, 1.86, 1.98, z * hw - 0.006, z * hw + 0.006, false); // stripe along each door
  box(cab, accent, cx1, cx1 + 0.01, 1.86, 1.98, -hw, -0.78); // …and across the front
  box(cab, accent, cx1, cx1 + 0.01, 1.86, 1.98, 0.78, hw);
  const ws = box(cab, glass, cx1 - 0.14, cx1 - 0.1, 2.32, 3.13, -hw + 0.12, hw - 0.12, false); // windscreen
  ws.renderOrder = 2;
  for (const z of [-1, 1]) box(cab, glass, 2.05, cx1 - 0.22, 2.38, 3.1, z * hw - 0.02, z * hw + 0.02, false); // door windows
  if (!look.crown) box(cab, paint, cx0 + 0.1, cx1 - 0.25, ch1, ch1 + (rigid ? 0.12 : 0.45), -hw + 0.15, hw - 0.15); // roof deflector (a low cap on a rigid)
  box(cab, dark, cx1 - 0.05, cx1 + 0.12, 3.15, 3.25, -hw, hw); // sun visor
  box(cab, dark, cx1, cx1 + 0.04, 1.45, 2.2, -0.75, 0.75); // grille
  for (let i = 0; i < 5; i++) box(cab, chrome, cx1 + 0.03, cx1 + 0.06, 1.55 + i * 0.13, 1.6 + i * 0.13, -0.72, 0.72, false); // grille bars
  box(cab, chrome, cx1 - 0.05, cx1 + 0.22, 0.95, 1.32, -hw - 0.02, hw + 0.02); // bumper
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xfff1c0, emissiveIntensity: 0.6, roughness: 0.2 });
  for (const z of [-1, 1]) box(cab, lamp, cx1 + 0.2, cx1 + 0.24, 1.05, 1.25, z * (hw - 0.27) - 0.18, z * (hw - 0.27) + 0.18, false); // headlights
  const indicator = new THREE.MeshStandardMaterial({ color: 0xffa020, emissive: 0xff8000, emissiveIntensity: 0.3 });
  for (const z of [-1, 1]) box(cab, indicator, cx1 + 0.2, cx1 + 0.24, 1.05, 1.25, z * (hw - 0.045) - 0.05, z * (hw - 0.045) + 0.05, false);
  // steps under each door
  for (const z of [-1, 1]) {
    box(cab, dark, 1.6, 2.6, 0.55, 0.62, z * hw - 0.25, z * hw);
    box(cab, dark, 1.6, 2.6, 0.92, 0.99, z * hw - 0.2, z * hw);
  }
  // mirrors on arms
  for (const z of [-1, 1]) {
    box(cab, dark, 2.9, 2.95, 2.95, 3.0, z * hw, z * (hw + 0.28), false);
    box(cab, dark, 2.85, 2.95, 2.35, 3.05, z * (hw + 0.26), z * (hw + 0.34));
  }

  // fuel tank (left) and battery box (right), between the front wheels and the rear axle
  const t0 = Math.max(...spec.rearAxles) + r + 0.2, t1 = Math.min(spec.frontAxle - r - 0.15, front - 1.55 * cs);
  const tl = Math.min(1.3 * kw, t1 - t0 - 0.1), tx = (t0 + t1) / 2;
  if (tl > 0.4 * kw) {
    const th = rigid ? railBot - 0.04 : 0.78;
    cyl(root, chrome, 0.3 * kw, tl, 'x', tx, th, -0.9 * kw);
    box(root, dark, tx - Math.min(0.45 * kw, tl / 2), tx + Math.min(0.45 * kw, tl / 2), th - 0.24 * kw, th + 0.24 * kw, 0.62 * kw, 1.02 * kw);
  }

  // tyre width: 0.3 m truck tyres, narrow 12–13 inch tyres on the pickups
  const tyreW = r >= 0.44 ? 0.3 : Math.max(0.15, r * 0.62);

  const brakeMat = new THREE.MeshStandardMaterial({ color: 0x6a0d0d, emissive: 0xff1010, emissiveIntensity: 0.05 });
  const revMat = new THREE.MeshStandardMaterial({ color: 0xcfcfcf, emissive: 0xffffff, emissiveIntensity: 0 });
  const tailLights = (x: number, h: number, half: number) => {
    for (const z of [-1, 1]) {
      box(root, brakeMat, x - 0.06, x, h, h + 0.18, z * half - 0.15, z * half + 0.05 * z, false);
      box(root, revMat, x - 0.06, x, h, h + 0.18, z * (half - 0.2) - 0.07, z * (half - 0.2) + 0.07, false);
    }
  };

  const load = new THREE.Group();
  root.add(load);
  let loadKey = '';
  if (!rigid) {
    // tractor unit: exhaust stack behind the cab, rear mudguards, the fifth wheel
    cyl(root, chrome, 0.08, 2.4, 'y', front - 2.33, 2.45, 0.95, 12);
    for (const z of [-1, 1]) box(root, dark, spec.rearAxle - 0.65, spec.rearAxle + 0.65, 1.12, 1.17, z * 0.6, z * 1.25);
    const fw = spec.fifthWheel!;
    const plate = cyl(root, std(0x2b2d31, 0.4, 0.6), 0.55, 0.12, 'y', fw.x, fw.height - 0.06, 0, 24);
    plate.receiveShadow = true;
    box(root, dark, fw.x - 0.35, fw.x + 0.35, 1.1, 1.21, -0.6, 0.6);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.36), new THREE.MeshStandardMaterial({ map: signTexture(), roughness: 0.6 }));
    sign.position.set(back - 0.03, g + 0.95, 0);
    sign.rotation.y = -Math.PI / 2;
    root.add(sign);
    tailLights(back + 0.02, 0.82, 1.0);
  } else {
    // ---- cargo body
    const L = bed.x1 - bed.x0, W = bed.width, hb = W / 2, top = bed.floor + bed.sides;
    box(root, std(0x5a4632, 0.9), bed.x0, bed.x1, bed.floor - 0.1, bed.floor, -hb, hb); // load floor
    const wood = bed.style === 'wood';
    const sideMat = new THREE.MeshStandardMaterial({ map: bodyTexture(wood, look.paint, look.accent, L / bed.sides), roughness: wood ? 0.75 : 0.55, metalness: wood ? 0 : 0.1 });
    const plainMat = wood ? std(0xb8873e, 0.8) : std(0xa3a9af, 0.55, 0.1);
    const sideT = 0.06;
    for (const z of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(L, bed.sides, sideT), [plainMat, plainMat, plainMat, plainMat, sideMat, sideMat]);
      side.position.set((bed.x0 + bed.x1) / 2, g + bed.floor + bed.sides / 2, z * (hb - sideT / 2));
      side.castShadow = true; side.receiveShadow = true;
      root.add(side);
    }
    // headboard (taller on a wooden body, and on with the crown), tailboard with the painted sign
    const head = look.crown ? Math.max(top, 3.55 * cs + look.cabLift + 0.05) : top + 0.15;
    box(root, plainMat, bed.x1 - 0.08, bed.x1, bed.floor, head, -hb, hb);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.07, bed.sides, W), [new THREE.MeshStandardMaterial({ map: tailTexture(wood, look.accent), roughness: 0.7 }), plainMat, plainMat, plainMat, plainMat, plainMat]);
    tail.geometry.rotateY(Math.PI); // the textured +x face to the back
    tail.position.set(bed.x0 + 0.035, g + bed.floor + bed.sides / 2, 0);
    tail.castShadow = true;
    root.add(tail);
    // top rails and corner posts
    const rail = wood ? std(0x7a4f22, 0.8) : std(0x5d6268, 0.45, 0.5);
    for (const z of [-1, 1]) box(root, rail, bed.x0, bed.x1, top - 0.06, top + 0.02, z * hb - 0.05, z * hb + 0.03);
    for (const x of [bed.x0 + 0.04, bed.x1 - 0.04]) for (const z of [-1, 1]) box(root, rail, x - 0.05, x + 0.05, bed.floor - 0.1, top + 0.02, z * hb - 0.05, z * hb + 0.05);
    if (look.crown) {
      // the crown: the body's front lifted out over the cab roof, painted
      const c1 = front - 0.45 * cs, ch = 3.55 * cs + look.cabLift;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(W, 0.5), new THREE.MeshStandardMaterial({ map: crownTexture(look.accent), roughness: 0.6 }));
      box(root, accent, bed.x1 - 0.08, c1, ch + 0.02, ch + 0.52, -hb, hb);
      face.position.set(c1 + 0.005, g + ch + 0.27, 0);
      face.rotation.y = Math.PI / 2;
      root.add(face);
    }
    // mud flaps behind the last axle, rear under-run bar
    const last = Math.min(...spec.rearAxles), flap = look.singleRear ? tyreW / 2 + 0.05 : 0.3;
    for (const z of [-1, 1]) box(root, std(0x111111, 0.9), last - r - 0.25 * kw, last - r - 0.22 * kw, 0.25 * kw, bed.floor - 0.1, z * (spec.track / 2) - flap, z * (spec.track / 2) + flap);
    box(root, std(0xc8a000, 0.6), bed.x0 + 0.05, bed.x0 + 0.15, 0.45, 0.6, -hb + 0.1, hb - 0.1);
    tailLights(bed.x0 - 0.01, bed.floor - 0.32, hb - 0.15);
    // the load (built when loaded): sacks, crates or bales packed inside the body
    load.position.set(0, g + bed.floor, 0);
  }
  const loadInstanced = (geo: THREE.BufferGeometry, mats: THREE.Material[], sx: number, sy: number, sz: number, fill: number, jitter: number) => {
    const b = bed!, L = b.x1 - b.x0 - 0.2, W = b.width - 0.16;
    const nx = Math.max(1, Math.floor(L / sx)), nz = Math.max(1, Math.floor(W / sz));
    const ny = Math.max(1, Math.round((b.sides * fill) / sy));
    const dummy = new THREE.Object3D();
    const per = mats.map((m) => new THREE.InstancedMesh(geo, m, Math.ceil((nx * ny * nz) / mats.length) + 1));
    const counts = per.map(() => 0);
    let k = 0, seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) for (let iz = 0; iz < nz; iz++) {
      dummy.position.set(b.x0 + 0.1 + (ix + 0.5) * (L / nx), (iy + 0.5) * sy, -W / 2 + (iz + 0.5) * (W / nz));
      dummy.rotation.set(rnd() * jitter, rnd() * jitter * 2, rnd() * jitter);
      dummy.updateMatrix();
      const m = k++ % mats.length;
      per[m].setMatrixAt(counts[m]++, dummy.matrix);
    }
    per.forEach((p, i) => { p.count = counts[i]; p.castShadow = true; p.receiveShadow = true; load.add(p); });
  };

  // ---- wheels: front singles, rear duals (singles on a pickup); each is steer group → spin group
  const tyreMat = std(0x161616, 0.92);
  const rimMat = std(0xbfc4c9, 0.35, 0.8);
  const wheelGroups: { steer: THREE.Group; spin: THREE.Group }[] = [];
  const nWheels = 2 + 2 * spec.rearAxles.length;
  for (let i = 0; i < nWheels; i++) {
    const steer = new THREE.Group();
    const spin = new THREE.Group();
    steer.add(spin);
    const rear = i >= 2;
    const side = i % 2 === 0 ? -1 : 1;
    const dual = rear && !look.singleRear;
    const offsets = dual ? [-0.17, 0.17] : [0];
    for (const o of offsets) {
      const tyre = new THREE.Mesh(new THREE.CylinderGeometry(r, r, tyreW, 28).rotateX(Math.PI / 2), tyreMat);
      tyre.position.z = o * side;
      tyre.castShadow = true;
      spin.add(tyre);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.58, r * 0.58, tyreW + 0.01, 10).rotateX(Math.PI / 2), rimMat);
      rim.position.z = o * side;
      spin.add(rim);
    }
    // a hub nut pattern so the spin can be seen
    const nuts = kw < 1 ? 4 : 6, nr = Math.min(0.15, r * 0.36);
    for (let k = 0; k < nuts; k++) {
      const nut = new THREE.Mesh(new THREE.BoxGeometry(0.06 * kw, 0.06 * kw, 0.04), dark);
      const a = (k / nuts) * Math.PI * 2;
      nut.position.set(Math.cos(a) * nr, Math.sin(a) * nr, side * (dual ? 0.33 : tyreW / 2 + 0.02));
      spin.add(nut);
    }
    root.add(steer);
    wheelGroups.push({ steer, spin });
  }

  // ---- interior (right-hand drive: the driver sits on the right, +z), inside the cab
  const interior = new THREE.Group();
  interior.visible = false;
  cab.add(interior);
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

  const eye = new THREE.Vector3(cab.position.x + 1.85 * cs, g + 2.64 * cs + look.cabLift, 0.575 * cs);

  return {
    root,
    interior,
    steeringWheel,
    eye,
    setLights(brake, reverse) {
      brakeMat.emissiveIntensity = brake ? 1.6 : 0.05;
      revMat.emissiveIntensity = reverse ? 1.4 : 0;
    },
    setLoad(kind, fill = 0.8) {
      const key = kind ? `${kind}:${fill.toFixed(2)}` : '';
      if (!rigid || key === loadKey) return;
      loadKey = key;
      for (const c of [...load.children]) { load.remove(c); (c as THREE.Mesh).geometry?.dispose(); }
      if (kind === 'sacks') loadInstanced(new THREE.CapsuleGeometry(0.17, 0.5, 3, 8).rotateZ(Math.PI / 2).scale(1, 0.8, 1.15), [std(0xe8dcc0, 0.95), std(0xd9cba5, 0.95), std(0xf1ece0, 0.95)], 0.88, 0.27, 0.42, fill, 0.12);
      else if (kind === 'crates') loadInstanced(new THREE.BoxGeometry(0.58, 0.3, 0.38), [std(0x2f8f3a, 0.6), std(0xe07020, 0.6), std(0x2f6fb8, 0.6)], 0.6, 0.31, 0.4, fill, 0.02);
      else if (kind === 'bales') loadInstanced(new THREE.BoxGeometry(1.05, 0.55, 0.62), [std(0xf4f2ea, 0.95), std(0xe9e4d6, 0.95)], 1.1, 0.56, 0.64, fill, 0.05);
    },
    update(wheels, steer) {
      for (let i = 0; i < wheelGroups.length && i < wheels.length; i++) {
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

/** Side panels of the cargo body: painted planks with a flower band (wood), or ribbed steel. `aspect` = length / height. */
function bodyTexture(wood: boolean, paint: number, accent: number, aspect: number): THREE.Texture {
  const c = document.createElement('canvas');
  const h = 128, w = Math.min(1024, Math.round(h * aspect));
  c.width = w; c.height = h;
  const x = c.getContext('2d')!;
  const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
  if (wood) {
    const bands = ['#c0392b', '#f2c230', '#2e8b57', '#f2c230', '#c0392b', hex(paint)];
    const ph = h / bands.length;
    bands.forEach((b, i) => { x.fillStyle = b; x.fillRect(0, i * ph, w, ph); x.fillStyle = 'rgba(0,0,0,.25)'; x.fillRect(0, (i + 1) * ph - 2, w, 2); });
    // flowers and a scroll along the middle band
    for (let px = 14; px < w; px += 34) {
      x.fillStyle = '#ffffff'; x.beginPath(); x.arc(px, ph * 2.5, 6, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#c0392b'; x.beginPath(); x.arc(px, ph * 2.5, 2.5, 0, Math.PI * 2); x.fill();
    }
    x.strokeStyle = 'rgba(255,255,255,.7)'; x.lineWidth = 2;
    x.beginPath(); for (let px = 0; px < w; px += 4) x.lineTo(px, ph * 0.5 + Math.sin(px / 9) * 4); x.stroke();
    // vertical battens
    x.fillStyle = 'rgba(60,30,10,.55)';
    for (let px = 0; px < w; px += Math.round(w / Math.max(3, Math.round(aspect * 1.2)))) x.fillRect(px, 0, 5, h);
  } else {
    x.fillStyle = hex(accent === 0xeeeeee ? 0x9aa1a8 : 0xb7bcc2); x.fillRect(0, 0, w, h);
    for (let px = 6; px < w; px += 22) { x.fillStyle = 'rgba(255,255,255,.25)'; x.fillRect(px, 0, 3, h); x.fillStyle = 'rgba(0,0,0,.2)'; x.fillRect(px + 3, 0, 3, h); }
    x.fillStyle = hex(accent); x.fillRect(0, h - 16, w, 10);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Tailboard: HORN OK PLEASE, with USE DIPPER AT NIGHT, on painted planks or plain steel. */
function tailTexture(wood: boolean, accent: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const x = c.getContext('2d')!;
  x.fillStyle = wood ? '#f2c230' : '#c9ced3'; x.fillRect(0, 0, 512, 256);
  x.fillStyle = wood ? '#c0392b' : `#${accent.toString(16).padStart(6, '0')}`; x.fillRect(0, 0, 512, 22); x.fillRect(0, 234, 512, 22);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = '#1a237e'; x.font = 'bold 64px system-ui, sans-serif';
  x.fillText('HORN OK', 256, 92);
  x.fillText('PLEASE', 256, 158);
  x.fillStyle = '#7a1010'; x.font = 'bold 22px system-ui, sans-serif';
  x.fillText('USE DIPPER AT NIGHT', 256, 210);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Front of the crown over the cab: शुभ यात्रा ("safe journey") between painted borders. */
function crownTexture(accent: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 104;
  const x = c.getContext('2d')!;
  x.fillStyle = `#${accent.toString(16).padStart(6, '0')}`; x.fillRect(0, 0, 512, 104);
  x.fillStyle = '#c0392b'; x.fillRect(0, 0, 512, 12); x.fillRect(0, 92, 512, 12);
  for (let px = 10; px < 512; px += 24) { x.fillStyle = '#2e8b57'; x.beginPath(); x.arc(px, 6, 4, 0, Math.PI * 2); x.fill(); x.beginPath(); x.arc(px, 98, 4, 0, Math.PI * 2); x.fill(); }
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = '#7a1010'; x.font = "bold 52px 'RTE Sign', system-ui, sans-serif";
  x.fillText('शुभ यात्रा', 256, 54);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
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
