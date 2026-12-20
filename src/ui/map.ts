// The region map (Tab, or 🗺 on phones): sea and coast, rivers, roads (NH48 in orange), towns
// with their Gujarati names, the depot, and the truck. Plus the place line at the top of the
// screen: which road you are on and the nearest town.
import type { WorldIndex } from '../world/tiles';

export class MapView {
  private el: HTMLElement;
  private cv: HTMLCanvasElement;
  private base: HTMLCanvasElement | null = null;
  private place: HTMLElement;
  private lastPlace = '';
  open = false;

  constructor(host: HTMLElement, private index: WorldIndex) {
    this.el = document.createElement('div');
    this.el.id = 'map';
    this.el.hidden = true;
    this.el.innerHTML = '<div class="card"><h2>South Gujarat · દક્ષિણ ગુજરાત</h2><canvas></canvas><p>Tab or 🗺 to close · map scale 1:12, signs show real km</p></div>';
    this.cv = this.el.querySelector('canvas')!;
    this.el.addEventListener('click', () => this.toggle());
    host.appendChild(this.el);
    this.place = document.createElement('div');
    this.place.id = 'place';
    host.appendChild(this.place);
  }

  toggle(): void {
    this.open = !this.open;
    this.el.hidden = !this.open;
  }

  private size() {
    const b = this.index.bounds;
    const w = b.x1 - b.x0, h = b.z1 - b.z0;
    const avail = Math.min(window.innerWidth * 0.9, 820), availH = window.innerHeight * 0.78;
    const k = Math.min(avail / w, availH / h);
    return { W: Math.round(w * k), H: Math.round(h * k), k, b };
  }

  private drawBase(W: number, H: number, k: number, b: WorldIndex['bounds']): HTMLCanvasElement {
    const c = document.createElement('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr; c.height = H * dpr;
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    const P = (x: number, z: number): [number, number] => [(x - b.x0) * k, (z - b.z0) * k];
    g.fillStyle = '#cfdcb4';
    g.fillRect(0, 0, W, H);
    // sea: west of the coast line
    const co = this.index.coast;
    g.beginPath();
    g.moveTo(-10, -10);
    for (let i = 0; i < co.length; i += 2) g.lineTo(...P(co[i], co[i + 1]));
    g.lineTo(-10, H + 10);
    g.closePath();
    g.fillStyle = '#8fbfdc';
    g.fill();
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const r of this.index.rivers) {
      g.beginPath();
      for (let i = 0; i < r.p.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, ...P(r.p[i], r.p[i + 1]));
      g.strokeStyle = '#8fbfdc';
      g.lineWidth = Math.max(2, r.w * k);
      g.stroke();
    }
    for (const p of this.index.places) {
      if (p.r <= 0) continue;
      g.beginPath();
      g.arc(...P(p.x, p.z), p.r * k, 0, Math.PI * 2);
      g.fillStyle = 'rgba(190, 150, 120, 0.5)';
      g.fill();
    }
    const roads = [...this.index.roads].sort((a, b2) => (a.cls === 'nh' ? 1 : 0) - (b2.cls === 'nh' ? 1 : 0));
    for (const r of roads) {
      g.beginPath();
      for (let i = 0; i < r.p.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, ...P(r.p[i], r.p[i + 1]));
      g.strokeStyle = '#555';
      g.lineWidth = r.cls === 'nh' ? 7 : r.cls === 'sh' ? 4.5 : 3;
      g.stroke();
      g.strokeStyle = r.cls === 'nh' ? '#f08a24' : r.cls === 'sh' ? '#fff3c4' : '#ffffff';
      g.lineWidth = r.cls === 'nh' ? 5 : r.cls === 'sh' ? 3 : 2;
      g.stroke();
    }
    g.textAlign = 'center';
    for (const p of this.index.places) {
      if (p.kind === 'village' && p.r <= 0) continue;
      const [x, y] = P(p.x, p.z);
      g.fillStyle = '#222';
      g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
      g.font = `600 ${p.kind === 'city' ? 15 : 12}px "RTE Sign", system-ui, sans-serif`;
      g.fillText(p.n.en, x, y - 16);
      g.font = `500 11px "RTE Sign", system-ui, sans-serif`;
      g.fillStyle = '#444';
      g.fillText(p.n.gu, x, y - 4);
    }
    // depot
    const [dx, dy] = P(0, 0);
    g.fillStyle = '#c0392b';
    g.fillRect(dx - 5, dy - 5, 10, 10);
    g.font = '600 11px system-ui, sans-serif';
    g.fillText('RTE depot', dx, dy + 18);
    return c;
  }

  /** Redraw the open map with the truck at (x, z) heading h. */
  draw(x: number, z: number, h: number): void {
    if (!this.open) return;
    const { W, H, k, b } = this.size();
    if (!this.base || this.base.width !== Math.round(W * Math.min(2, window.devicePixelRatio || 1))) this.base = this.drawBase(W, H, k, b);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cv.width = W * dpr; this.cv.height = H * dpr;
    this.cv.style.width = `${W}px`; this.cv.style.height = `${H}px`;
    const g = this.cv.getContext('2d')!;
    g.drawImage(this.base, 0, 0);
    g.scale(dpr, dpr);
    const px = (x - b.x0) * k, py = (z - b.z0) * k;
    g.save();
    g.translate(px, py);
    g.rotate(-h);
    g.beginPath();
    g.moveTo(11, 0); g.lineTo(-7, 7); g.lineTo(-3, 0); g.lineTo(-7, -7); g.closePath();
    g.fillStyle = '#1565c0';
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.fill(); g.stroke();
    g.restore();
  }

  /** The place line: road name and nearest town. */
  where(x: number, z: number): void {
    let road: WorldIndex['roads'][number] | null = null, rd = Infinity;
    for (const r of this.index.roads) for (let i = 0; i < r.p.length - 2; i += 2) {
      const d = segDist(x, z, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3]);
      if (d < rd) { rd = d; road = r; }
    }
    let town = this.index.places[0], td = Infinity;
    for (const p of this.index.places) {
      if (p.kind === 'village' && p.r <= 0) continue;
      const d = Math.hypot(p.x - x, p.z - z) - p.r;
      if (d < td) { td = d; town = p; }
    }
    const onRoad = road && rd < road.half + 4;
    const inDepot = Math.abs(x) < 95 && z > -62 && z < 76;
    const here = inDepot ? 'RTE depot, Navsari' : td < 0 ? `${town.n.en} · ${town.n.gu}` : `near ${town.n.en} · ${town.n.gu}`;
    const text = onRoad && !inDepot && road!.id !== 'depot-lane' ? `${road!.ref ? `<b>${road!.ref}</b> ` : ''}${road!.n.en} — ${here}` : here;
    if (text !== this.lastPlace) { this.place.innerHTML = text; this.lastPlace = text; }
  }
}

function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const L2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}
