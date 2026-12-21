// Boot: renderer, scene, the driving session (Rapier world, truck, trailer, yard, job), the
// fixed-step loop, cameras, audio, HUD and offline support.
import * as THREE from 'three/webgpu';
import { SIM_HZ } from './config';
import { initAudio, ctx, toggleMute, settings } from './audio/core';
import { EngineVoice } from './audio/engine';
import { coupleClunk, deliveredChime, impactThud, jackknifeBang, refuse, uncoupleClunk } from './audio/sfx';
import { Input, type Action } from './input/input';
import { CameraRig } from './render/cameras';
import { chooseQuality, isTouchDevice } from './render/quality';
import { chooseBackend, createRenderer, watchWebGPU } from './render/renderer';
import { buildScene, buildSky } from './render/scene';
import { buildGround } from './render/groundmesh';
import { DETAIL, DetailGround } from './render/detailmesh';
import { buildLines } from './render/linesmesh';
import { COVER, coverAt, groundBytes, groundColliders, heightAt, loadGround, onGround, type Ground } from './world/ground';
import { YARD } from './data/yard';
import { Lines, newSample, type RoadsJson } from './world/lines';
import { DetailPhysics, DetailTiles, deckColliders } from './world/detail';
import { TERRAIN } from './data/terrain';
import { buildTrailer, type TrailerModel } from './render/trailermodel';
import { buildTruck } from './render/truckmodel';
import { buildMarkers, buildYard } from './render/yardmesh';
import { gearLabel } from './sim/drivetrain';
import { FixedStep } from './sim/fixed';
import { GROUND_Y, initPhysics } from './sim/physics';
import { Session, type GameEvent, type SessionCommand } from './sim/session';
import type { Pose } from './sim/truck';
import { Dash } from './ui/dash';
import { chosenTruck, Garage } from './ui/garage';
import { Hud } from './ui/hud';
import { JobPanel } from './ui/jobpanel';
import { TouchControls } from './ui/touch';
import { WheelSetup } from './ui/wheelsetup';
import './style.css';

const DT = 1 / SIM_HZ;

function commandFor(a: Action, s: Session): SessionCommand | null {
  if (a === 'parking' || a === 'ignition' || a === 'mode') return { k: a };
  if (a === 'couple') return s.job.stage === 'delivered' ? { k: 'nextJob' } : { k: 'couple' };
  if (a === 'shiftUp') return { k: 'shift', dir: 1 };
  if (a === 'shiftDown') return { k: 'shift', dir: -1 };
  if (a === 'neutral') return { k: 'gear', gear: 0 };
  if (a === 'reverse') return { k: 'gear', gear: -1 };
  if (a.startsWith('gear')) return { k: 'gear', gear: Number(a.slice(4)) };
  return null;
}

/** Previous and current physics pose of one body, for drawing between sim steps. */
class Interp {
  prev = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  cur = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  read(pose: Pose, snap = false): void {
    if (!snap) { this.prev.p.copy(this.cur.p); this.prev.q.copy(this.cur.q); }
    this.cur.p.set(pose.x, pose.y, pose.z);
    this.cur.q.set(pose.qx, pose.qy, pose.qz, pose.qw);
    if (snap) { this.prev.p.copy(this.cur.p); this.prev.q.copy(this.cur.q); }
  }
  apply(o: THREE.Object3D, alpha: number): void {
    o.position.lerpVectors(this.prev.p, this.cur.p, alpha);
    o.quaternion.slerpQuaternions(this.prev.q, this.cur.q, alpha);
  }
}

async function boot(): Promise<void> {
  const host = document.getElementById('app')!;
  const params = new URLSearchParams(location.search);
  const touch = isTouchDevice(params);
  const quality = chooseQuality(params, touch);
  // on its own page (not framed), use the whole screen around notches and rounded corners
  if (window.self === window.top) document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
  const loading = document.createElement('div');
  loading.id = 'loading';
  loading.textContent = 'Loading…';
  host.appendChild(loading);

  let made;
  try {
    const want = await chooseBackend(params);
    if (want === 'webgpu') watchWebGPU(params);
    [made] = await Promise.all([createRenderer(host, want, quality.pixelRatio), initPhysics()]);
  } catch (err) {
    host.innerHTML = '<p class="fatal">This browser cannot run 3D graphics (no WebGPU or WebGL2). Try a recent Chrome, Edge or Firefox.</p>';
    throw err;
  }
  const { renderer, backend } = made;
  // the real ground of Amalsad - Bilimora with its roads and railway, or ?track for the M0 test
  // track; ?flat: the 20 m ground alone
  const onMap = !params.has('track');
  let ground: Ground | null = null;
  let lines: Lines | null = null;
  const getJson = (url: string) => fetch(url).then((r) => { if (!r.ok) throw new Error(`${url} ${r.status}`); return r.json(); });
  if (onMap) {
    loading.textContent = 'Loading Amalsad – Bilimora…';
    const [terrain, roads] = await Promise.all([getJson('./terrain/amalsad.json'), params.has('flat') ? null : getJson('./map/roads.json')]);
    ground = loadGround(groundBytes(terrain));
    if (roads) lines = new Lines(roads as RoadsJson, ground, { x: 0, z: YARD.apron.z1, y: GROUND_Y });
  }
  const { scene, sun } = ground ? buildSky(quality, quality.name === 'low' ? 1400 : 2400) : buildScene(quality);
  const detailTiles = lines ? new DetailTiles(lines, DETAIL[quality.name].near) : null;
  const detail = ground && lines && detailTiles ? new DetailGround(scene, ground, lines, detailTiles, DETAIL[quality.name]) : null;
  if (lines) buildLines(scene, lines);
  else if (ground) buildGround(scene, ground);
  const sample = newSample();
  /** The shaped ground's height at (x, z). */
  const groundY = (x: number, z: number) => (lines ? lines.sample(x, z, sample).y : ground ? heightAt(ground, x, z) : 0);
  const hud = new Hud(host, backend);
  // which truck: ?truck=<id>, else the one picked in the garage (G / 🚚)
  const SPEC = chosenTruck(params);
  const dash = new Dash(host, SPEC);
  const input = new Input();
  const wheelSetup = new WheelSetup(host, input);
  let touchUi: TouchControls | null = null;
  const enableTouch = () => {
    if (touchUi) return;
    touchUi = new TouchControls(host, input);
    const rotate = document.createElement('div');
    rotate.id = 'rotate';
    rotate.textContent = 'Turn your phone sideways to drive.';
    host.appendChild(rotate);
  };
  if (touch) enableTouch();
  // a touchscreen laptop: show the touch controls once the screen is touched
  window.addEventListener('touchstart', enableTouch, { once: true, passive: true });

  const session = new Session(SPEC, DT, 0, onMap);
  // the 20 m ground solid (a few metres down when the detailed ground is on it), bridges, and
  // the detailed ground under the truck and trailer as it goes
  if (ground) groundColliders(session.world, ground, lines ? -3 : 0);
  if (lines) deckColliders(session.world, lines);
  const detailPhysics = detailTiles ? new DetailPhysics(session.world, detailTiles) : null;
  const bodies = () => {
    const p = session.truck.pose(), out = [{ x: p.x, z: p.z }];
    if (session.trailer) { const t = session.trailer.pose(); out.push({ x: t.x, z: t.z }); }
    return out;
  };
  // ?at=lat,lon[,heading°]: start there on the ground instead of at the depot (heading 0 = east,
  // 90 = north)
  const at = params.get('at')?.split(',').map(Number);
  if (ground && at && at.length >= 2 && at.every(Number.isFinite)) {
    const x = (at[1] - TERRAIN.origin[1]) * 111320 * Math.cos((TERRAIN.origin[0] * Math.PI) / 180);
    const z = -(at[0] - TERRAIN.origin[0]) * 110574;
    if (onGround(ground, x, z, 30)) session.teleport(x, z, ((at[2] ?? 0) * Math.PI) / 180, groundY(x, z) + 0.05);
  }
  if (detail) {
    loading.textContent = 'Shaping the ground…';
    await new Promise((r) => setTimeout(r, 0));
    const p = session.truck.pose();
    detail.fill(p.x, p.z);
  }
  detailPhysics?.update(bodies());
  const { truck, assist } = session;
  // ?debug: the session on window, for poking at it from the console or a test script
  if (params.has('debug')) (window as unknown as { __session: Session }).__session = session;
  loading.remove();
  const model = buildTruck(SPEC);
  scene.add(model.root);
  const garage = new Garage(host, SPEC);
  buildYard(scene);
  const markers = buildMarkers(scene);
  const jobPanel = new JobPanel(host, () => !!touchUi);
  const rig = new CameraRig(renderer.domElement, host.clientWidth / host.clientHeight);
  rig.fitTo(SPEC.body.length);

  let voice: EngineVoice | null = null;
  const truckI = new Interp();
  const trailerI = new Interp();
  let trailerModel: TrailerModel | null = null;
  let trailerJob = -1;
  const syncTrailerModel = () => {
    if (trailerJob === session.job.n) return;
    if (trailerModel) { scene.remove(trailerModel.root); trailerModel.dispose(); trailerModel = null; }
    trailerJob = session.job.n;
    if (!session.trailer) return;
    trailerModel = buildTrailer(session.trailer.spec, session.job.cargo);
    scene.add(trailerModel.root);
    trailerI.read(session.trailer.pose(), true);
  };
  truckI.read(truck.pose(), true);
  syncTrailerModel();

  const clock = new FixedStep(SIM_HZ);
  let last = performance.now();
  let pending: SessionCommand[] = [];
  let upsideDown = 0;
  let inWater = 0;
  let helpSeen = false; // the controls card shows until the player first drives off
  const events: GameEvent[] = [];
  let raw = input.read(0);

  const reset = () => {
    session.reset();
    truckI.read(truck.pose(), true);
    if (session.trailer) trailerI.read(session.trailer.pose(), true);
  };

  document.addEventListener('visibilitychange', () => {
    last = performance.now();
    clock.reset();
  });
  const resize = () => {
    renderer.setSize(host.clientWidth, host.clientHeight);
    rig.resize(host.clientWidth / host.clientHeight);
  };
  window.addEventListener('resize', resize);
  // phones report the new size a moment after rotating
  window.addEventListener('orientationchange', () => setTimeout(resize, 250));

  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;

    for (const a of input.takeActions()) {
      if (a === 'camera') rig.cycle();
      else if (a === 'help') dash.toggleHelp();
      else if (a === 'reset') reset();
      else if (a === 'mute') { initAudio(); toggleMute(); }
      else if (a === 'setup') wheelSetup.toggle();
      else if (a === 'garage') garage.toggle();
      else {
        const c = commandFor(a, session);
        if (c) pending.push(c);
      }
    }
    raw = input.read(dt);
    detailPhysics?.update(bodies());

    const step = clock.advance(dt, () => {
      const wasParked = assist.parkingBrake;
      const parkingPressed = pending.some((c) => c.k === 'parking');
      session.step(raw, pending, events);
      pending = [];
      if (parkingPressed) {
        voice?.airHiss(wasParked ? 0.8 : 0.5);
        if (wasParked && !helpSeen) { helpSeen = true; dash.hideHelp(); }
      }
      if (trailerJob !== session.job.n) syncTrailerModel();
      truckI.read(truck.pose());
      if (session.trailer) trailerI.read(session.trailer.pose());
    });
    const alpha = step.alpha;
    truckI.apply(model.root, alpha);
    // fell off the world, or on its roof for a few seconds: put it back
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(truckI.cur.q);
    upsideDown = up.y < 0.3 ? upsideDown + dt : 0;
    // in a river or pond for a moment: back to the depot
    // (not on a bridge over it)
    const tx = truckI.cur.p.x, tz = truckI.cur.p.z;
    inWater = ground && coverAt(ground, tx, tz) === COVER.water && truckI.cur.p.y < groundY(tx, tz) + 1.5 ? inWater + dt : 0;
    if (truckI.cur.p.y < (ground ? ground.seaY - 20 : -20) || upsideDown > 3 || inWater > 1.5) { reset(); upsideDown = 0; inWater = 0; }

    model.root.updateMatrixWorld();
    model.update(truck.wheels(), assist.steerNow);
    const c = session.controls;
    const reversing = truck.dt.gear < 0;
    model.setLights(c.brake > 0.05, reversing);
    // a rigid truck's load shows on its bed while it carries one
    model.setLoad(session.rigid && truck.cargoMass > 0 ? session.job.cargo.look ?? 'sacks' : null, Math.min(1, 0.35 + 0.55 * (truck.cargoMass / Math.max(1, SPEC.payload))));
    if (trailerModel && session.trailer) {
      trailerI.apply(trailerModel.root, alpha);
      trailerModel.root.updateMatrixWorld();
      trailerModel.update(session.trailer.wheels(), session.trailer.legsDown);
      trailerModel.setLights(session.hitch.coupled && c.brake > 0.05, session.hitch.coupled && reversing);
    }
    const towing = session.hitch.coupled && trailerModel ? trailerModel.root : null;
    // look back over the truck while backing up, and while waiting in neutral to pick up a trailer
    const lookBack = truck.dt.gear < 0 || truck.speed < -0.5 || (session.job.stage === 'pickup' && truck.dt.gear === 0 && Math.abs(truck.speed) < 0.3 && (session.couple?.distance ?? 99) < 40);
    rig.update(dt, model.root, model.eye, truck.speed, towing, lookBack);
    model.interior.visible = rig.mode === 'cab';

    // job markers: arrow over the trailer to pick up, outline on the bay to deliver to
    const j = session.job;
    const tb = session.targetBay;
    if (session.rigid && tb) {
      const b = session.bayCheck;
      markers.set({ x: tb.x, y: 4.5, z: (tb.z0 + tb.z1) / 2 }, tb, !!(b?.inside && b.aligned));
    } else if (j.stage === 'pickup' && session.trailer) {
      const k = session.trailer.kingpin();
      markers.set({ x: k.x, y: k.y + 3.2, z: k.z }, null, !!session.couple?.ok);
    } else if (j.stage === 'deliver') {
      const b = session.bayCheck;
      markers.set({ x: j.bay.x, y: 4.5, z: (j.bay.z0 + j.bay.z1) / 2 }, j.bay, !!(b?.inside && b.aligned));
    } else markers.set(null, null, false);
    markers.update(dt);

    // keep the sun's shadow box centred on the truck
    sun.target.position.copy(model.root.position);
    sun.position.copy(model.root.position).add(new THREE.Vector3(120, 180, 80));

    // sound
    if (!voice && ctx) voice = new EngineVoice(SPEC.engine.idle, SPEC.engine.governed);
    if (voice) {
      for (const e of events) {
        if (e === 'grind') voice.grind();
        else if (e === 'coupled') coupleClunk();
        else if (e === 'uncoupled') uncoupleClunk();
        else if (e === 'impact') impactThud();
        else if (e === 'jackknife') jackknifeBang();
        else if (e === 'delivered') deliveredChime();
        else if (e === 'loaded') coupleClunk();
        else if (e === 'cannotCouple') refuse();
      }
      voice.update({
        running: truck.dt.running, cranking: truck.dt.cranking > 0, rpm: truck.dt.rpm,
        idle: SPEC.engine.idle, rated: SPEC.engine.governed, load: truck.dt.load,
        throttle: c.throttle, gearKey: gearLabel(truck.dt), speed: truck.speed, inside: rig.mode === 'cab',
      }, dt);
    }
    events.length = 0;

    renderer.render(scene, rig.camera);
    // more of the detailed ground around the truck, a few milliseconds a frame
    detail?.update(truckI.cur.p.x, truckI.cur.p.z, quality.name === 'low' ? 3 : 4);
    const tp = truck.pose();
    hud.stats.truck = {
      speed: truck.speed, kmh: Math.abs(truck.speed) * 3.6, gear: gearLabel(truck.dt), rpm: truck.dt.rpm,
      x: tp.x, z: tp.z, heading: truck.heading(), camera: rig.mode,
    };
    hud.stats.job = {
      stage: j.stage, coupled: session.hitch.coupled, coupleDistance: session.couple?.distance ?? -1,
      cornersIn: session.bayCheck?.cornersIn ?? -1, damageTruck: session.damage.truck, damageCargo: session.damage.cargo,
    };
    if (ground) {
      hud.stats.world = {
        ground: groundY(tp.x, tp.z) - ground.seaY, cover: coverAt(ground, tp.x, tp.z),
        near: detail?.near.tiles.size ?? 0, far: detail?.far.tiles.size ?? 0, solid: detailPhysics?.solid.length ?? 0,
      };
    }
    hud.frame(dt, session.tick);
    touchUi?.update(assist.steerNow, truck.dt.mode === 'manual', assist.parkingBrake);
    dash.update({ speed: truck.speed, dt: truck.dt, parking: assist.parkingBrake, dir: assist.dir, muted: settings.muted, device: input.lastDevice });
    jobPanel.update(session);
  });

  if (import.meta.env.PROD && 'serviceWorker' in navigator && !params.has('nosw')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

boot();
