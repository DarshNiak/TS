# RTE Truck Simulator

A browser truck-driving and logistics game set on Indian roads, starting in Navsari, Gujarat.
Co-op is peer-to-peer (no game server), with Firebase for accounts and cloud saves.

- Product requirements and build order: [RTE-Truck-Simulator-PRD.md](RTE-Truck-Simulator-PRD.md)
- Current milestone: **M3 — Navsari world** (map phase 0: Navsari, the Dandi road, NH48 and the roads to Surat and Hazira port, streamed in 1 km tiles, with signs in English, Hindi and Gujarati). Done before it: M0 — Skeleton, M1 — Drive a truck (keyboard, gamepad, wheel and touch input), M2 — Trailers and cargo (coupling, jack-knifing, load, damage, the depot's delivery bays).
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
software adapter), `?nosw` skips the service worker, `?track` opens the M0 test track instead
of the map, `?spawn=surat` starts at a junction of the road map (node ids such as `navsari`,
`sachin`, `palsana`, `dandi`, `hazira`), `?truck=bhim-1618` drives that truck (ids below), and `?debug` puts the session on `window.__session`,
plus `__teleport(x, z, heading)` and `__autopilot('surat')` (drives itself until you touch a
control) for the console.

## The Navsari map (M3)

The map is built from real map data: every road, railway, river, creek, lake and stretch of
coast in about 50 km around Navsari (OpenStreetMap, via Overture Maps), at **1:4** scale. Navsari
to Surat is about 10 km of game road, eight minutes at the 80 km/h limiter, while signs and
milestones show real kilometres. The game has some 3,400 roads and 1,800 junctions:

- **NH 48**, four lanes and divided, from Vadodara's side past Palsana and Kadodara, south over
  the Purna, Ambika and Mindhola bridges past the Boriach toll plaza towards Mumbai (the map ends
  at a barrier each way);
- state highways and district roads between Navsari, Surat, Sachin, Jalalpore, Gandevi,
  Bilimora, Chikhli, Palsana and the villages, and the Hazira road to the container port;
- town streets and lanes in the real street plan, with shops, houses and side streets as dense
  as the real towns (from the real building footprints), footpaths, overhead power lines,
  orchards, fields, palms near the coast, the Western Railway main line and the Dandi memorial.

The RTE depot is on the east side of Navsari; leave by the gate in the south. Tab (🗺 on phones)
opens the region map; the line at the bottom names the road you are on and the nearest town.

How it is made:

1. `tools/realmap/extract.py` downloads the map data for the area from Overture Maps
   (roads, rail, water, land use and building footprints) into `tools/realmap/cache/`.
2. `tools/realmap/build.py` turns it into `src/data/real/navsari.json` (1.3 MB): roads joined
   into a graph and classed (NH, major, state highway, town street, lane), duplicate
   carriageways and parallel service roads pruned, rail lines, sea and water polygons, land use,
   and a 100 m grid of building cover and height.
3. The world pipeline (`src/world/`) projects and scales it, fillets and smooths the roads, raises
   bridges where they cross water, shapes the terrain (coastal plain, sea, creeks, road
   corridors), places buildings, shops, trees, poles, signs and landmarks, and cuts it into
   1 km tiles. The dev server makes tiles on request; the build writes them to
   `dist/tiles/navsari/`. The game streams them: colliders for tiles within 450 m of the truck,
   meshes out to the haze (1.6 km, 1 km on phones).

The data in `navsari.json` is © OpenStreetMap contributors, available under the Open Database
License (ODbL), via Overture Maps. To rebuild it: `python3 tools/realmap/extract.py` then
`python3 tools/realmap/build.py` (needs `pyarrow`, `shapely` and `numpy`).

## The Amalsad–Bilimora map (1:1)

A second map, at **true size**: the 15 km corridor from Amalsad down to Bilimora and the
Ambika river, with every road and nearly every building from the map data where it really is.
Pick it on the region map (Tab, or 🗺 on phones), or open the game with `?map=amalsad`.

- **Buildings:** 33,673 real footprints (Overture Maps / OpenStreetMap) as 36,812 boxes. Plain
  footprints become one rotated box; L-shapes and courtyards are split into up to four boxes. Over
  99% are placed; the rest overlap a road centre line in the data and are dropped. The map data has
  no heights here, so floors are estimated from how built-up the block is (2–5 floors in Bilimora's
  core, 1–2 in the villages). Shops face the road on state highways and district roads.
- **Roads:** 315 km, every street and lane. OpenStreetMap has no measured widths for them, so
  widths follow Indian Roads Congress standards: state highway 9.5 m, district road 6.5 m,
  village lane 4 m.
- **Rebuild:** `python3 tools/realmap/extract.py` then `python3 tools/realmap/build.py amalsad`
  writes `src/data/real/amalsad.json`.

## The yard job (M2)

You start in the depot, in front of a trailer. Back under it
(the camera looks back for you), press **F** to couple, drive round to the bay outlined in
orange, reverse the trailer in (the top-down camera helps), and set the parking brake. The
loads rotate: an empty 40 ft container, 12 t of Surat textiles, then 24 t of steel coils from
Hazira on a flatbed, which takes twice as long to get moving and stops much longer. Hitting
the bay wall or bollards, or jack-knifing, damages the truck (it loses power) and the cargo.

## Trucks

Press **G** (🚚 on a phone) for the garage. The choice is saved on the device and the game
reloads with it. Every truck is an original design in Indian style (makes and badges are our
own, not real brands):

| Truck | id | Type | Payload | Engine and gearbox |
| --- | --- | --- | --- | --- |
| RTE Sarathi 4x2 | `sarathi-4x2` | tractor unit, pulls the yard's 40 ft trailers | trailer | 280 hp, 9-speed |
| RTE Bhim 1618 | `bhim-1618` | classic 6-tyre goods truck: painted wooden body, crown over the cab | 9.8 t | 180 hp, 6-speed |
| RTE Vayu 1109 | `vayu-1109` | light 6-tyre truck with a low steel body | 7 t | 140 hp, 6-speed |
| RTE Gaja 2820 | `gaja-2820` | 10-tyre 6x4 with a long steel body (tandem driven rear axles) | 19 t | 250 hp, 9-speed |

A rigid truck has no trailer. Its job: reverse into the marked loading bay and set the parking
brake to load (rice sacks, Valsad mango crates, cotton bales or cement bags fill part or all of
the payload, and show on the bed), then reverse into the delivery bay and park to unload. The
load is real mass on the truck: a full Gaja pulls away slowly and needs much longer to stop.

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
| Tab | Region map |
| G | Garage: pick a truck |
| Drag / scroll | Look around / zoom the chase camera |
| Home | Reset the truck |
| K | Set up a steering wheel and pedals |
| M | Mute |
| H | Show / hide the controls card |

Phones and tablets (hold sideways): on-screen steering wheel, as in Rooftop Acres (grab the rim
and turn it round; it springs back when let go; the **720°** button sets the turn from lock to lock:
90°, 180°, 360° or 720°, saved on the device),
GAS and BRAKE pedals, optional tilt steering (tap **TILT**, turn the phone like a wheel; a
quick tap on the on-screen wheel sets straight ahead), buttons for parking brake, camera, map, garage, gearbox, engine, reset, mute, help and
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
  data/            tunable numbers (track, trucks, trailers and cargo, yard) and the source map
                   of Navsari to Surat (navsari.ts)
  sim/             deterministic simulation: fixed-step clock, seeded RNG, track maths,
                   Rapier world, truck body, drivetrain (engine, clutch, gearbox), driver assists,
                   trailer, fifth wheel, yard and bays, damage, the driving session and job,
                   a route-following autopilot
  world/           world pipeline (projection, roads, bridges, terrain, props, 1 km tiles),
                   road meshes, routes on the road graph, tile streaming
  input/           keyboard, gamepad and steering-wheel input
  audio/           synthesised sound: audio bus, diesel engine voice
  render/          three.js renderer, sky, track and yard, map tiles, signs, truck and trailer
                   models, cameras
  ui/              HUD, dashboard, job card, region map, garage, controls card, touch controls, wheel setup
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
