// Semi-trailers and cargo. Original designs based on what runs out of Hazira and Surat: a 40 ft
// skeletal container trailer and a flatbed. Every number is a starting balance value.
//
// Trailer body frame: origin at the kingpin, on the underside of the coupling plate; +x towards
// the nose (forward), +y up, +z right (same as the truck). Distances "behind" the kingpin are
// negative x.

export type TrailerKind = 'container' | 'flatbed';

export interface TrailerSpec {
  id: string;
  name: string;
  kind: TrailerKind;
  /** empty mass, kg (for a container trailer: chassis plus the empty container) */
  mass: number;
  length: number;
  width: number;
  /** kingpin to the front of the trailer, m */
  kingpinFromNose: number;
  /** coupling plate above the ground when level, m (must match the truck's fifth wheel) */
  plateHeight: number;
  /** top of the load deck above the ground, m */
  deckHeight: number;
  /** height of the bodywork above the deck for collisions (container box, or a low rail) */
  bodyHeight: number;
  /** axle positions, x in the body frame (negative = behind the kingpin) */
  axles: number[];
  track: number;
  wheelRadius: number;
  suspension: { rest: number; travel: number; stiffness: number; compression: number; relaxation: number };
  grip: number;
  /** landing legs: x in the body frame, and half the distance between them */
  legs: { x: number; halfSpacing: number };
  /** service brakes as deceleration of the trailer's own mass, m/s² */
  brakeDecel: number;
  /** extra drag area Cd·A over the truck alone, m² */
  dragArea: number;
  /** empty trailer's centre of mass: x in the body frame, height above the ground */
  com: { x: number; height: number };
}

export interface Cargo {
  id: string;
  name: string;
  /** cargo mass, kg */
  mass: number;
  /** which trailer it rides on (rigid-truck loads ride on the truck) */
  trailer?: TrailerKind;
  /** how a rigid-truck load looks on the bed */
  look?: 'sacks' | 'crates' | 'bales';
  /** centre of the load: x in the trailer frame, and height above the deck */
  com: { x: number; height: number };
  /** damage the cargo takes per unit of impact (fragile cargo is higher) */
  fragility: number;
}

const common = {
  length: 12.5,
  width: 2.5,
  kingpinFromNose: 1.2,
  plateHeight: 1.33,
  axles: [-7.55, -8.9],
  track: 1.86,
  wheelRadius: 0.5,
  suspension: { rest: 0.3, travel: 0.2, stiffness: 60, compression: 4.6, relaxation: 7.2 },
  grip: 1.0,
  legs: { x: -2.6, halfSpacing: 0.95 },
  brakeDecel: 6.0,
};

export const CONTAINER_40: TrailerSpec = {
  ...common,
  id: 'container-40',
  name: '40 ft container trailer',
  kind: 'container',
  mass: 9600,
  deckHeight: 1.5,
  bodyHeight: 2.6,
  dragArea: 2.2,
  com: { x: -5.2, height: 2.2 },
};

export const FLATBED: TrailerSpec = {
  ...common,
  id: 'flatbed-40',
  name: '40 ft flatbed trailer',
  kind: 'flatbed',
  mass: 6800,
  deckHeight: 1.55,
  bodyHeight: 0.25,
  dragArea: 0.8,
  com: { x: -5.4, height: 1.15 },
};

export const TRAILERS: Record<TrailerKind, TrailerSpec> = { container: CONTAINER_40, flatbed: FLATBED };

/** Loads for the test yard: an empty box, a typical Surat load and a heavy Hazira load. */
export const CARGOS: Cargo[] = [
  { id: 'empty', name: 'Empty container', mass: 0, trailer: 'container', com: { x: -5.6, height: 1.3 }, fragility: 0 },
  { id: 'textiles', name: 'Textile bales (Surat)', mass: 12000, trailer: 'container', com: { x: -5.6, height: 1.0 }, fragility: 0.6 },
  { id: 'steel', name: 'Steel coils (Hazira)', mass: 24000, trailer: 'flatbed', com: { x: -5.4, height: 0.75 }, fragility: 0.3 },
];
