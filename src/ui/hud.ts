// Corner readout: build, graphics backend, frame rate and sim tick. Also exposes the same
// numbers on window.__rte for the Playwright smoke check.
import { VERSION } from '../config';
import type { Backend } from '../render/renderer';

export interface HudStats {
  backend: Backend;
  fps: number;
  frames: number;
  tick: number;
  /** the player's truck, for the smoke check */
  truck?: { speed: number; kmh: number; gear: string; rpm: number; x: number; z: number; heading: number; camera: string };
  /** the real ground under the truck: height above sea level (m) and ESA WorldCover class */
  world?: { ground: number; cover: number; near: number; far: number; solid: number };
  job?: { stage: string; coupled: boolean; coupleDistance: number; cornersIn: number; damageTruck: number; damageCargo: number };
}

declare global {
  interface Window {
    __rte?: HudStats;
  }
}

export class Hud {
  private el: HTMLElement;
  private acc = 0;
  private count = 0;
  readonly stats: HudStats;

  constructor(host: HTMLElement, backend: Backend) {
    this.el = document.createElement('div');
    this.el.id = 'hud';
    host.appendChild(this.el);
    this.stats = { backend, fps: 0, frames: 0, tick: 0 };
    window.__rte = this.stats;
    this.draw();
  }

  /** Call once per rendered frame with the real frame time in seconds. */
  frame(dt: number, tick: number): void {
    this.stats.frames++;
    this.stats.tick = tick;
    this.acc += dt;
    this.count++;
    if (this.acc >= 0.5) {
      this.stats.fps = Math.round(this.count / this.acc);
      this.acc = 0;
      this.count = 0;
      this.draw();
    }
  }

  private draw(): void {
    const s = this.stats;
    this.el.textContent = `RTE Truck Simulator · M3 · v${VERSION} · ${s.backend === 'webgpu' ? 'WebGPU' : 'WebGL2'} · ${s.fps} fps · tick ${s.tick}`;
  }
}
