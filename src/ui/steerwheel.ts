// The on-screen steering wheel, ported from Rooftop Acres: you grab the rim and turn it
// around its centre (not slide sideways), it turns as far as the lock-to-lock setting allows
// (a real truck wheel is about 720° from one side to the other), and it springs back to
// straight ahead when you let go. Pure model here; ui/touch.ts wires it to pointer events.

/** Wheel turn options, lock to lock, in degrees. */
export const STEER_LOCKS = [90, 180, 360, 720] as const;
export const STEER_LOCK_NAME: Record<number, string> = { 90: 'twitchy', 180: 'quick', 360: 'normal', 720: 'real truck' };
const LOCK_KEY = 'rte.steerLock';

export function loadSteerLock(): number {
  try {
    const v = Number(localStorage.getItem(LOCK_KEY));
    if ((STEER_LOCKS as readonly number[]).includes(v)) return v;
  } catch { /* private mode */ }
  return 720;
}

export function saveSteerLock(v: number): void {
  try { localStorage.setItem(LOCK_KEY, String(v)); } catch { /* private mode */ }
}

/** The next option after `v`, wrapping round. */
export const nextSteerLock = (v: number) => STEER_LOCKS[(STEER_LOCKS.indexOf(v as never) + 1) % STEER_LOCKS.length];

/** Spring-back rate when let go (per second, exponential), as in Rooftop Acres. */
const RETURN = 5;

export class WheelModel {
  /** wheel turn in degrees, clockwise (= steering right) positive */
  deg = 0;
  /** total turning done during the current grab, for telling a tap from a turn */
  travel = 0;
  private held = -1;
  private a = 0;

  constructor(public lock = 720) {}

  /** degrees either way at full lock */
  get half(): number { return this.lock / 2; }
  get holding(): boolean { return this.held !== -1; }
  /** steering −1..1 in the game's sense: positive = left */
  get steer(): number { return -this.deg / this.half; }
  /** true while held or still springing back */
  get active(): boolean { return this.holding || Math.abs(this.deg) > 0.5; }

  /** finger down at screen angle `a` (degrees, clockwise from +x as on a screen) */
  grab(id: number, a: number): boolean {
    if (this.held !== -1) return false;
    this.held = id;
    this.a = a;
    this.travel = 0;
    return true;
  }

  /**
   * Finger moved to angle `a`. Near the hub the angle is meaningless, so the caller passes
   * `nearHub` and the wheel just follows where the finger now is without turning.
   */
  move(id: number, a: number, nearHub = false): void {
    if (id !== this.held) return;
    let d = a - this.a;
    if (d > 180) d -= 360; else if (d < -180) d += 360;
    this.a = a;
    if (nearHub) return;
    this.travel += Math.abs(d);
    this.deg = Math.max(-this.half, Math.min(this.half, this.deg + d));
  }

  release(id: number): boolean {
    if (id !== this.held) return false;
    this.held = -1;
    return true;
  }

  /** per frame: spring back to centre when not held */
  step(dt: number): void {
    if (this.holding) return;
    this.deg += (0 - this.deg) * Math.min(1, dt * RETURN);
    if (Math.abs(this.deg) < 0.05) this.deg = 0;
  }

  setLock(v: number): void {
    this.lock = v;
    this.deg = Math.max(-this.half, Math.min(this.half, this.deg));
  }
}

/** Truck steering wheel: leather rim with grip notches, three spokes, a hub with the RTE badge. */
export function wheelSvg(): string {
  const notches = Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    return `<line x1="${(100 + c * 76).toFixed(1)}" y1="${(100 + s * 76).toFixed(1)}" x2="${(100 + c * 92).toFixed(1)}" y2="${(100 + s * 92).toFixed(1)}"/>`;
  }).join('');
  const spoke = (deg: number) => `<path transform="rotate(${deg} 100 100)" d="M88 100 L80 176 Q100 182 120 176 L112 100 Z"/>`;
  return `<svg viewBox="0 0 200 200" aria-hidden="true">
    <defs>
      <radialGradient id="rte-rim" cx="50%" cy="35%" r="65%"><stop offset="0" stop-color="#5E6166"/><stop offset=".7" stop-color="#2C2E32"/><stop offset="1" stop-color="#18191B"/></radialGradient>
      <linearGradient id="rte-hub" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F4F6F7"/><stop offset=".55" stop-color="#B9C0C6"/><stop offset="1" stop-color="#7C858C"/></linearGradient>
      <linearGradient id="rte-spoke" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#46484C"/><stop offset="1" stop-color="#232427"/></linearGradient>
    </defs>
    <g class="rot">
      <circle cx="100" cy="100" r="84" fill="none" stroke="#0E0F10" stroke-width="27" opacity=".55" transform="translate(0 3)"/>
      <g fill="url(#rte-spoke)" stroke="#151618" stroke-width="2">${spoke(0)}${spoke(122)}${spoke(238)}</g>
      <circle cx="100" cy="100" r="84" fill="none" stroke="url(#rte-rim)" stroke-width="22"/>
      <g stroke="rgba(0,0,0,.42)" stroke-width="2.2" stroke-linecap="round">${notches}</g>
      <path d="M38 64 A76 76 0 0 1 162 64" fill="none" stroke="rgba(255,255,255,.2)" stroke-width="4" stroke-linecap="round"/>
      <rect x="93" y="7" width="14" height="18" rx="4" fill="#E8742A" stroke="#7A3A0E" stroke-width="2"/>
      <circle cx="100" cy="100" r="31" fill="url(#rte-hub)" stroke="#232427" stroke-width="3"/>
      <circle cx="100" cy="100" r="21" fill="#C2561B" stroke="#6E2C08" stroke-width="2"/>
      <text x="100" y="105.5" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="800" font-size="14" fill="#FFF4DE">RTE</text>
    </g>
  </svg>`;
}
