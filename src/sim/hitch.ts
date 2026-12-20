// Fifth wheel: coupling a truck to a trailer, and what the coupling does while driving.
// - Couple when the truck has backed its fifth wheel under the kingpin: close enough, lined up
//   and nearly stopped. The coupling is a ball joint (yaw and pitch free, as on a real fifth
//   wheel; roll is held by the trailer's own suspension), with contacts between the two
//   bodies switched off.
// - Jack-knife: past JACKKNIFE the trailer swings into the back of the tractor. A stiff,
//   damped spring between the two bodies stands in for that contact and reports the hit.
import { RAPIER } from './physics';
import type { Trailer } from './trailer';
import type { Truck } from './truck';

export const COUPLE_DISTANCE = 0.45; // m, fifth wheel to kingpin, horizontally
export const COUPLE_ANGLE = (25 * Math.PI) / 180;
export const COUPLE_HEIGHT = 0.3; // m
export const COUPLE_SPEED = 1.0; // m/s
export const JACKKNIFE = (80 * Math.PI) / 180;
const LIMIT_K = 2.5e6; // N·m per radian past the limit
const LIMIT_C = 4e5; // N·m per rad/s of closing speed

export type HitchEvent = 'coupled' | 'uncoupled' | 'jackknife';

export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

type V = { x: number; y: number; z: number };
/** Rotate v by the unit quaternion q: v + 2w(q×v) + 2 q×(q×v). */
export function rot(q: V & { w: number }, v: V): V {
  const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/** The truck's fifth-wheel plate in the world. */
export function fifthWheel(truck: Truck): { x: number; y: number; z: number } {
  const fw = truck.spec.fifthWheel!;
  const p = truck.body.translation(), q = truck.body.rotation();
  const local = { x: fw.x, y: fw.height - truck.spec.comHeight, z: 0 };
  const r = rot(q, local);
  return { x: p.x + r.x, y: p.y + r.y, z: p.z + r.z };
}

export interface CoupleCheck { ok: boolean; distance: number; angle: number; height: number; reason: string }

/** Can this truck couple to this trailer right now? (also drives the "back under" guidance) */
export function canCouple(truck: Truck, trailer: Trailer): CoupleCheck {
  const f = fifthWheel(truck), k = trailer.kingpin();
  const distance = Math.hypot(f.x - k.x, f.z - k.z);
  const angle = wrapAngle(trailer.heading() - truck.heading());
  const height = f.y - k.y;
  let reason = '';
  if (distance > COUPLE_DISTANCE) reason = 'Back the fifth wheel under the kingpin';
  else if (Math.abs(angle) > COUPLE_ANGLE) reason = 'Line up with the trailer';
  else if (Math.abs(height) > COUPLE_HEIGHT) reason = 'Fifth wheel at the wrong height';
  else if (Math.abs(truck.speed) > COUPLE_SPEED) reason = 'Stop first';
  return { ok: reason === '', distance, angle, height, reason };
}

export class Hitch {
  trailer: Trailer | null = null;
  private joint: RAPIER.ImpulseJoint | null = null;
  private knifed = false;

  constructor(private world: RAPIER.World, private truck: Truck) {}

  get coupled(): boolean {
    return this.trailer !== null;
  }

  /** Articulation angle, trailer relative to truck (positive = trailer swung to the left). */
  angle(): number {
    return this.trailer ? wrapAngle(this.trailer.heading() - this.truck.heading()) : 0;
  }

  couple(trailer: Trailer, events: HitchEvent[] = []): boolean {
    if (this.trailer || !canCouple(this.truck, trailer).ok) return false;
    const fw = this.truck.spec.fifthWheel!;
    const data = RAPIER.JointData.spherical({ x: fw.x, y: fw.height - this.truck.spec.comHeight, z: 0 }, { x: 0, y: 0, z: 0 });
    this.joint = this.world.createImpulseJoint(data, this.truck.body, trailer.body, true);
    this.joint.setContactsEnabled(false);
    trailer.setLegs(false);
    this.trailer = trailer;
    this.truck.towedMass = trailer.mass;
    events.push('coupled');
    return true;
  }

  uncouple(events: HitchEvent[] = []): boolean {
    if (!this.trailer || !this.joint) return false;
    if (Math.abs(this.truck.speed) > COUPLE_SPEED) return false;
    this.trailer.setLegs(true);
    this.world.removeImpulseJoint(this.joint, true);
    this.joint = null;
    this.trailer = null;
    this.truck.towedMass = 0;
    events.push('uncoupled');
    return true;
  }

  /** Drop the trailer at once, whatever the speed (reset, or a trailer being taken away). */
  release(): void {
    if (this.joint) this.world.removeImpulseJoint(this.joint, true);
    this.trailer?.setLegs(true);
    this.joint = null;
    this.trailer = null;
    this.truck.towedMass = 0;
  }

  /** Call once per fixed step, before world.step(). Returns the impact speed of a jack-knife hit, if any. */
  step(dt: number, events: HitchEvent[] = []): number {
    if (!this.trailer) return 0;
    const a = this.angle();
    const over = Math.abs(a) - JACKKNIFE;
    if (over <= 0) { this.knifed = false; return 0; }
    const sign = Math.sign(a);
    const rel = this.trailer.body.angvel().y - this.truck.body.angvel().y; // closing if same sign as a
    const closing = Math.max(0, rel * sign);
    const torque = -sign * (LIMIT_K * over + LIMIT_C * closing);
    this.trailer.body.applyTorqueImpulse({ x: 0, y: torque * dt, z: 0 }, true);
    this.truck.body.applyTorqueImpulse({ x: 0, y: -torque * dt, z: 0 }, true);
    if (!this.knifed) {
      this.knifed = true;
      events.push('jackknife');
      return closing;
    }
    return 0;
  }
}
