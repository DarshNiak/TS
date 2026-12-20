// On-screen controls for phones and tablets (landscape): a steering wheel on the left that
// you turn around its centre like Rooftop Acres' (90–720° lock to lock, 720° by default), brake and accelerator pedals on the right, shift buttons above the pedals
// in manual, and a row of buttons for the rest. Every control uses pointer events with pointer
// capture, so two thumbs (steer + accelerate) work at once and a slide off a control still
// releases it cleanly.
import type { Action, Input } from '../input/input';
import { TiltSensor } from '../input/tilt';
import { loadSteerLock, nextSteerLock, saveSteerLock, STEER_LOCK_NAME, WheelModel, wheelSvg } from './steerwheel';

const TILT_KEY = 'rte.tilt';

const BUTTONS: { a: Action | 'fullscreen' | 'tilt' | 'lock'; label: string; title: string }[] = [
  { a: 'tilt', label: 'TILT', title: 'Tilt steering' },
  { a: 'lock', label: '720°', title: 'Wheel turn, lock to lock' },
  { a: 'couple', label: '🔗', title: 'Couple / uncouple trailer' },
  { a: 'parking', label: 'P', title: 'Parking brake' },
  { a: 'camera', label: '🎥', title: 'Camera' },
  { a: 'map', label: '🗺', title: 'Map' },
  { a: 'garage', label: '🚚', title: 'Garage: pick a truck' },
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
  private lockBtn: HTMLElement;
  private rot: SVGGElement;
  private shown = '';
  private last = 0;
  readonly tilt = new TiltSensor();
  readonly hand = new WheelModel(loadSteerLock());

  constructor(host: HTMLElement, private input: Input) {
    document.body.classList.add('touch');
    this.el = document.createElement('div');
    this.el.id = 'touch';
    const canFullscreen = !!document.documentElement.requestFullscreen;
    const canTilt = 'DeviceOrientationEvent' in window;
    this.el.innerHTML = `
      <div class="btns">${BUTTONS.filter((b) => (b.a !== 'fullscreen' || canFullscreen) && (b.a !== 'tilt' || canTilt)).map((b) => `<button data-a="${b.a}" title="${b.title}" aria-label="${b.title}">${b.label}</button>`).join('')}</div>
      <div class="wheel" aria-label="Steering wheel">${wheelSvg()}</div>
      <div class="shift" hidden><button data-a="shiftUp" aria-label="Shift up">+</button><button data-a="shiftDown" aria-label="Shift down">−</button></div>
      <div class="pedals"><div class="pedal brake" aria-label="Brake">BRAKE</div><div class="pedal accel" aria-label="Accelerator">GAS</div></div>`;
    host.appendChild(this.el);
    this.wheel = this.el.querySelector('.wheel')!;
    this.shift = this.el.querySelector('.shift')!;
    this.parkBtn = this.el.querySelector('[data-a="parking"]')!;
    this.tiltBtn = this.el.querySelector('[data-a="tilt"]');
    this.lockBtn = this.el.querySelector('[data-a="lock"]')!;
    this.lockBtn.textContent = `${this.hand.lock}°`;
    this.rot = this.wheel.querySelector('.rot')!;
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
        if (a === 'lock') this.cycleLock();
        else if (a === 'fullscreen') this.fullscreen();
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

  /** The wheel: grab the rim and turn it around its centre; it springs back when let go. */
  private steering(): void {
    const el = this.wheel, w = this.hand;
    let t0 = 0;
    const at = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      return { a: Math.atan2(dy, dx) * 180 / Math.PI, hub: Math.hypot(dx, dy) < r.width * 0.14 };
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!w.grab(e.pointerId, at(e).a)) return;
      t0 = performance.now();
      el.setPointerCapture(e.pointerId);
      el.classList.add('held');
    });
    el.addEventListener('pointermove', (e) => {
      const p = at(e);
      w.move(e.pointerId, p.a, p.hub);
    });
    const up = (e: PointerEvent) => {
      if (!w.release(e.pointerId)) return;
      el.classList.remove('held');
      // with tilt on, a quick tap on the wheel makes the current hold straight ahead
      if (this.tilt.on && w.travel < 6 && performance.now() - t0 < 350) this.tilt.recentre();
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  /** ° button: 90 → 180 → 360 → 720 → 90 …, saved on this device. */
  private cycleLock(): void {
    const v = nextSteerLock(this.hand.lock);
    this.hand.setLock(v);
    saveSteerLock(v);
    this.lockBtn.textContent = `${v}°`;
    this.toast(`Wheel turn ${v}° lock to lock — ${STEER_LOCK_NAME[v]}`, true);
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

  private toast(text: string, info = false): void {
    for (const old of this.el.querySelectorAll('.toast.info')) old.remove();
    const t = document.createElement('div');
    t.className = info ? 'toast info' : 'toast';
    t.textContent = text;
    this.el.appendChild(t);
    setTimeout(() => t.remove(), info ? 2200 : 5000);
  }

  private fullscreen(): void {
    const d = document as Document & { webkitFullscreenElement?: Element };
    if (document.fullscreenElement || d.webkitFullscreenElement) { document.exitFullscreen?.().catch(() => {}); return; }
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => {});
  }

  /**
   * Per frame: spring the wheel back, hand its turn to the input, and draw it. In your hand it
   * shows exactly where you hold it; otherwise it follows the truck's steering (tilt, autopilot).
   */
  update(steer: number, manual: boolean, parking: boolean): void {
    const now = performance.now(), dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
    this.last = now;
    const w = this.hand, t = this.input.touch;
    w.step(dt);
    t.steering = w.active;
    t.steer = w.active ? w.steer : 0;
    const deg = (w.active ? w.deg : -steer * w.half).toFixed(1);
    if (deg !== this.shown) { this.shown = deg; this.rot.setAttribute('transform', `rotate(${deg} 100 100)`); }
    this.shift.hidden = !manual;
    this.parkBtn.classList.toggle('lit', parking);
    this.tiltBtn?.classList.toggle('lit', this.tilt.on);
    this.input.touch.tilt = this.tilt.on ? this.tilt.value : null;
  }
}
