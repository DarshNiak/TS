// The depot's fixed obstacles (bay wall and bollards, which you can hit) and the rule for
// "parked in the bay". Pure geometry apart from creating the colliders.
import { BAY_HEADING, YARD, type Bay } from '../data/yard';
import { RAPIER, GROUND_Y } from './physics';
import { wrapAngle } from './hitch';

/** Positions of every bollard (x, z) in the yard. */
export function bollards(): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  const lines = new Set<number>();
  for (const b of YARD.bays) { lines.add(b.x - YARD.bayWidth / 2); lines.add(b.x + YARD.bayWidth / 2); }
  const z0 = YARD.bays[0].z0;
  for (const x of lines) for (const d of YARD.bollard.along) out.push({ x, z: z0 + d });
  return out;
}

/** The bay wall: one long box behind all the bays. */
export function wallBox() {
  const xs = YARD.bays.map((b) => b.x);
  const x0 = Math.min(...xs) - YARD.bayWidth / 2 - 1, x1 = Math.max(...xs) + YARD.bayWidth / 2 + 1;
  const z = YARD.bays[0].z0 - YARD.wall.thickness / 2;
  return { x0, x1, z, height: YARD.wall.height, thickness: YARD.wall.thickness };
}

/** Add the yard's fixed colliders to the world. They report hard contacts for damage. */
export function createYard(world: RAPIER.World, pad = false): RAPIER.Collider[] {
  const out: RAPIER.Collider[] = [];
  // in the map, the concrete pad and apron are slabs of their own (no endless flat ground)
  if (pad) for (const r of [YARD.pad, YARD.apron]) {
    out.push(world.createCollider(
      RAPIER.ColliderDesc.cuboid((r.x1 - r.x0) / 2, 0.5, (r.z1 - r.z0) / 2).setTranslation((r.x0 + r.x1) / 2, GROUND_Y - 0.5, (r.z0 + r.z1) / 2).setFriction(1),
    ));
  }
  const w = wallBox();
  out.push(world.createCollider(
    RAPIER.ColliderDesc.cuboid((w.x1 - w.x0) / 2, w.height / 2, w.thickness / 2).setTranslation((w.x0 + w.x1) / 2, GROUND_Y + w.height / 2, w.z).setFriction(0.5),
  ));
  for (const b of bollards()) {
    out.push(world.createCollider(
      RAPIER.ColliderDesc.cylinder(YARD.bollard.height / 2, YARD.bollard.radius).setTranslation(b.x, GROUND_Y + YARD.bollard.height / 2, b.z).setFriction(0.5),
    ));
  }
  return out;
}

export interface BayCheck {
  inside: boolean;
  aligned: boolean;
  /** how many of the four corners are inside */
  cornersIn: number;
  /** angle off nose-out, radians */
  angleOff: number;
  /** distance of the trailer's centre from the bay's centre line, m */
  offset: number;
}

/** Is a trailer with these footprint corners and heading parked in the bay? */
export function checkBay(bay: Bay, corners: { x: number; z: number }[], heading: number): BayCheck {
  const half = YARD.bayWidth / 2 + YARD.slack;
  const isIn = (c: { x: number; z: number }) => Math.abs(c.x - bay.x) <= half && c.z >= bay.z0 - YARD.slack && c.z <= bay.z1 + YARD.slack;
  const cornersIn = corners.filter(isIn).length;
  const angleOff = wrapAngle(heading - BAY_HEADING);
  const cx = corners.reduce((a, c) => a + c.x, 0) / corners.length;
  return { inside: cornersIn === 4, aligned: Math.abs(angleOff) <= YARD.angleTolerance, cornersIn, angleOff, offset: cx - bay.x };
}
