// Damage from hard contacts and jack-knifes. Rapier reports, each step, the contact force on
// any collider pair that goes over the impact threshold; force × time above the threshold is
// the "hit". Truck damage costs engine power (and later, repair money); cargo damage comes off
// the delivery pay (M4). Values run 0 (as new) to 1 (wrecked).

export const TRUCK_PER_HIT = 3.0e-6; // damage per N·s above the threshold
export const CARGO_PER_HIT = 4.5e-6;
export const JACKKNIFE_PER_RAD_S = 0.04; // per rad/s of closing speed when the trailer hits the cab
/** engine power lost at full damage */
export const POWER_LOSS = 0.45;

export interface DamageState { truck: number; cargo: number }

export const newDamage = (): DamageState => ({ truck: 0, cargo: 0 });

const add = (v: number, d: number) => Math.min(1, v + d);

/** A hard contact: on the truck, the trailer or both (truck hits shake the cargo too). */
export function impact(d: DamageState, forceOverThreshold: number, dt: number, where: 'truck' | 'trailer', fragility: number): number {
  const hit = Math.max(0, forceOverThreshold) * dt;
  if (where === 'truck') {
    d.truck = add(d.truck, hit * TRUCK_PER_HIT);
    d.cargo = add(d.cargo, hit * CARGO_PER_HIT * 0.25 * fragility);
  } else {
    d.cargo = add(d.cargo, hit * CARGO_PER_HIT * (0.5 + fragility));
    d.truck = add(d.truck, hit * TRUCK_PER_HIT * 0.1);
  }
  return hit;
}

/** The trailer swung into the back of the tractor at this closing rate. */
export function jackknife(d: DamageState, closing: number, fragility: number): void {
  const k = closing * JACKKNIFE_PER_RAD_S;
  d.truck = add(d.truck, k);
  d.cargo = add(d.cargo, k * (0.5 + fragility));
}

/** Engine torque multiplier for a damaged truck. */
export const powerFactor = (d: DamageState) => 1 - POWER_LOSS * d.truck;
