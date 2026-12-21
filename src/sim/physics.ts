// Rapier physics world (WebAssembly). Rapier's ray-cast vehicle controller handles the
// suspension and tyres; our drivetrain (sim/drivetrain.ts) supplies the drive force.
import RAPIER from '@dimforge/rapier3d-compat';

export { RAPIER };

let ready: Promise<void> | null = null;
/** Load the physics engine's WebAssembly once. */
export function initPhysics(): Promise<void> {
  if (!ready) ready = RAPIER.init();
  return ready;
}

/** Height of the drivable surface (the road mesh sits at this height above the grass). */
export const GROUND_Y = 0.06;
/** Half-size of the flat physics ground, m (the visual grass matches it). */
export const GROUND_HALF = 5000;

/** A physics world. With `flat`, an endless flat slab is the ground (the test track); without,
 *  the ground is added by whoever builds the world (no map yet). */
export function createWorld(dt: number, flat = true): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = dt;
  // flat ground: a thick slab whose top face is the road surface
  if (flat) world.createCollider(RAPIER.ColliderDesc.cuboid(GROUND_HALF, 1, GROUND_HALF).setTranslation(0, GROUND_Y - 1, 0).setFriction(1));
  return world;
}
