// Seeded random numbers for the sim. Math.random is not allowed in src/sim/ (determinism:
// every co-op player must get the same result from the same commands).
// mulberry32: small, fast, good enough for gameplay.

export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  /** 0 <= n < 1 */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** min <= n < max */
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
  /** Integer min <= n <= max */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  get state(): number {
    return this.s;
  }
}
