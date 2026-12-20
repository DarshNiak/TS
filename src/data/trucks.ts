// Truck specifications. Original designs modelled on Indian truck types; every number is a
// starting balance value (tune here, not in logic). Units: SI unless the name says otherwise.

export interface TorquePoint { rpm: number; nm: number }

/** Open cargo body of a rigid truck, in body x (forward from the centre of mass) and height above the ground. */
export interface CargoBed {
  x0: number; x1: number;
  /** load floor above the ground, m */
  floor: number;
  /** height of the sides above the floor, m */
  sides: number;
  width: number;
  /** painted wooden planks (the classic Indian goods body), a plain steel body, or a pickup's painted drop sides with a ladder frame behind the cab */
  style: 'wood' | 'steel' | 'drop';
}

/** How the model looks: cab colours and placement. The cab shape is one design moved and narrowed to fit. */
export interface TruckLook {
  paint: number;
  /** stripe, crown and trim colour */
  accent: number;
  /** cab front face, body x, m (the reference cab's is 3.15) */
  cabFront: number;
  /** move the whole cab up or down from the reference height, m */
  cabLift: number;
  /** half the cab width, m (reference 1.225) */
  cabHalf: number;
  /** a painted "crown" on the body front, over the cab roof (classic Indian goods trucks) */
  crown: boolean;
  /**
   * a small pickup's own cab instead of the truck cab: tall and short, a raked windscreen,
   * the front wheels under the doors. depth: front face to back wall; roof: height above the
   * ground; nose: length of a short bonnet in front of the windscreen (0 for a flat front). m.
   */
  mini?: { depth: number; roof: number; nose: number };
  /** single rear tyres (small pickups) instead of duals */
  singleRear?: boolean;
}

export interface TruckSpec {
  id: string;
  name: string;
  /** tractor unit (pulls a semi-trailer) or rigid (carries the load on its own chassis) */
  kind: 'tractor' | 'rigid';
  /** one line for the garage */
  blurb: string;
  /** rigid trucks: most cargo it may carry, kg (0 for a tractor) */
  payload: number;
  /** rigid trucks: the cargo body */
  bed?: CargoBed;
  look: TruckLook;
  /** kerb mass with fuel and driver, kg */
  mass: number;
  /** overall box used for the inertia: length, height, width (m) */
  body: { length: number; height: number; width: number };
  /**
   * Collision boxes in body x (forward from the centre of mass) and height above the ground.
   * The chassis stays low behind the cab so the truck can back under a trailer.
   */
  colliders: { x0: number; x1: number; h0: number; h1: number; width: number }[];
  /** fifth-wheel coupling (tractor units only): x from the centre of mass, plate height above the ground, m */
  fifthWheel?: { x: number; height: number };
  /** height of the centre of mass above the ground at rest, m */
  comHeight: number;
  /** axle positions along the truck from the centre of mass (+ forward), m */
  frontAxle: number;
  /** centre of the rear axle group (used for the steering geometry) */
  rearAxle: number;
  /** the rear axles themselves: one, or two for a tandem (10-wheeler); dual tyres unless look.singleRear */
  rearAxles: number[];
  /** how many of the rear axles are driven (4x2 / 6x2: 1, 6x4: 2) */
  drivenAxles: number;
  /** distance between left and right wheel centres, m */
  track: number;
  wheelRadius: number;
  suspension: { rest: number; travel: number; stiffness: number; compression: number; relaxation: number };
  /** tyre-road friction coefficient (dry asphalt) */
  grip: number;
  /** largest front-wheel angle, radians */
  maxSteer: number;
  engine: {
    idle: number;
    /** governor starts cutting fuel here */
    governed: number;
    /** no fuel at all from here (rev limiter) */
    cutoff: number;
    /** below this with the clutch in gear, the engine stalls */
    stall: number;
    torque: TorquePoint[];
    /** rotating inertia of engine + flywheel, kg m² */
    inertia: number;
    /** internal friction and pumping loss: a + b·rpm (N m); this is the engine brake */
    frictionA: number;
    frictionB: number;
  };
  gearbox: {
    /** forward ratios, 1st first */
    ratios: number[];
    reverse: number;
    finalDrive: number;
    efficiency: number;
    /** how long the clutch stays open for a change, s */
    shiftTime: number;
    /** gear the automatic pulls away in (unloaded) */
    autoStartGear: number;
  };
  /** clutch torque capacity as a multiple of peak engine torque */
  clutchCapacity: number;
  /** total service-brake force as deceleration of the unloaded truck, m/s² */
  brakeDecel: number;
  /** share of braking on the front axle */
  brakeFront: number;
  /** drag area Cd·A, m² */
  dragArea: number;
  /** rolling-resistance coefficient */
  rolling: number;
  /** road speed limiter (Indian trucks: 80 km/h), km/h */
  speedLimit: number;
}

/** Back wall of the cab, body x. */
export const cabRear = (s: TruckSpec): number => s.look.cabFront - (s.look.mini ? s.look.mini.depth : 2.15);

/**
 * Side outline of a pickup's small cab (body x, height above the ground), with the front
 * wheel arch cut out, plus the foot and top of the windscreen and the door sill height.
 */
export function miniCabProfile(s: TruckSpec): { pts: [number, number][]; hood: [number, number]; top: [number, number]; sill: number } {
  const m = s.look.mini!, f = s.look.cabFront, R = m.roof, rear = f - m.depth;
  const sill = s.wheelRadius + 0.18;
  // front face, the short bonnet (if any), the raked windscreen, the roof, the back wall
  const pts: [number, number][] = [[f, sill], [f - 0.03, m.nose > 0 ? 0.95 : 1.02]];
  const hood: [number, number] = [f - 0.03 - m.nose, m.nose > 0 ? 1.08 : 1.02];
  if (m.nose > 0) pts.push(hood);
  const top: [number, number] = [hood[0] - 0.34, R - 0.07];
  pts.push(top, [top[0] - 0.12, R], [rear + 0.05, R], [rear, R - 0.05], [rear, sill]);
  // along the sill to the front wheel arch, over the wheel and on to the front
  const ar = s.wheelRadius + 0.07, cy = s.wheelRadius, a = Math.asin(Math.min(1, (sill - cy) / ar));
  for (let i = 0; i <= 12; i++) {
    const t = Math.PI - a - (i / 12) * (Math.PI - 2 * a);
    pts.push([s.frontAxle + Math.cos(t) * ar, cy + Math.sin(t) * ar]);
  }
  return { pts, hood, top, sill };
}

/** "RTE Sarathi 4x2": a cab-over tractor unit, right-hand drive, 6-cylinder turbo diesel, 9-speed. */
export const SARATHI: TruckSpec = {
  id: 'sarathi-4x2',
  name: 'RTE Sarathi 4x2',
  kind: 'tractor',
  blurb: 'Tractor unit for 40 ft trailers · 9-speed · 280 hp',
  payload: 0,
  look: { paint: 0xe8742a, accent: 0x1d1f22, cabFront: 3.15, cabLift: 0, cabHalf: 1.225, crown: false },
  mass: 7400,
  body: { length: 6.2, height: 1.4, width: 2.45 },
  colliders: [
    { x0: -2.95, x1: 3.35, h0: 0.55, h1: 1.2, width: 2.45 }, // chassis, axles, bumper
    { x0: 1.0, x1: 3.15, h0: 1.2, h1: 3.55, width: 2.45 }, // cab
  ],
  fifthWheel: { x: -1.55, height: 1.33 },
  comHeight: 1.15,
  frontAxle: 2.05,
  rearAxle: -1.75,
  rearAxles: [-1.75],
  drivenAxles: 1,
  track: 2.04,
  wheelRadius: 0.52,
  suspension: { rest: 0.36, travel: 0.22, stiffness: 42, compression: 3.9, relaxation: 6.4 },
  grip: 1.05,
  maxSteer: 0.62,
  engine: {
    idle: 650,
    governed: 2200,
    cutoff: 2450,
    stall: 380,
    torque: [
      { rpm: 0, nm: 300 },
      { rpm: 600, nm: 650 },
      { rpm: 1000, nm: 1100 },
      { rpm: 1200, nm: 1250 },
      { rpm: 1700, nm: 1250 },
      { rpm: 2000, nm: 1050 },
      { rpm: 2200, nm: 900 },
      { rpm: 2500, nm: 700 },
    ],
    inertia: 2.4,
    frictionA: 35,
    frictionB: 0.06,
  },
  gearbox: {
    ratios: [12.65, 8.38, 6.22, 4.57, 3.4, 2.46, 1.83, 1.34, 1.0],
    reverse: 12.0,
    finalDrive: 4.11,
    efficiency: 0.9,
    shiftTime: 0.45,
    autoStartGear: 2,
  },
  clutchCapacity: 1.7,
  brakeDecel: 6.5,
  brakeFront: 0.55,
  dragArea: 6.5,
  rolling: 0.007,
  speedLimit: 80,
};

/**
 * "RTE Vayu 1109": a light rigid goods truck (11 t gross) of the kind that carries most town
 * deliveries: 4-cylinder diesel, 6-speed, low steel half-body. Original design.
 */
export const VAYU: TruckSpec = {
  id: 'vayu-1109',
  name: 'RTE Vayu 1109',
  kind: 'rigid',
  blurb: 'Light 6-tyre truck · 7 t payload · 6-speed · 140 hp',
  payload: 7000,
  bed: { x0: -4.2, x1: 1.1, floor: 1.05, sides: 0.65, width: 2.2, style: 'steel' },
  look: { paint: 0xf2f2ee, accent: 0x1f5fa8, cabFront: 3.1, cabLift: -0.3, cabHalf: 1.08, crown: false },
  mass: 3900,
  body: { length: 7.5, height: 1.3, width: 2.2 },
  colliders: [
    { x0: -4.2, x1: 3.3, h0: 0.45, h1: 1.05, width: 2.2 }, // chassis and load floor
    { x0: 0.95, x1: 3.1, h0: 0.9, h1: 3.25, width: 2.16 }, // cab
    { x0: -4.2, x1: 1.1, h0: 1.05, h1: 1.7, width: 2.2 }, // body sides
  ],
  comHeight: 0.95,
  frontAxle: 2.1,
  rearAxle: -1.8,
  rearAxles: [-1.8],
  drivenAxles: 1,
  track: 1.75,
  wheelRadius: 0.45,
  suspension: { rest: 0.32, travel: 0.2, stiffness: 40, compression: 3.8, relaxation: 6.2 },
  grip: 1.05,
  maxSteer: 0.65,
  engine: {
    idle: 700, governed: 2600, cutoff: 2900, stall: 420,
    torque: [
      { rpm: 0, nm: 150 }, { rpm: 700, nm: 280 }, { rpm: 1200, nm: 450 }, { rpm: 1800, nm: 450 },
      { rpm: 2300, nm: 390 }, { rpm: 2600, nm: 330 }, { rpm: 2900, nm: 250 },
    ],
    inertia: 1.2, frictionA: 18, frictionB: 0.035,
  },
  gearbox: { ratios: [6.72, 3.81, 2.3, 1.42, 1.0, 0.79], reverse: 6.3, finalDrive: 4.88, efficiency: 0.9, shiftTime: 0.35, autoStartGear: 1 },
  clutchCapacity: 1.7,
  brakeDecel: 6.5,
  brakeFront: 0.55,
  dragArea: 5.0,
  rolling: 0.008,
  speedLimit: 80,
};

/**
 * "RTE Bhim 1618": the classic Indian goods truck, a 16 t, 6-tyre 4x2 with a tall wooden body
 * painted in bright bands, a crown over the cab and HORN OK PLEASE on the tailboard. Original design.
 */
export const BHIM: TruckSpec = {
  id: 'bhim-1618',
  name: 'RTE Bhim 1618',
  kind: 'rigid',
  blurb: 'Classic 6-tyre goods truck · 10 t payload · 6-speed · 180 hp',
  payload: 9800,
  bed: { x0: -4.95, x1: 1.5, floor: 1.25, sides: 1.5, width: 2.45, style: 'wood' },
  look: { paint: 0x2a63b8, accent: 0xf2c230, cabFront: 3.6, cabLift: -0.15, cabHalf: 1.15, crown: true },
  mass: 6200,
  body: { length: 8.7, height: 1.6, width: 2.45 },
  colliders: [
    { x0: -4.95, x1: 3.8, h0: 0.5, h1: 1.25, width: 2.45 }, // chassis and load floor
    { x0: 1.45, x1: 3.6, h0: 1.05, h1: 3.4, width: 2.3 }, // cab
    { x0: -4.95, x1: 1.5, h0: 1.25, h1: 2.75, width: 2.45 }, // wooden body
  ],
  comHeight: 1.05,
  frontAxle: 2.6,
  rearAxle: -2.2,
  rearAxles: [-2.2],
  drivenAxles: 1,
  track: 1.95,
  wheelRadius: 0.5,
  suspension: { rest: 0.34, travel: 0.22, stiffness: 40, compression: 3.9, relaxation: 6.4 },
  grip: 1.05,
  maxSteer: 0.6,
  engine: {
    idle: 650, governed: 2400, cutoff: 2700, stall: 400,
    torque: [
      { rpm: 0, nm: 220 }, { rpm: 650, nm: 420 }, { rpm: 1000, nm: 620 }, { rpm: 1400, nm: 700 },
      { rpm: 1900, nm: 680 }, { rpm: 2400, nm: 560 }, { rpm: 2700, nm: 420 },
    ],
    inertia: 1.7, frictionA: 25, frictionB: 0.045,
  },
  gearbox: { ratios: [7.51, 4.24, 2.53, 1.56, 1.0, 0.77], reverse: 7.0, finalDrive: 5.43, efficiency: 0.9, shiftTime: 0.45, autoStartGear: 1 },
  clutchCapacity: 1.7,
  brakeDecel: 6.2,
  brakeFront: 0.55,
  dragArea: 6.2,
  rolling: 0.008,
  speedLimit: 80,
};

/**
 * "RTE Gaja 2820": a 28 t, 10-tyre 6x4 rigid (a tandem driven rear bogie) with a long steel
 * body, the workhorse for cement, steel and grain. Original design.
 */
export const GAJA: TruckSpec = {
  id: 'gaja-2820',
  name: 'RTE Gaja 2820',
  kind: 'rigid',
  blurb: '10-tyre 6x4 · 19 t payload · 9-speed · 250 hp',
  payload: 19000,
  bed: { x0: -5.9, x1: 1.6, floor: 1.35, sides: 1.05, width: 2.5, style: 'steel' },
  look: { paint: 0xc7322b, accent: 0xeeeeee, cabFront: 3.95, cabLift: 0, cabHalf: 1.225, crown: false },
  mass: 9000,
  body: { length: 10.1, height: 1.5, width: 2.5 },
  colliders: [
    { x0: -5.9, x1: 4.15, h0: 0.55, h1: 1.35, width: 2.5 }, // chassis and load floor
    { x0: 1.6, x1: 3.95, h0: 1.2, h1: 3.55, width: 2.45 }, // cab
    { x0: -5.9, x1: 1.6, h0: 1.35, h1: 2.4, width: 2.5 }, // steel body
  ],
  comHeight: 1.15,
  frontAxle: 2.9,
  rearAxle: -2.15,
  rearAxles: [-1.47, -2.83],
  drivenAxles: 2,
  track: 2.04,
  wheelRadius: 0.52,
  suspension: { rest: 0.36, travel: 0.22, stiffness: 44, compression: 4.0, relaxation: 6.6 },
  grip: 1.05,
  maxSteer: 0.6,
  engine: {
    idle: 650, governed: 2300, cutoff: 2550, stall: 380,
    torque: [
      { rpm: 0, nm: 260 }, { rpm: 600, nm: 520 }, { rpm: 1000, nm: 850 }, { rpm: 1200, nm: 950 },
      { rpm: 1700, nm: 950 }, { rpm: 2000, nm: 820 }, { rpm: 2300, nm: 700 }, { rpm: 2550, nm: 520 },
    ],
    inertia: 2.2, frictionA: 32, frictionB: 0.055,
  },
  gearbox: { ratios: [12.65, 8.38, 6.22, 4.57, 3.4, 2.46, 1.83, 1.34, 1.0], reverse: 12.0, finalDrive: 4.56, efficiency: 0.88, shiftTime: 0.45, autoStartGear: 2 },
  clutchCapacity: 1.7,
  brakeDecel: 6.2,
  brakeFront: 0.45,
  dragArea: 6.4,
  rolling: 0.008,
  speedLimit: 80,
};

/** Every truck in the garage, the default first. */
/**
 * "RTE Chhota 07": the little 4-wheeler mini truck that does the local runs between the
 * villages: a tall, short cab with a raked windscreen and the front wheels under the doors,
 * 0.75 t on a painted drop-side deck with a ladder frame behind the cab, a 700 cc
 * two-cylinder diesel under the seats, 12-inch wheels, single tyres at the back. Original
 * design of the class.
 */
export const CHHOTA: TruckSpec = {
  id: 'chhota-07',
  name: 'RTE Chhota 07',
  kind: 'rigid',
  blurb: 'Mini truck for local runs · 0.75 t payload · 4-speed · 20 hp',
  payload: 750,
  bed: { x0: -2.05, x1: 0.25, floor: 0.78, sides: 0.42, width: 1.5, style: 'drop' },
  look: { paint: 0xe4dac2, accent: 0x2b2d31, cabFront: 1.65, cabLift: 0, cabHalf: 0.75, crown: false, mini: { depth: 1.35, roof: 1.84, nose: 0 }, singleRear: true },
  mass: 900,
  body: { length: 3.8, height: 1.0, width: 1.5 },
  colliders: [
    { x0: -2.05, x1: 1.72, h0: 0.3, h1: 0.78, width: 1.5 }, // chassis, deck floor, bumper
    { x0: 0.3, x1: 1.65, h0: 0.78, h1: 1.84, width: 1.5 }, // cab
    { x0: -2.05, x1: 0.25, h0: 0.78, h1: 1.2, width: 1.5 }, // drop sides
  ],
  comHeight: 0.62,
  frontAxle: 1.1,
  rearAxle: -1.0,
  rearAxles: [-1.0],
  drivenAxles: 1,
  track: 1.3,
  wheelRadius: 0.27,
  suspension: { rest: 0.2, travel: 0.14, stiffness: 38, compression: 3.5, relaxation: 5.8 },
  grip: 1.0,
  maxSteer: 0.6,
  engine: {
    idle: 850, governed: 3200, cutoff: 3500, stall: 550,
    torque: [
      { rpm: 0, nm: 18 }, { rpm: 850, nm: 30 }, { rpm: 1500, nm: 42 }, { rpm: 1800, nm: 45 },
      { rpm: 2600, nm: 45 }, { rpm: 3200, nm: 38 }, { rpm: 3500, nm: 26 },
    ],
    inertia: 0.12, frictionA: 1.5, frictionB: 0.0012,
  },
  gearbox: { ratios: [4.14, 2.29, 1.4, 1.0], reverse: 4.0, finalDrive: 4.5, efficiency: 0.9, shiftTime: 0.3, autoStartGear: 1 },
  clutchCapacity: 1.6,
  brakeDecel: 6.5,
  brakeFront: 0.62,
  dragArea: 1.6,
  rolling: 0.012,
  speedLimit: 70,
};

/**
 * "RTE Saathi 10": the 1-tonne pickup a size up: a short bonnet in front of the windscreen,
 * longer deck, a 900 cc two-cylinder diesel, 5-speed, 13-inch wheels, single tyres at the
 * back. Original design of the class.
 */
export const SAATHI: TruckSpec = {
  id: 'saathi-10',
  name: 'RTE Saathi 10',
  kind: 'rigid',
  blurb: 'Pickup for local transport · 1 t payload · 5-speed · 26 hp',
  payload: 1000,
  bed: { x0: -2.25, x1: 0.27, floor: 0.82, sides: 0.45, width: 1.56, style: 'drop' },
  look: { paint: 0xeef0ef, accent: 0x1f5fa8, cabFront: 1.92, cabLift: 0, cabHalf: 0.78, crown: false, mini: { depth: 1.6, roof: 1.9, nose: 0.3 }, singleRear: true },
  mass: 1100,
  body: { length: 4.3, height: 1.05, width: 1.56 },
  colliders: [
    { x0: -2.25, x1: 1.98, h0: 0.32, h1: 0.82, width: 1.56 }, // chassis, deck floor, bumper
    { x0: 0.32, x1: 1.92, h0: 0.82, h1: 1.9, width: 1.56 }, // cab
    { x0: -2.25, x1: 0.27, h0: 0.82, h1: 1.27, width: 1.56 }, // drop sides
  ],
  comHeight: 0.65,
  frontAxle: 1.25,
  rearAxle: -1.0,
  rearAxles: [-1.0],
  drivenAxles: 1,
  track: 1.36,
  wheelRadius: 0.29,
  suspension: { rest: 0.21, travel: 0.15, stiffness: 38, compression: 3.5, relaxation: 5.8 },
  grip: 1.0,
  maxSteer: 0.6,
  engine: {
    idle: 800, governed: 3600, cutoff: 3900, stall: 520,
    torque: [
      { rpm: 0, nm: 24 }, { rpm: 800, nm: 38 }, { rpm: 1400, nm: 54 }, { rpm: 1800, nm: 60 },
      { rpm: 2600, nm: 60 }, { rpm: 3600, nm: 50 }, { rpm: 3900, nm: 32 },
    ],
    inertia: 0.14, frictionA: 1.8, frictionB: 0.0012,
  },
  gearbox: { ratios: [4.4, 2.5, 1.55, 1.12, 0.9], reverse: 4.2, finalDrive: 4.88, efficiency: 0.9, shiftTime: 0.3, autoStartGear: 1 },
  clutchCapacity: 1.6,
  brakeDecel: 6.5,
  brakeFront: 0.62,
  dragArea: 1.7,
  rolling: 0.012,
  speedLimit: 80,
};

export const TRUCKS: TruckSpec[] = [SARATHI, BHIM, VAYU, GAJA, SAATHI, CHHOTA];
export const truckById = (id: string | null | undefined): TruckSpec => TRUCKS.find((t) => t.id === id) ?? SARATHI;

/** Loads for rigid trucks: how full they fill the truck, and how they look on the bed. */
export interface RigidLoad { id: string; name: string; share: number; fragility: number; look: 'sacks' | 'crates' | 'bales' }
export const RIGID_LOADS: RigidLoad[] = [
  { id: 'rice', name: 'Rice sacks', share: 0.9, fragility: 0.2, look: 'sacks' },
  { id: 'mangoes', name: 'Mango crates (Valsad)', share: 0.6, fragility: 0.9, look: 'crates' },
  { id: 'cotton', name: 'Cotton bales', share: 0.5, fragility: 0.3, look: 'bales' },
  { id: 'cement', name: 'Cement bags', share: 1, fragility: 0.15, look: 'sacks' },
];
