# RTE Truck Simulator

A browser truck-driving and logistics game set on Indian roads, starting at Amalsad and Bilimora
in Navsari district, Gujarat.
Co-op is peer-to-peer (no game server), with Firebase for accounts and cloud saves.

- Product requirements and build order: [RTE-Truck-Simulator-PRD.md](RTE-Truck-Simulator-PRD.md)
- Current milestone: **M3 — the real world** (map phase 0: Amalsad to Bilimora at true size, built from open map, satellite and land-cover data, streamed in 1 km tiles, with signs in English, Hindi and Gujarati). Done before it: M0 — Skeleton, M1 — Drive a truck (keyboard, gamepad, wheel and touch input), M2 — Trailers and cargo (coupling, jack-knifing, load, damage, the depot's delivery bays).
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
of the map, `?spawn=bilimora` starts at a junction of the road map (place ids `amalsad`,
`bilimora`, and the map-edge exits `navsari`, `gandevi`, `chikhli`, `valsad`), `?at=20.7772,72.9582`
starts at the junction nearest that latitude and longitude, `?truck=bhim-1618` drives that truck (ids below), and `?debug` puts the session on `window.__session`,
plus `__teleport(x, z, heading)` and `__autopilot('bilimora')` (drives itself until you touch a
control) for the console.

## The map: Amalsad to Bilimora (M3)

One map, at **true size** (1:1): a 6.2 × 9.4 km box (20.750–20.835° N, 72.935–72.995° E) from
north of Amalsad down over the Kaveri into Bilimora. The RTE depot stands on the west side of
Amalsad on SH 179; leave by the gate in the south. Amalsad to Bilimora is 5.6 km as the crow flies,
about 7.5 km by road down **SH 704**. Tab (🗺 on phones) opens the region map; the line at the
bottom names the road you are on and the nearest town.

What is real and what is estimated:

- **Roads (real):** 2,144 roads, 232 km, 1,148 junctions, in the real street plan: 28 km of state
  highway (SH 179, SH 704, SH 702, SH 88, SH 184, SH 15), 38 km of district and town roads and
  164 km of village lanes, with the bridges over the Kaveri and the Ambika's creeks. Map data has no
  measured widths here, so widths follow Indian Roads Congress standards: state highway 9.5 m,
  district road 6.5 m, village lane 4 m.
- **Buildings (real footprints, measured heights):** 31,504 buildings as about 36,500 boxes, each
  where it stands (L-shapes and courtyards split into up to six boxes). The outlines are Google
  Open Buildings v3, traced by Google from its satellite images (CC BY 4.0, confidence 0.7 and up,
  or lower where the 2023 height map sees a building there); 330 more that only the 2023 height
  map sees are added from its outlines. Where a building reaches onto a road (the game's roads are
  standard widths, often wider than the real lane), the side facing the road is cut back to the
  road edge; only one that would be too thin is moved back up to 3.5 m, or left out.
  Heights are measured for 26,904 of them (Google Open Buildings 2.5D, mid-2023,
  0.5 m grid); the rest are estimated from how built-up the block is. A single-storey house
  whose roof shows redder than the ground around it on the satellite image gets a clay-tile roof
  (a best guess: a satellite pixel is 10 m). Shops face the state highways and town roads.
- **Trees (real):** 390,000 trees from the 1 m canopy height map (Meta and WRI, from Maxar
  imagery): each lone tree where its crown is, as tall and as wide as it is; closed orchards and
  groves planted 7 m apart inside their real outline at the canopy's height. A trunk that the map
  puts on a road moves to its edge, and crowns reach at most 1.5 m over the paving.
- **The land (real):** ESA WorldCover 10 m land cover says where the orchards are (about 60% of
  the box: chikoo and mango), the fields (19%), built-up ground (11%) and water (5%). The ground's colour comes from a Sentinel-2 satellite image (January 2025) blended
  with a palette, and its shape from the Copernicus 30 m elevation model.
- **Rail and landmarks (real places, generic names):** the Western Railway main line through
  Amalsad and Bilimora with station platforms, and the narrow-gauge Bilimora–Waghai line. Schools,
  temples, hospitals, colleges and petrol pumps get roadside boards naming the kind of place only
  (School, Mandir, Petrol Pump…), never a business name or brand.

Google Maps and Street View were not used: their terms do not allow copying from them, so the map is
built only from open data.

How it is made:

1. `tools/realmap/extract.py` downloads the area from Overture Maps (roads, rail, water, land use,
   building footprints, place names and points of interest), warps ESA WorldCover, a
   Sentinel-2 true-colour image and the Copernicus DEM onto one grid, and downloads the 1 m canopy
   height tile and Google's 2023 building height tiles (about 750 MB), into
   `tools/realmap/cache/` (needs `pyarrow`, `shapely`, `numpy`, `rasterio`, `mgrs`, `scipy` and
   `scikit-image`).
2. `tools/realmap/build.py` turns it into `src/data/real/amalsad.json` (1.8 MB): roads joined
   into a graph and classed, roads drawn twice pruned and their ends rejoined, rail lines, water,
   building footprints with measured heights and roof types, every tree, towns and landmarks,
   and the land cover, colour and height grids.
3. The world pipeline (`src/world/`) projects it, fillets and smooths the roads, raises bridges
   where they cross water, shapes the terrain, places buildings, trees, poles, signs and
   landmarks, and cuts it into 1 km tiles. The dev server makes tiles on request; the build
   writes them to `dist/tiles/`. The game streams them: colliders for tiles within 450 m of the
   truck, meshes out to the haze (1.6 km, 1 km on phones).

Credits: map data © OpenStreetMap contributors, available under the Open Database License
(ODbL), and other Overture Maps sources; building outlines from Google Open Buildings v3 and
heights from Google Open Buildings 2.5D Temporal (both CC BY 4.0); tree canopy height © Meta and World Resources Institute (CC BY 4.0), from
Maxar imagery; land cover © ESA WorldCover project 2021 (CC BY 4.0);
contains modified Copernicus Sentinel data 2025; Copernicus DEM © DLR e.V. 2010–2014 and © Airbus
Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA.

### Map sheets for marking buildings

`tools/realmap/mapdump.ts` dumps the game's map (roads, buildings and trees as placed, water,
railway, places), and `tools/realmap/sheets.py` draws it as large sheets to mark the real
buildings on: `overview.png` (the whole map at 1 m per pixel, cut into 1 km squares A1–G10)
and one sheet per square at 4 pixels per metre, with a 100 m grid, corner coordinates and
registration marks. Nothing on a sheet is red, so red marks drawn on it can be read back and
placed in the world from the sheet's geometry (`sheets.json`).

```
node_modules/.bin/rolldown tools/realmap/mapdump.ts --platform node --format esm -o /tmp/mapdump.mjs
node /tmp/mapdump.mjs tools/realmap/cache/mapdump.json
python3 tools/realmap/sheets.py            # or: python3 tools/realmap/sheets.py overview C3
```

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
  data/            tunable numbers (track, trucks, trailers and cargo, yard), the map settings
                   (map.ts) and the built map data (real/amalsad.json)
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
