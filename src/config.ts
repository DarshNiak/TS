// Build-wide constants. VERSION is read by vite.config.ts for version.json.
export const VERSION = '0.1.0';

/** Simulation rate. The sim always steps by exactly 1/SIM_HZ seconds (see sim/fixed.ts). */
export const SIM_HZ = 60;
