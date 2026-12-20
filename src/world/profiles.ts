// Road cross-sections and shared constants of the world pipeline. Kept apart from the pipeline
// itself so the browser can use them without loading the map data.
import type { RoadClass } from '../data/navsari';

export interface RoadProfile {
  /** half the paved width, m */
  half: number;
  /** lanes each way */
  lanes: number;
  laneW: number;
  /** half the median width (divided highways), m */
  median: number;
  divided: boolean;
  /** smallest bend radius the road is smoothed to, m */
  minRadius: number;
}

// half widths must match HALF in tools/realmap/build.py (it keeps parallel roads apart by them)
export const PROFILES: Record<RoadClass, RoadProfile> = {
  nh: { half: 10, lanes: 2, laneW: 3.5, median: 1.5, divided: true, minRadius: 45 },
  major: { half: 6, lanes: 2, laneW: 2.9, median: 0, divided: false, minRadius: 22 },
  sh: { half: 4.75, lanes: 1, laneW: 3.5, median: 0, divided: false, minRadius: 16 },
  // Indian Road Congress widths: district and town roads about 6.5 m; village roads single-lane
  // (3.75 m carriageway with edge strips), driven down the middle
  town: { half: 3.25, lanes: 1, laneW: 3.0, median: 0, divided: false, minRadius: 8 },
  lane: { half: 2.0, lanes: 1, laneW: 1.0, median: 0, divided: false, minRadius: 6 },
};

/** Distance from the centre line to the middle of the left-hand (slow) lane, m. India keeps left. */
export const laneOffset = (p: RoadProfile) => (p.divided ? p.median : 0) + p.laneW * (p.lanes - 0.5);

/** Bigger roads first: nh 4 … lane 0. */
export const RANK: Record<RoadClass, number> = { nh: 4, major: 3, sh: 2, town: 1, lane: 0 };

/** Width of the sloped earth verge beside the paving, m. */
export const VERGE = 1.5;
/** The terrain under and beside a road sits this far below the road surface. */
export const UNDER = 0.35;
/** Road centre-line sample spacing, m. */
export const STEP = 4;

/** Ground classes for the terrain colour. */
export const GROUND = { grass: 0, cropGreen: 1, cropDry: 2, sand: 3, dirt: 4, town: 5, concrete: 6, mud: 7, orchard: 8, park: 9 } as const;
