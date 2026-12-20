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
import { loadSignFonts } from './render/signs';
import { WorldView } from './render/worldmesh';
import { buildTrailer, type TrailerModel } from './render/trailermodel';
import { buildTruck } from './render/truckmodel';
import { buildMarkers, buildYard } from './render/yardmesh';
import { gearLabel } from './sim/drivetrain';
import { FixedStep } from './sim/fixed';
import { Autopilot } from './sim/autopilot';
import { initPhysics } from './sim/physics';
import { Session, type GameEvent, type SessionCommand } from './sim/session';
import type { Pose } from './sim/truck';
import { Dash } from './ui/dash';
import { chosenTruck, Garage } from './ui/garage';
import { Hud } from './ui/hud';
import { JobPanel } from './ui/jobpanel';
import { TouchControls } from './ui/touch';
import { MapView } from './ui/map';
import { WheelSetup } from './ui/wheelsetup';
import { WORLD } from './data/map';
import { project } from './world/geo';
import { RoadGraph } from './world/route';
import { edgeWalls, WorldStream } from './world/stream';
import type { TileData, WorldIndex } from './world/tiles';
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
  // the Amalsad - Bilimora map, or ?track for the M0 test track
  const onMap = !params.has('track');
  const low = quality.trees < 600;
  let index: WorldIndex | null = null;
  if (onMap) {
    loading.textContent = 'Loading Amalsad – Bilimora…';
    [index] = await Promise.all([fetch('./tiles/index.json').then((r) => r.json() as Promise<WorldIndex>), loadSignFonts()]);
  }
  const { scene, sun } = onMap ? buildSky(quality, low ? 1100 : 1700) : buildScene(quality);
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
  const { truck, assist } = session;
  // ?debug: the session on window, for poking at it from the console or a test script
  if (params.has('debug')) (window as unknown as { __session: Session }).__session = session;
  // map tiles stream in around the truck: colliders close by, meshes as far as the haze
  let view: WorldView | null = null;
  let stream: WorldStream | null = null;
  let map: MapView | null = null;
  if (index) {
    view = new WorldView(scene, low ? 0.45 : 1, low ? 2 : 1);
    const source = { tile: (tx: number, tz: number) => fetch(`./tiles/${tx}_${tz}.json`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<TileData>; }) };
    stream = new WorldStream(index, source, session.world, view, { render: low ? 1000 : 1600, physics: 450 });
    edgeWalls(session.world, index);
    const p0 = truck.pose();
    await stream.preload(p0.x, p0.z, 700, (d, n) => { loading.textContent = `Loading Amalsad – Bilimora… ${d}/${n}`; });
    // build the views near the start before the first frame
    for (let k = 0; k < 12; k++) stream.update(p0.x, p0.z);
    map = new MapView(host, index);
  }
  loading.remove();
  const graph = index ? new RoadGraph(index) : null;
  let autopilot: Autopilot | null = null;
  const teleport = async (x: number, z: number, heading: number) => {
    if (!stream) return;
    await stream.preload(x, z, 500);
    const g = stream.heightAt(x, z) ?? 0;
    session.teleport(x, z, heading, g + 0.45);
    stream.update(x, z);
    truckI.read(truck.pose(), true);
  };
  /** drive by itself to a node of the road map (debugging and the e2e check) */
  const autoDrive = (to: string) => {
    if (!graph || !index) return false;
    const p = truck.pose();
    let from = index.nodes[0], best = Infinity;
    for (const n of index.nodes) { const d = Math.hypot(n.x - p.x, n.z - p.z); if (d < best) { best = d; from = n; } }
    const inYard = Math.abs(p.x) < 95 && p.z < 76;
    const lead = inYard ? [{ x: p.x, z: p.z }, { x: p.x + 20 * Math.cos(truck.heading()), z: p.z - 20 * Math.sin(truck.heading()) }, { x: -8, z: 30 }, { x: -2, z: 60 }] : [{ x: p.x, z: p.z }];
    const r = graph.route(inYard ? 'depot' : from.id, to, lead);
    if (!r) return false;
    autopilot = new Autopilot(r.pts);
    if (assist.parkingBrake) pending.push({ k: 'parking' });
    return true;
  };
  if (params.has('debug')) Object.assign(window, { __teleport: teleport, __autopilot: autoDrive, __stream: stream, __graph: graph });
  const model = buildTruck(SPEC);
  scene.add(model.root);
  const garage = new Garage(host, SPEC);
  buildYard(scene);
  // ?spawn=bilimora (a town, or a node id), or ?at=lat,lon (the junction nearest a real place):
  // start somewhere else on the map
  const spawn = params.get('spawn');
  let spawnNode = spawn && index ? index.nodes.find((n) => n.id === (index!.alias?.[spawn] ?? spawn)) : null;
  const at = params.get('at')?.split(',').map(Number);
  if (at && at.length === 2 && index) {
    const p = project([at[0], at[1]]);
    let bd = Infinity;
    for (const n of index.nodes) { const d = Math.hypot(n.x - p.x, n.z - p.z); if (n.kind === 'junction' && d < bd) { bd = d; spawnNode = n; } }
  }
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
  let placeTimer = 0;
  let helpSeen = false; // the controls card shows until the player first drives off
  const events: GameEvent[] = [];
  let raw = input.read(0);

  const reset = () => {
    session.reset();
    truckI.read(truck.pose(), true);
    if (session.trailer) trailerI.read(session.trailer.pose(), true);
  };

  if (spawnNode && index) {
    // face along a road leaving the node, on its left lane
    let h = 0, x = spawnNode.x, z = spawnNode.z;
    // the biggest road leaving the node
    const rank = { nh: 4, major: 3, sh: 2, town: 1, lane: 0 } as const;
    const arms = index.roads.filter((r) => (r.from === spawnNode.id || r.to === spawnNode.id) && r.p.length >= 10).sort((a, b) => rank[b.cls] - rank[a.cls]);
    for (const r of arms) {
      const n = r.p.length;
      if (r.from === spawnNode.id) { h = Math.atan2(-(r.p[7] - r.p[1]), r.p[6] - r.p[0]); x = r.p[6]; z = r.p[7]; break; }
      if (r.to === spawnNode.id) { h = Math.atan2(-(r.p[n - 7] - r.p[n - 1]), r.p[n - 8] - r.p[n - 2]); x = r.p[n - 8]; z = r.p[n - 7]; break; }
    }
    await teleport(x - Math.sin(h) * 2, z - Math.cos(h) * 2, h);
  }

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
      else if (a === 'map') map?.toggle();
      else if (a === 'garage') garage.toggle();
      else {
        const c = commandFor(a, session);
        if (c) pending.push(c);
      }
    }
    raw = input.read(dt);
    if (autopilot) {
      const touched = raw.accel > 0.05 || raw.brake > 0.05 || Math.abs(raw.steer) > 0.1;
      if (touched || autopilot.done) autopilot = null;
      else raw = autopilot.drive(truck);
    }
    const tp0 = truck.pose();
    stream?.update(tp0.x, tp0.z);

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
    if (truckI.cur.p.y < (onMap ? WORLD.water - 1.5 : -20) || upsideDown > 3) { reset(); upsideDown = 0; autopilot = null; }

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

    if (view) view.follow(rig.camera.position.x, rig.camera.position.z);
    if (map) {
      placeTimer -= dt;
      if (placeTimer <= 0) { placeTimer = 0.3; map.where(truckI.cur.p.x, truckI.cur.p.z); }
      map.draw(truckI.cur.p.x, truckI.cur.p.z, truck.heading());
    }
    renderer.render(scene, rig.camera);
    const tp = truck.pose();
    hud.stats.truck = {
      speed: truck.speed, kmh: Math.abs(truck.speed) * 3.6, gear: gearLabel(truck.dt), rpm: truck.dt.rpm,
      x: tp.x, z: tp.z, heading: truck.heading(), camera: rig.mode,
    };
    hud.stats.job = {
      stage: j.stage, coupled: session.hitch.coupled, coupleDistance: session.couple?.distance ?? -1,
      cornersIn: session.bayCheck?.cornersIn ?? -1, damageTruck: session.damage.truck, damageCargo: session.damage.cargo,
    };
    if (stream) hud.stats.world = { ...stream.counts(), misses: stream.misses, worstBuildMs: Math.round(stream.worstBuildMs), autopilot: !!autopilot };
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
