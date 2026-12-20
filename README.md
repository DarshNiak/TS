# RTE Truck Simulator

A browser truck-driving and logistics game set on Indian roads, starting in Navsari, Gujarat.
Co-op is peer-to-peer (no game server), with Firebase for accounts and cloud saves.

- Product requirements and build order: [RTE-Truck-Simulator-PRD.md](RTE-Truck-Simulator-PRD.md)
- Current milestone: **M2 — Trailers and cargo** (coupling, articulated trailer and jack-knifing, load that changes handling, damage, top-down reversing camera, a depot with delivery bays). Done before it: M0 — Skeleton, M1 — Drive a truck (keyboard, gamepad, wheel and touch input).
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
software adapter), `?nosw` skips the service worker, `?debug` puts the session on
`window.__session` for the console.

## The yard job (M2)

You start in the depot in the middle of the test track, in front of a trailer. Back under it
(the camera looks back for you), press **F** to couple, drive round to the bay outlined in
orange, reverse the trailer in (the top-down camera helps), and set the parking brake. The
loads rotate: an empty 40 ft container, 12 t of Surat textiles, then 24 t of steel coils from
Hazira on a flatbed, which takes twice as long to get moving and stops much longer. Hitting
the bay wall or bollards, or jack-knifing, damages the truck (it loses power) and the cargo.

## Controls

| Key | Action |
|---|---|
| W / ↑ | Accelerate (in reverse: brake) |
| S / ↓ | Brake; hold at a standstill to select reverse (automatic) |
| A D / ← → | Steer |
| F / Enter | Couple or uncouple the trailer; after a delivery, the next job |
| Space | Parking brake (on at the start: release it to drive; set it in the bay to deliver) |
| T | Gearbox: automatic → manual → manual with clutch pedal |
| E / Q | Shift up / down |
| 1–9, N, R | Select a gear (manual) |
| Shift | Clutch pedal |
| I | Engine on / off |
| C | Camera: chase → cab → top-down (for reversing) → free |
| Drag / scroll | Look around / zoom the chase camera |
| Home | Reset the truck |
| K | Set up a steering wheel and pedals |
| M | Mute |
| H | Show / hide the controls card |

Phones and tablets (hold sideways): on-screen steering wheel (slide your thumb left or right),
GAS and BRAKE pedals, optional tilt steering (tap **TILT**, turn the phone like a wheel; a
quick tap on the on-screen wheel sets straight ahead), buttons for parking brake, camera, gearbox, engine, reset, mute, help and
full screen; + and − shift buttons appear in manual. Drag to look around, pinch to zoom. Phones
get a lighter graphics preset (`?hq` forces full quality, `?lq` the light one, `?touch` shows
the touch controls on a desktop). Add it to the home screen to play full screen in landscape.

Gamepad (standard layout): left stick steers, RT / LT accelerate and brake, RB / LB shift,
A couple, X parking brake, Y camera, B engine, Back gearbox mode. Steering wheels are calibrated once
with **K** and remembered in the browser.

## Layout

```
src/
  config.ts        version, sim rate
  data/            tunable numbers (track, trucks, trailers and cargo, yard)
  sim/             deterministic simulation: fixed-step clock, seeded RNG, track maths,
                   Rapier world, truck body, drivetrain (engine, clutch, gearbox), driver assists,
                   trailer, fifth wheel, yard and bays, damage, the driving session and job
  input/           keyboard, gamepad and steering-wheel input
  audio/           synthesised sound: audio bus, diesel engine voice
  render/          three.js renderer, scene, track and yard, truck and trailer models, cameras
  ui/              HUD, dashboard, job card, controls card, touch controls, wheel setup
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
