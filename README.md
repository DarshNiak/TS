# RTE Truck Simulator

A browser truck-driving and logistics game set on Indian roads, starting in Navsari, Gujarat.
Co-op is peer-to-peer (no game server), with Firebase for accounts and cloud saves.

- Product requirements and build order: [RTE-Truck-Simulator-PRD.md](RTE-Truck-Simulator-PRD.md)
- Current milestone: **M0 — Skeleton** (test track, fixed-step loop, WebGPU with WebGL2 fallback, PWA, GitHub Pages deploy)
- Play the latest build: https://darshniak.github.io/TS/

## Develop

```sh
npm install
npm run dev        # local dev server
npm test           # unit tests (Vitest)
npm run build      # type-check and production build into dist/
npm run e2e        # after a build: Playwright smoke check, screenshots in tests/e2e/out/
```

Address options: `?webgl` forces the WebGL2 backend, `?webgpu` forces WebGPU (even on a
software adapter), `?nosw` skips the service worker. In game: drag to orbit, scroll to zoom,
**F** toggles following the pace truck.

## Layout

```
src/
  config.ts        version, sim rate
  data/            tunable numbers (track, pace car)
  sim/             deterministic simulation: fixed-step clock, seeded RNG, track maths, world state
  render/          three.js renderer, scene, track geometry
  ui/              HUD
public/            PWA manifest, icon, service worker
tests/             Vitest unit tests; e2e/ Playwright smoke check
```

Everything in `src/sim/` must be deterministic (no `Math.random`, no wall-clock time), so every
co-op player's copy stays identical.

## Deploy

Same as Rooftop Acres: every push to `main` (or the current `claude/` working branch) runs the
tests, builds, and force-pushes `dist/` to the `gh-pages` branch, which GitHub Pages serves at
https://darshniak.github.io/TS/. The build uses relative paths (`base: './'`), so it works from
that sub-path.
