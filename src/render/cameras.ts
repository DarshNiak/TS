// Camera rig: chase (behind the truck, swings with it), cab (driver's seat, right-hand drive),
// top (straight down over truck and trailer, truck pointing up the screen, for reversing)
// and free (orbit). Drag looks around in chase and cab; the view drifts back to straight ahead
// a moment after letting go. Scroll zooms the chase camera.
import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SHELL_LAYER } from './truckmodel';

export type CamMode = 'chase' | 'cab' | 'top' | 'free';
const MODES: CamMode[] = ['chase', 'cab', 'top', 'free'];

export class CameraRig {
  mode: CamMode = 'chase';
  readonly camera: THREE.PerspectiveCamera;
  private orbit: OrbitControls;
  private yaw = 0; // look offset, radians
  private pitch = 0;
  private dist = 13;
  private topH = 34;
  /** 0 looking forward .. 1 looking back over the truck (when backing up with no trailer) */
  private back = 0;
  private dragging = false;
  private lastDrag = 0;
  private chasePos = new THREE.Vector3();
  private chaseLook = new THREE.Vector3();
  private first = true;

  constructor(dom: HTMLElement, aspect: number) {
    this.camera = new THREE.PerspectiveCamera(60, aspect, 0.1, 6000);
    this.camera.layers.enable(SHELL_LAYER);
    this.orbit = new OrbitControls(this.camera, dom);
    this.orbit.enableDamping = true;
    this.orbit.maxPolarAngle = Math.PI * 0.48;
    this.orbit.minDistance = 5;
    this.orbit.maxDistance = 800;
    this.orbit.enabled = false;

    let px = 0, py = 0;
    // two fingers pinch-zoom the chase camera; one finger (or the mouse) looks around
    const fingers = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    dom.addEventListener('pointerdown', (e) => {
      if (this.mode === 'free') return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      dom.setPointerCapture(e.pointerId);
      if (fingers.size === 2) { this.dragging = false; pinch = spread(); return; }
      this.dragging = true;
      px = e.clientX; py = e.clientY;
    });
    dom.addEventListener('pointermove', (e) => {
      const f = fingers.get(e.pointerId);
      if (f) { f.x = e.clientX; f.y = e.clientY; }
      if (fingers.size === 2) {
        const d = spread();
        if (this.mode === 'chase' && pinch > 0 && d > 0) this.dist = Math.max(7, Math.min(40, (this.dist * pinch) / d));
        if (this.mode === 'top' && pinch > 0 && d > 0) this.topH = Math.max(14, Math.min(80, (this.topH * pinch) / d));
        pinch = d;
        this.lastDrag = performance.now();
        return;
      }
      if (!this.dragging) return;
      const k = this.mode === 'cab' ? 0.004 : 0.006;
      this.yaw -= (e.clientX - px) * k;
      this.pitch = Math.max(-0.6, Math.min(0.7, this.pitch - (e.clientY - py) * k * 0.7));
      px = e.clientX; py = e.clientY;
      this.lastDrag = performance.now();
    });
    const up = (e: PointerEvent) => { fingers.delete(e.pointerId); this.dragging = false; this.lastDrag = performance.now(); };
    dom.addEventListener('pointerup', up);
    dom.addEventListener('pointercancel', up);
    dom.addEventListener('wheel', (e) => {
      const k = e.deltaY > 0 ? 1.1 : 0.9;
      if (this.mode === 'chase') this.dist = Math.max(7, Math.min(40, this.dist * k));
      if (this.mode === 'top') this.topH = Math.max(14, Math.min(80, this.topH * k));
    }, { passive: true });
  }

  /** start the chase camera closer behind a small vehicle (the pickups) */
  fitTo(length: number): void {
    if (length < 5) this.dist = 8.5;
  }

  cycle(): CamMode {
    this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length];
    this.yaw = 0;
    this.pitch = 0;
    this.orbit.enabled = this.mode === 'free';
    this.first = true;
    return this.mode;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** @param truck the truck's root object (world pose); @param eye driver's eye in body coords */
  /** @param trailer the coupled trailer's root, if any (the chase and top views take it in) */
  update(dt: number, truck: THREE.Object3D, eye: THREE.Vector3, speed: number, trailer: THREE.Object3D | null = null, reversing = false): void {
    // backing up solo (to a trailer): the chase camera swings round to look behind the truck
    const wantBack = reversing && !trailer ? 1 : 0;
    this.back += (wantBack - this.back) * (1 - Math.exp(-dt * 2.5));
    // drift back to straight ahead 1.5 s after the last drag
    if (!this.dragging && performance.now() - this.lastDrag > 1500) {
      const k = 1 - Math.exp(-dt * 2.5);
      this.yaw -= this.yaw * k;
      this.pitch -= this.pitch * k;
    }
    const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(truck.quaternion);
    const heading = Math.atan2(-fwd.z, fwd.x);

    if (this.mode === 'cab') this.camera.layers.disable(SHELL_LAYER);
    else this.camera.layers.enable(SHELL_LAYER);
    if (this.mode === 'cab') {
      this.camera.fov = 70;
      const p = eye.clone().applyMatrix4(truck.matrixWorld);
      this.camera.position.copy(p);
      const look = new THREE.Euler(this.pitch - 0.08, this.yaw, 0, 'YXZ');
      const q = new THREE.Quaternion().setFromEuler(look);
      // camera looks down its -z; the truck faces +x: turn -90° about y first
      const base = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
      this.camera.quaternion.copy(truck.quaternion).multiply(base).multiply(q);
    } else if (this.mode === 'chase') {
      this.camera.fov = 60;
      // sit behind the truck, a little higher and further back at speed
      const d = (this.dist + (trailer ? 9 : 0)) * (1 + Math.min(0.25, Math.abs(speed) / 100));
      const h = heading + Math.PI * (1 - this.back) + this.yaw;
      const elev = 0.32 + this.pitch * 0.6;
      const target = truck.position.clone().add(new THREE.Vector3(0, 1.6, 0));
      const want = target.clone().add(new THREE.Vector3(Math.cos(h) * Math.cos(elev) * d, Math.sin(elev) * d + 1.2, -Math.sin(h) * Math.cos(elev) * d));
      want.y = Math.max(want.y, 0.8);
      const lookAt = target.clone().add(fwd.clone().multiplyScalar(3 * (1 - 2 * this.back)));
      if (this.first) { this.chasePos.copy(want); this.chaseLook.copy(lookAt); this.first = false; }
      const k = 1 - Math.exp(-dt * 6);
      this.chasePos.lerp(want, k);
      this.chaseLook.lerp(lookAt, 1 - Math.exp(-dt * 10));
      this.camera.position.copy(this.chasePos);
      this.camera.lookAt(this.chaseLook);
    } else if (this.mode === 'top') {
      this.camera.fov = 50;
      // centre between the truck and the middle of the trailer; truck's nose up the screen
      const c = truck.position.clone();
      if (trailer) c.lerp(trailer.localToWorld(new THREE.Vector3(-5, 0, 0)), 0.5);
      const want = new THREE.Vector3(c.x, c.y + this.topH, c.z);
      if (this.first) { this.chasePos.copy(want); this.first = false; }
      this.chasePos.lerp(want, 1 - Math.exp(-dt * 8));
      this.camera.position.copy(this.chasePos);
      this.camera.up.copy(new THREE.Vector3(fwd.x, 0, fwd.z).normalize());
      this.camera.lookAt(this.chasePos.x, c.y, this.chasePos.z);
      this.camera.up.set(0, 1, 0);
    } else {
      this.camera.fov = 55;
      if (this.first) {
        this.orbit.target.copy(truck.position);
        this.camera.position.copy(truck.position).add(new THREE.Vector3(-20, 12, 20));
        this.first = false;
      }
      // keep orbiting the truck as it moves
      const delta = truck.position.clone().sub(this.orbit.target);
      this.orbit.target.add(delta);
      this.camera.position.add(delta);
      this.orbit.update();
    }
    this.camera.updateProjectionMatrix();
  }

  /** The point shadows should centre on. */
  focus(truck: THREE.Object3D): THREE.Vector3 {
    return truck.position;
  }
}
