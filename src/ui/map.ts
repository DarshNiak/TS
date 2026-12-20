// The region map (Tab, or 🗺 on phones): sea and coast, rivers, roads (NH48 in orange), towns
// with their Gujarati names, the depot, and the truck. Plus the place line at the top of the
// screen: which road you are on and the nearest town.
import type { WorldIndex } from '../world/tiles';
import { MAP_IDS, MAP_LABEL, MAP_SCALE, switchMap } from './mapchoice';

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
    const cur = index.map ?? 'navsari';
    const scale = index.scale >= 1 ? 'true size 1:1, every building from the map data' : `map scale 1:${Math.round(1 / index.scale)}, signs show real km`;
    const tabs = MAP_IDS.map((id) => `<button class="maptab ${id === cur ? 'on' : ''}" data-map="${id}">${MAP_LABEL[id]} <small>${MAP_SCALE[id]}</small></button>`).join('');
    this.el.innerHTML = `<div class="card"><h2>South Gujarat · દક્ષિણ ગુજરાત</h2><div class="maptabs">${tabs}</div><canvas></canvas><p>Tab or 🗺 to close · ${scale} · map data © OpenStreetMap contributors, Overture Maps</p></div>`;
    this.cv = this.el.querySelector('canvas')!;
    for (const b of this.el.querySelectorAll<HTMLButtonElement>('button.maptab')) {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (b.dataset.map !== cur) switchMap(b.dataset.map as typeof cur);
      });
    }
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
    // sea and inland water: outlines with holes (islands)
    const rings = (list: number[][]) => {
      g.beginPath();
      for (const r of list) {
        for (let i = 0; i < r.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, ...P(r[i], r[i + 1]));
        g.closePath();
      }
      g.fillStyle = '#8fbfdc';
      g.fill('evenodd');
    };
    rings(this.index.sea);
    rings(this.index.lakes);
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const p of this.index.places) {
      if (p.r <= 0) continue;
      g.beginPath();
      g.arc(...P(p.x, p.z), p.r * k, 0, Math.PI * 2);
      g.fillStyle = 'rgba(190, 150, 120, 0.35)';
      g.fill();
    }
    // railways: dashed black and white
    for (const r of this.index.rail) {
      g.beginPath();
      for (let i = 0; i < r.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, ...P(r[i], r[i + 1]));
      g.strokeStyle = '#555'; g.lineWidth = 2.6; g.setLineDash([]); g.stroke();
      g.strokeStyle = '#fff'; g.lineWidth = 1.2; g.setLineDash([4, 4]); g.stroke();
      g.setLineDash([]);
    }
    // roads: small ones first, a dark casing under a coloured fill
    const order = { lane: 0, town: 1, sh: 2, major: 3, nh: 4 } as const;
    const style = {
      lane: { w: 0.8, c: '#ffffff' }, town: { w: 1.3, c: '#ffffff' }, sh: { w: 2.2, c: '#fff3c4' }, major: { w: 3, c: '#ffd27a' }, nh: { w: 4, c: '#f08a24' },
    } as const;
    const roads = [...this.index.roads].sort((a, b2) => order[a.cls] - order[b2.cls]);
    const scale = Math.max(0.6, Math.min(1.4, k * 1500));
    for (const pass of [0, 1]) for (const r of roads) {
      const st = style[r.cls];
      if (pass === 0 && st.w < 2) continue;
      g.beginPath();
      for (let i = 0; i < r.p.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, ...P(r.p[i], r.p[i + 1]));
      g.strokeStyle = pass === 0 ? '#666' : st.c;
      g.lineWidth = (pass === 0 ? st.w + 1.4 : st.w) * scale;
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
