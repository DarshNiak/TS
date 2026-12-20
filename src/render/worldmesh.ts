// Draws the streamed map tiles: terrain coloured by ground type, roads with paint, bridges,
// buildings with window facades and rooftop water tanks, trees (neem-like broadleaf, coconut
// palms, chikoo/mango orchards), signs, the toll plaza, Hazira's containers and cranes, the
// Dandi memorial, and one sea that fills the coast and the river channels.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD } from '../data/navsari';
import { hash1, noise2 } from '../world/geo';
import { roadVisual, type Mesh } from '../world/roadmesh';
import type { TileView } from '../world/stream';
import { tileHeights, unb64 } from '../world/codec';
import type { Box, Sign, TileData } from '../world/tiles';
import { noiseTexture } from './scene';
import { signArt } from './signs';

const GROUND_COLOURS: [number, number, number][] = [
  [0.4, 0.52, 0.26], // grass
  [0.33, 0.5, 0.2], // green crop
  [0.62, 0.55, 0.34], // dry crop / stubble
  [0.84, 0.78, 0.6], // sand
  [0.52, 0.43, 0.31], // dirt verge
  [0.47, 0.43, 0.37], // town ground: trodden earth and dust
  [0.6, 0.6, 0.58], // concrete
  [0.42, 0.36, 0.28], // river mud
  [0.27, 0.4, 0.19], // orchard floor
  [0.36, 0.54, 0.25], // park lawn
];

const BUILDING_COLOURS = [0xf1e9d8, 0xe8d3b0, 0xd9e3e8, 0xf2d7c4, 0xc9d8b8, 0xe9c9a0, 0xf4f1ea, 0xd8c0d8, 0xb8d0e0, 0xe0b8a0].map((c) => new THREE.Color(c));
const WHITE = new THREE.Color(1, 1, 1);

/** Which of the 16 shopfronts a bay shows: an integer hash, so neighbours rarely repeat. */
function shopCell(b: number, side: number, bay: number): number {
  let h = Math.imul(b + 1, 0x9e3779b1) ^ Math.imul(side * 31 + bay + 7, 0x85ebca6b);
  h ^= h >>> 15; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 13;
  return (h >>> 0) % 16;
}

const GRASS_PATCH: [number, number, number] = [0.42, 0.47, 0.29];
const PACKED_EARTH: [number, number, number] = [0.38, 0.33, 0.27];
const SHED_COLOURS = [0xb8bcc0, 0x8fa3b8, 0xc9c2b0, 0x9aa89a].map((c) => new THREE.Color(c));
const TOWER_COLOURS = [0xdfe6ea, 0xc8d6e0, 0xeae2d4, 0xd4dcd8].map((c) => new THREE.Color(c));
const CONTAINER_COLOURS = [0x8a2b2b, 0x1f4e8c, 0x1f7a73, 0xd8742a, 0x7d7d7d, 0x2f6b34, 0xe8e4da, 0xd8b028].map((c) => new THREE.Color(c));

function geometry(m: Mesh, normals = true): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(m.uvs, 2));
  g.setIndex(m.indices);
  if (normals) g.computeVertexNormals();
  return g;
}

/** A canvas facade: one storey (3.1 m) by one bay (4 m), with a window. */
function facadeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#d8d4cc'; g.fillRect(0, 56, 64, 8); // floor band
  g.fillStyle = '#3a4048'; g.fillRect(14, 14, 36, 30); // window
  g.fillStyle = '#6d7a86'; g.fillRect(16, 16, 15, 26); g.fillRect(33, 16, 15, 26);
  g.fillStyle = '#c7c2b8'; g.fillRect(10, 44, 44, 4); // sill / chajja
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Median: yellow-painted kerbs either side of a planted strip. */
function medianTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 8;
  const g = c.getContext('2d')!;
  g.fillStyle = '#56693a'; g.fillRect(0, 0, 64, 8);
  g.fillStyle = '#e8c23a'; g.fillRect(0, 0, 5, 8); g.fillRect(59, 0, 5, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const lin = (c: number) => Math.pow(Math.max(0, c), 2.2);
const smooth01 = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix3 = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Shopfronts, a 4×4 atlas: a painted signboard over a shop that is open (goods inside) or shuttered. */
const SHOP_WORDS: [string, string][] = [
  ['KIRANA STORE', 'किराना स्टोर'], ['MEDICAL', 'મેડિકલ સ્ટોર'], ['HARDWARE', 'हार्डवेयर'], ['SWEETS', 'મીઠાઈ ઘર'],
  ['TEA STALL', 'चाय'], ['MOBILE', 'મોબાઈલ રિપેર'], ['TAILOR', 'दर्ज़ी'], ['AUTO PARTS', 'ઓટો પાર્ટ્સ'],
  ['CLOTH', 'कपड़ा भंडार'], ['BHOJANALAY', 'ભોજનાલય'], ['FRESH JUICE', 'जूस सेंटर'], ['TYRE WORKS', 'ટાયર વર્ક્સ'],
  ['ELECTRICALS', 'इलेक्ट्रिकल्स'], ['BAKERY', 'બેકરી'], ['JEWELLERS', 'ज्वैलर्स'], ['PHOTO COPY', 'ફોટો કોપી'],
];
function shopTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 1024;
  const g = c.getContext('2d')!;
  const boards = ['#c0392b', '#1f5f99', '#f1c40f', '#27ae60', '#8e44ad', '#e67e22', '#ffffff', '#16a085'];
  for (let k = 0; k < 16; k++) {
    const x = (k % 4) * 256, y = Math.floor(k / 4) * 256;
    // cell k sits at v = floor(k/4)/4 from the bottom: canvas rows run from the top
    const top = 1024 - y - 256;
    g.fillStyle = '#d9d2c3'; g.fillRect(x, top, 256, 256);
    const board = boards[(k * 5) % boards.length];
    g.fillStyle = board; g.fillRect(x + 4, top + 6, 248, 64);
    g.fillStyle = board === '#ffffff' || board === '#f1c40f' ? '#1d1d1d' : '#ffffff';
    g.textAlign = 'center';
    g.font = '700 26px "RTE Sign", system-ui, sans-serif';
    g.fillText(SHOP_WORDS[k][0], x + 128, top + 34);
    g.font = '600 22px "RTE Sign", system-ui, sans-serif';
    g.fillText(SHOP_WORDS[k][1], x + 128, top + 62);
    if (k % 3 === 2) {
      // shutter down: grey ribs
      for (let r = 0; r < 180; r += 6) { g.fillStyle = r % 12 ? '#9aa0a4' : '#80868a'; g.fillRect(x + 10, top + 74 + r, 236, 6); }
    } else {
      // open: a dark interior, shelves of goods, a counter
      g.fillStyle = '#2b2620'; g.fillRect(x + 10, top + 74, 236, 182);
      for (let r = 0; r < 4; r++) for (let i = 0; i < 18; i++) {
        g.fillStyle = `hsl(${(k * 47 + i * 29 + r * 61) % 360}, 30%, ${30 + ((i + r) % 3) * 8}%)`;
        g.fillRect(x + 16 + i * 13, top + 84 + r * 30, 10, 20);
      }
      g.fillStyle = '#6b4a2b'; g.fillRect(x + 10, top + 210, 236, 46);
    }
    g.fillStyle = '#5a5650'; g.fillRect(x, top + 70, 256, 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Corrugated metal sheeting (u, v in 2 m units). */
function sheetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 64; i += 4) { g.fillStyle = i % 8 ? '#e6e6e6' : '#b9b9b9'; g.fillRect(i, 0, 4, 64); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Concrete paver blocks for footpaths (u along the street in 2 m units). */
function paverTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8f8b84'; g.fillRect(0, 0, 128, 64);
  for (let r = 0; r < 4; r++) for (let i = 0; i < 9; i++) {
    const sh = 150 + ((i * 7 + r * 13) % 5) * 9;
    g.fillStyle = `rgb(${sh},${sh - 6},${sh - 14})`;
    g.fillRect(i * 16 + (r % 2) * 8 - 8 + 1, r * 16 + 1, 14, 14);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Ballast with concrete sleepers across it, every 0.6 m (u runs along the track in 2 m units). */
function sleeperTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#6f6a63'; g.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '40,38,36' : '150,145,138'},0.35)`; g.fillRect(Math.random() * 64, Math.random() * 64, 2, 2); }
  g.fillStyle = '#a7a49c';
  for (let k = 0; k < 3; k++) g.fillRect(k * 21.3 + 4, 12, 9, 40);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function stripeTexture(a: string, b: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 16;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? b : a; g.fillRect(i * 16, 0, 16, 16); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function treeGeometries() {
  const trunk = new THREE.CylinderGeometry(0.18, 0.3, 3.2, 6).translate(0, 1.6, 0);
  const crown = new THREE.IcosahedronGeometry(2.6, 1).scale(1, 0.8, 1).translate(0, 4.6, 0);
  const palmTrunk = new THREE.CylinderGeometry(0.14, 0.22, 7.5, 6).translate(0, 3.75, 0);
  const fronds: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const f = new THREE.BoxGeometry(3.2, 0.06, 0.45).translate(1.6, 0, 0).rotateZ(-0.5).rotateY((i / 7) * Math.PI * 2);
    fronds.push(f);
  }
  const palmCrown = mergeGeometries(fronds)!.translate(0, 7.5, 0);
  const orchardTrunk = new THREE.CylinderGeometry(0.12, 0.18, 1.4, 5).translate(0, 0.7, 0);
  const orchardCrown = new THREE.IcosahedronGeometry(1.9, 1).scale(1, 0.85, 1).translate(0, 2.6, 0);
  const shrub = new THREE.IcosahedronGeometry(0.75, 1).scale(1.1, 0.85, 1.1).translate(0, 0.75, 0);
  return { trunk, crown, palmTrunk, palmCrown, orchardTrunk, orchardCrown, shrub };
}

export class WorldView implements TileView {
  readonly water: THREE.Mesh;
  private mats: Record<string, THREE.Material>;
  private trees = treeGeometries();
  private unitBox = new THREE.BoxGeometry(2, 2, 2);
  private octa = new THREE.OctahedronGeometry(1, 0);
  private tank = new THREE.CylinderGeometry(0.6, 0.6, 1.2, 10).translate(0, 0.6, 0);
  private pole = new THREE.CylinderGeometry(0.06, 0.06, 1, 6).translate(0, 0.5, 0);
  private poleGeo = new THREE.CylinderGeometry(0.09, 0.14, 8.6, 6).translate(0, 4.3, 0);
  private armGeo = new THREE.BoxGeometry(0.12, 0.12, 1.9);
  /** share of trees drawn (low graphics preset draws fewer) */
  constructor(private scene: THREE.Scene, private treeShare = 1, private terrainStride = 1) {
    const asphalt = noiseTexture([66, 66, 70], 0.22, 31);
    const grain = noiseTexture([255, 255, 255], 0.16, 47);
    grain.repeat.set(1, 1);
    const flatPaint = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mats = {
      terrain: new THREE.MeshStandardMaterial({ vertexColors: true, map: grain, roughness: 1 }),
      asphalt: new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
      verge: new THREE.MeshStandardMaterial({ color: 0x8c7a5c, roughness: 1 }),
      median: new THREE.MeshStandardMaterial({ map: medianTexture(), roughness: 0.9 }),
      white: flatPaint(0xf0f0f0),
      yellow: flatPaint(0xf2c230),
      concrete: new THREE.MeshStandardMaterial({ color: 0xa9a59c, roughness: 0.9, side: THREE.DoubleSide }),
      facade: new THREE.MeshStandardMaterial({ vertexColors: true, map: facadeTexture(), roughness: 0.9 }),
      roof: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }),
      tank: new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.6 }),
      trunk: new THREE.MeshStandardMaterial({ color: 0x5a4434, roughness: 1 }),
      leaves: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }),
      palm: new THREE.MeshStandardMaterial({ color: 0x5f8a3a, roughness: 0.9, side: THREE.DoubleSide }),
      box: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75 }),
      barrier: new THREE.MeshStandardMaterial({ map: stripeTexture('#d22', '#fff'), roughness: 0.7 }),
      island: new THREE.MeshStandardMaterial({ map: stripeTexture('#f2c230', '#222'), roughness: 0.7 }),
      crystal: new THREE.MeshStandardMaterial({ color: 0xf8f8ff, roughness: 0.15, metalness: 0.2, flatShading: true }),
      signBack: new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.6 }),
      post: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.5, metalness: 0.4 }),
      ballast: new THREE.MeshStandardMaterial({ map: sleeperTexture(), roughness: 1 }),
      shops: new THREE.MeshStandardMaterial({ map: shopTexture(), roughness: 0.8 }),
      sheet: new THREE.MeshStandardMaterial({ vertexColors: true, map: sheetTexture(), roughness: 0.55, metalness: 0.35 }),
      walk: new THREE.MeshStandardMaterial({ map: paverTexture(), roughness: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
      pole: new THREE.MeshStandardMaterial({ color: 0x9c9a94, roughness: 0.9 }),
      wire: new THREE.LineBasicMaterial({ color: 0x2a2a2a }),
      rail: new THREE.MeshStandardMaterial({ color: 0x8a8580, roughness: 0.35, metalness: 0.8 }),
    };
    this.water = new THREE.Mesh(
      new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x2e6a86, roughness: 0.18, metalness: 0.1 }),
    );
    this.water.position.y = WORLD.water;
    this.water.receiveShadow = true;
    scene.add(this.water);
  }

  /** Keep the sea under the camera. */
  follow(x: number, z: number): void {
    this.water.position.x = Math.round(x / 200) * 200;
    this.water.position.z = Math.round(z / 200) * 200;
  }

  add(t: TileData): THREE.Group {
    const root = new THREE.Group();
    root.name = `tile ${t.tx},${t.tz}`;
    root.add(this.terrain(t));
    const rv = roadVisual(t.roads, t.discs);
    const add = (m: Mesh, mat: THREE.Material, shadow = false) => {
      if (!m.indices.length) return;
      const mesh = new THREE.Mesh(geometry(m), mat);
      mesh.receiveShadow = true;
      mesh.castShadow = shadow;
      root.add(mesh);
    };
    add(rv.asphalt, this.mats.asphalt);
    add(rv.verge, this.mats.verge);
    add(rv.median, this.mats.median);
    add(rv.white, this.mats.white);
    add(rv.yellow, this.mats.yellow);
    add(rv.concrete, this.mats.concrete, true);
    add(rv.walk, this.mats.walk);
    this.buildings(t, root);
    this.railway(t, root);
    this.powerLines(t, root);
    this.plantTrees(t, root);
    this.boxes(t.boxes, root);
    for (const s of t.signs) root.add(this.sign(s));
    this.scene.add(root);
    return root;
  }

  remove(handle: unknown): void {
    const root = handle as THREE.Group;
    this.scene.remove(root);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !this.shared(m.geometry)) m.geometry.dispose();
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    });
  }

  private shared(g: THREE.BufferGeometry): boolean {
    return g === this.unitBox || g === this.octa || g === this.tank || g === this.pole || g === this.poleGeo || g === this.armGeo || Object.values(this.trees).includes(g);
  }

  private terrain(t: TileData): THREE.Mesh {
    const N = t.cells + 1;
    const k0 = this.terrainStride;
    const cells = Math.floor(t.cells / k0), n = cells + 1, step = (t.size / t.cells) * k0;
    const h = tileHeights(t);
    const gr = unb64(t.g);
    const pos = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i;
      // the last row and column always land on the tile edge, so neighbours meet
      const si = i === cells ? t.cells : i * k0, sj = j === cells ? t.cells : j * k0;
      const src = sj * N + si;
      const x = t.x0 + (si * t.size) / t.cells, z = t.z0 + (sj * t.size) / t.cells, y = h[src];
      pos.set([x, y, z], k * 3);
      uv.set([x / 6, z / 6], k * 2);
      let c = GROUND_COLOURS[gr[src]] ?? GROUND_COLOURS[0];
      if (y < WORLD.water + 0.3) c = GROUND_COLOURS[7];
      else if (gr[src] === 5 || gr[src] === 4) {
        // town ground and verges: weedy grass patches and darker packed earth, not bare sand
        const g = smooth01(0.5, 0.75, noise2(x / 19, z / 19, 11)), e = smooth01(0.4, 0.7, noise2(x / 9 + 40, z / 9, 5));
        c = mix3(mix3(c, PACKED_EARTH, e * 0.7), GRASS_PATCH, g * 0.75);
      }
      const v = 0.86 + 0.22 * noise2(x / 37, z / 37, 3) + 0.06 * (hash1(Math.round(x * 7 + z * 13)) - 0.5);
      // the palette is written in sRGB; vertex colours are linear
      col.set([lin(c[0] * v), lin(c[1] * v), lin(c[2] * v)], k * 3);
    }
    void step;
    const idx = new Uint32Array(cells * cells * 6);
    let q = 0;
    for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      // faces up: a(x,z) b(x+1,z) c(x,z+1) → (a, c, b) winds anticlockwise from above
      idx.set([a, c, b, b, c, d], q);
      q += 6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, this.mats.terrain);
    m.receiveShadow = true;
    return m;
  }

  private buildings(t: TileData, root: THREE.Group): void {
    const b = t.fill?.length ? [...t.buildings, ...t.fill] : t.buildings;
    if (!b.length) return;
    const pos: number[] = [], uv: number[] = [], col: number[] = [], idxF: number[] = [], idxR: number[] = [], idxS: number[] = [], idxM: number[] = [];
    const tanks: THREE.Matrix4[] = [];
    const quad = (pts: number[][], uvs: number[][], c: THREE.Color, into: number[], shade = 1) => {
      const base = pos.length / 3;
      for (let i = 0; i < 4; i++) { pos.push(...pts[i]); uv.push(...uvs[i]); col.push(c.r * shade, c.g * shade, c.b * shade); }
      into.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    for (let k = 0; k < b.length; k += 8) {
      const [x, z, y0, w, d, hh, rot, ci] = b.slice(k, k + 8);
      const style = ci >> 4;
      const c = style === 2 ? SHED_COLOURS[(ci & 15) % SHED_COLOURS.length] : style === 3 ? TOWER_COLOURS[(ci & 15) % TOWER_COLOURS.length] : BUILDING_COLOURS[(ci & 15) % BUILDING_COLOURS.length];
      const cs = Math.cos(rot), sn = Math.sin(rot);
      // corners: local (u along +x, v along +z) → world (x + u cos + v sin, z − u sin + v cos)
      const P = (u: number, v: number, y: number) => [x + u * cs + v * sn, y, z - u * sn + v * cs];
      const hw = w / 2, hd = d / 2, y1 = y0 + hh, base = y0 - 0.5;
      const sides: [number, number, number, number, number][] = [
        [-hw, hd, hw, hd, w], [hw, hd, hw, -hd, d], [hw, -hd, -hw, -hd, w], [-hw, -hd, -hw, hd, d],
      ];
      const floors = Math.max(1, Math.round((hh - 0.7) / 3.1));
      sides.forEach(([u0, v0, u1, v1, len], si) => {
        const bays = Math.max(1, Math.round(len / 4));
        if (style === 2) {
          // sheds: corrugated sheet walls
          quad([P(u0, v0, base), P(u1, v1, base), P(u1, v1, y1), P(u0, v0, y1)], [[0, 0], [len / 2, 0], [len / 2, hh / 2], [0, hh / 2]], c, idxM);
          return;
        }
        if (style === 1 && si % 2 === 0) {
          // shops: a row of shopfronts with signboards on the ground floor, flats above
          const top = y0 + 3.4;
          for (let bi = 0; bi < bays; bi++) {
            const t0 = bi / bays, t1 = (bi + 1) / bays;
            const ua = u0 + (u1 - u0) * t0, ub = u0 + (u1 - u0) * t1, va = v0 + (v1 - v0) * t0, vb = v0 + (v1 - v0) * t1;
            const cell = shopCell(k / 8, si, bi);
            const cu = (cell % 4) / 4, cv = Math.floor(cell / 4) / 4;
            quad([P(ua, va, base), P(ub, vb, base), P(ub, vb, top), P(ua, va, top)], [[cu, cv], [cu + 0.25, cv], [cu + 0.25, cv + 0.25], [cu, cv + 0.25]], WHITE, idxS);
          }
          if (y1 > top + 0.5) quad([P(u0, v0, top), P(u1, v1, top), P(u1, v1, y1), P(u0, v0, y1)], [[0, 0], [bays, 0], [bays, Math.max(1, floors - 1)], [0, Math.max(1, floors - 1)]], c, idxF);
          return;
        }
        quad([P(u0, v0, base), P(u1, v1, base), P(u1, v1, y1), P(u0, v0, y1)], [[0, 0], [bays, 0], [bays, floors], [0, floors]], c, idxF);
      });
      quad([P(-hw, hd, y1), P(hw, hd, y1), P(hw, -hd, y1), P(-hw, -hd, y1)], [[0, 0], [1, 0], [1, 1], [0, 1]], c, idxR, 0.72);
      if (style !== 2 && hash1(k + 11) < 0.65) {
        const m = new THREE.Matrix4().makeTranslation(...(P(hw * 0.5, -hd * 0.4, y1) as [number, number, number]));
        tanks.push(m);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex([...idxF, ...idxR, ...idxS, ...idxM]);
    g.addGroup(0, idxF.length, 0);
    g.addGroup(idxF.length, idxR.length, 1);
    g.addGroup(idxF.length + idxR.length, idxS.length, 2);
    g.addGroup(idxF.length + idxR.length + idxS.length, idxM.length, 3);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, [this.mats.facade, this.mats.roof, this.mats.shops, this.mats.sheet]);
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    if (tanks.length) {
      const im = new THREE.InstancedMesh(this.tank, this.mats.tank, tanks.length);
      tanks.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = true;
      root.add(im);
    }
  }

  private plantTrees(t: TileData, root: THREE.Group): void {
    const tr = t.trees;
    const kinds: { m: THREE.Matrix4; c: THREE.Color }[][] = [[], [], [], []];
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (let k = 0; k < tr.length; k += 5) {
      if (this.treeShare < 1 && hash1(k, 3) > this.treeShare) continue;
      const [x, y, z, s, kind] = tr.slice(k, k + 5);
      q.setFromAxisAngle(up, hash1(k) * Math.PI * 2);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y - 0.1, z), q, new THREE.Vector3(s, s, s));
      const g = 0.75 + 0.4 * hash1(k, 5);
      // oleanders: dark green, every few in flower (pink, white or red)
      const bloom = [[0.85, 0.35, 0.55], [0.9, 0.85, 0.85], [0.75, 0.2, 0.25]][Math.floor(hash1(k, 9) * 3)];
      const c = kind === 3 ? (hash1(k, 8) < 0.3 ? new THREE.Color(bloom[0] * g, bloom[1] * g, bloom[2] * g) : new THREE.Color(0.14 * g, 0.3 * g, 0.12 * g))
        : kind === 2 ? new THREE.Color(0.2 * g, 0.36 * g, 0.14 * g) : new THREE.Color(0.25 * g, 0.42 * g, 0.18 * g);
      kinds[kind].push({ m, c });
    }
    const make = (geo: THREE.BufferGeometry, mat: THREE.Material, list: { m: THREE.Matrix4; c: THREE.Color }[], tint: boolean) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((e, i) => { im.setMatrixAt(i, e.m); if (tint) im.setColorAt(i, e.c); });
      im.castShadow = true;
      im.receiveShadow = true;
      root.add(im);
    };
    const T = this.trees;
    make(T.trunk, this.mats.trunk, kinds[0], false);
    make(T.crown, this.mats.leaves, kinds[0], true);
    make(T.palmTrunk, this.mats.trunk, kinds[1], false);
    make(T.palmCrown, this.mats.palm, kinds[1], false);
    make(T.orchardTrunk, this.mats.trunk, kinds[2], false);
    make(T.orchardCrown, this.mats.leaves, kinds[2], true);
    make(T.shrub, this.mats.leaves, kinds[3], true);
  }

  /** Overhead power lines: concrete poles with a cross-arm, three sagging wires between them. */
  private powerLines(t: TileData, root: THREE.Group): void {
    if (!t.wires?.length) return;
    const poles: THREE.Matrix4[] = [], arms: THREE.Matrix4[] = [];
    const wire: number[] = [];
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    for (const line of t.wires) {
      const n = line.length / 3;
      const P = (k: number) => new THREE.Vector3(line[k * 3], line[k * 3 + 1], line[k * 3 + 2]);
      const tops: THREE.Vector3[][] = [];
      for (let k = 0; k < n; k++) {
        const a = P(Math.max(0, k - 1)), b = P(Math.min(n - 1, k + 1)), p = P(k);
        const yaw = Math.atan2(-(b.z - a.z), b.x - a.x);
        q.setFromAxisAngle(up, yaw);
        poles.push(new THREE.Matrix4().compose(p, q, one));
        arms.push(new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y + 8.1, p.z), q, one));
        // the arm runs across the line: offsets along the line's left
        const lx = -Math.sin(yaw), lz = -Math.cos(yaw);
        tops.push([-0.75, 0, 0.75].map((o) => new THREE.Vector3(p.x + lx * o, p.y + 8.2 + (o === 0 ? 0.25 : 0), p.z + lz * o)));
      }
      for (let k = 0; k < n - 1; k++) for (let c = 0; c < 3; c++) {
        const a = tops[k][c], b = tops[k + 1][c];
        const seg = 4;
        for (let j = 0; j < seg; j++) {
          const t0 = j / seg, t1 = (j + 1) / seg;
          const sag = (t: number) => 0.5 * 4 * t * (1 - t);
          wire.push(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0 - sag(t0), a.z + (b.z - a.z) * t0, a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1 - sag(t1), a.z + (b.z - a.z) * t1);
        }
      }
    }
    const pm = new THREE.InstancedMesh(this.poleGeo, this.mats.pole, poles.length);
    poles.forEach((m, i) => pm.setMatrixAt(i, m));
    pm.castShadow = true;
    const am = new THREE.InstancedMesh(this.armGeo, this.mats.pole, arms.length);
    arms.forEach((m, i) => am.setMatrixAt(i, m));
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
    root.add(pm, am, new THREE.LineSegments(wg, this.mats.wire));
  }

  /** Railway: a ballast bed with sleepers' colour and two steel rails (1676 mm broad gauge). */
  private railway(t: TileData, root: THREE.Group): void {
    if (!t.rail?.length) return;
    const bed: Mesh = { positions: [], uvs: [], indices: [] }, rails: Mesh = { positions: [], uvs: [], indices: [] };
    const ribbon = (p: number[], cols: [number, number][], out: Mesh) => {
      const n = p.length / 3, base = out.positions.length / 3, w = cols.length;
      let s = 0;
      for (let k = 0; k < n; k++) {
        const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
        const dx = p[b * 3] - p[a * 3], dz = p[b * 3 + 2] - p[a * 3 + 2], L = Math.hypot(dx, dz) || 1;
        const lx = dz / L, lz = -dx / L;
        if (k) s += Math.hypot(p[k * 3] - p[k * 3 - 3], p[k * 3 + 2] - p[k * 3 - 1]);
        for (let j = 0; j < w; j++) {
          const [off, dy] = cols[j];
          out.positions.push(p[k * 3] + lx * off, p[k * 3 + 1] + dy, p[k * 3 + 2] + lz * off);
          out.uvs.push(s / 2, j / (w - 1));
        }
        if (k < n - 1) for (let j = 0; j < w - 1; j++) { const i0 = base + k * w + j; out.indices.push(i0, i0 + 1, i0 + w, i0 + 1, i0 + w + 1, i0 + w); }
      }
    };
    for (const p of t.rail) {
      ribbon(p, [[2.6, 0.02], [1.7, 0.42], [-1.7, 0.42], [-2.6, 0.02]], bed);
      for (const side of [0.84, -0.84]) ribbon(p, [[side + 0.05, 0.42], [side + 0.04, 0.58], [side - 0.04, 0.58], [side - 0.05, 0.42]], rails);
    }
    const mb = new THREE.Mesh(geometry(bed), this.mats.ballast);
    mb.receiveShadow = true;
    const mr = new THREE.Mesh(geometry(rails), this.mats.rail);
    mr.castShadow = true;
    root.add(mb, mr);
  }

  private boxes(boxes: Box[], root: THREE.Group): void {
    const groups = new Map<string, Box[]>();
    for (const b of boxes) {
      if (b.k === 'solid') continue;
      const key = b.k === 'barrier' ? 'barrier' : b.k === 'island' ? 'island' : b.k === 'crystal' ? 'crystal' : 'box';
      let l = groups.get(key);
      if (!l) groups.set(key, (l = []));
      l.push(b);
    }
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (const [key, list] of groups) {
      const geo = key === 'crystal' ? this.octa : this.unitBox;
      const mat = this.mats[key];
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((b, i) => {
        q.setFromAxisAngle(up, b.rot);
        const s = key === 'crystal' ? new THREE.Vector3(b.hx, b.hy * 1.6, b.hz) : new THREE.Vector3(b.hx, b.hy, b.hz);
        im.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(b.x, b.y, b.z), q, s));
        if (key === 'box') im.setColorAt(i, boxColour(b));
      });
      im.castShadow = true;
      im.receiveShadow = true;
      root.add(im);
    }
  }

  private sign(s: Sign): THREE.Object3D {
    const o = new THREE.Group();
    // the face looks back along the road at the traffic it is for
    o.position.set(s.x, s.y, s.z);
    o.rotation.y = Math.atan2(-Math.cos(s.h), Math.sin(s.h));
    const art = signArt(s);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(art.width, art.height), new THREE.MeshStandardMaterial({ map: art.texture, roughness: 0.5 }));
    const back = new THREE.Mesh(new THREE.PlaneGeometry(art.width, art.height).rotateY(Math.PI), this.mats.signBack);
    if (s.k === 'mile') {
      const body = new THREE.Mesh(new THREE.BoxGeometry(art.width, art.height, 0.22), this.mats.box);
      body.position.y = art.height / 2;
      face.position.set(0, art.height / 2, 0.112);
      body.castShadow = true;
      o.add(body, face);
      return o;
    }
    const bottom = s.k === 'town' ? 1.3 : 2.1;
    face.position.y = back.position.y = bottom + art.height / 2;
    face.position.z = 0.03;
    face.castShadow = true;
    o.add(face, back);
    const top = bottom + art.height;
    for (const u of [-art.width / 2 + 0.35, art.width / 2 - 0.35]) {
      const p = new THREE.Mesh(this.pole, this.mats.post);
      p.scale.y = top;
      p.position.set(u, 0, -0.06);
      p.castShadow = true;
      o.add(p);
    }
    return o;
  }
}

function boxColour(b: Box): THREE.Color {
  switch (b.k) {
    case 'container': return CONTAINER_COLOURS[(b.c ?? 0) % CONTAINER_COLOURS.length];
    case 'crane': return new THREE.Color(0xd2452a);
    case 'beam': return new THREE.Color(b.c ? 0xe8e8e8 : 0xd2452a);
    case 'canopy': return new THREE.Color(0xf2f2ee);
    case 'booth': return new THREE.Color(0xe8eef2);
    case 'pillar': return new THREE.Color(0xf4f2ec);
    case 'plinth': return new THREE.Color(0xc9b48a);
    case 'parapet': return new THREE.Color(0xc8c4ba);
    case 'pad': return new THREE.Color(0xa8a8a4);
    default: return new THREE.Color(0xcccccc);
  }
}
