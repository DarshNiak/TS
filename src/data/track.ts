// M0 test track: a flat oval with two straights and two half-circle bends.
// Every number is a starting value; tune here, not in logic.
export const TRACK = {
  /** Length of each straight, metres. */
  straight: 400,
  /** Radius of each bend, measured to the centre line, metres. */
  radius: 80,
  /** Lanes each way. Indian NH standard lane is 3.5 m. */
  lanes: 2,
  laneWidth: 3.5,
  /** Paved shoulder on each side, metres. */
  shoulder: 1.5,
  /** Centre-line dash and gap, metres (IRC road-marking style 3 m / 4.5 m). */
  dash: 3,
  gap: 4.5,
  /** Size of the grass ground square, metres. */
  ground: 10000,
} as const;
