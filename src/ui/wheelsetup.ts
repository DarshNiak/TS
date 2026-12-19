// Steering-wheel / pedal setup: a short guided calibration. Each step watches every axis of
// the chosen controller and keeps the one that moved most; buttons are taken on first press.
import { saveCalibration, type AxisCal, type Input, type WheelCal } from '../input/input';

type Step =
  | { kind: 'steer'; text: string }
  | { kind: 'axis'; key: 'throttle' | 'brake' | 'clutch'; text: string; optional?: boolean }
  | { kind: 'button'; key: 'shiftUp' | 'shiftDown'; text: string };

const STEPS: Step[] = [
  { kind: 'steer', text: 'Turn the wheel fully LEFT, then fully RIGHT, then let it centre. Press Next.' },
  { kind: 'axis', key: 'throttle', text: 'Press the ACCELERATOR all the way down and release it. Press Next.' },
  { kind: 'axis', key: 'brake', text: 'Press the BRAKE all the way down and release it. Press Next.' },
  { kind: 'axis', key: 'clutch', text: 'Press the CLUTCH all the way down and release it (or Skip if you have none).', optional: true },
  { kind: 'button', key: 'shiftUp', text: 'Press the button or paddle for SHIFT UP (or Skip).' },
  { kind: 'button', key: 'shiftDown', text: 'Press the button or paddle for SHIFT DOWN (or Skip).' },
];

export class WheelSetup {
  private el: HTMLElement;
  private open = false;
  private pad: Gamepad | null = null;
  private step = 0;
  private base: number[] = [];
  private min: number[] = [];
  private max: number[] = [];
  private firstExtreme: number[] = []; // for steering: value at the first big move (= left)
  private prevButtons: boolean[] = [];
  private cal: Partial<WheelCal> = {};
  private raf = 0;

  constructor(host: HTMLElement, private input: Input) {
    this.el = document.createElement('div');
    this.el.id = 'wheelsetup';
    this.el.hidden = true;
    host.appendChild(this.el);
  }

  toggle(): void {
    if (this.open) this.close();
    else this.start();
  }

  private pads(): Gamepad[] {
    return (navigator.getGamepads ? [...navigator.getGamepads()] : []).filter((p): p is Gamepad => !!p && p.connected);
  }

  private start(): void {
    this.open = true;
    this.input.paused = true;
    this.el.hidden = false;
    const pads = this.pads();
    if (!pads.length) {
      this.render('<h2>Wheel and pedals</h2><p>No controller found. Plug in your wheel, press any pedal or button so the browser sees it, then press K again.</p><button data-a="close">Close</button>');
      return;
    }
    // the wheel is usually the non-standard device; otherwise the first one
    this.pad = pads.find((p) => p.mapping !== 'standard') ?? pads[0];
    this.cal = { id: this.pad.id };
    this.step = 0;
    this.begin();
  }

  private begin(): void {
    const p = this.fresh();
    if (!p) return;
    this.base = [...p.axes];
    this.min = [...p.axes];
    this.max = [...p.axes];
    this.firstExtreme = p.axes.map(() => NaN);
    this.prevButtons = p.buttons.map((b) => b.pressed);
    const s = STEPS[this.step];
    const skip = s.kind !== 'steer' && (s.kind === 'button' || s.optional) ? '<button data-a="skip">Skip</button>' : '';
    const next = s.kind === 'button' ? '' : '<button data-a="next">Next</button>';
    this.render(`<h2>Wheel and pedals (${this.step + 1}/${STEPS.length})</h2><p class="dev">${escapeHtml(this.pad!.id)}</p><p>${s.text}</p><div class="meter"><i></i></div>${next}${skip}<button data-a="close">Cancel</button>`);
    cancelAnimationFrame(this.raf);
    const tick = () => { this.watch(); if (this.open) this.raf = requestAnimationFrame(tick); };
    this.raf = requestAnimationFrame(tick);
  }

  private fresh(): Gamepad | null {
    const p = this.pads().find((g) => g.id === this.pad?.id) ?? null;
    if (p) this.pad = p;
    return p;
  }

  private watch(): void {
    const p = this.fresh();
    if (!p) return;
    p.axes.forEach((v, i) => {
      this.min[i] = Math.min(this.min[i], v);
      this.max[i] = Math.max(this.max[i], v);
      if (Number.isNaN(this.firstExtreme[i]) && Math.abs(v - this.base[i]) > 0.6) this.firstExtreme[i] = v;
    });
    const best = this.bestAxis();
    const bar = this.el.querySelector<HTMLElement>('.meter i');
    if (bar) bar.style.width = `${Math.round(Math.min(1, best.range / 1.6) * 100)}%`;
    const s = STEPS[this.step];
    if (s.kind === 'button') {
      const i = p.buttons.findIndex((b, k) => b.pressed && !this.prevButtons[k]);
      if (i >= 0) { this.cal[s.key] = i; this.advance(); return; }
      this.prevButtons = p.buttons.map((b) => b.pressed);
    }
  }

  private bestAxis(): { axis: number; range: number } {
    let axis = -1, range = 0;
    this.min.forEach((lo, i) => { const r = this.max[i] - lo; if (r > range) { range = r; axis = i; } });
    return { axis, range };
  }

  private next(): void {
    const s = STEPS[this.step];
    const { axis, range } = this.bestAxis();
    if (s.kind === 'steer') {
      if (range < 0.5) return this.nag('Turn the wheel further both ways.');
      // the side reached first was left
      const first = this.firstExtreme[axis];
      const leftIsMax = Number.isNaN(first) ? false : first > this.base[axis];
      this.cal.steer = { axis, left: leftIsMax ? this.max[axis] : this.min[axis], right: leftIsMax ? this.min[axis] : this.max[axis] };
    } else if (s.kind === 'axis') {
      if (range < 0.4) return this.nag('Press the pedal all the way.');
      const rest = this.base[axis];
      const full = Math.abs(this.max[axis] - rest) > Math.abs(this.min[axis] - rest) ? this.max[axis] : this.min[axis];
      const c: AxisCal = { axis, rest, full };
      this.cal[s.key] = c;
    }
    this.advance();
  }

  private advance(): void {
    this.step++;
    if (this.step >= STEPS.length) {
      if (this.cal.steer && this.cal.throttle && this.cal.brake) {
        saveCalibration(this.cal as WheelCal);
        this.input.cals[this.cal.id!] = this.cal as WheelCal;
      }
      this.render('<h2>Wheel and pedals</h2><p>Saved. Your wheel is ready to drive.</p><button data-a="close">Done</button>');
      cancelAnimationFrame(this.raf);
      return;
    }
    this.begin();
  }

  private nag(msg: string): void {
    const p = this.el.querySelector('p:not(.dev)');
    if (p) p.textContent = msg + ' ' + (STEPS[this.step] as { text: string }).text;
  }

  private close(): void {
    this.open = false;
    this.input.paused = false;
    this.el.hidden = true;
    cancelAnimationFrame(this.raf);
  }

  private render(html: string): void {
    this.el.innerHTML = `<div class="card">${html}</div>`;
    this.el.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.onclick = () => {
        const a = b.dataset.a;
        if (a === 'close') this.close();
        else if (a === 'next') this.next();
        else if (a === 'skip') this.advance();
      };
    });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
