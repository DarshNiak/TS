// Geometry of the M0 oval, as pure functions (used by the sim and by the renderer).
// World axes: x east, z south, y up (three.js convention). Track centre at the origin;
// straights run along x. Travel is anticlockwise seen from above, keeping left as in India.

export interface OvalSpec {
  straight: number;
  radius: number;
}

export interface TrackPoint {
  x: number;
  z: number;
  /** Heading in radians: 0 = +x, increasing towards -z (anticlockwise from above). */
  heading: number;
}

export function ovalLength(t: OvalSpec): number {
  return 2 * t.straight + 2 * Math.PI * t.radius;
}

/**
 * Point on the centre line at distance `s` along it, offset sideways by `offset`
 * (positive = to the left of travel; on this anticlockwise oval that is towards the inside).
 * s = 0 is the middle of the near (+z) straight, heading +x.
 */
export function ovalPoint(t: OvalSpec, s: number, offset = 0): TrackPoint {
  const L = ovalLength(t);
  let d = ((s % L) + L) % L;
  const h = t.straight / 2;
  const r = t.radius;
  const arc = Math.PI * r;
  let x: number, z: number, heading: number;

  if (d < h) {
    // near straight, second half: z = +r, heading +x
    x = d; z = r; heading = 0;
  } else if ((d -= h) < arc) {
    // east bend, turning from +x to -x through -z
    const a = d / r;
    x = h + r * Math.sin(a); z = r * Math.cos(a); heading = a;
  } else if ((d -= arc) < t.straight) {
    // far straight: z = -r, heading -x
    x = h - d; z = -r; heading = Math.PI;
  } else if ((d -= t.straight) < arc) {
    // west bend, back to +x through +z
    const a = d / r;
    x = -h - r * Math.sin(a); z = -r * Math.cos(a); heading = Math.PI + a;
  } else {
    // near straight, first half
    d -= arc;
    x = -h + d; z = r; heading = 2 * Math.PI;
  }
  heading = heading % (2 * Math.PI);
  // forward = (cos h, -sin h) in (x, z); left of travel seen from above = (-sin h, -cos h)
  return { x: x - Math.sin(heading) * offset, z: z - Math.cos(heading) * offset, heading };
}
