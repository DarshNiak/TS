// Boot: renderer, scene, fixed-step sim loop, camera, HUD, offline support.
import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SIM_HZ } from './config';
import { chooseBackend, createRenderer, watchWebGPU } from './render/renderer';
import { buildScene } from './render/scene';
import { FixedStep } from './sim/fixed';
import { newSim, pacePose, step } from './sim/world';
import { Hud } from './ui/hud';
import './style.css';

async function boot(): Promise<void> {
  const host = document.getElementById('app')!;
  const params = new URLSearchParams(location.search);

  let made;
  try {
    const want = await chooseBackend(params);
    if (want === 'webgpu') watchWebGPU(params);
    made = await createRenderer(host, want);
  } catch (err) {
    host.innerHTML = '<p class="fatal">This browser cannot run 3D graphics (no WebGPU or WebGL2). Try a recent Chrome, Edge or Firefox.</p>';
    throw err;
  }
  const { renderer, backend } = made;
  const { scene, sun, truck } = buildScene();
  const hud = new Hud(host, backend);

  const camera = new THREE.PerspectiveCamera(55, host.clientWidth / host.clientHeight, 0.5, 3000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48; // stay above the ground
  controls.minDistance = 8;
  controls.maxDistance = 600;

  // follow the pace car until the player drags the camera; F toggles follow
  let follow = true;
  controls.addEventListener('start', () => (follow = false));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'f' || e.key === 'F') follow = !follow;
  });

  const sim = newSim();
  let prevPace = sim.paceS;
  const clock = new FixedStep(SIM_HZ);
  let last = performance.now();
  // start behind and to the right of the pace car, looking at it
  const start = pacePose(sim.paceS, sim.paceS, 0);
  controls.target.set(start.x, 1.5, start.z);
  camera.position.set(start.x - 14, 6, start.z + 16);
  const lastTarget = controls.target.clone();

  document.addEventListener('visibilitychange', () => {
    // don't fast-forward the sim after the tab was hidden
    last = performance.now();
    clock.reset();
  });

  window.addEventListener('resize', () => {
    renderer.setSize(host.clientWidth, host.clientHeight);
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
  });

  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    const r = clock.advance(dt, (d) => {
      prevPace = sim.paceS;
      step(sim, d);
    });

    const pose = pacePose(prevPace, sim.paceS, r.alpha);
    truck.position.set(pose.x, 0, pose.z);
    truck.rotation.y = pose.heading;

    if (follow) {
      // move the orbit target with the truck, keeping the camera's offset
      const aim = new THREE.Vector3(truck.position.x, 1.5, truck.position.z);
      camera.position.add(aim.clone().sub(lastTarget));
      controls.target.copy(aim);
    }
    lastTarget.copy(controls.target);
    controls.update();

    // keep the sun's shadow box centred on what the camera looks at
    sun.target.position.copy(controls.target);
    sun.position.copy(controls.target).add(new THREE.Vector3(120, 180, 80));

    renderer.render(scene, camera);
    hud.frame(dt, sim.tick);
  });

  if (import.meta.env.PROD && 'serviceWorker' in navigator && !params.has('nosw')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

boot();
