// Smoke check: serve the production build, open it in Chromium, wait for frames, and
// check the HUD numbers. Runs once with the default backend and once with ?webgl.
// Usage: npm run build && npm run e2e   (screenshots go to tests/e2e/out/)
const { chromium, devices } = require('playwright');
const { spawn } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

const PORT = 4173 + Math.floor(Math.random() * 500);
const root = path.resolve(__dirname, '../..');
const out = path.join(__dirname, 'out');

function serve() {
  const p = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('preview server did not start')), 20000);
    p.stdout.on('data', (d) => { if (String(d).includes(String(PORT))) { clearTimeout(t); resolve(p); } });
    p.on('exit', (c) => reject(new Error('preview exited ' + c)));
  });
}

async function check(browser, query, name, drive) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/${query}`);
  await page.waitForFunction(() => window.__rte && window.__rte.frames > 90, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const s = await page.evaluate(() => ({ ...window.__rte }));
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  const fail = [];
  if (drive) {
    // release the parking brake, hold the accelerator, steer a little, then look from each camera
    await page.keyboard.press('Space');
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(9000);
    const t = await page.evaluate(() => ({ ...window.__rte.truck }));
    await page.screenshot({ path: path.join(out, `${name}-chase.png`) });
    await page.keyboard.up('KeyW');
    console.log(`     drove: ${t.kmh.toFixed(1)} km/h in ${t.gear} at ${Math.round(t.rpm)} rpm, x=${t.x.toFixed(1)}`);
    if (!(t.kmh > 10)) fail.push(`truck did not drive off (${t.kmh.toFixed(1)} km/h)`);
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(out, `${name}-cab.png`) });
    // look across at the driver's side window and back over the shoulder
    const box = await page.locator('#game-canvas').boundingBox();
    await page.mouse.move(box.width / 2, box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.width / 2 - 350, box.height / 2, { steps: 4 });
    await page.screenshot({ path: path.join(out, `${name}-cab-look.png`) });
    await page.mouse.up();
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(out, `${name}-free.png`) });
    // brake until stopped (holding on afterwards would engage automatic reverse)
    await page.keyboard.down('KeyS');
    const t0 = Date.now();
    let b;
    do {
      await page.waitForTimeout(100);
      b = await page.evaluate(() => ({ ...window.__rte.truck }));
    } while (b.kmh > 1 && Date.now() - t0 < 8000);
    await page.keyboard.up('KeyS');
    console.log(`     braked: ${b.kmh.toFixed(1)} km/h in ${b.gear} after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    if (!(b.kmh < 3)) fail.push(`truck did not stop (${b.kmh.toFixed(1)} km/h)`);
  }
  await page.close();
  if (!(s.fps > 0)) fail.push('fps is 0');
  if (!(s.tick > 60)) fail.push('sim did not tick');
  if (errors.length) fail.push('page errors: ' + errors.join(' | '));
  console.log(`${fail.length ? 'FAIL' : 'ok  '} ${name}: backend=${s.backend} fps=${s.fps} tick=${s.tick} frames=${s.frames}`);
  return fail;
}

// Yard: back the truck under the trailer with the keyboard (simple speed control by polling),
// couple with F, pull away with the trailer, and look from the chase and top-down cameras.
async function yard(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/?nosw&webgl`);
  await page.waitForFunction(() => window.__rte && window.__rte.job && window.__rte.frames > 30, null, { timeout: 30000 });
  const fail = [];
  const job = () => page.evaluate(() => ({ ...window.__rte.job, speed: window.__rte.truck.speed }));
  await page.keyboard.press('Space'); // parking brake off (also hides the help card)
  // automatic: hold S at a standstill to select reverse, then S drives backwards and W brakes
  let held = '';
  const hold = async (k) => { if (held === k) return; if (held) await page.keyboard.up(held); held = k; if (k) await page.keyboard.down(k); };
  const t0 = Date.now();
  let j = await job();
  while (Date.now() - t0 < 60000) {
    j = await job();
    if (j.coupleDistance >= 0 && j.coupleDistance < 0.4 && Math.abs(j.speed) < 0.5) break;
    // gentle near the trailer: on slow software-rendered frames each poll can be half a second apart
    const want = Math.min(1.4, 0.2 * j.coupleDistance + 0.1);
    if (process.env.E2E_TRACE) console.log('       yard', ((Date.now() - t0) / 1000).toFixed(1), j.coupleDistance.toFixed(2), j.speed.toFixed(2), held);
    const back = -j.speed; // reversing speed
    if (j.coupleDistance < 0.35) await hold('KeyW');
    else await hold(back < want ? 'KeyS' : back > want + 0.2 ? 'KeyW' : '');
    await page.waitForTimeout(60);
  }
  await hold('KeyW');
  await page.waitForTimeout(400);
  await hold('');
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(500);
  j = await job();
  console.log(`     yard: backed to ${j.coupleDistance.toFixed(2)} m in ${((Date.now() - t0) / 1000).toFixed(0)} s, coupled=${j.coupled}, stage=${j.stage}`);
  if (!j.coupled) fail.push('yard: did not couple');
  // pull away with the trailer
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(5000);
  await page.keyboard.up('KeyW');
  await page.screenshot({ path: path.join(out, 'yard-chase.png') });
  for (let i = 0; i < 2; i++) await page.keyboard.press('KeyC');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(out, 'yard-top.png') });
  const t = await page.evaluate(() => ({ ...window.__rte.truck }));
  if (t.camera !== 'top') fail.push(`yard: camera is ${t.camera}, not top`);
  if (!(t.kmh > 5)) fail.push(`yard: did not pull away (${t.kmh.toFixed(1)} km/h)`);
  if (errors.length) fail.push('yard page errors: ' + errors.join(' | '));
  console.log(`${fail.length ? 'FAIL' : 'ok  '} yard: pulling ${t.kmh.toFixed(1)} km/h, camera ${t.camera}`);
  await page.close();
  return fail;
}

// Amalsad – Bilimora map: tiles stream in, the region map opens, and the autopilot drives out of
// the depot down the state highway towards Bilimora with no tile missing under the truck.
async function world(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/?nosw&webgl&debug`);
  await page.waitForFunction(() => window.__rte && window.__rte.world && window.__rte.frames > 30, null, { timeout: 60000 });
  const fail = [];
  await page.keyboard.press('KeyH');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(500);
  if (!(await page.locator('#map').isVisible())) fail.push('world: map did not open');
  await page.screenshot({ path: path.join(out, 'world-map.png') });
  await page.keyboard.press('Tab');
  const ok = await page.evaluate(() => window.__autopilot('bilimora'));
  if (!ok) fail.push('world: no route to Bilimora');
  const t0 = Date.now();
  let top = 0, w = null, t = null, shot = 0, start = await page.evaluate(() => ({ ...window.__rte.truck })), dist = 0;
  while (Date.now() - t0 < 150000) {
    await page.waitForTimeout(1000);
    ({ w, t } = await page.evaluate(() => ({ w: { ...window.__rte.world }, t: { ...window.__rte.truck } })));
    top = Math.max(top, t.kmh);
    dist += Math.hypot(t.x - start.x, t.z - start.z); // driven along the road, polled each second
    start = t;
    if (shot === 0 && t.kmh > 70) { await page.screenshot({ path: path.join(out, 'world-drive.png') }); shot = 1; }
    if (!w.autopilot) break;
  }
  await page.screenshot({ path: path.join(out, 'world-end.png') });
  const place = await page.locator('#place').textContent();
  console.log(`     world: top ${top.toFixed(0)} km/h, ${dist.toFixed(0)} m driven in ${((Date.now() - t0) / 1000).toFixed(0)} s, tiles ${w.physics} solid / ${w.views} drawn, misses ${w.misses}, slowest tile ${w.worstBuildMs} ms, at "${place}"`);
  if (!(top > 70)) fail.push(`world: autopilot top speed ${top.toFixed(0)} km/h`);
  if (!(dist > 800)) fail.push(`world: only ${dist.toFixed(0)} m driven`);
  if (w.misses !== 0) fail.push(`world: ${w.misses} frames with a missing tile under the truck`);
  if (errors.length) fail.push('world page errors: ' + errors.join(' | '));
  console.log(`${fail.length ? 'FAIL' : 'ok  '} world`);
  await page.close();
  return fail;
}

// Rigid truck: the garage lists every truck; the 10-wheeler drives off, then parked in its
// loading bay with the parking brake set it loads, and the load shows on the bed.
async function rigid(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/?nosw&webgl&debug&truck=gaja-2820`);
  await page.waitForFunction(() => window.__rte && window.__rte.frames > 30, null, { timeout: 60000 });
  const fail = [];
  await page.keyboard.press('KeyH');
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(300);
  const cards = await page.locator('#garage .truck').count();
  const on = await page.locator('#garage .truck.on b').textContent();
  await page.screenshot({ path: path.join(out, 'garage.png') });
  if (cards !== 6) fail.push(`rigid: garage shows ${cards} trucks`);
  if (on !== 'RTE Gaja 2820') fail.push(`rigid: garage marks ${on} as current`);
  await page.keyboard.press('KeyG');
  const info = await page.evaluate(() => ({ trailer: !!window.__session.trailer, wheels: window.__session.truck.wheels().length }));
  if (info.trailer || info.wheels !== 6) fail.push(`rigid: trailer ${info.trailer}, ${info.wheels} wheels`);
  // drive off: parking brake off, accelerator held
  await page.keyboard.press('Space');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(5000);
  await page.keyboard.up('KeyW');
  const moving = await page.evaluate(() => ({ ...window.__rte.truck }));
  // park it nose-out in the loading bay and set the parking brake
  await page.evaluate(() => {
    const s = window.__session, bay = s.job.load, tail = -Math.min(...s.spec.colliders.map((c) => c.x0));
    s.truck.reset({ x: bay.x, z: bay.z0 + 1 + tail, heading: -Math.PI / 2, groundY: 0.06 });
  });
  await page.keyboard.press('Space');
  await page.waitForTimeout(3000);
  const job = await page.evaluate(() => ({ ...window.__rte.job, cargo: window.__session.truck.cargoMass }));
  await page.screenshot({ path: path.join(out, 'rigid-loaded.png') });
  console.log(`     rigid: drove ${moving.kmh.toFixed(1)} km/h, stage ${job.stage}, load ${job.cargo} kg`);
  if (!(moving.kmh > 8)) fail.push(`rigid: did not drive off (${moving.kmh.toFixed(1)} km/h)`);
  if (job.stage !== 'deliver' || !(job.cargo > 0)) fail.push(`rigid: did not load in the bay (stage ${job.stage})`);
  if (errors.length) fail.push('rigid page errors: ' + errors.join(' | '));
  console.log(`${fail.length ? 'FAIL' : 'ok  '} rigid`);
  await page.close();
  return fail;
}

// Phone: emulated Pixel 7 held sideways, driven with real multi-touch events (one thumb on the
// accelerator, the other dragging the wheel), plus a portrait screenshot for the rotate hint.
async function phone(browser) {
  // sensors granted, as Android Chrome does by default (iOS asks on the TILT tap)
  const ctx = await browser.newContext({ ...devices['Pixel 7 landscape'], permissions: ['accelerometer', 'gyroscope', 'magnetometer'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/?nosw&webgl`);
  await page.waitForFunction(() => window.__rte && window.__rte.frames > 60, null, { timeout: 30000 });
  const fail = [];
  if (!(await page.locator('#touch').isVisible())) fail.push('touch controls not shown');
  await page.screenshot({ path: path.join(out, 'phone-start.png') });
  const centre = async (sel) => { const b = await page.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  await page.locator('#touch [data-a="parking"]').tap();
  const gas = await centre('#touch .accel'), wheel = await centre('#touch .wheel');
  const cdp = await ctx.newCDPSession(page);
  // heading turned so far, unwrapped: a fast turn can pass ±π between polls of the final value
  const turnWatch = () => {
    let last = null, total = 0;
    return async () => {
      const h = await page.evaluate(() => window.__rte.truck.heading);
      if (last !== null) total += Math.atan2(Math.sin(h - last), Math.cos(h - last));
      if (process.env.E2E_TRACE) console.log("       h", h.toFixed(3), total.toFixed(3));
      last = h;
      return total;
    };
  };
  const pollTurn = async (watch, ms) => { const t0 = Date.now(); let a = await watch(); while (Date.now() - t0 < ms) { await page.waitForTimeout(100); a = await watch(); } return a; };
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i })) });
  await touch('touchStart', [{ ...gas, id: 1 }]);
  await page.waitForTimeout(6000);
  const straight = await page.evaluate(() => ({ ...window.__rte.truck }));
  // second thumb on the wheel's rim, turned 150° anticlockwise: steer left while still accelerating
  const lockText = await page.locator('#touch [data-a="lock"]').textContent();
  if (lockText !== '720°') fail.push(`phone: wheel lock button reads ${lockText}, not 720°`);
  const rimR = (await page.locator('#touch .wheel').boundingBox()).width * 0.4;
  const rim = (deg) => ({ x: wheel.x + rimR * Math.cos(deg * Math.PI / 180), y: wheel.y + rimR * Math.sin(deg * Math.PI / 180), id: 2 });
  const wheelTurn = turnWatch();
  await wheelTurn();
  await touch('touchStart', [{ ...gas, id: 1 }, rim(-90)]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ ...gas, id: 1 }, rim(-90 - i * 15)]); await wheelTurn(); await page.waitForTimeout(40); }
  const wheelTurned = await pollTurn(wheelTurn, 3000);
  await page.screenshot({ path: path.join(out, 'phone-drive.png') });
  const turned = await page.evaluate(() => ({ ...window.__rte.truck }));
  await touch('touchEnd', []);
  console.log(`     phone: ${straight.kmh.toFixed(1)} km/h, heading ${straight.heading.toFixed(2)} → ${turned.heading.toFixed(2)} (turned ${wheelTurned.toFixed(2)} rad) after steering left`);
  if (!(straight.kmh > 10)) fail.push(`phone: truck did not drive off (${straight.kmh.toFixed(1)} km/h)`);
  if (!(wheelTurned > 0.15)) fail.push('phone: wheel did not steer left');
  // tilt steering: switch it on, hold the phone level, then turn it 15° left with the gas held
  await page.locator('#touch [data-a="reset"]').tap();
  await page.locator('#touch [data-a="parking"]').tap(); // reset sets the parking brake
  await page.locator('#touch [data-a="tilt"]').click();
  const orient = (turnDeg) => page.evaluate((t) => {
    // beta/gamma of a phone held upright and turned t degrees anticlockwise, for the current screen angle
    const a = (screen.orientation && screen.orientation.angle) || 0, D = Math.PI / 180;
    const sx = Math.sin(t * D), sy = Math.cos(t * D);
    const [rx, ry, tx, ty] = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]][Math.round(a / 90) % 4];
    const ux = sx * rx + sy * tx, uy = sx * ry + sy * ty; // screen → device
    const beta = Math.asin(uy) / D, gamma = Math.atan2(-ux, 1e-9) / D;
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta, gamma }));
  }, turnDeg);
  for (let i = 0; i < 3; i++) { await orient(0); await page.waitForTimeout(50); }
  await touch('touchStart', [{ ...gas, id: 1 }]);
  await page.waitForTimeout(4000);
  const tiltStart = await page.evaluate(() => ({ ...window.__rte.truck }));
  const tiltTurn = turnWatch();
  await tiltTurn();
  for (let i = 0; i < 40; i++) { await orient(15); await page.waitForTimeout(50); if (i % 4 === 3) await tiltTurn(); }
  const tiltTurned = await tiltTurn();
  const tiltEnd = await page.evaluate(() => ({ ...window.__rte.truck }));
  await touch('touchEnd', []);
  const tiltOn = await page.locator('#touch [data-a="tilt"].lit').count();
  console.log(`     tilt: on=${tiltOn === 1}, ${tiltStart.kmh.toFixed(1)} → ${tiltEnd.kmh.toFixed(1)} km/h, heading ${tiltStart.heading.toFixed(2)} → ${tiltEnd.heading.toFixed(2)} (turned ${tiltTurned.toFixed(2)} rad) with the phone turned 15° left`);
  if (tiltOn !== 1) fail.push('phone: tilt did not switch on');
  if (!(tiltTurned > 0.1)) fail.push('phone: tilt did not steer left');
  await page.setViewportSize({ width: 412, height: 839 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(out, 'phone-portrait.png') });
  if (!(await page.locator('#rotate').isVisible())) fail.push('phone: no rotate hint in portrait');
  if (errors.length) fail.push('phone page errors: ' + errors.join(' | '));
  const s = await page.evaluate(() => ({ ...window.__rte }));
  console.log(`${fail.length ? 'FAIL' : 'ok  '} phone: backend=${s.backend} fps=${s.fps}`);
  await ctx.close();
  return fail;
}

(async () => {
  mkdirSync(out, { recursive: true });
  const server = await serve();
  const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu'] });
  let failures = [];
  // E2E_ONLY=yard,rigid runs just those checks
  const only = (process.env.E2E_ONLY || '').split(',').filter(Boolean);
  const want = (n) => !only.length || only.includes(n);
  try {
    if (want('auto')) failures = failures.concat(await check(browser, '?nosw', 'auto'));
    if (want('webgl2')) failures = failures.concat(await check(browser, '?nosw&webgl', 'webgl2', true));
    if (want('yard')) failures = failures.concat(await yard(browser));
    if (want('world')) failures = failures.concat(await world(browser));
    if (want('rigid')) failures = failures.concat(await rigid(browser));
    if (want('phone')) failures = failures.concat(await phone(browser));
  } finally {
    await browser.close();
    server.kill();
  }
  if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
