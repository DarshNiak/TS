// Fixed-step clock: the sim always advances in equal steps, whatever the frame rate.
// Rendering then interpolates between the last two sim states with `alpha`.

export interface FixedStepResult {
  /** Number of sim steps taken this frame. */
  steps: number;
  /** 0..1: how far between the previous and the current sim state the frame falls. */
  alpha: number;
  /** True when the frame took so long that sim time was dropped (tab hidden, debugger). */
  dropped: boolean;
}

export class FixedStep {
  private acc = 0;
  readonly dt: number;

  /**
   * @param hz sim steps per second
   * @param maxFrame longest frame (s) fed to the sim; longer frames drop time instead of
   *   running hundreds of catch-up steps (the "spiral of death")
   */
  constructor(hz: number, readonly maxFrame = 0.25) {
    if (!(hz > 0)) throw new Error('hz must be > 0');
    this.dt = 1 / hz;
  }

  /** Feed real elapsed seconds; `step` is called once per fixed step. */
  advance(frameSeconds: number, step: (dt: number) => void): FixedStepResult {
    let frame = Math.max(0, frameSeconds);
    const dropped = frame > this.maxFrame;
    if (dropped) frame = this.maxFrame;
    this.acc += frame;
    let steps = 0;
    // small epsilon so 1/60 + 1/60 + 1/60 lands on exactly three steps despite float error
    while (this.acc + 1e-9 >= this.dt) {
      step(this.dt);
      this.acc -= this.dt;
      steps++;
    }
    if (this.acc < 0) this.acc = 0;
    return { steps, alpha: this.acc / this.dt, dropped };
  }

  reset(): void {
    this.acc = 0;
  }
}
