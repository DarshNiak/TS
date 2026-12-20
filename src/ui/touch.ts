// On-screen controls for phones and tablets (landscape): a steering wheel on the left that
// follows the thumb, brake and accelerator pedals on the right, shift buttons above the pedals
// in manual, and a row of buttons for the rest. Every control uses pointer events with pointer
// capture, so two thumbs (steer + accelerate) work at once and a slide off a control still
// releases it cleanly.
import type { Action, Input } from '../input/input';
import { TiltSensor } from '../input/tilt';

const STEER_PX = 70; // thumb travel for full lock
const WHEEL_DEG = 120; // drawn wheel rotation at full lock

const TILT_KEY = 'rte.tilt';

const BUTTONS: { a: Action | 'fullscreen' | 'tilt'; label: string; title: string }[] = [
  { a: 'tilt', label: 'TILT', title: 'Tilt steering' },
  { a: 'couple', label: '🔗', title: 'Couple / uncouple trailer' },
  { a: 'parking', label: 'P', title: 'Parking brake' },
  { a: 'camera', label: '🎥', title: 'Camera' },
  { a: 'map', label: '🗺', title: 'Map' },
  { a: 'mode', label: 'A/M', title: 'Gearbox mode' },
  { a: 'ignition', label: '🔑', title: 'Engine on / off' },
  { a: 'reset', label: '↺', title: 'Reset truck' },
  { a: 'mute', label: '🔈', title: 'Mute' },
  { a: 'help', label: '?', title: 'Help' },
  { a: 'fullscreen', label: '⛶', title: 'Full screen' },
];

export class TouchControls {
  readonly el: HTMLElement;
  private wheel: HTMLElement;
  private shift: HTMLElement;
  private parkBtn: HTMLElement;
  private tiltBtn: HTMLElement | null;
  readonly tilt = new TiltSensor();

  constructor(host: HTMLElement, private input: Input) {
    document.body.classList.add('touch');
    this.el = document.createElement('div');
    this.el.id = 'touch';
    const canFullscreen = !!document.documentElement.requestFullscreen;
    const canTilt = 'DeviceOrientationEvent' in window;
    this.el.innerHTML = `
      <div class="btns">${BUTTONS.filter((b) => (b.a !== 'fullscreen' || canFullscreen) && (b.a !== 'tilt' || canTilt)).map((b) => `<button data-a="${b.a}" title="${b.title}" aria-label="${b.title}">${b.label}</button>`).join('')}</div>
      <div class="wheel" aria-label="Steering wheel"><div class="rim"><i></i></div></div>
      <div class="shift" hidden><button data-a="shiftUp" aria-label="Shift up">+</button><button data-a="shiftDown" aria-label="Shift down">−</button></div>
      <div class="pedals"><div class="pedal brake" aria-label="Brake">BRAKE</div><div class="pedal accel" aria-label="Accelerator">GAS</div></div>`;
    host.appendChild(this.el);
    this.wheel = this.el.querySelector('.wheel')!;
    this.shift = this.el.querySelector('.shift')!;
    this.parkBtn = this.el.querySelector('[data-a="parking"]')!;
    this.tiltBtn = this.el.querySelector('[data-a="tilt"]');
    // tilt needs a real click (iOS asks for motion permission inside one)
    this.tiltBtn?.addEventListener('click', () => this.toggleTilt());
    let saved = false;
    try { saved = localStorage.getItem(TILT_KEY) === '1'; } catch { /* private mode */ }
    if (saved && this.tiltBtn) {
      // Android starts at once; iOS waits for the first tap to ask
      const needsAsk = typeof (window as unknown as { DeviceOrientationEvent?: { requestPermission?: unknown } }).DeviceOrientationEvent?.requestPermission === 'function';
      if (!needsAsk) this.tilt.start();
      else document.addEventListener('touchend', () => { if (!this.tilt.on) this.tilt.start(); }, { once: true });
    }

    // stop the page from scrolling, zooming or opening menus under the thumbs
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    for (const ev of ['gesturestart', 'gesturechange', 'dblclick'] as const) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });

    for (const b of this.el.querySelectorAll<HTMLButtonElement>('button[data-a]')) {
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.classList.add('on');
        const a = b.dataset.a!;
        if (a === 'tilt') return; // handled on click
        if (a === 'fullscreen') this.fullscreen();
        else input.push(a as Action);
      });
      const off = () => b.classList.remove('on');
      b.addEventListener('pointerup', off);
      b.addEventListener('pointercancel', off);
      b.addEventListener('pointerleave', off);
    }

    this.hold(this.el.querySelector('.accel')!, (on) => (input.touch.accel = on));
    this.hold(this.el.querySelector('.brake')!, (on) => (input.touch.brake = on));
    this.steering();
  }

  /** A pedal: pressed while a finger is on it. */
  private hold(el: HTMLElement, set: (on: boolean) => void): void {
    let id = -1;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      id = e.pointerId;
      el.setPointerCapture(id);
      el.classList.add('on');
      set(true);
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      el.classList.remove('on');
      set(false);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  /** The wheel: steer by sliding the thumb sideways from where it landed; centres on release. */
  private steering(): void {
    const el = this.wheel, t = this.input.touch;
    let id = -1, x0 = 0, moved = 0, t0 = 0;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (id !== -1) return;
      id = e.pointerId;
      x0 = e.clientX;
      moved = 0;
      t0 = performance.now();
      el.setPointerCapture(id);
      t.steering = true;
      t.steer = 0;
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      moved = Math.max(moved, Math.abs(e.clientX - x0));
      t.steer = Math.max(-1, Math.min(1, -(e.clientX - x0) / STEER_PX));
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      t.steering = false;
      t.steer = 0;
      // with tilt on, a quick tap on the wheel makes the current hold straight ahead
      if (this.tilt.on && moved < 8 && performance.now() - t0 < 350) this.tilt.recentre();
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  private async toggleTilt(): Promise<void> {
    if (this.tilt.on) this.tilt.stop();
    else if (!(await this.tilt.start())) {
      this.tiltBtn!.classList.add('refused');
      this.toast('Motion sensors are blocked. Allow motion access for this site in your browser settings, then tap TILT again.');
      setTimeout(() => this.tiltBtn!.classList.remove('refused'), 1500);
    }
    try { localStorage.setItem(TILT_KEY, this.tilt.on ? '1' : '0'); } catch { /* private mode */ }
  }

  private toast(text: string): void {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    this.el.appendChild(t);
    setTimeout(() => t.remove(), 5000);
  }

  private fullscreen(): void {
    const d = document as Document & { webkitFullscreenElement?: Element };
    if (document.fullscreenElement || d.webkitFullscreenElement) { document.exitFullscreen?.().catch(() => {}); return; }
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => {});
  }

  /** Per frame: turn the drawn wheel with the truck's steering, show shift buttons in manual. */
  update(steer: number, manual: boolean, parking: boolean): void {
    (this.wheel.firstElementChild as HTMLElement).style.transform = `rotate(${-steer * WHEEL_DEG}deg)`;
    this.shift.hidden = !manual;
    this.parkBtn.classList.toggle('lit', parking);
    this.tiltBtn?.classList.toggle('lit', this.tilt.on);
    this.input.touch.tilt = this.tilt.on ? this.tilt.value : null;
  }
}
