// Driving readout (bottom right): speed, rev bar, gear, transmission mode and warnings; and the
// controls card toggled with H.
import type { TruckSpec } from '../data/trucks';
import { gearLabel, type DrivetrainState } from '../sim/drivetrain';

export interface DashFeed { speed: number; dt: DrivetrainState; parking: boolean; dir: 1 | -1; muted: boolean; device: string }

export class Dash {
  private el: HTMLElement;
  private spd: HTMLElement;
  private gear: HTMLElement;
  private bar: HTMLElement;
  private rpm: HTMLElement;
  private mode: HTMLElement;
  private warn: HTMLElement;
  private help: HTMLElement;
  private last = '';

  constructor(host: HTMLElement, private spec: TruckSpec) {
    this.el = document.createElement('div');
    this.el.id = 'dash';
    this.el.innerHTML = `<div class="row"><b class="spd">0</b><span class="unit">km/h</span><b class="gear">N</b></div>
      <div class="rev"><i></i><span class="red"></span></div>
      <div class="row small"><span class="rpm">0 rpm</span><span class="mode"></span></div>
      <div class="warn"></div>`;
    host.appendChild(this.el);
    const q = (s: string) => this.el.querySelector(s) as HTMLElement;
    this.spd = q('.spd'); this.gear = q('.gear'); this.bar = q('.rev i'); this.rpm = q('.rpm'); this.mode = q('.mode'); this.warn = q('.warn');
    const red = q('.red');
    red.style.left = `${(spec.engine.governed / spec.engine.cutoff) * 100}%`;

    this.help = document.createElement('div');
    this.help.id = 'help';
    this.help.innerHTML = `<h2>Controls</h2>
      <div class="touchhelp">
      <p>Hold <b>GAS</b> to drive and <b>BRAKE</b> to slow down. Keep holding BRAKE at a stop to reverse.</p>
      <p>Grab the wheel's rim and turn it round to steer; it springs back when you let go. The <b>720°</b> button sets how far it turns from lock to lock (90° twitchy … 720° like a real truck). Or tap <b>TILT</b> and turn the phone like a steering wheel (tap the on-screen wheel to set straight ahead).</p>
      <p>The job: back under the trailer, tap 🔗 to couple, reverse it into the orange bay and tap <b>P</b> to deliver. With a rigid truck (🚚 garage): reverse into the marked bay and tap <b>P</b> to load, then do the same at the delivery bay.</p>
      <p>Buttons: 🔗 couple, 🎥 camera, 🗺 map, 🚚 garage (pick a truck), <b>A/M</b> gearbox (manual shows + and −), <b>720°</b> wheel turn, 🔑 engine, ↺ reset, ? this card.</p>
      <p>Drag the view to look around; pinch to zoom.</p>
      <p>Tap <b>P</b> to release the parking brake and drive off.</p>
      </div>
      <div class="keys">
      <table>
        <tr><td>W / ↑</td><td>Accelerate (in reverse: brake)</td></tr>
        <tr><td>S / ↓</td><td>Brake; hold at a stop for reverse</td></tr>
        <tr><td>A D / ← →</td><td>Steer</td></tr>
        <tr><td>F / Enter</td><td>Couple / uncouple the trailer; next job</td></tr>
        <tr><td>Space</td><td>Parking brake</td></tr>
        <tr><td>T</td><td>Gearbox: auto → manual → manual + clutch</td></tr>
        <tr><td>E / Q</td><td>Shift up / down</td></tr>
        <tr><td>1–9, N, R</td><td>Select gear (manual)</td></tr>
        <tr><td>Shift</td><td>Clutch pedal</td></tr>
        <tr><td>I</td><td>Engine on / off</td></tr>
        <tr><td>C</td><td>Camera: chase → cab → top-down → free</td></tr>
        <tr><td>Tab</td><td>Region map</td></tr>
        <tr><td>G</td><td>Garage: pick a truck (tractor unit or rigid)</td></tr>
        <tr><td>Drag / scroll</td><td>Look around / zoom</td></tr>
        <tr><td>Home</td><td>Reset truck</td></tr>
        <tr><td>K</td><td>Set up a steering wheel</td></tr>
        <tr><td>M</td><td>Mute</td></tr>
        <tr><td>H</td><td>Show / hide this card</td></tr>
      </table>
      <p>Gamepad: stick steers, RT/LT pedals, RB/LB shift, A couple, X parking brake, Y camera, B engine, Back gearbox.</p>
      <p>The job: back under the trailer at the pick-up, couple (F), and reverse it into the orange bay. Set the parking brake to deliver.</p>
      <p>With a rigid truck (G for the garage): reverse into the marked loading bay and set the parking brake to load, then do the same at the delivery bay.</p>
      <p>Release the parking brake (Space) to drive off.</p>
      </div>`;
    host.appendChild(this.help);
  }

  hideHelp(): void {
    this.help.hidden = true;
  }

  toggleHelp(): void {
    this.help.hidden = !this.help.hidden;
  }

  update(f: DashFeed): void {
    const d = f.dt;
    const kmh = Math.round(Math.abs(f.speed) * 3.6);
    const g = gearLabel(d);
    const modeText = d.mode === 'auto' ? 'Automatic' : d.autoClutch ? 'Manual' : 'Manual + clutch';
    const warns: string[] = [];
    if (f.parking) warns.push('<em class="p">P</em> Parking brake');
    if (!d.running) warns.push(d.cranking > 0 ? 'Starting…' : 'Engine off: press I');
    if (d.limiting) warns.push('Speed limiter');
    if (f.muted) warns.push('Muted');
    const key = `${kmh}|${g}|${Math.round(d.rpm / 10)}|${modeText}|${warns.join()}`;
    if (key === this.last) return;
    this.last = key;
    this.spd.textContent = String(kmh);
    this.gear.textContent = g;
    this.gear.classList.toggle('rev', g === 'R');
    const frac = Math.min(1, d.rpm / this.spec.engine.cutoff);
    this.bar.style.width = `${frac * 100}%`;
    this.bar.classList.toggle('hot', d.rpm > this.spec.engine.governed);
    this.rpm.textContent = `${Math.round(d.rpm / 10) * 10} rpm`;
    this.mode.textContent = modeText;
    this.warn.innerHTML = warns.join('<br>');
  }
}
