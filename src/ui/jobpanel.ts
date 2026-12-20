// The job card: what to haul, where to, and the next thing to do (back under the trailer, or
// for a rigid truck into the loading bay; reverse into the delivery bay; set the parking
// brake), plus damage so far.
import type { Session } from '../sim/session';

const pct = (x: number) => `${Math.round(x * 100)}%`;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const deg = (r: number) => `${Math.round(Math.abs(r) * 180 / Math.PI)}°`;

export class JobPanel {
  private el: HTMLElement;
  private last = '';

  constructor(host: HTMLElement, private touch: () => boolean) {
    this.el = document.createElement('div');
    this.el.id = 'job';
    host.appendChild(this.el);
  }

  update(s: Session): void {
    const j = s.job, key = this.touch() ? 'tap 🔗' : 'press F';
    const tonnes = (j.cargo.mass / 1000).toFixed(j.cargo.mass < 10000 ? 1 : 0);
    const route = s.rigid ? `bay ${j.load!.id} → bay ${j.bay.id}` : `bay ${j.bay.id}`;
    const title = `Job ${j.n + 1} · ${j.cargo.name}${j.cargo.mass ? ` · ${tonnes} t` : ''} ${s.rigid ? '·' : '→'} ${route}`;
    let step = '';
    let state = '';
    if (s.rigid && j.stage !== 'delivered') {
      const bay = s.targetBay!, b = s.bayCheck, verb = j.stage === 'pickup' ? 'load' : 'unload';
      const p = s.truck.pose();
      const far = Math.hypot(p.x - bay.x, p.z - (bay.z0 + bay.z1) / 2);
      if (!b || far > 25) step = `${j.stage === 'pickup' ? 'Drive to' : 'Take the load to'} bay ${bay.id} (${Math.round(far)} m) and reverse in to ${verb}.`;
      else if (!b.inside) step = `Reverse into bay ${bay.id}: ${b.cornersIn}/4 corners in, ${deg(b.angleOff)} off`;
      else if (!b.aligned) step = `Straighten up: ${deg(b.angleOff)} off`;
      else { step = `In the bay: stop and set the parking brake to ${verb}`; state = 'ready'; }
    } else if (j.stage === 'pickup') {
      const c = s.couple;
      if (c?.ok) { step = `Under the kingpin: ${key} to couple`; state = 'ready'; }
      else if (c) step = c.distance > 3 ? `Back under the trailer at the pick-up (${c.distance.toFixed(1)} m)` : `${c.reason} (${c.distance.toFixed(1)} m)`;
    } else if (j.stage === 'deliver') {
      const b = s.bayCheck;
      const tp = s.trailer!.kingpin();
      const far = Math.hypot(tp.x - j.bay.x, tp.z - (j.bay.z0 + j.bay.z1) / 2);
      if (!b || far > 30) step = `Take the trailer to bay ${j.bay.id} (${Math.round(far)} m) and reverse in. Press C for the top view.`;
      else if (!b.inside) step = `Reverse into bay ${j.bay.id}: ${b.cornersIn}/4 corners in, ${deg(b.angleOff)} off`;
      else if (!b.aligned) step = `Straighten up: ${deg(b.angleOff)} off`;
      else { step = 'In the bay: stop and set the parking brake'; state = 'ready'; }
    } else if (j.result) {
      const r = j.result;
      step = `Delivered in ${mmss(r.seconds)} · cargo damage ${pct(r.cargoDamage)} · ${key} for the next job`;
      state = 'done';
    }
    const dmg = s.damage.truck > 0.005 || s.damage.cargo > 0.005 ? `Damage: truck ${pct(s.damage.truck)} · cargo ${pct(s.damage.cargo)}` : '';
    const html = `<b>${title}</b><div class="step ${state}">${step}</div>${dmg ? `<div class="dmg">${dmg}</div>` : ''}`;
    if (html !== this.last) { this.el.innerHTML = html; this.last = html; }
  }
}
