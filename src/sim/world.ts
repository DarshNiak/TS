// The M0 sim state: a clock and a pace car lapping the oval. Deterministic: it only
// changes in step(), by fixed dt. Later milestones grow this into the company state.
import { PACE_CAR, TRACK } from '../data/track';
import { ovalLength, ovalPoint, type TrackPoint } from './track';

export interface SimState {
  tick: number;
  /** Pace car's distance along the centre line, metres, kept in [0, lap). */
  paceS: number;
}

export function newSim(): SimState {
  return { tick: 0, paceS: 0 };
}

const LAP = ovalLength(TRACK);
const PACE_MS = PACE_CAR.speed / 3.6;

export function step(s: SimState, dt: number): void {
  s.tick++;
  s.paceS = (s.paceS + PACE_MS * dt) % LAP;
}

/** Sideways offset of the pace car's lane centre from the centre line (left = positive). */
export const PACE_OFFSET = (PACE_CAR.lane + 0.5) * TRACK.laneWidth;

/**
 * Pace car pose between the previous and current sim states.
 * `prevS` is the pace car distance before the last step; handles wrap-around at the lap line.
 */
export function pacePose(prevS: number, s: number, alpha: number): TrackPoint {
  let d = s - prevS;
  if (d < -LAP / 2) d += LAP;
  return ovalPoint(TRACK, prevS + d * alpha, PACE_OFFSET);
}
