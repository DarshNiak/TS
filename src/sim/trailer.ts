// A semi-trailer: a Rapier rigid body on its own ray-cast wheels (no steering, no drive, air
// brakes), with landing legs that hold the nose up while it is parked. The body origin is the
// kingpin (see data/trailers.ts), so coupling is a ball joint between the truck's fifth wheel
// and the trailer's origin. Load changes the mass, the centre of mass and the inertia, so a
// heavy trailer brakes, corners and swings very differently from an empty one.
import type { Cargo, TrailerSpec } from '../data/trailers';
import { RAPIER } from './physics';
import type { Pose, WheelView } from './truck';
import { IMPACT_THRESHOLD } from './truck';

const G = 9.81;
const RHO = 1.2;

export interface Spawn { x: number; z: number; heading: number; groundY: number }

/** Combined mass, centre of mass and principal inertia of an empty trailer plus its load. */
export function massProperties(spec: TrailerSpec, cargo: Cargo | null) {
  const parts: { m: number; x: number; y: number; lx: number; ly: number; lz: number }[] = [];
  const L = spec.length, W = spec.width;
  // the trailer itself as a box of its length and (deck + body) height
  parts.push({ m: spec.mass, x: spec.com.x, y: spec.com.height - spec.plateHeight, lx: L, ly: spec.deckHeight - 0.6 + spec.bodyHeight, lz: W });
  if (cargo && cargo.mass > 0) {
    const ly = Math.max(0.5, cargo.com.height * 2);
    parts.push({ m: cargo.mass, x: cargo.com.x, y: spec.deckHeight - spec.plateHeight + cargo.com.height, lx: L * 0.8, ly, lz: W * 0.9 });
  }
  const m = parts.reduce((a, p) => a + p.m, 0);
  const cx = parts.reduce((a, p) => a + p.m * p.x, 0) / m;
  const cy = parts.reduce((a, p) => a + p.m * p.y, 0) / m;
  let ix = 0, iy = 0, iz = 0;
  for (const p of parts) {
    const dx = p.x - cx, dy = p.y - cy;
    ix += (p.m * (p.ly * p.ly + p.lz * p.lz)) / 12 + p.m * dy * dy;
    iy += (p.m * (p.lx * p.lx + p.lz * p.lz)) / 12 + p.m * dx * dx;
    iz += (p.m * (p.lx * p.lx + p.ly * p.ly)) / 12 + p.m * (dx * dx + dy * dy);
  }
  return { mass: m, com: { x: cx, y: cy, z: 0 }, inertia: { x: ix, y: iy, z: iz } };
}

export class Trailer {
  readonly body: RAPIER.RigidBody;
  readonly vehicle: RAPIER.DynamicRayCastVehicleController;
  readonly box: RAPIER.Collider;
  private legColliders: RAPIER.Collider[] = [];
  private mounts: { x: number; y: number; z: number }[] = [];
  readonly mass: number;
  /** landing legs down (parked) */
  legsDown = true;

  constructor(world: RAPIER.World, readonly spec: TrailerSpec, readonly cargo: Cargo | null, spawn: Spawn) {
    const s = spec;
    const mp = massProperties(s, cargo);
    this.mass = mp.mass;
    const half = spawn.heading / 2;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spawn.x, spawn.groundY + s.plateHeight + 0.02, spawn.z)
        .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
        .setCanSleep(false),
    );
    // bodywork: from the plate up to the top of the body, nose to tail
    const top = s.deckHeight - s.plateHeight + s.bodyHeight;
    const nose = s.kingpinFromNose, tail = s.kingpinFromNose - s.length;
    this.box = world.createCollider(
      RAPIER.ColliderDesc.cuboid((nose - tail) / 2, top / 2, s.width / 2)
        .setTranslation((nose + tail) / 2, top / 2, 0)
        // (Rapier measures a collider's centre of mass from the collider's own position)
        .setMassProperties(mp.mass, { x: mp.com.x - (nose + tail) / 2, y: mp.com.y - top / 2, z: 0 }, mp.inertia, { x: 0, y: 0, z: 0, w: 1 })
        .setFriction(0.6)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(IMPACT_THRESHOLD),
      this.body,
    );
    // landing legs: feet on the ground when the plate is at its height
    for (const side of [-1, 1]) {
      const h = (s.plateHeight - 0.2) / 2;
      this.legColliders.push(world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.15, h, 0.15).setTranslation(s.legs.x, -s.plateHeight + h, side * s.legs.halfSpacing).setDensity(0).setFriction(1.2),
        this.body,
      ));
    }
    this.vehicle = world.createVehicleController(this.body);
    const sus = s.suspension;
    const mountY = -(s.plateHeight - s.wheelRadius - sus.rest + 0.05);
    for (const x of s.axles) for (const side of [-1, 1]) this.mounts.push({ x, y: mountY, z: (side * s.track) / 2 });
    for (const p of this.mounts) this.vehicle.addWheel(p, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, sus.rest, s.wheelRadius);
    for (let i = 0; i < this.mounts.length; i++) {
      this.vehicle.setWheelSuspensionStiffness(i, sus.stiffness);
      this.vehicle.setWheelSuspensionCompression(i, sus.compression);
      this.vehicle.setWheelSuspensionRelaxation(i, sus.relaxation);
      this.vehicle.setWheelMaxSuspensionTravel(i, sus.travel);
      this.vehicle.setWheelMaxSuspensionForce(i, mp.mass * G * 2);
      this.vehicle.setWheelFrictionSlip(i, s.grip);
      this.vehicle.setWheelSideFrictionStiffness(i, 1);
    }
  }

  /** Raise or lower the landing legs (they only touch the ground when down). */
  setLegs(down: boolean): void {
    this.legsDown = down;
    for (const c of this.legColliders) c.setEnabled(down);
  }

  /** Forward speed along the trailer's heading, m/s. */
  get speed(): number {
    const v = this.body.linvel(), h = this.heading();
    return v.x * Math.cos(h) - v.z * Math.sin(h);
  }

  /**
   * One fixed step, before world.step(). `brake` 0..1 is the driver's pedal through the air
   * line; with no air (uncoupled) the spring brakes hold the trailer.
   */
  step(brake: number, coupled: boolean, dt: number): void {
    const s = this.spec, n = this.mounts.length;
    let force = Math.max(0, Math.min(1, brake)) * s.brakeDecel * this.mass;
    if (!coupled) force = Math.max(force, this.mass * G * 0.4);
    const per = force / n + (0.006 * this.mass * G) / n; // + rolling resistance
    for (let i = 0; i < n; i++) this.vehicle.setWheelBrake(i, per * dt);

    const lv = this.body.linvel();
    const sp = Math.hypot(lv.x, lv.y, lv.z);
    this.body.resetForces(true);
    if (sp > 0.05) {
      const k = 0.5 * RHO * s.dragArea * sp;
      this.body.addForce({ x: -k * lv.x, y: -k * lv.y, z: -k * lv.z }, true);
    }
    this.vehicle.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);
  }

  pose(): Pose {
    const p = this.body.translation(), q = this.body.rotation();
    return { x: p.x, y: p.y, z: p.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w };
  }

  heading(): number {
    const q = this.body.rotation();
    return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
  }

  /** Kingpin position in the world. */
  kingpin(): { x: number; y: number; z: number } {
    const p = this.body.translation();
    return { x: p.x, y: p.y, z: p.z };
  }

  /** The four corners of the trailer's footprint in the world (x, z), nose-left first. */
  corners(): { x: number; z: number }[] {
    const s = this.spec, p = this.body.translation(), h = this.heading();
    const c = Math.cos(h), sn = Math.sin(h);
    const nose = s.kingpinFromNose, tail = nose - s.length, w = s.width / 2;
    // body (x forward, z right) → world: forward (cos h, -sin h), right (sin h, cos h)
    return [[nose, -w], [nose, w], [tail, w], [tail, -w]].map(([bx, bz]) => ({ x: p.x + bx * c + bz * sn, z: p.z - bx * sn + bz * c }));
  }

  wheels(): WheelView[] {
    return this.mounts.map((m, i) => {
      const len = this.vehicle.wheelSuspensionLength(i) ?? this.spec.suspension.rest;
      return { x: m.x, y: m.y - len, z: m.z, steer: 0, spin: this.vehicle.wheelRotation(i) ?? 0 };
    });
  }

  reset(spawn: Spawn): void {
    const half = spawn.heading / 2;
    this.body.setTranslation({ x: spawn.x, y: spawn.groundY + this.spec.plateHeight + 0.02, z: spawn.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.setLegs(true);
  }

  remove(world: RAPIER.World): void {
    world.removeVehicleController(this.vehicle);
    world.removeRigidBody(this.body);
  }
}
