// The depot in the infield: concrete pad and apron, painted bays with numbers, the bay wall
// (concrete with red and white hazard bands), yellow-and-black bollards, the pick-up spot and
// a shed for scale. Plus the job markers: a floating arrow over the target and a glowing
// outline on the target bay.
import * as THREE from 'three/webgpu';
import { YARD, type Bay } from '../data/yard';
import { GROUND_Y } from '../sim/physics';
import { bollards, wallBox } from '../sim/yard';

const flat = (w: number, d: number, mat: THREE.Material, x: number, z: number, y: number) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat);
  m.position.set(x, y, z);
  m.receiveShadow = true;
  return m;
};

export function buildYard(scene: THREE.Scene): void {
  const concrete = new THREE.MeshStandardMaterial({ map: concreteTexture(), roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const p = YARD.pad, a = YARD.apron;
  scene.add(flat(p.x1 - p.x0, p.z1 - p.z0, concrete, (p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2, GROUND_Y + 0.005));
  scene.add(flat(a.x1 - a.x0, a.z1 - a.z0, concrete, (a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2, GROUND_Y + 0.004));

  // bay lines (yellow) and numbers
  const paint = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.7 });
  const lineY = GROUND_Y + 0.02;
  const xs = new Set<number>();
  for (const b of YARD.bays) { xs.add(b.x - YARD.bayWidth / 2); xs.add(b.x + YARD.bayWidth / 2); }
  const len = YARD.bays[0].z1 - YARD.bays[0].z0;
  for (const x of xs) scene.add(flat(0.15, len, paint, x, (YARD.bays[0].z0 + YARD.bays[0].z1) / 2, lineY));
  for (const b of YARD.bays) {
    const n = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: textTexture(b.id, '#f2c230'), transparent: true, roughness: 0.7 }));
    n.position.set(b.x, lineY, b.z1 - 2);
    scene.add(n);
  }
  // pick-up spot: a white box outline where the trailer waits
  const white = new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.7 });
  const pk = YARD.pickup;
  scene.add(flat(14, 0.15, white, pk.x - 5.05, pk.z - 1.6, lineY));
  scene.add(flat(14, 0.15, white, pk.x - 5.05, pk.z + 1.6, lineY));
  const pl = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.6).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: textTexture('PICK-UP', '#eeeeee', 4), transparent: true }));
  pl.position.set(pk.x - 5, lineY, pk.z + 3);
  scene.add(pl);

  // bay wall with hazard bands
  const w = wallBox();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(w.x1 - w.x0, w.height, w.thickness), new THREE.MeshStandardMaterial({ map: hazardTexture(w.x1 - w.x0), roughness: 0.85 }));
  wall.position.set((w.x0 + w.x1) / 2, GROUND_Y + w.height / 2, w.z);
  wall.castShadow = wall.receiveShadow = true;
  scene.add(wall);

  // bollards
  const bGeo = new THREE.CylinderGeometry(YARD.bollard.radius, YARD.bollard.radius, YARD.bollard.height, 14);
  const bMat = new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.6 });
  const list = bollards();
  const inst = new THREE.InstancedMesh(bGeo, bMat, list.length);
  const m = new THREE.Matrix4();
  list.forEach((b, i) => { m.makeTranslation(b.x, GROUND_Y + YARD.bollard.height / 2, b.z); inst.setMatrixAt(i, m); });
  inst.castShadow = true;
  scene.add(inst);

  // a depot shed on the west side, for scale
  const shed = new THREE.Group();
  const walls = new THREE.Mesh(new THREE.BoxGeometry(30, 8, 18), new THREE.MeshStandardMaterial({ color: 0xc9c2b4, roughness: 0.9 }));
  walls.position.y = 4;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(31, 0.5, 19), new THREE.MeshStandardMaterial({ color: 0x3c6e8f, roughness: 0.6, metalness: 0.3 }));
  roof.position.y = 8.25;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(14, 2.2), new THREE.MeshStandardMaterial({ map: textTexture('RTE LOGISTICS · NAVSARI', '#ffffff', 10, '#e8742a'), roughness: 0.6 }));
  sign.position.set(0, 6.4, 9.01);
  shed.add(walls, roof, sign);
  for (const o of shed.children) { o.castShadow = true; o.receiveShadow = true; }
  shed.position.set(-70, GROUND_Y, -38);
  scene.add(shed);
}

export interface Markers {
  /** point the arrow at a world position (null hides it) and outline a bay (null hides it) */
  set(target: { x: number; y: number; z: number } | null, bay: Bay | null, ready: boolean): void;
  update(dt: number): void;
}

export function buildMarkers(scene: THREE.Scene): Markers {
  const arrowMat = new THREE.MeshStandardMaterial({ color: 0xff8a1e, emissive: 0xff6a00, emissiveIntensity: 0.8, roughness: 0.4 });
  const arrow = new THREE.Group();
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.9, 1.6, 4).rotateX(Math.PI), arrowMat);
  const stem = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.4, 0.5), arrowMat);
  stem.position.y = 1.4;
  arrow.add(cone, stem);
  scene.add(arrow);

  const outlineMat = new THREE.MeshBasicMaterial({ color: 0xff8a1e, transparent: true, opacity: 0.85, depthWrite: false });
  const outline = new THREE.Group();
  const bw = YARD.bayWidth, bl = YARD.bays[0].z1 - YARD.bays[0].z0;
  for (const [w, d, x, z] of [[bw, 0.3, 0, -bl / 2], [bw, 0.3, 0, bl / 2], [0.3, bl, -bw / 2, 0], [0.3, bl, bw / 2, 0]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), outlineMat);
    m.position.set(x, GROUND_Y + 0.03, z);
    outline.add(m);
  }
  scene.add(outline);
  let t = 0;
  let base = new THREE.Vector3();
  return {
    set(target, bay, ready) {
      arrow.visible = !!target;
      if (target) base.set(target.x, target.y, target.z);
      outline.visible = !!bay;
      if (bay) outline.position.set(bay.x, 0, (bay.z0 + bay.z1) / 2);
      outlineMat.color.set(ready ? 0x3ddc84 : 0xff8a1e);
      arrowMat.color.set(ready ? 0x3ddc84 : 0xff8a1e);
      arrowMat.emissive.set(ready ? 0x20a060 : 0xff6a00);
    },
    update(dt) {
      t += dt;
      arrow.position.set(base.x, base.y + 1.2 + Math.sin(t * 3) * 0.35, base.z);
      arrow.rotation.y = t * 1.5;
      outlineMat.opacity = 0.6 + 0.3 * Math.sin(t * 4);
    },
  };
}

function canvasTexture(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void, repeat?: [number, number]): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.anisotropy = 4;
  return t;
}

function concreteTexture(): THREE.Texture {
  return canvasTexture(256, 256, (x) => {
    x.fillStyle = '#9a9790'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2500; i++) {
      const v = 120 + Math.floor(Math.random() * 60);
      x.fillStyle = `rgba(${v},${v},${v - 6},0.25)`;
      x.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
    }
    x.strokeStyle = 'rgba(60,60,60,0.5)'; x.lineWidth = 2; x.strokeRect(0, 0, 256, 256); // slab joints
  }, [30, 18]);
}

function textTexture(text: string, color: string, aspect = 1, bg = ''): THREE.Texture {
  const h = 256, w = Math.round(h * aspect);
  return canvasTexture(w, h, (x) => {
    if (bg) { x.fillStyle = bg; x.fillRect(0, 0, w, h); }
    x.fillStyle = color;
    x.font = `bold ${Math.round(h * (aspect > 2 ? 0.55 : 0.6))}px system-ui, sans-serif`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(text, w / 2, h / 2 + 6, w * 0.94);
  });
}

function hazardTexture(length: number): THREE.Texture {
  return canvasTexture(512, 64, (x) => {
    x.fillStyle = '#b9b4aa'; x.fillRect(0, 0, 512, 64);
    for (let i = -64; i < 512; i += 64) {
      x.fillStyle = '#c62828';
      x.beginPath(); x.moveTo(i, 64); x.lineTo(i + 32, 64); x.lineTo(i + 64, 32); x.lineTo(i + 32, 32); x.fill();
      x.fillStyle = '#f5f5f5';
      x.beginPath(); x.moveTo(i + 32, 64); x.lineTo(i + 64, 64); x.lineTo(i + 96, 32); x.lineTo(i + 64, 32); x.fill();
    }
  }, [Math.max(1, Math.round(length / 4)), 1]);
}

function stripeTexture(): THREE.Texture {
  return canvasTexture(64, 128, (x) => {
    for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#111' : '#f2c230'; x.fillRect(0, i * 16, 64, 16); }
  });
}
