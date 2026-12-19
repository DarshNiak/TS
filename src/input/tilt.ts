// Tilt steering: turn the phone like a steering wheel.
//
// The browser reports the phone's orientation as Euler angles (beta, gamma, in degrees; the
// same convention on iOS and Android). From them we take the direction of "up" in the phone's
// own frame, which does not depend on the compass heading and stays well defined near the
// angles where the Euler angles themselves jump (phone held upright in landscape). The steering
// angle is how far that "up" leans away from the top edge of the screen as the player sees it,
// so it works whichever way round the phone is held and however far it is tilted back.

const D = Math.PI / 180;

/**
 * Wheel angle in radians, positive = turned left (anticlockwise as the player sees the screen),
 * or null when the phone lies too flat to tell.
 * @param screenAngle screen.orientation.angle: 0 portrait, 90 or 270 landscape
 */
export function tiltAngle(beta: number, gamma: number, screenAngle: number): number | null {
  const b = beta * D, g = gamma * D;
  // world "up" in device coordinates (x right, y top, z out of the screen, portrait)
  const ux = -Math.sin(g) * Math.cos(b);
  const uy = Math.sin(b);
  // the screen's right and up directions in device coordinates
  const a = ((Math.round(screenAngle / 90) % 4) + 4) % 4;
  const [rx, ry, tx, ty] = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]][a];
  const sx = ux * rx + uy * ry; // up, seen on screen: rightwards
  const sy = ux * tx + uy * ty; //                    upwards
  if (Math.hypot(sx, sy) < 0.25) return null; // lying nearly flat
  return Math.atan2(sx, sy);
}

/** Map a wheel angle (relative to the centre) to steering −1..1, softer near the centre. */
export function tiltSteer(angle: number, fullLock = 35 * D, dead = 1.5 * D): number {
  const m = Math.max(0, Math.abs(angle) - dead) / (fullLock - dead);
  return Math.sign(angle) * Math.min(1, m) ** 1.4;
}

export class TiltSensor {
  /** steering −1..1 (left positive), or null while off or unreadable */
  value: number | null = null;
  on = false;
  private centre = 0;
  private angle: number | null = null;
  private smooth = 0;
  private last = 0;
  private handler = (e: DeviceOrientationEvent) => this.read(e);

  /** Must be called from a click or touchend (iOS asks for permission). Resolves false if refused. */
  async start(): Promise<boolean> {
    const DOE = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
    if (!DOE) return false;
    if (typeof DOE.requestPermission === 'function') {
      try { if ((await DOE.requestPermission()) !== 'granted') return false; } catch { return false; }
    }
    this.on = true;
    this.angle = null;
    this.centre = 0;
    window.addEventListener('deviceorientation', this.handler);
    return true;
  }

  stop(): void {
    this.on = false;
    this.value = null;
    window.removeEventListener('deviceorientation', this.handler);
  }

  /** Take the current hold as straight ahead. */
  recentre(): void {
    if (this.angle !== null) { this.centre = this.angle; this.smooth = 0; }
  }

  private read(e: DeviceOrientationEvent): void {
    if (e.beta === null || e.gamma === null) return;
    const scr = (screen.orientation && screen.orientation.angle) ?? ((window as unknown as { orientation?: number }).orientation ?? 0);
    const a = tiltAngle(e.beta, e.gamma, scr);
    if (a === null) return;
    // first reading: if the phone is held roughly level, that is the centre
    if (this.angle === null) this.centre = Math.abs(a) < 25 * D ? a : 0;
    this.angle = a;
    let rel = a - this.centre;
    if (rel > Math.PI) rel -= 2 * Math.PI;
    if (rel < -Math.PI) rel += 2 * Math.PI;
    const now = performance.now();
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    // light smoothing against sensor jitter (about 60 ms)
    this.smooth += (tiltSteer(rel) - this.smooth) * (dt > 0 ? 1 - Math.exp(-dt / 0.06) : 1);
    this.value = this.smooth;
  }
}
