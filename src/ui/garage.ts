// The garage: pick which truck to drive. A tractor unit hauls the yard's semi-trailers; a rigid
// truck carries the load on its own chassis. The choice is saved on this device; ?truck=<id>
// in the address overrides it. Changing truck reloads the game with the new one.
import { TRUCKS, miniCabProfile, truckById, type TruckSpec } from '../data/trucks';

const KEY = 'rte.truck';

/** The truck to drive: ?truck=, else the saved choice, else the default. */
export function chosenTruck(params: URLSearchParams): TruckSpec {
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEY); } catch { /* private mode */ }
  return truckById(params.get('truck') ?? saved);
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/** Side view from the spec's real dimensions (front to the right). */
function sketch(s: TruckSpec): string {
  const cs = s.colliders, back = Math.min(...cs.map((c) => c.x0)), front = Math.max(...cs.map((c) => c.x1));
  const W = 200, H = 70, k = 15, ox = (W - (front - back) * k) / 2, gy = H - 6;
  const X = (x: number) => (ox + (x - back) * k).toFixed(1), Y = (h: number) => (gy - h * k).toFixed(1);
  const rect = (x0: number, x1: number, h0: number, h1: number, fill: string, extra = '') =>
    `<rect x="${X(x0)}" y="${Y(h1)}" width="${((x1 - x0) * k).toFixed(1)}" height="${((h1 - h0) * k).toFixed(1)}" fill="${fill}" ${extra}/>`;
  const L = s.look, cab0 = L.cabFront - 2.15, lift = L.cabLift;
  const rail = s.bed ? s.bed.floor - 0.3 : 0.8;
  let out = rect(back, L.cabFront - 0.15, rail, rail + 0.25, '#2a2d31'); // chassis
  if (s.bed) {
    const b = s.bed;
    out += rect(b.x0, b.x1, b.floor, b.floor + b.sides, b.style === 'wood' ? '#d9a13b' : b.style === 'drop' ? hex(L.paint) : '#a9b0b7', 'rx="1"');
    if (b.style === 'wood') for (const [i, c] of ['#c0392b', '#2e8b57'].entries()) out += rect(b.x0, b.x1, b.floor + b.sides * (0.3 + i * 0.3), b.floor + b.sides * (0.38 + i * 0.3), c);
    if (L.crown) out += rect(b.x1 - 0.08, L.cabFront - 0.45, 3.57 + lift, 4.07 + lift, hex(L.accent));
  } else if (s.fifthWheel) out += rect(s.fifthWheel.x - 0.55, s.fifthWheel.x + 0.55, s.fifthWheel.height - 0.12, s.fifthWheel.height, '#3a3d42');
  if (L.mini) {
    // the pickup's own cab: its side outline, the windscreen along the rake
    const p = miniCabProfile(s);
    out += `<polygon points="${p.pts.map(([x, h]) => `${X(x)},${Y(h)}`).join(' ')}" fill="${hex(L.paint)}" stroke="rgba(0,0,0,.35)"/>`;
    out += `<line x1="${X(p.hood[0])}" y1="${Y(p.hood[1])}" x2="${X(p.top[0])}" y2="${Y(p.top[1])}" stroke="#1c2a36" stroke-width="3"/>`;
  } else {
    out += rect(cab0, L.cabFront, 1.2 + lift, 3.55 + lift, hex(L.paint), 'rx="2" stroke="rgba(0,0,0,.35)"');
    out += rect(L.cabFront - 0.5, L.cabFront - 0.05, 2.35 + lift, 3.1 + lift, '#1c2a36');
    out += rect(cab0 + 0.05, L.cabFront, 1.86 + lift, 1.98 + lift, hex(L.accent));
  }
  for (const x of [s.frontAxle, ...s.rearAxles]) out += `<circle cx="${X(x)}" cy="${Y(s.wheelRadius)}" r="${(s.wheelRadius * k).toFixed(1)}" fill="#151515"/><circle cx="${X(x)}" cy="${Y(s.wheelRadius)}" r="${(s.wheelRadius * k * 0.5).toFixed(1)}" fill="#bfc4c9"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true"><line x1="0" y1="${gy}" x2="${W}" y2="${gy}" stroke="rgba(255,255,255,.15)"/>${out}</svg>`;
}

export class Garage {
  private el: HTMLElement;

  constructor(host: HTMLElement, private current: TruckSpec) {
    this.el = document.createElement('div');
    this.el.id = 'garage';
    this.el.hidden = true;
    const cards = TRUCKS.map((t) => `
      <button class="truck ${t.id === current.id ? 'on' : ''}" data-id="${t.id}">
        ${sketch(t)}
        <b>${t.name}</b>
        <span class="kind">${t.kind === 'tractor' ? 'Tractor unit + trailer' : t.look.singleRear ? 'Pickup · local transport' : 'Rigid truck'}</span>
        <small>${t.blurb}</small>
      </button>`).join('');
    this.el.innerHTML = `<div class="card"><h2>Garage</h2><p class="sub">Pick a truck. Rigid trucks load in one bay and deliver to another; the tractor unit hauls the yard's trailers.</p><div class="list">${cards}</div><button class="close">Close</button></div>`;
    host.appendChild(this.el);
    this.el.addEventListener('pointerdown', (e) => { if (e.target === this.el) this.toggle(); });
    this.el.querySelector('.close')!.addEventListener('click', () => this.toggle());
    for (const b of this.el.querySelectorAll<HTMLButtonElement>('button.truck')) b.addEventListener('click', () => this.pick(b.dataset.id!));
  }

  get open(): boolean { return !this.el.hidden; }

  toggle(): void { this.el.hidden = !this.el.hidden; }

  private pick(id: string): void {
    if (id === this.current.id) { this.toggle(); return; }
    const url = new URL(location.href);
    url.searchParams.delete('truck');
    try { localStorage.setItem(KEY, id); } catch { url.searchParams.set('truck', id); } // private mode: keep it in the address
    if (url.href === location.href) location.reload();
    else location.replace(url.href);
  }
}
