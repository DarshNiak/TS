// Boot: renderer, scene, Rapier world and the player's truck, the fixed-step sim loop,
// cameras, audio, HUD and offline support.
import * as THREE from 'three/webgpu';
import { SIM_HZ } from './config';
import { TRACK } from './data/track';
import { SARATHI } from './data/trucks';
import { initAudio, ctx, toggleMute, settings } from './audio/core';
import { EngineVoice } from './audio/engine';
import { Input, type Action } from './input/input';
import { CameraRig } from './render/cameras';
import { chooseBackend, createRenderer, watchWebGPU } from './render/renderer';
import { chooseQuality, isTouchDevice } from './render/quality';
import { buildScene } from './render/scene';
import { buildTruck } from './render/truckmodel';
import { DriverAssist, type Command } from './sim/assist';
import { gearLabel, type DrivetrainEvent } from './sim/drivetrain';
import { FixedStep } from './sim/fixed';
import { createWorld, GROUND_Y, initPhysics } from './sim/physics';
import { ovalPoint } from './sim/track';
import { Truck } from './sim/truck';
import { Dash } from './ui/dash';
import { Hud } from './ui/hud';
import { TouchControls } from './ui/touch';
import { WheelSetup } from './ui/wheelsetup';
import './style.css';

const DT = 1 / SIM_HZ;

function spawnPoint() {
  // inner (left) lane, a little before the start line
  const p = ovalPoint(TRACK, -25, 0.5 * TRACK.laneWidth);
  return { x: p.x, z: p.z, heading: p.heading, groundY: GROUND_Y };
}

function commandFor(a: Action): Command | null {
  if (a === 'parking' || a === 'ignition' || a === 'mode') return { k: a };
  if (a === 'shiftUp') return { k: 'shift', dir: 1 };
  if (a === 'shiftDown') return { k: 'shift', dir: -1 };
  if (a === 'neutral') return { k: 'gear', gear: 0 };
  if (a === 'reverse') return { k: 'gear', gear: -1 };
  if (a.startsWith('gear')) return { k: 'gear', gear: Number(a.slice(4)) };
  return null;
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
  loading.remove();
  const { renderer, backend } = made;
  const { scene, sun } = buildScene(quality);
  const hud = new Hud(host, backend);
  const dash = new Dash(host, SARATHI);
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

  const world = createWorld(DT);
  const truck = new Truck(world, SARATHI, spawnPoint());
  const assist = new DriverAssist(SARATHI);
  const model = buildTruck(SARATHI);
  scene.add(model.root);
  const rig = new CameraRig(renderer.domElement, host.clientWidth / host.clientHeight);

  let voice: EngineVoice | null = null;
  const prev = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  const cur = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  const readPose = (o: typeof cur) => {
    const p = truck.pose();
    o.p.set(p.x, p.y, p.z);
    o.q.set(p.qx, p.qy, p.qz, p.qw);
  };
  readPose(cur);
  prev.p.copy(cur.p); prev.q.copy(cur.q);

  const clock = new FixedStep(SIM_HZ);
  let last = performance.now();
  let pending: Command[] = [];
  let upsideDown = 0;
  let tick = 0;
  let helpSeen = false; // the controls card shows until the player first drives off
  const events: DrivetrainEvent[] = [];
  let raw = input.read(0);
  let lastControls = { throttle: 0, brake: 0 };

  const reset = () => {
    truck.reset(spawnPoint());
    readPose(cur);
    prev.p.copy(cur.p); prev.q.copy(cur.q);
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
      else {
        const c = commandFor(a);
        if (c) pending.push(c);
      }
    }
    raw = input.read(dt);

    const step = clock.advance(dt, (d) => {
      tick++;
      prev.p.copy(cur.p); prev.q.copy(cur.q);
      for (const c of pending) {
        const wasParked = assist.parkingBrake;
        assist.command(truck, c, raw.clutch, events);
        if (c.k === 'parking' && voice) voice.airHiss(wasParked ? 0.8 : 0.5);
        if (c.k === 'parking' && wasParked && !helpSeen) { helpSeen = true; dash.hideHelp(); }
      }
      pending = [];
      const controls = assist.controls(truck, raw, d, events);
      lastControls = controls;
      truck.step(controls, d, events);
      world.step();
      readPose(cur);
    });
    const alpha = step.alpha;
    model.root.position.lerpVectors(prev.p, cur.p, alpha);
    model.root.quaternion.slerpQuaternions(prev.q, cur.q, alpha);
    // fell off the world, or on its roof for a few seconds: put it back
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cur.q);
    upsideDown = up.y < 0.3 ? upsideDown + dt : 0;
    if (cur.p.y < -20 || upsideDown > 3) { reset(); upsideDown = 0; }

    model.root.updateMatrixWorld();
    model.update(truck.wheels(), assist.steerNow);
    model.setLights(lastControls.brake > 0.05, truck.dt.gear < 0);
    rig.update(dt, model.root, model.eye, truck.speed);
    model.interior.visible = rig.mode === 'cab';

    // keep the sun's shadow box centred on the truck
    sun.target.position.copy(model.root.position);
    sun.position.copy(model.root.position).add(new THREE.Vector3(120, 180, 80));

    // sound
    if (!voice && ctx) voice = new EngineVoice(SARATHI.engine.idle, SARATHI.engine.governed);
    if (voice) {
      for (const e of events) if (e === 'grind') voice.grind();
      voice.update({
        running: truck.dt.running, cranking: truck.dt.cranking > 0, rpm: truck.dt.rpm,
        idle: SARATHI.engine.idle, rated: SARATHI.engine.governed, load: truck.dt.load,
        throttle: lastControls.throttle, gearKey: gearLabel(truck.dt), speed: truck.speed, inside: rig.mode === 'cab',
      }, dt);
    }
    events.length = 0;

    renderer.render(scene, rig.camera);
    hud.stats.truck = {
      speed: truck.speed, kmh: Math.abs(truck.speed) * 3.6, gear: gearLabel(truck.dt), rpm: truck.dt.rpm,
      x: cur.p.x, z: cur.p.z, heading: truck.heading(), camera: rig.mode,
    };
    hud.frame(dt, tick);
    touchUi?.update(assist.steerNow, truck.dt.mode === 'manual', assist.parkingBrake);
    dash.update({ speed: truck.speed, dt: truck.dt, parking: assist.parkingBrake, dir: assist.dir, muted: settings.muted, device: input.lastDevice });
  });

  if (import.meta.env.PROD && 'serviceWorker' in navigator && !params.has('nosw')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

boot();
