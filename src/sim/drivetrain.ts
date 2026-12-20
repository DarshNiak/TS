// Engine, clutch and gearbox of one truck. Pure and deterministic: step() takes the driver's
// pedals and the road speed and returns the drive force at the tyres.
//
// The clutch is modelled as a friction coupling with a torque capacity that grows as it is
// released. Each step it either locks (engine speed = gearbox input speed, engine torque goes
// straight through, so engine braking comes for free) or slips (it passes its capacity and the
// engine speed is integrated on its own). Too low a speed in gear with the clutch out stalls it.
import type { TruckSpec } from '../data/trucks';

export type TransmissionMode = 'auto' | 'manual';

export interface DrivetrainInput {
  /** accelerator 0..1 */
  throttle: number;
  /** clutch pedal 0 (up) .. 1 (pressed); ignored when the clutch is automatic */
  clutch: number;
  /** forward road speed at the driven wheels, m/s (negative when rolling backwards) */
  wheelSpeed: number;
  /** mass being driven (truck + trailer + load), kg; defaults to the truck's own */
  mass?: number;
}

export type DrivetrainEvent = 'shift' | 'grind' | 'stall' | 'start' | 'stop' | 'limiter';

export interface DrivetrainState {
  running: boolean;
  /** engine speed, rpm */
  rpm: number;
  /** -1 reverse, 0 neutral, 1..n forward */
  gear: number;
  mode: TransmissionMode;
  /** manual mode only: true = the game works the clutch for you */
  autoClutch: boolean;
  /** clutch engagement actually in use 0 (open) .. 1 (closed) */
  engagement: number;
  /** clutch plates turning together (no slip) */
  locked: boolean;
  /** seconds left of a gear change in progress (clutch held open) */
  shifting: number;
  /** gear to engage when the change completes */
  pendingGear: number;
  /** starter cranking time left, s */
  cranking: number;
  /** gearbox input speed last step, rad/s (to tell how hard the wheels are slowing the engine) */
  wdPrev: number;
  /** outputs of the last step */
  driveForce: number;
  /** share of available engine torque in use, 0..1 */
  load: number;
  limiting: boolean;
}

export const rpmToRad = (rpm: number) => (rpm * 2 * Math.PI) / 60;
export const radToRpm = (w: number) => (w * 60) / (2 * Math.PI);

export function newDrivetrain(spec: TruckSpec, mode: TransmissionMode = 'auto'): DrivetrainState {
  return {
    running: true,
    rpm: spec.engine.idle,
    gear: 0,
    mode,
    autoClutch: true,
    engagement: 0,
    locked: false,
    shifting: 0,
    pendingGear: 0,
    cranking: 0,
    wdPrev: 0,
    driveForce: 0,
    load: 0,
    limiting: false,
  };
}

/** Full-throttle engine torque at `rpm`, linearly interpolated from the spec's curve. */
export function torqueAt(spec: TruckSpec, rpm: number): number {
  const c = spec.engine.torque;
  if (rpm <= c[0].rpm) return c[0].nm;
  for (let i = 1; i < c.length; i++) {
    if (rpm <= c[i].rpm) {
      const a = c[i - 1], b = c[i];
      return a.nm + ((b.nm - a.nm) * (rpm - a.rpm)) / (b.rpm - a.rpm);
    }
  }
  return c[c.length - 1].nm;
}

export function peakTorque(spec: TruckSpec): number {
  return Math.max(...spec.engine.torque.map((p) => p.nm));
}

/** Overall ratio engine → wheel for a gear (negative in reverse, 0 in neutral). */
export function totalRatio(spec: TruckSpec, gear: number): number {
  if (gear === 0) return 0;
  const g = gear < 0 ? -spec.gearbox.reverse : spec.gearbox.ratios[gear - 1];
  return g * spec.gearbox.finalDrive;
}

/** Engine rpm the gearbox would impose at this road speed in this gear. */
export function drivenRpm(spec: TruckSpec, gear: number, wheelSpeed: number): number {
  return radToRpm((wheelSpeed / spec.wheelRadius) * totalRatio(spec, gear));
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

// ---------------------------------------------------------------- driver commands

/** Ask for a gear (-1 R, 0 N, 1..n). Returns false (and a grind) if the clutch isn't open in manual. */
export function requestGear(s: DrivetrainState, spec: TruckSpec, gear: number, clutchPedal: number, events: DrivetrainEvent[]): boolean {
  const top = spec.gearbox.ratios.length;
  gear = clamp(Math.round(gear), -1, top);
  if (gear === s.gear && s.shifting <= 0) return true;
  if (s.mode === 'manual' && !s.autoClutch && clutchPedal < 0.6 && gear !== 0) {
    events.push('grind');
    return false;
  }
  // a change always passes through an open clutch; into neutral it is instant
  if (gear === 0) {
    s.gear = 0;
    s.pendingGear = 0;
    s.shifting = 0;
  } else {
    s.pendingGear = gear;
    s.gear = 0;
    s.shifting = s.mode === 'manual' && !s.autoClutch ? 0.05 : spec.gearbox.shiftTime;
  }
  events.push('shift');
  return true;
}

export function shiftBy(s: DrivetrainState, spec: TruckSpec, dir: 1 | -1, clutchPedal: number, events: DrivetrainEvent[]): void {
  const cur = s.shifting > 0 ? s.pendingGear : s.gear;
  let next = cur + dir;
  if (next === 0 && cur !== 0) next = 0; // pass through neutral between R and 1
  requestGear(s, spec, next, clutchPedal, events);
}

/** Starter / key. Starting needs neutral or the clutch pressed (or an automatic clutch). */
export function ignition(s: DrivetrainState, clutchPedal: number, events: DrivetrainEvent[]): void {
  if (s.running) {
    s.running = false;
    events.push('stop');
    return;
  }
  const free = s.gear === 0 || clutchPedal > 0.6 || s.mode === 'auto' || s.autoClutch;
  if (!free) {
    events.push('grind');
    return;
  }
  s.cranking = 0.8;
  events.push('start');
}

// ---------------------------------------------------------------- step

/**
 * Advance the drivetrain by dt. Returns events (shift completed, stall, limiter…).
 * Sets s.driveForce: total longitudinal force at the driven tyres, N (+ = forwards).
 */
export function stepDrivetrain(s: DrivetrainState, spec: TruckSpec, input: DrivetrainInput, dt: number, events: DrivetrainEvent[] = []): DrivetrainEvent[] {
  const E = spec.engine;
  const top = spec.gearbox.ratios.length;
  const speedKmh = Math.abs(input.wheelSpeed) * 3.6;

  // ---- starter
  if (s.cranking > 0) {
    s.cranking -= dt;
    s.rpm = Math.min(E.idle, s.rpm + (E.idle * dt) / 0.8);
    if (s.cranking <= 0) {
      s.running = true;
      s.rpm = Math.max(s.rpm, E.idle * 0.85);
    }
  }

  // ---- gear change in progress
  if (s.shifting > 0) {
    s.shifting -= dt;
    // half-way through, the new gear meshes (the clutch is still open)
    if (s.shifting <= 0) {
      s.gear = s.pendingGear;
      s.shifting = 0;
    }
  }

  // ---- automatic gearbox decisions
  if (s.mode === 'auto' && s.running && s.shifting <= 0 && s.gear > 0) {
    const driven = drivenRpm(spec, s.gear, input.wheelSpeed);
    // shift points for a truck diesel; small high-revving engines (the pickups) shift later, in proportion
    const rev = Math.max(1, E.governed / 2600);
    const upAt = (1350 + 600 * input.throttle) * rev;
    const downAt = (850 + 350 * input.throttle) * rev;
    const start = spec.gearbox.autoStartGear;
    if (s.gear < top && driven > upAt) {
      const after = driven * (spec.gearbox.ratios[s.gear] / spec.gearbox.ratios[s.gear - 1]);
      // only if the next gear stays clear of the downshift point (wide-ratio 6-speeds would hunt)
      if (after > Math.max(E.idle + 150, downAt + 100)) requestGear(s, spec, s.gear + 1, 1, events);
    } else if (s.gear > start && driven < downAt) {
      // skip gears when far too slow (coming to a stop)
      let g = s.gear - 1;
      while (g > start && drivenRpm(spec, g, input.wheelSpeed) < downAt) g--;
      requestGear(s, spec, g, 1, events);
    }
  }

  // ---- clutch engagement
  const gearIn = s.gear !== 0 && s.shifting <= 0;
  let target: number;
  if (!gearIn) {
    target = 0;
  } else if (s.mode === 'manual' && !s.autoClutch) {
    // pedal travel: fully free above 70% pressed, fully biting below 25%
    target = clamp((0.7 - input.clutch) / 0.45, 0, 1);
  } else {
    // automatic clutch: closed once the road speed carries the engine above idle;
    // below that it slips in proportion to the revs while the driver asks for drive
    const driven = Math.abs(drivenRpm(spec, s.gear, input.wheelSpeed));
    if (!s.running) target = 0;
    else if (driven >= E.idle + 60) target = 1;
    else if (input.throttle > 0.02) target = clamp((s.rpm - (E.idle + 40)) / 500, 0, 1);
    else target = 0;
  }
  // a real clutch closes over a moment, and lets go faster
  const rate = target > s.engagement ? (s.mode === 'manual' && !s.autoClutch ? 20 : 3.5) : 12;
  s.engagement += clamp(target - s.engagement, -rate * dt, rate * dt);

  // ---- engine torque
  let throttle = s.running && s.cranking <= 0 ? clamp(input.throttle, 0, 1) : 0;
  if (s.shifting > 0 && s.mode !== 'manual') throttle = 0; // automatic: lift during the change
  // speed limiter (80 km/h): fuel fades out over the last 2 km/h
  s.limiting = false;
  if (s.gear > 0 && speedKmh > spec.speedLimit - 2) {
    const k = clamp((spec.speedLimit - speedKmh) / 2, 0, 1);
    if (k < 1 && throttle > 0) s.limiting = true;
    throttle *= k;
  }
  // idle governor holds the engine at idle; top governor and rev limiter cut fuel
  if (s.running && s.cranking <= 0) throttle = Math.max(throttle, clamp((E.idle - s.rpm) / 120, 0, 1) * 0.45);
  throttle *= clamp((E.cutoff - s.rpm) / (E.cutoff - E.governed), 0, 1);
  const full = torqueAt(spec, s.rpm);
  const combustion = s.running ? throttle * full : 0;
  const friction = s.rpm > 1 ? E.frictionA + E.frictionB * s.rpm : 0;
  const net = combustion - friction;

  // ---- clutch coupling
  // Locked: engine and truck accelerate together, so the engine's inertia, reflected through
  // the gearing (I·ratio²/r², tonnes of "mass" in 1st), shares the torque with the truck.
  // Slipping: the clutch passes its full capacity and the engine spins on its own.
  let we = rpmToRad(s.rpm);
  const ratio = gearIn ? totalRatio(spec, s.gear) : 0;
  const wd = gearIn ? (input.wheelSpeed / spec.wheelRadius) * ratio : 0;
  let clutchTorque = 0;
  if (gearIn && s.engagement > 0.001) {
    const cap = spec.clutchCapacity * peakTorque(spec) * s.engagement;
    const m = input.mass ?? spec.mass;
    const J = (E.inertia * ratio * ratio) / (spec.wheelRadius * spec.wheelRadius);
    // what it takes to make the engine follow the wheels (when braking hard, a lot)
    const follow = net - E.inertia * ((wd - s.wdPrev) / dt);
    // an automatic clutch never lets the wheels drag the engine below idle
    const autoClutch = s.mode === 'auto' || s.autoClutch;
    if (s.locked && autoClutch && Math.abs(wd) < rpmToRad(E.idle * 0.8)) s.locked = false;
    if (s.locked) {
      const shared = (net * m) / (m + J);
      if (Math.abs(shared) <= cap && Math.abs(follow) <= cap) {
        clutchTorque = shared;
        we = wd;
      } else {
        s.locked = false;
        clutchTorque = Math.sign(Math.abs(follow) > cap ? follow : shared) * cap;
        we += ((net - clutchTorque) / E.inertia) * dt;
      }
    } else {
      clutchTorque = Math.sign(we - wd) * cap;
      const next = we + ((net - clutchTorque) / E.inertia) * dt;
      if ((we - wd) * (next - wd) <= 0) {
        // speeds met this step: the plates grip
        s.locked = true;
        we = wd;
        clutchTorque = Math.max(-cap, Math.min(cap, (net * m) / (m + J)));
      } else {
        we = next;
      }
    }
  } else {
    s.locked = false;
    we += (net / E.inertia) * dt;
  }
  s.wdPrev = wd;
  if (we < 0) we = 0;
  s.rpm = radToRpm(we);

  // ---- stall: dragged below stall speed by the clutch
  if (s.running && s.cranking <= 0 && s.rpm < E.stall) {
    s.running = false;
    events.push('stall');
  }

  s.driveForce = (clutchTorque * ratio * spec.gearbox.efficiency) / spec.wheelRadius;
  s.load = s.running ? clamp(combustion / Math.max(1, full), 0, 1) : 0;
  if (s.limiting) events.push('limiter');
  return events;
}

/** Gear as shown to the driver: "R", "N", "A3" (automatic) or "3". */
export function gearLabel(s: DrivetrainState): string {
  const g = s.shifting > 0 ? s.pendingGear : s.gear;
  if (g < 0) return 'R';
  if (g === 0) return 'N';
  return s.mode === 'auto' ? `A${g}` : String(g);
}
