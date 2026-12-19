// Turns what the player presses into truck controls and gearbox commands.
// - Automatic: W/RT drives, S/LT brakes. Stopped and still holding brake for a moment selects
//   reverse; then S drives backwards and W brakes (and holding W while stopped goes back to D).
// - Manual: pedals as they are; gears chosen by the player (number keys, shifter, paddles).
// - Keyboard steering is digital, so it is eased and narrowed with speed; analog steering
//   (gamepad, wheel) passes through.
import type { TruckSpec } from '../data/trucks';
import { ignition, requestGear, shiftBy, type DrivetrainEvent } from './drivetrain';
import type { DriveControls, Truck } from './truck';

export interface RawInput {
  /** -1 right .. +1 left */
  steer: number;
  /** true when steer comes from a stick or wheel */
  steerAnalog: boolean;
  accel: number;
  brake: number;
  clutch: number;
}

export type Command =
  | { k: 'gear'; gear: number }
  | { k: 'shift'; dir: 1 | -1 }
  | { k: 'parking' }
  | { k: 'ignition' }
  | { k: 'mode' };

export type Direction = 1 | -1;

const REVERSE_HOLD = 0.5; // s of brake at a standstill before automatic reverse engages
const STOPPED = 0.4; // m/s

export class DriverAssist {
  dir: Direction = 1;
  parkingBrake = true;
  private hold = 0;
  private steer = 0;

  constructor(private spec: TruckSpec) {}

  /** Apply one-shot commands (key presses) to the truck. */
  command(truck: Truck, c: Command, clutchPedal: number, events: DrivetrainEvent[]): void {
    const d = truck.dt;
    switch (c.k) {
      case 'parking':
        this.parkingBrake = !this.parkingBrake;
        events.push(this.parkingBrake ? 'shift' : 'stop'); // (sound cue only)
        break;
      case 'ignition':
        ignition(d, clutchPedal, events);
        break;
      case 'mode':
        // auto → manual (auto clutch) → manual (clutch pedal) → auto
        if (d.mode === 'auto') { d.mode = 'manual'; d.autoClutch = true; }
        else if (d.autoClutch) { d.autoClutch = false; }
        else { d.mode = 'auto'; d.autoClutch = true; if (d.gear < 0) this.dir = -1; else this.dir = 1; }
        break;
      case 'gear':
        if (d.mode === 'manual') requestGear(d, this.spec, c.gear, clutchPedal, events);
        break;
      case 'shift':
        if (d.mode === 'manual') shiftBy(d, this.spec, c.dir, clutchPedal, events);
        else if (c.dir < 0 && Math.abs(truck.speed) < STOPPED) this.setDir(truck, this.dir === 1 ? -1 : 1, events);
        break;
    }
  }

  private setDir(truck: Truck, dir: Direction, events: DrivetrainEvent[]): void {
    this.dir = dir;
    requestGear(truck.dt, this.spec, dir > 0 ? this.spec.gearbox.autoStartGear : -1, 1, events);
  }

  /** Continuous controls for one fixed step. */
  controls(truck: Truck, raw: RawInput, dt: number, events: DrivetrainEvent[]): DriveControls {
    const d = truck.dt;
    const v = truck.speed;
    let throttle = raw.accel;
    let brake = raw.brake;

    if (d.mode === 'auto') {
      // direction swap at a standstill
      const reversePedal = this.dir === 1 ? raw.brake : raw.accel;
      const forwardPedal = this.dir === 1 ? raw.accel : raw.brake;
      if (Math.abs(v) < STOPPED && reversePedal > 0.5 && forwardPedal < 0.05) {
        this.hold += dt;
        if (this.hold >= REVERSE_HOLD) {
          this.setDir(truck, this.dir === 1 ? -1 : 1, events);
          this.hold = 0;
        }
      } else this.hold = 0;
      if (this.dir === -1) { throttle = raw.brake; brake = raw.accel; }
      // drive engaged as soon as the player asks to move
      const want = this.dir > 0 ? this.spec.gearbox.autoStartGear : -1;
      const engaged = d.shifting > 0 ? d.pendingGear : d.gear;
      if (throttle > 0.02 && (engaged === 0 || Math.sign(engaged) !== this.dir)) requestGear(d, this.spec, want, 1, events);
      // rolling the wrong way: the brake pedal is what stops it
      if (throttle > 0.02 && Math.sign(v) === -this.dir && Math.abs(v) > 1) { brake = Math.max(brake, throttle); throttle = 0; }
    }

    // steering
    if (raw.steerAnalog) {
      this.steer = raw.steer;
    } else {
      const speedK = 1 - 0.7 * Math.min(1, Math.abs(v) / 22); // narrower at speed
      const target = raw.steer * speedK;
      const rate = target === 0 || Math.sign(target) !== Math.sign(this.steer) ? 2.6 : 1.5;
      this.steer += Math.max(-rate * dt, Math.min(rate * dt, target - this.steer));
    }

    return { steer: this.steer, throttle, brake, clutch: raw.clutch, parkingBrake: this.parkingBrake };
  }

  get steerNow(): number {
    return this.steer;
  }
}
