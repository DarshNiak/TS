// Keyboard, gamepad and steering-wheel input, merged into one RawInput per frame plus a
// queue of one-shot actions. Wheels (non-standard gamepads) use a calibration saved by the
// setup screen (ui/wheelsetup.ts), keyed by the device's id.
import type { RawInput } from '../sim/assist';

export type Action =
  | 'parking' | 'ignition' | 'mode' | 'shiftUp' | 'shiftDown' | 'neutral' | 'reverse'
  | 'camera' | 'help' | 'reset' | 'mute' | 'setup' | 'couple' | 'map' | 'garage'
  | `gear${number}`;

/** Calibration of one axis: raw value when released / fully applied. */
export interface AxisCal { axis: number; rest: number; full: number }
export interface WheelCal {
  id: string;
  steer: { axis: number; left: number; right: number };
  throttle: AxisCal;
  brake: AxisCal;
  clutch?: AxisCal;
  shiftUp?: number;
  shiftDown?: number;
}

const CAL_KEY = 'rte.wheels';

export function loadCalibrations(): Record<string, WheelCal> {
  try { return JSON.parse(localStorage.getItem(CAL_KEY) || '{}'); } catch { return {}; }
}
export function saveCalibration(c: WheelCal): void {
  const all = loadCalibrations();
  all[c.id] = c;
  try { localStorage.setItem(CAL_KEY, JSON.stringify(all)); } catch { /* private mode */ }
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
/** Map a raw axis value to 0..1 using its calibration. */
export function axisValue(raw: number, c: AxisCal): number {
  if (c.full === c.rest) return 0;
  return clamp01((raw - c.rest) / (c.full - c.rest));
}
/** Steering −1 (right) .. +1 (left) from a calibrated wheel axis. */
export function steerValue(raw: number, s: WheelCal['steer']): number {
  const mid = (s.left + s.right) / 2;
  const half = (s.left - s.right) / 2;
  if (half === 0) return 0;
  return Math.max(-1, Math.min(1, (raw - mid) / half));
}
const dead = (x: number, d = 0.08) => (Math.abs(x) < d ? 0 : (x - Math.sign(x) * d) / (1 - d));

const KEY_ACTIONS: Record<string, Action> = {
  Space: 'parking', KeyI: 'ignition', KeyT: 'mode', KeyE: 'shiftUp', KeyQ: 'shiftDown',
  KeyN: 'neutral', KeyR: 'reverse', KeyC: 'camera', KeyH: 'help', Home: 'reset', Backspace: 'reset',
  KeyM: 'mute', KeyK: 'setup', KeyF: 'couple', Enter: 'couple', Tab: 'map', KeyG: 'garage',
  Digit1: 'gear1', Digit2: 'gear2', Digit3: 'gear3', Digit4: 'gear4', Digit5: 'gear5',
  Digit6: 'gear6', Digit7: 'gear7', Digit8: 'gear8', Digit9: 'gear9',
};

/** State of the on-screen touch controls (ui/touch.ts writes it). */
export interface TouchState {
  /** a finger is on the steering wheel */
  steering: boolean;
  /** -1 right .. +1 left */
  steer: number;
  accel: boolean;
  brake: boolean;
  /** tilt steering −1..1 when switched on, else null */
  tilt: number | null;
}

export class Input {
  readonly touch: TouchState = { steering: false, steer: 0, accel: false, brake: false, tilt: null };
  private tAccel = 0;
  private tBrake = 0;
  private keys = new Set<string>();
  private actions: Action[] = [];
  private kAccel = 0;
  private kBrake = 0;
  private kClutch = 0;
  private padPrev = new Map<number, boolean[]>();
  /** what was used last, for the help text */
  lastDevice: 'keyboard' | 'gamepad' | 'wheel' | 'touch' = 'keyboard';
  cals = loadCalibrations();
  /** while the wheel setup screen is open, game input pauses */
  paused = false;

  constructor(target: Window = window) {
    target.addEventListener('keydown', (e) => {
      if (this.paused) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Tab'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      this.lastDevice = 'keyboard';
      if (!e.repeat && KEY_ACTIONS[e.code]) this.actions.push(KEY_ACTIONS[e.code]);
    });
    target.addEventListener('keyup', (e) => this.keys.delete(e.code));
    target.addEventListener('blur', () => this.keys.clear());
  }

  private down(...codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }

  /** Queue a one-shot action (on-screen buttons). */
  push(a: Action): void {
    if (!this.paused) this.actions.push(a);
  }

  /** One-shot actions since the last call. */
  takeActions(): Action[] {
    return this.actions.splice(0);
  }

  /** Sample all devices. Call once per frame. */
  read(dt: number): RawInput {
    // keyboard pedals ramp like a foot, not a switch
    const ramp = (cur: number, on: boolean, up: number, downRate: number) => clamp01(cur + (on ? up : -downRate) * dt);
    this.kAccel = ramp(this.kAccel, this.down('KeyW', 'ArrowUp'), 2.5, 6);
    this.kBrake = ramp(this.kBrake, this.down('KeyS', 'ArrowDown'), 3, 8);
    this.kClutch = ramp(this.kClutch, this.down('ShiftLeft', 'ShiftRight'), 6, 3);
    let steer = (this.down('KeyA', 'ArrowLeft') ? 1 : 0) - (this.down('KeyD', 'ArrowRight') ? 1 : 0);
    let analog = false;
    let accel = this.kAccel, brake = this.kBrake, clutch = this.kClutch;
    // on-screen pedals ramp like the keyboard; the on-screen wheel is analog
    const t = this.touch;
    this.tAccel = ramp(this.tAccel, t.accel, 2.5, 6);
    this.tBrake = ramp(this.tBrake, t.brake, 3, 8);
    accel = Math.max(accel, this.tAccel);
    brake = Math.max(brake, this.tBrake);
    // the on-screen wheel turns like a real one (90–720° lock to lock), so it steers directly
    if (t.steering) { steer = t.steer; analog = true; }
    // tilt is a real analog wheel; a thumb on the on-screen wheel overrides it
    else if (t.tilt !== null && this.lastDevice !== 'wheel' && this.lastDevice !== 'gamepad') { steer = t.tilt; analog = true; }
    if (t.steering || t.accel || t.brake) this.lastDevice = 'touch';

    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const cal = this.cals[p.id];
      const prev = this.padPrev.get(p.index) ?? [];
      const pressed = p.buttons.map((b) => b.pressed);
      const edge = (i: number | undefined) => i !== undefined && pressed[i] && !prev[i];
      if (cal) {
        const s = steerValue(p.axes[cal.steer.axis] ?? 0, cal.steer);
        const th = axisValue(p.axes[cal.throttle.axis] ?? cal.throttle.rest, cal.throttle);
        const br = axisValue(p.axes[cal.brake.axis] ?? cal.brake.rest, cal.brake);
        const cl = cal.clutch ? axisValue(p.axes[cal.clutch.axis] ?? cal.clutch.rest, cal.clutch) : 0;
        if (Math.abs(s) > 0.02 || th > 0.02 || br > 0.02) this.lastDevice = 'wheel';
        if (this.lastDevice === 'wheel') {
          steer = s; analog = true;
          accel = Math.max(accel, th); brake = Math.max(brake, br); clutch = Math.max(clutch, cl);
        }
        if (edge(cal.shiftUp)) this.actions.push('shiftUp');
        if (edge(cal.shiftDown)) this.actions.push('shiftDown');
      } else if (p.mapping === 'standard') {
        const sx = dead(p.axes[0] ?? 0);
        const rt = p.buttons[7]?.value ?? 0, lt = p.buttons[6]?.value ?? 0;
        if (Math.abs(sx) > 0 || rt > 0.05 || lt > 0.05) this.lastDevice = 'gamepad';
        if (this.lastDevice === 'gamepad') {
          steer = -sx; analog = true; // stick right = steer right (negative)
          accel = Math.max(accel, rt); brake = Math.max(brake, lt);
        }
        if (edge(5)) this.actions.push('shiftUp');
        if (edge(4)) this.actions.push('shiftDown');
        if (edge(2)) this.actions.push('parking');
        if (edge(3)) this.actions.push('camera');
        if (edge(1)) this.actions.push('ignition');
        if (edge(8)) this.actions.push('mode');
        if (edge(9)) this.actions.push('help');
        if (edge(0)) this.actions.push('couple'); // A
      }
      this.padPrev.set(p.index, pressed);
    }
    if (this.paused) return { steer: 0, steerAnalog: false, accel: 0, brake: 0, clutch: 0 };
    return { steer, steerAnalog: analog, accel, brake, clutch };
  }
}
