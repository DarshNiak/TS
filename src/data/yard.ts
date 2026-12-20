// The test depot in the infield of the oval. World axes: x east, z south. Headings: 0 = +x,
// increasing anticlockwise from above (−π/2 faces +z, south).
// Bays are along the north wall; a trailer reverses in tail first and ends nose-out (south).

export interface Bay { id: string; x: number; z0: number; z1: number }

export const YARD = {
  /** concrete pad */
  pad: { x0: -90, x1: 90, z0: -58, z1: 52 },
  /** apron joining the pad to the inside lane of the near straight */
  apron: { x0: -10, x1: 10, z0: 52, z1: 72 },
  /** where each job's trailer waits: kingpin position and heading */
  pickup: { x: -40, z: 18, heading: 0 },
  /** truck start: fifth wheel this far ahead of the kingpin, same heading */
  startGap: 14,
  /** delivery bays: centre x, from the back wall (z0) to the mouth (z1) */
  bayWidth: 4.2,
  bays: [
    { id: 'B1', x: 22, z0: -55, z1: -39 },
    { id: 'B2', x: 30, z0: -55, z1: -39 },
    { id: 'B3', x: 38, z0: -55, z1: -39 },
  ] as Bay[],
  /** bay wall: height, thickness */
  wall: { height: 1.4, thickness: 0.4 },
  /** bollards along each bay line: radius, height, spacing back from the wall */
  bollard: { radius: 0.15, height: 1.0, along: [1.5, 6, 10.5] },
  /** a trailer counts as parked if it points within this of nose-out, radians */
  angleTolerance: (8 * Math.PI) / 180,
  /** and every corner is inside the bay with this much slack, m */
  slack: 0.25,
} as const;

/** Heading of a trailer parked nose-out in a bay (facing south, +z). */
export const BAY_HEADING = -Math.PI / 2;
