// One player-driven truck: a Rapier rigid body with a ray-cast vehicle controller (four
// wheels: steered front axle, driven rear axle) plus our drivetrain, brakes, aerodynamic
// drag and rolling resistance. Body axes: +x forward, +y up; three.js is right-handed, so
// facing +x with +y up, +z is the truck's right-hand side and -z its left.
// Wheels: 0 front left (-z), 1 front right (+z), 2 rear left, 3 rear right.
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
    this.mounts = [
      { x: s.frontAxle, y: mountY, z: -zt },
      { x: s.frontAxle, y: mountY, z: zt },
      { x: s.rearAxle, y: mountY, z: -zt },
      { x: s.rearAxle, y: mountY, z: zt },
    ];
    for (const p of this.mounts) this.vehicle.addWheel(p, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, sus.rest, s.wheelRadius);
    for (let i = 0; i < 4; i++) {
      this.vehicle.setWheelSuspensionStiffness(i, sus.stiffness);
      this.vehicle.setWheelSuspensionCompression(i, sus.compression);
      this.vehicle.setWheelSuspensionRelaxation(i, sus.relaxation);
      this.vehicle.setWheelMaxSuspensionTravel(i, sus.travel);
      this.vehicle.setWheelMaxSuspensionForce(i, m * G * 2);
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

  /** Apply the driver's controls for one fixed step (call before world.step()). */
  step(c: DriveControls, dt: number, events: DrivetrainEvent[] = []): DrivetrainEvent[] {
    const s = this.spec;
    const v = this.speed;
    stepDrivetrain(this.dt, s, { throttle: c.throttle * this.power, clutch: c.clutch, wheelSpeed: v, mass: s.mass + this.towedMass }, dt, events);

    // drive: rear axle, split evenly
    const drive = this.dt.driveForce / 2;
    this.vehicle.setWheelEngineForce(2, drive);
    this.vehicle.setWheelEngineForce(3, drive);
    this.vehicle.setWheelEngineForce(0, 0);
    this.vehicle.setWheelEngineForce(1, 0);

    // brakes: Rapier takes an impulse per step (force × dt)
    const total = Math.max(0, Math.min(1, c.brake)) * s.brakeDecel * s.mass;
    const front = (total * s.brakeFront) / 2;
    let rear = (total * (1 - s.brakeFront)) / 2;
    if (c.parkingBrake) rear = Math.max(rear, 0.5 * s.mass * G * 0.5); // spring brakes on the rear axle
    // rolling resistance acts through the wheels as a light brake, so a parked truck stays put
    const roll = (s.rolling * s.mass * G) / 4;
    this.vehicle.setWheelBrake(0, (front + roll) * dt);
    this.vehicle.setWheelBrake(1, (front + roll) * dt);
    this.vehicle.setWheelBrake(2, (rear + roll) * dt);
    this.vehicle.setWheelBrake(3, (rear + roll) * dt);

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
    for (let i = 0; i < 4; i++) {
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
