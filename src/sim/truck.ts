// One player-driven truck: a Rapier rigid body with a ray-cast vehicle controller (a steered
// front axle and one or two driven rear axles) plus our drivetrain, brakes, aerodynamic drag
// and rolling resistance. A rigid truck also carries its own load. Body axes: +x forward, +y
// up; three.js is right-handed, so facing +x with +y up, +z is the truck's right-hand side.
// Wheels: 0 front left (-z), 1 front right (+z), then left/right pairs for each rear axle.
import type { TruckSpec } from '../data/trucks';
import { RAPIER } from './physics';
import { newDrivetrain, stepDrivetrain, type DrivetrainEvent, type DrivetrainState, type TransmissionMode } from './drivetrain';

export interface DriveControls {
  /** -1 full right .. +1 full left (positive turns left, like the heading) */
  steer: number;
  throttle: number;
  brake: number;
  /** clutch pedal 0 up .. 1 pressed */
  clutch: number;
  parkingBrake: boolean;
}

export interface Pose {
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
}

export interface WheelView {
  /** centre in body coordinates */
  x: number; y: number; z: number;
  steer: number;
  /** spin angle, radians */
  spin: number;
}

const RHO = 1.2; // air density, kg/m³
const G = 9.81;
/** contact force below which a bump does no damage, N (about a heavy kerb strike) */
export const IMPACT_THRESHOLD = 60000;

export class Truck {
  readonly body: RAPIER.RigidBody;
  readonly vehicle: RAPIER.DynamicRayCastVehicleController;
  readonly dt: DrivetrainState;
  /** wheel attachment points in body coordinates */
  private mounts: { x: number; y: number; z: number }[] = [];
  private steerNow = 0;
  /** collision boxes (for damage events) */
  readonly colliders: RAPIER.Collider[] = [];
  /** mass being towed (coupled trailer and its load), kg: the engine has to move it too */
  towedMass = 0;
  /** load on a rigid truck's own bed, kg */
  cargoMass = 0;
  /** engine power available, 0..1 (less when damaged) */
  power = 1;

  constructor(private world: RAPIER.World, readonly spec: TruckSpec, spawn: { x: number; z: number; heading: number; groundY: number }, mode: TransmissionMode = 'auto') {
    const s = spec;
    const sus = s.suspension;
    // body origin = centre of mass; attach the wheels so they rest with the COM at comHeight
    const mountY = -(s.comHeight - s.wheelRadius - sus.rest + 0.06);
    const half = spawn.heading / 2;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spawn.x, spawn.groundY + s.comHeight + 0.05, spawn.z)
        .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
        .setCanSleep(false),
    );
    const { length: L, height: H, width: W } = s.body;
    const m = s.mass;
    // collision boxes; the first carries all the mass and inertia (centre of mass at the origin)
    s.colliders.forEach((c, i) => {
      const cx = (c.x0 + c.x1) / 2, cy = (c.h0 + c.h1) / 2 - s.comHeight;
      const desc = RAPIER.ColliderDesc.cuboid((c.x1 - c.x0) / 2, (c.h1 - c.h0) / 2, c.width / 2)
        .setTranslation(cx, cy, 0)
        .setFriction(0.6)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(IMPACT_THRESHOLD);
      // (Rapier measures the centre of mass from the collider's own position: put it at the body origin)
      if (i === 0) desc.setMassProperties(m, { x: -cx, y: -cy, z: 0 }, { x: (m * (H * H + W * W)) / 12, y: (m * (L * L + W * W)) / 12, z: (m * (L * L + H * H)) / 12 }, { x: 0, y: 0, z: 0, w: 1 });
      else desc.setDensity(0);
      this.colliders.push(world.createCollider(desc, this.body));
    });
    this.vehicle = world.createVehicleController(this.body);
    const zt = s.track / 2;
    for (const x of [s.frontAxle, ...s.rearAxles]) this.mounts.push({ x, y: mountY, z: -zt }, { x, y: mountY, z: zt });
    for (const p of this.mounts) this.vehicle.addWheel(p, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, sus.rest, s.wheelRadius);
    const most = m + s.payload;
    for (let i = 0; i < this.mounts.length; i++) {
      this.vehicle.setWheelSuspensionStiffness(i, sus.stiffness);
      this.vehicle.setWheelSuspensionCompression(i, sus.compression);
      this.vehicle.setWheelSuspensionRelaxation(i, sus.relaxation);
      this.vehicle.setWheelMaxSuspensionTravel(i, sus.travel);
      this.vehicle.setWheelMaxSuspensionForce(i, (most * G * 4) / this.mounts.length);
      this.vehicle.setWheelFrictionSlip(i, s.grip);
      this.vehicle.setWheelSideFrictionStiffness(i, 1);
    }
    this.dt = newDrivetrain(s, mode);
  }

  /**
   * Forward speed, m/s (negative when reversing): horizontal velocity along the heading.
   * (Rapier's own reading also picks up the vertical solver velocity through the body's pitch.)
   */
  get speed(): number {
    const v = this.body.linvel();
    const h = this.heading();
    return v.x * Math.cos(h) - v.z * Math.sin(h);
  }

  /** mass of the truck with its own load, kg */
  get laden(): number {
    return this.spec.mass + this.cargoMass;
  }

  /**
   * Put a load on (or take it off) a rigid truck's bed: its mass sits on the body at the bed's
   * centre, `height` above the floor, so a full truck brakes, climbs and leans like one.
   */
  setCargo(kg: number, height = 0.6): void {
    const bed = this.spec.bed;
    this.cargoMass = bed ? Math.max(0, Math.min(this.spec.payload, kg)) : 0;
    if (!bed) return;
    const m = this.cargoMass, L = bed.x1 - bed.x0, W = bed.width, H = Math.min(bed.sides, height * 2);
    const com = { x: (bed.x0 + bed.x1) / 2, y: bed.floor + height - this.spec.comHeight, z: 0 };
    const inertia = { x: (m * (H * H + W * W)) / 12, y: (m * (L * L + W * W)) / 12, z: (m * (L * L + H * H)) / 12 };
    this.body.setAdditionalMassProperties(m, com, inertia, { x: 0, y: 0, z: 0, w: 1 }, true);
  }

  /** The four corners of the truck's footprint in the world (x, z), front-left first. */
  corners(): { x: number; z: number }[] {
    const cs = this.spec.colliders;
    const front = Math.max(...cs.map((c) => c.x1)), back = Math.min(...cs.map((c) => c.x0));
    const hw = Math.max(...cs.map((c) => c.width)) / 2;
    const p = this.body.translation(), h = this.heading(), c = Math.cos(h), sn = Math.sin(h);
    // body x → world (c, −s); body z (right) → world (s, c)
    const at = (bx: number, bz: number) => ({ x: p.x + bx * c + bz * sn, z: p.z - bx * sn + bz * c });
    return [at(front, -hw), at(front, hw), at(back, hw), at(back, -hw)];
  }

  /** Apply the driver's controls for one fixed step (call before world.step()). */
  step(c: DriveControls, dt: number, events: DrivetrainEvent[] = []): DrivetrainEvent[] {
    const s = this.spec;
    const v = this.speed;
    const mass = this.laden, n = this.mounts.length, rearWheels = n - 2;
    stepDrivetrain(this.dt, s, { throttle: c.throttle * this.power, clutch: c.clutch, wheelSpeed: v, mass: mass + this.towedMass }, dt, events);

    // drive: the driven rear axles (the first one or two behind the cab), split evenly
    const driven = 2 * Math.min(s.drivenAxles, s.rearAxles.length);
    const drive = this.dt.driveForce / driven;
    for (let i = 0; i < n; i++) this.vehicle.setWheelEngineForce(i, i >= 2 && i < 2 + driven ? drive : 0);

    // brakes: Rapier takes an impulse per step (force × dt)
    const total = Math.max(0, Math.min(1, c.brake)) * s.brakeDecel * mass;
    const front = (total * s.brakeFront) / 2;
    let rear = (total * (1 - s.brakeFront)) / rearWheels;
    if (c.parkingBrake) rear = Math.max(rear, (0.5 * mass * G) / rearWheels); // spring brakes on the rear axles
    // rolling resistance acts through the wheels as a light brake, so a parked truck stays put
    const roll = (s.rolling * mass * G) / n;
    for (let i = 0; i < n; i++) this.vehicle.setWheelBrake(i, ((i < 2 ? front : rear) + roll) * dt);

    // steering with Ackermann geometry: the inner wheel turns tighter
    this.steerNow = Math.max(-1, Math.min(1, c.steer)) * s.maxSteer;
    const d = this.steerNow;
    if (Math.abs(d) < 1e-4) {
      this.vehicle.setWheelSteering(0, 0);
      this.vehicle.setWheelSteering(1, 0);
    } else {
      const wb = s.frontAxle - s.rearAxle;
      const R = wb / Math.tan(Math.abs(d)); // turn radius at the rear-axle centre line
      const inner = Math.atan(wb / (R - s.track / 2));
      const outer = Math.atan(wb / (R + s.track / 2));
      // turning left (d > 0): left wheel (0) is inner
      const left = d > 0 ? inner : -outer;
      const right = d > 0 ? outer : -inner;
      this.vehicle.setWheelSteering(0, left);
      this.vehicle.setWheelSteering(1, right);
    }

    // aerodynamic drag at the body
    const lv = this.body.linvel();
    const sp = Math.hypot(lv.x, lv.y, lv.z);
    this.body.resetForces(true);
    if (sp > 0.05) {
      const k = 0.5 * RHO * s.dragArea * sp;
      this.body.addForce({ x: -k * lv.x, y: -k * lv.y, z: -k * lv.z }, true);
    }

    // wheels only ride on fixed ground, never on another vehicle
    this.vehicle.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);
    return events;
  }

  pose(): Pose {
    const p = this.body.translation(), q = this.body.rotation();
    return { x: p.x, y: p.y, z: p.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w };
  }

  /** Heading in radians (yaw about +y; 0 = facing +x, positive = turned left). */
  heading(): number {
    const q = this.body.rotation();
    return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
  }

  wheels(): WheelView[] {
    const out: WheelView[] = [];
    for (let i = 0; i < this.mounts.length; i++) {
      const m = this.mounts[i];
      const len = this.vehicle.wheelSuspensionLength(i) ?? this.spec.suspension.rest;
      out.push({ x: m.x, y: m.y - len, z: m.z, steer: this.vehicle.wheelSteering(i) ?? 0, spin: this.vehicle.wheelRotation(i) ?? 0 });
    }
    return out;
  }

  /** Put the truck back on its wheels at a spot (after a roll-over, or to restart). */
  reset(spawn: { x: number; z: number; heading: number; groundY: number }): void {
    const half = spawn.heading / 2;
    this.body.setTranslation({ x: spawn.x, y: spawn.groundY + this.spec.comHeight + 0.05, z: spawn.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
}
