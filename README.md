# RTE Truck Simulator

A browser truck-driving and logistics game set on Indian roads, starting at Amalsad and Bilimora
in Navsari district, Gujarat.
Co-op is peer-to-peer (no game server), with Firebase for accounts and cloud saves.

- Product requirements and build order: [RTE-Truck-Simulator-PRD.md](RTE-Truck-Simulator-PRD.md)
- Current milestone: **M3 — the real world**, rebuilt from scratch, ground first: the real ground heights of Amalsad – Bilimora are in, with the real roads and railway shaped into it metre by metre near the truck (see below); buildings and trees come next. The first map (built from open map and satellite data) was removed with all its code. Done before it: M0 — Skeleton, M1 — Drive a truck (keyboard, gamepad, wheel and touch input), M2 — Trailers and cargo (coupling, jack-knifing, load, damage, the depot's delivery bays).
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
software adapter), `?nosw` skips the service worker, `?track` opens the M0 test track instead of the map, `?flat` the map's 20 m ground without the roads, `?at=20.7695,72.9615,90` starts at that latitude and longitude on the ground (facing 90° = north; 0 = east), `?truck=bhim-1618` drives that truck (ids below), and `?debug` puts the session on `window.__session` for the console.

## The map: real ground, roads and railway (M3, steps 1 and 2)

The game starts at the depot near Amalsad on the real ground of Amalsad – Bilimora: 9.4 km by
11.1 km (72.915–73.005° E, 20.745–20.845° N), heights every 20 m, the Kaveri and Ambika valleys
near sea level and the land between them up to about 18 m. The ground is tinted by its land
cover (orchards, fields, towns, water); driving into a river or pond (not over it on a bridge)
puts the truck back at the depot. No buildings or trees yet.

The roads and the railway are where they really are (OpenStreetMap, via Overture Maps), with
their real bridges. Their shapes are how roads are built here, since no survey of this area is
public (widths from the Indian Roads Congress: highways 7 m, district roads 5.5 m, village roads
3.75 m):

- in open country a road runs on a low embankment (0.35–0.9 m) with earth shoulders, side slopes
  and a ditch; in a town it sits just above the ground with a kerb and a drain each side;
- its level follows the real ground, smoothed along it, never steeper than its class allows;
- the railway runs on a 2 m embankment of ballast with broad-gauge rails; roads climb onto it at
  level crossings; bridges over it, over roads and over rivers have decks, parapets and piers,
  with approach embankments up to them; roads meet at junctions at one level.

Near the truck the ground is sampled every metre (2 m on phones) out to about 200 m, every 4 m
(8 m) out to 1–1.5 km, and the 20 m ground beyond; tiles load nearest first while you drive. The
physics has the 1 m ground under the truck and trailer (and the 20 m ground 3 m below it, as a
net). Road edges are drawn per pixel, so they stay sharp at every level. `src/world/lines.ts`
makes the shapes, `src/world/detail.ts` the tiles, their physics and the bridge decks, and
`src/render/detailmesh.ts` and `linesmesh.ts` draw them. `python3 tools/map/extract.py` reads
the roads from Overture, and `python3 tools/map/roads.py` writes `public/map/roads.json`.

How the heights are made (`python3 tools/terrain/build.py`, then `python3 tools/terrain/preview.py`
for a shaded relief picture): the Copernicus DEM (30 m) is a surface model, so over the orchards
and towns it measures treetops and roofs, about 3–7 m above the ground. The heights over open
fields (ESA WorldCover 10 m: crops, grass, bare earth, open for 100 m around) are taken as ground,
the lower quarter of them locally, and the smoothest surface through them is fitted under the
trees and buildings; rivers and ponds keep their water level. On a tenth of the fields left out
of the fit it is 0.5 m off on average; under the large orchards, far from any field, it can be
off by more. The depot yard is levelled, blending into the real ground over 60 m. The data is
`public/terrain/amalsad.json` (base64 of the heights in cm, then the land cover) with its size and place in
`src/data/terrain.ts`; `src/world/ground.ts` makes it the physics heightfield and
`src/render/groundmesh.ts` the meshes, on the same triangles.

Credits: Copernicus DEM © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018,
provided under COPERNICUS by the European Union and ESA; land cover © ESA WorldCover project 2021
(CC BY 4.0); roads and railway © OpenStreetMap contributors (ODbL), via Overture Maps.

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
| RTE Saathi 10 | `saathi-10` | 1-tonne pickup for local transport: small cab with a short bonnet, painted drop-side deck, ladder frame, single rear tyres | 1 t | 26 hp 900 cc two-cylinder, 5-speed, 80 km/h |
| RTE Chhota 07 | `chhota-07` | 4-wheel mini truck for village runs: tall short cab, raked windscreen, front wheels under the doors, drop sides, 12-inch black steel wheels | 0.75 t | 20 hp 700 cc two-cylinder, 4-speed, 70 km/h |

A rigid truck has no trailer. Its job: reverse into the marked loading bay and set the parking
brake to load (rice sacks, Valsad mango crates, cotton bales or cement bags fill part or all of
the payload, and show on the bed), then reverse into the delivery bay and park to unload. The
load is real mass on the truck: a full Gaja pulls away slowly and needs much longer to stop.
The two pickups do the same jobs at their own size (a few hundred kilos of sacks or crates), and
take their time getting to top speed when full.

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
quick tap on the on-screen wheel sets straight ahead), buttons for parking brake, camera, garage, gearbox, engine, reset, mute, help and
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
  data/            tunable numbers (track, trucks, trailers and cargo, yard), the ground grid's
                   size and place (terrain.ts)
  world/           the real ground (heights, land cover), the roads and railway shaped into it,
                   the detailed ground's tiles, physics heightfields and bridge decks
  sim/             deterministic simulation: fixed-step clock, seeded RNG, track maths,
                   Rapier world, truck body, drivetrain (engine, clutch, gearbox), driver assists,
                   trailer, fifth wheel, yard and bays, damage, the driving session and job,
                   a route-following autopilot
  input/           keyboard, gamepad and steering-wheel input
  audio/           synthesised sound: audio bus, diesel engine voice
  render/          three.js renderer, sky, track and yard, the ground in three levels of
                   detail, bridges and rails, truck and trailer
                   models, cameras
  ui/              HUD, dashboard, job card, garage, controls card, touch controls, wheel setup
public/            PWA manifest, icon, service worker, terrain/ (the ground data), map/ (roads)
tools/terrain/     builds the ground data from the Copernicus DEM and ESA WorldCover
tools/map/         reads the roads and railway from Overture Maps
tests/             Vitest unit tests; e2e/ Playwright smoke check
```

Everything in `src/sim/` must be deterministic (no `Math.random`, no wall-clock time), so every
co-op player's copy stays identical.

## Deploy

Same as Rooftop Acres: every push to `main` (or the current `claude/` working branch) runs the
tests, builds, and force-pushes `dist/` to the `gh-pages` branch, which GitHub Pages serves at
https://darshniak.github.io/TS/. The build uses relative paths (`base: './'`), so it works from
that sub-path.
