// Truck specifications. Original designs modelled on Indian truck types; every number is a
// starting balance value (tune here, not in logic). Units: SI unless the name says otherwise.

export interface TorquePoint { rpm: number; nm: number }

export interface TruckSpec {
  id: string;
  name: string;
  /** kerb mass with fuel and driver, kg */
  mass: number;
  /** overall box used for the inertia: length, height, width (m) */
  body: { length: number; height: number; width: number };
  /**
   * Collision boxes in body x (forward from the centre of mass) and height above the ground.
   * The chassis stays low behind the cab so the truck can back under a trailer.
   */
  colliders: { x0: number; x1: number; h0: number; h1: number; width: number }[];
  /** fifth-wheel coupling: x from the centre of mass, plate height above the ground, m */
  fifthWheel: { x: number; height: number };
  /** height of the centre of mass above the ground at rest, m */
  comHeight: number;
  /** axle positions along the truck from the centre of mass (+ forward), m */
  frontAxle: number;
  rearAxle: number;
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

/** "RTE Sarathi 4x2": a cab-over tractor unit, right-hand drive, 6-cylinder turbo diesel, 9-speed. */
export const SARATHI: TruckSpec = {
  id: 'sarathi-4x2',
  name: 'RTE Sarathi 4x2',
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
