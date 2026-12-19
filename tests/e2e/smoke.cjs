// Smoke check: serve the production build, open it in Chromium, wait for frames, and
// check the HUD numbers. Runs once with the default backend and once with ?webgl.
// Usage: npm run build && npm run e2e   (screenshots go to tests/e2e/out/)
const { chromium } = require('playwright');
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

async function check(browser, query, name) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/${query}`);
  await page.waitForFunction(() => window.__rte && window.__rte.frames > 90, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const s = await page.evaluate(() => ({ ...window.__rte }));
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  await page.close();
  const fail = [];
  if (!(s.fps > 0)) fail.push('fps is 0');
  if (!(s.tick > 60)) fail.push('sim did not tick');
  if (errors.length) fail.push('page errors: ' + errors.join(' | '));
  console.log(`${fail.length ? 'FAIL' : 'ok  '} ${name}: backend=${s.backend} fps=${s.fps} tick=${s.tick} frames=${s.frames}`);
  return fail;
}

(async () => {
  mkdirSync(out, { recursive: true });
  const server = await serve();
  const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu'] });
  let failures = [];
  try {
    failures = failures.concat(await check(browser, '?nosw', 'auto'));
    failures = failures.concat(await check(browser, '?nosw&webgl', 'webgl2'));
  } finally {
    await browser.close();
    server.kill();
  }
  if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
