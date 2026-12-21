// A simple driver that follows a route: pure-pursuit steering and a speed target that slows
// for bends and stops at the end. Used by the tests ("drive from Amalsad to Bilimora") and
// the ?debug console; traffic-aware AI drivers come in M5. Pure: same inputs, same driving.
/** A point on the ground plane: x east, z south. */
export interface P2 { x: number; z: number }
import type { RawInput } from './assist';
import type { Truck } from './truck';

export interface AutopilotOptions {
  /** cruise speed, m/s */
  cruise: number;
  /** comfortable sideways acceleration in bends, m/s² */
  lateral: number;
  /** planned braking, m/s² */
  decel: number;
}

export class Autopilot {
  private i = 0;
  private curv: number[];
  readonly opts: AutopilotOptions;
  /** largest distance from the route so far, m */
  maxOff = 0;
  done = false;

  constructor(readonly pts: P2[], opts: Partial<AutopilotOptions> = {}) {
    this.opts = { cruise: 80 / 3.6, lateral: 1.8, decel: 1.6, ...opts };
    // curvature at each point from the heading change over ±3 points
    this.curv = pts.map((_, k) => {
      const a = pts[Math.max(0, k - 3)], b = pts[k], c = pts[Math.min(pts.length - 1, k + 3)];
      const h1 = Math.atan2(b.z - a.z, b.x - a.x), h2 = Math.atan2(c.z - b.z, c.x - b.x);
      const d = Math.hypot(c.x - a.x, c.z - a.z) || 1;
      return Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1))) / (d / 2);
    });
  }

  /** Distance along the route still to go, m. */
  remaining(): number {
    let d = 0;
    for (let k = this.i; k < this.pts.length - 1; k++) d += Math.hypot(this.pts[k + 1].x - this.pts[k].x, this.pts[k + 1].z - this.pts[k].z);
    return d;
  }

  drive(truck: Truck): RawInput {
    const p = truck.pose();
    const h = truck.heading();
    const v = truck.speed;
    // nearest point, searching a little way ahead of the last one
    let best = this.i, bd = Infinity;
    for (let k = this.i; k < Math.min(this.pts.length, this.i + 40); k++) {
      const d = Math.hypot(this.pts[k].x - p.x, this.pts[k].z - p.z);
      if (d < bd) { bd = d; best = k; }
    }
    this.i = best;
    this.maxOff = Math.max(this.maxOff, bd);
    const last = this.pts.length - 1;
    if (this.i >= last - 1 && Math.abs(v) < 0.5) this.done = true;

    // steering: aim at a point a speed-dependent distance ahead
    const look = 7 + 0.55 * Math.abs(v);
    let k = this.i, acc = 0;
    while (k < last && acc < look) { acc += Math.hypot(this.pts[k + 1].x - this.pts[k].x, this.pts[k + 1].z - this.pts[k].z); k++; }
    const t = this.pts[k];
    const dx = t.x - p.x, dz = t.z - p.z;
    const fwd = dx * Math.cos(h) - dz * Math.sin(h);
    const left = -dx * Math.sin(h) - dz * Math.cos(h);
    const L2 = Math.max(1, fwd * fwd + left * left);
    const kappa = (2 * left) / L2;
    const wheelbase = truck.spec.frontAxle - truck.spec.rearAxle;
    const steer = Math.max(-1, Math.min(1, Math.atan(kappa * wheelbase) / truck.spec.maxSteer));

    // speed: slow for bends ahead and for the end of the route
    const o = this.opts;
    let target = o.cruise;
    let d = 0;
    for (let j = this.i; j < last && d < (v * v) / (2 * o.decel) + 40; j++) {
      d += Math.hypot(this.pts[j + 1].x - this.pts[j].x, this.pts[j + 1].z - this.pts[j].z);
      const vb = Math.sqrt(o.lateral / Math.max(1e-4, this.curv[j]));
      target = Math.min(target, Math.sqrt(vb * vb + 2 * o.decel * Math.max(0, d - 10)));
    }
    target = Math.min(target, Math.sqrt(2 * o.decel * Math.max(0, this.remaining() - 3)));
    const err = target - v;
    const accel = err > 0 ? Math.min(1, err * 0.6 + 0.15) : 0;
    // (at the end, hold it: on a downhill road a light brake lets it creep on)
    const brake = target < 0.3 ? 0.6 : err < -0.8 ? Math.min(1, -err * 0.25) : 0;
    return { steer, steerAnalog: true, accel, brake, clutch: 0 };
  }
}
