// One player's driving session in the test yard: the physics world, the truck and its driver
// assists, the job's trailer and the fifth wheel, damage, and the job loop (couple the trailer
// at the pick-up, reverse it into the marked bay, set the parking brake). Deterministic: it
// changes only in step(), by fixed dt, from the inputs given.
import { CARGOS, TRAILERS, type Cargo } from '../data/trailers';
import type { TruckSpec } from '../data/trucks';
import { YARD, type Bay } from '../data/yard';
import { DriverAssist, type Command, type RawInput } from './assist';
import { impact, jackknife, newDamage, powerFactor, type DamageState } from './damage';
import type { DrivetrainEvent } from './drivetrain';
import { canCouple, Hitch, type CoupleCheck, type HitchEvent } from './hitch';
import { createWorld, GROUND_Y, RAPIER } from './physics';
import { Trailer } from './trailer';
import { IMPACT_THRESHOLD, Truck, type DriveControls } from './truck';
import { checkBay, createYard, type BayCheck } from './yard';

export type SessionCommand = Command | { k: 'couple' } | { k: 'nextJob' };
export type GameEvent = DrivetrainEvent | HitchEvent | 'impact' | 'delivered' | 'nextJob' | 'cannotCouple';

export type Stage = 'pickup' | 'deliver' | 'delivered';

export interface JobResult { seconds: number; cargoDamage: number; offset: number; angleOff: number }

export interface Job {
  n: number;
  cargo: Cargo;
  bay: Bay;
  stage: Stage;
  startTick: number;
  result: JobResult | null;
}

const STOPPED = 0.3; // m/s

export class Session {
  readonly world: RAPIER.World;
  readonly truck: Truck;
  readonly assist: DriverAssist;
  readonly hitch: Hitch;
  trailer: Trailer;
  readonly damage: DamageState = newDamage();
  job: Job;
  tick = 0;
  /** controls used in the last step (for lights and sound) */
  controls: DriveControls = { steer: 0, throttle: 0, brake: 0, clutch: 0, parkingBrake: true };
  /** latest checks, for the HUD */
  couple: CoupleCheck | null = null;
  bayCheck: BayCheck | null = null;
  private queue = new RAPIER.EventQueue(true);
  private truckColliders: Set<number>;

  /**
   * `map`: the depot stands in the Navsari map and the ground comes from map tiles (streamed in
   * by src/world/stream.ts); otherwise the yard sits on an endless flat test ground.
   */
  constructor(readonly spec: TruckSpec, readonly dt: number, firstJob = 0, readonly map = false) {
    this.world = createWorld(dt, !map);
    createYard(this.world, map);
    this.truck = new Truck(this.world, spec, this.truckStart());
    this.truckColliders = new Set(this.truck.colliders.map((c) => c.handle));
    this.assist = new DriverAssist(spec);
    this.hitch = new Hitch(this.world, this.truck);
    this.job = this.makeJob(firstJob);
    this.trailer = this.spawnTrailer(this.job.cargo);
  }

  private truckStart() {
    const p = YARD.pickup, fx = this.spec.fifthWheel.x;
    const gap = YARD.startGap - fx;
    return { x: p.x + gap * Math.cos(p.heading), z: p.z - gap * Math.sin(p.heading), heading: p.heading, groundY: GROUND_Y };
  }

  private makeJob(n: number): Job {
    return { n, cargo: CARGOS[n % CARGOS.length], bay: YARD.bays[(n + 1) % YARD.bays.length], stage: 'pickup', startTick: this.tick, result: null };
  }

  private spawnTrailer(cargo: Cargo): Trailer {
    const p = YARD.pickup;
    return new Trailer(this.world, TRAILERS[cargo.trailer], cargo, { x: p.x, z: p.z, heading: p.heading, groundY: GROUND_Y });
  }

  /** Put the truck back at the start (and the job's trailer back at the pick-up if not delivered). */
  reset(): void {
    this.hitch.release();
    const p = YARD.pickup;
    if (this.job.stage !== 'delivered') {
      this.trailer.reset({ x: p.x, z: p.z, heading: p.heading, groundY: GROUND_Y });
      this.job.stage = 'pickup';
    }
    this.truck.reset(this.truckStart());
    this.assist.parkingBrake = true;
  }

  /** Move the truck somewhere else in the map (debugging and tests); the trailer stays behind. */
  teleport(x: number, z: number, heading: number, groundY: number): void {
    this.hitch.release();
    if (this.job.stage === 'deliver') this.job.stage = 'pickup';
    this.truck.reset({ x, z, heading, groundY });
  }

  /** One fixed step. `commands` are this step's key presses. */
  step(raw: RawInput, commands: SessionCommand[], events: GameEvent[] = []): GameEvent[] {
    const dt = this.dt;
    this.tick++;
    const de = events as DrivetrainEvent[];
    for (const c of commands) {
      if (c.k === 'couple') this.toggleCouple(events);
      else if (c.k === 'nextJob') this.nextJob(events);
      else this.assist.command(this.truck, c, raw.clutch, de);
    }
    this.truck.power = powerFactor(this.damage);
    const controls = this.assist.controls(this.truck, raw, dt, de);
    this.controls = controls;
    const closing = this.hitch.step(dt, events as HitchEvent[]);
    if (closing > 0) jackknife(this.damage, closing, this.job.cargo.fragility);
    this.trailer.step(controls.brake, this.hitch.coupled, dt);
    this.truck.step(controls, dt, de);
    this.world.step(this.queue);
    this.queue.drainContactForceEvents((e) => {
      const over = e.totalForceMagnitude() - IMPACT_THRESHOLD;
      if (over <= 0) return;
      const onTruck = this.truckColliders.has(e.collider1()) || this.truckColliders.has(e.collider2());
      const tb = this.trailer.box.handle;
      const onTrailer = e.collider1() === tb || e.collider2() === tb;
      if (!onTruck && !onTrailer) return;
      impact(this.damage, over, dt, onTruck ? 'truck' : 'trailer', this.job.cargo.fragility);
      if (!events.includes('impact')) events.push('impact');
    });
    this.updateJob(events);
    return events;
  }

  private toggleCouple(events: GameEvent[]): void {
    if (this.hitch.coupled) {
      if (this.hitch.uncouple(events as HitchEvent[]) && this.job.stage === 'deliver') this.job.stage = 'pickup';
      return;
    }
    if (this.job.stage === 'delivered') return;
    if (this.hitch.couple(this.trailer, events as HitchEvent[])) this.job.stage = 'deliver';
    else events.push('cannotCouple');
  }

  private updateJob(events: GameEvent[]): void {
    const j = this.job;
    this.couple = !this.hitch.coupled && j.stage === 'pickup' ? canCouple(this.truck, this.trailer) : null;
    this.bayCheck = this.hitch.coupled ? checkBay(j.bay, this.trailer.corners(), this.trailer.heading()) : null;
    if (j.stage !== 'deliver' || !this.bayCheck) return;
    const b = this.bayCheck;
    if (b.inside && b.aligned && Math.abs(this.truck.speed) < STOPPED && this.assist.parkingBrake) {
      j.stage = 'delivered';
      j.result = { seconds: (this.tick - j.startTick) * this.dt, cargoDamage: this.damage.cargo, offset: b.offset, angleOff: b.angleOff };
      events.push('delivered');
    }
  }

  /** After a delivery: drop the trailer where it is, clear it away, and set up the next job. */
  nextJob(events: GameEvent[] = []): void {
    if (this.job.stage !== 'delivered') return;
    this.hitch.release();
    this.trailer.remove(this.world);
    this.damage.cargo = 0;
    this.job = this.makeJob(this.job.n + 1);
    this.trailer = this.spawnTrailer(this.job.cargo);
    events.push('nextJob');
  }
}
