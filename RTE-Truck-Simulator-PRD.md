# RTE Truck Simulator — Product Requirements Document

Last updated: 19 December 2026

## How to use this document

- **Build order:** follow the milestones (M0 to M14) in the last section in order. Each milestone ends playable, tested and deployed. Section headings name the milestones that build them.
- **Numbers:** every number here is a starting balance value. Keep them in `src/data/*.ts` so they can be tuned without touching logic.
- **Determinism:** everything in `src/sim/` must be deterministic, as in Rooftop Acres: no `Math.random`, no wall-clock time except through commands stamped by the host.
- **Words:** “the company” = one shared career save. “Member” = one registered player in that company. “Host” = the browser currently running the authoritative simulation.

## Overview

RTE Truck Simulator is a browser-based, multiplayer truck-driving and logistics game set on Indian roads. It opens in Navsari, Gujarat and grows out to cover the whole country. Players start as hired drivers, then build a transport company together with friends. All of it runs in a web browser with no install.

### Problem

- The truck-sim genre has no game built around Indian roads, traffic, cargo and culture. Indian players drive European or American maps.
- Leading truck sims are desktop downloads of 10 GB or more. That shuts out players on modest laptops, school or office machines, and Chromebooks.
- Multiplayer in the genre mostly means sharing a road. Few games let friends run one company together the way co-op farming games let them run one farm.

### Goals

1. Ship a playable browser vertical slice: Navsari district plus the NH48 corridor to Surat, Valsad and Vapi.
2. Reach high-end visual quality in the browser through WebGPU, with a WebGL2 fallback.
3. Offer a full career, from hired driver to fleet owner with garages, hired drivers and loans.
4. Offer co-op multiplayer where 2 to 16 players share one company, its money, its trucks and its contracts.
5. Expand the map in phases until it covers all of India’s major highways and cities.

### Non-goals for version 1

- Native console or mobile app builds. Mobile browsers get a reduced preset later.
- Dedicated game servers, and large public servers with hundreds of trucks per map. Co-op is peer-to-peer.
- Licensed real-world truck brands. This depends on licensing talks (see Open questions).
- Off-road, mining or bus gameplay.

### Success metrics

| Metric | Target 6 months after launch |
| --- | --- |
| Time to first drive, from page open | Under 60 seconds |
| Median frame rate on the reference mid-range laptop | 60 fps at the Medium preset |
| Day-30 retention | 20% |
| Share of play hours spent in co-op | 40% |
| Average session length | 45 minutes |
| Crash-free sessions | 99.5% |

## Target players and personas

The main audience is Indian PC gamers aged 16 to 35 who already play driving or simulation games. A second audience is sim fans worldwide who want a new country to drive.

| Persona | Who they are | What they want | Design implication |
| --- | --- | --- | --- |
| Relaxed cruiser | Plays after work, 30 to 60 minutes a session | Calm highway drives, music, scenery | Fast resume, in-cab radio, auto-save at every stop |
| Sim purist | Owns a wheel and pedals, plays 2 or more hours | Realistic physics, gearboxes, fatigue, rules | Wheel support, manual H-shifter, hardcore realism toggles |
| Business builder | Enjoys spreadsheets and growth | Fleet, hired drivers, profit charts | Deep company menus, a clear economy, long-term goals |
| Co-op crew | A group of 2 to 8 friends on voice chat | Run one company together, drive convoys | Shared company, roles, drop-in and drop-out play |
| Content creator | Streams or records play | Good-looking, shareable moments | Photo mode, replay camera, streamer-safe music |
| Low-spec player | Older laptop or Chromebook | Just play, no install | Low preset, under 2 GB first download, cloud saves |

## Core gameplay (M1–M5)

The core loop is: take a job, couple the trailer, drive it safely, deliver on time, get paid, and put the money back into the business. Each part of that loop has to feel good on its own.

### Driving and physics

- Physics based on the vehicle: suspension, tyre grip, weight transfer, an articulated trailer and jack-knifing.
- Load changes handling. A 25-tonne steel coil brakes and corners very differently from an empty container.
- Gearboxes: automatic, sequential, and manual H-pattern with a clutch.
- Controls: keyboard, mouse steering, gamepad, and steering wheels through the browser Gamepad API.
- Cameras: inside the cab with head movement, chase, top-down for reversing, and a free camera.
- Indicators, hazard lights, the engine brake, retarder, air horn, wipers and lights all work.

### Trucks and trailers

- Version 1 ships 6 original truck models built on Indian truck types: a light 4-wheeler, an ICV, a 10-wheel rigid, a 12-wheel rigid, a 4x2 tractor and a 6x4 tractor.
- Trailer types: flatbed, container (20 ft and 40 ft), tanker, low-bed, curtain-sider and a refrigerated reefer.
- Upgrades: engine, transmission, tyres, cab, lights, horns and paint, plus Indian truck art such as painted panels, tassels and “Horn OK Please” boards.
- Each truck wears over time and needs servicing. Damage affects how it drives.

### Cargo and jobs

- The cargo reflects what is produced near each depot. Around Navsari and Surat that means textiles, diamonds (as high-value cargo), chikoo and mango fruit, chemicals from Vapi, and containers from Hazira port.
- Job types: quick jobs (company truck), freight market (own truck), urgent express, fragile, hazardous (needs a licence), oversize (needs escort and route planning).
- Pay depends on distance, cargo value, urgency, damage and lateness.

### Rules of the road and Indian traffic

- A traffic AI built for Indian roads: two-wheelers filtering between lanes, auto-rickshaws, buses, tractors, and cows and other animals on rural roads.
- Toll plazas with FASTag-style electronic lanes and cash lanes, weighbridges, RTO checkpoints and state border checks.
- Fines for speeding, overloading, red lights and expired permits. A realism setting controls how strict this is.
- Fatigue and rest at dhabas, fuel stations and truck lay-bys. Dhabas also serve as save points and social hubs in multiplayer.
- A day and night cycle, with weather that includes monsoon rain, waterlogging, fog in winter and heat haze.

## Career mode (M6, M10)

The career moves through five stages, from a hired driver in Navsari to the owner of a fleet that spans India. Each stage unlocks new systems, so the game opens up gradually instead of showing everything on day one.

| Stage | Player role | What unlocks | Typical goal |
| --- | --- | --- | --- |
| 1. Hired driver | Drives company trucks on quick jobs | Driving, basic jobs, skill points | Earn enough for a down payment |
| 2. Owner-operator | Buys a first truck with a bank loan | Freight market, upgrades, fuel and repair costs | Pay off the loan, buy a garage |
| 3. Small fleet | Owns a garage and 2 to 5 trucks | Hiring AI drivers, a second garage | Make a profit while away from the wheel |
| 4. Regional company | Runs garages in several cities | Contracts with factories, company brand | Win long-term contracts |
| 5. National carrier | Runs a fleet across India | Hub depots, specialised fleets | Cover every state |

### Skills

Levels earn skill points across 6 trees: long distance, high-value cargo, fragile cargo, hazardous cargo (ADR-style classes), urgent delivery and fuel economy. Each skill unlocks better-paying jobs.

### Economy

- Prices are in Indian rupees (₹), with a currency option for players abroad.
- Running costs: diesel, tolls, fines, repairs, driver wages, loan interest and garage upkeep.
- Bank loans with fixed monthly payments. Missed payments hurt the company’s credit rating.
- Hired AI drivers have their own skills, wages and morale. They earn money in the background, including while the player is offline (capped, so it stays fair).
- Demand changes by season. Mango season raises demand for refrigerated transport; Diwali raises demand for consumer goods.
- Balance target: a new player buys a first truck in 4 to 6 hours of play and a first garage in about 12 hours.

## Multiplayer (M8–M9)

In multiplayer, friends run one shared transport company: one bank account, one garage network and one fleet, like a farm shared in co-op farming games. A host creates a company save and others join by invite link. Play drops in and out freely, so the company keeps going when someone leaves.

### Co-op company

- Shared money, trucks, garages, hired drivers and contracts.
- Roles and permissions: Owner, Manager (may buy trucks and hire drivers) and Driver (may only take jobs). This stops a newcomer from spending the company’s savings.
- A company log shows who delivered what, who spent what and how much each player earned.
- One cargo can be split across trucks: two players haul halves of a large order at the same time.
- Team jobs: one player drives an oversize load while another drives the escort vehicle and clears traffic.

### Convoys and social play

- Convoys of up to 16 trucks, with shared route markers and a shared GPS.
- Built-in positional voice chat (WebRTC) and CB-radio-style channels, plus text chat with quick phrases.
- Dhabas and truck stops work as social hubs where players park, talk and plan routes.
- Friends list, invite links, and drop-in from a friend’s profile.

### Sessions and hosting

| Mode | Players | Who runs it | Persistence |
| --- | --- | --- | --- |
| Solo career | 1 | The player’s own browser | Local save, synced to Firestore |
| Co-op company | 2 to 16 | The host: the member whose browser opened the company first | Host uploads the save to Firestore at most every 8 s and on leaving; every member keeps a local copy |
| Public convoy room | Up to 16 | The player who opened the room | Only player profiles persist |

- No dedicated game servers. Co-op works the same way as Rooftop Acres: peer-to-peer through Trystero, with public Nostr relays for signalling and WebRTC data channels (STUN only) for game traffic.
- The company, not a player, is the session. Each online company keeps one 5-letter code, which is both the room name and its password. Opening the company checks the room for 5 seconds: it joins whoever is running it, or becomes the host if nobody answers.
- Host-sequenced lockstep at 10 ticks a second. Every player sends commands to the host, which bundles everyone’s commands each tick, so all copies run the same commands in the same order. A state hash every 50 ticks triggers a resync if a copy drifts.
- Driving stays local. Each player simulates their own truck and sends its position 10 times a second; the others play it back from a short jitter buffer, so steering never waits for the network.
- Host hand-over. When the host leaves, hides the tab for 3 seconds or goes silent for 10 seconds, the next online member takes over from their own copy and the others rejoin.
- When nobody has the company open, nothing runs. On the next open, the host applies a capped catch-up for the time away: AI drivers’ deliveries, wages and loan payments.
- Joining by invite link (`?join=CODE`) or the code itself. Firestore rules let a signed-in player holding the current code add themselves to the company’s members, up to 16, even when nobody is online.

### Moderation and safety

- Report and mute tools, a player ghosting mode near cities to stop deliberate crashing, and a profanity filter applied by the host.
- Voice chat is off by default for players under 18.
- Private company sessions can be invite-only.

## India map (M3, M10–M11, M14+)

The map starts in Navsari, Gujarat, the player’s home town and first garage. It then grows outward along real highway corridors until it covers India. The map is a scaled recreation, not a 1:1 copy: highways are compressed (roughly 1:15 to 1:20) while towns and landmarks are kept recognisable.

### Starting region: Navsari

- First garage and tutorial depot in Navsari, with the first jobs running to nearby Bilimora, Gandevi and Jalalpore.
- Dandi on the coast as a scenic landmark drive, honouring the Salt March memorial.
- NH48 (Mumbai–Delhi corridor) through the district, with its toll plazas, flyovers, service roads and dhabas.
- Local industries that create jobs: textile units, diamond workshops, chikoo and mango orchards, sugar factories and fishing harbours.
- The tutorial teaches driving on narrow town roads, the station area, highway merges and a first delivery to Surat.

### Expansion phases

| Phase | Region | Key cities and corridors | Showcase content |
| --- | --- | --- | --- |
| 0, vertical slice | South Gujarat | Navsari, Surat, Hazira port, Bardoli, Valsad, Vapi | NH48, Tapi river bridges, Hazira container port |
| 1, launch | Gujarat and Mumbai | Vadodara, Ahmedabad, Bharuch, Mumbai, JNPT port | Expressway driving, Mumbai traffic, Western Ghats approach |
| 2 | Western India | Rajasthan (Udaipur, Jaipur), Pune, Nashik, Goa | Desert roads, ghat sections, coastal highway |
| 3 | North India | Delhi NCR, Agra, Chandigarh, Punjab, Himachal foothills | Yamuna Expressway, winter fog, mountain roads |
| 4 | South India | Bengaluru, Hyderabad, Chennai, Kochi | Tech city traffic, Eastern and Western Ghats, monsoon |
| 5 | East and North-East | Kolkata, Bhubaneswar, Guwahati, Siliguri | River crossings, hill roads, tea estates |
| 6 | Full India | Remaining states and connecting national highways | The Golden Quadrilateral as one continuous drive |

### World-building standards

- Base the road network on open map data (OpenStreetMap, which needs attribution) and public terrain data, then hand-finish every junction.
- Signs follow Indian standards: green highway signs, blue city signs, and names in English, Hindi and the regional language (Gujarati in Gujarat).
- Each region needs its own buildings, temples, shop fronts, vegetation, vehicles and ambient sound.
- Real company names are not used without permission. Factories and logistics firms are invented, original brands.

## Graphics and audio (M7, M12)

The visual target is near-AAA quality on a high-end PC browser through WebGPU, with presets that scale down to integrated graphics. A browser cannot match a native AAA game on every count. The plan is to match it where players look most: the truck, the cab, the lighting and the weather.

### Rendering features

- Physically based materials, HDR lighting with tone mapping, and a time-of-day sky with atmospheric scattering.
- Cascaded shadow maps, screen-space ambient occlusion and reflections, and temporal anti-aliasing with an upscaler.
- Volumetric fog, rain on the windscreen with working wipers, wet-road reflections, and dust in summer.
- Highly detailed truck exteriors and interiors: working gauges, mirrors that render in real time, and dashboard lights.
- Dense roadside detail through GPU instancing: trees, crowds, stalls, signs and parked vehicles.
- Photo mode with depth of field, plus a replay camera.

### Quality presets

| Preset | Target hardware | Resolution and frame rate | First download |
| --- | --- | --- | --- |
| Ultra | RTX 3070-class desktop GPU, WebGPU | 1440p at 60 fps | About 2 GB, then streaming |
| High | RTX 3060 laptop or Apple M2, WebGPU | 1080p at 60 fps | About 1.5 GB |
| Medium (reference) | Mid-range laptop with a GTX 1650 or Intel Iris Xe | 1080p at 60 fps with upscaling | About 800 MB |
| Low | Integrated graphics, Chromebook, WebGL2 | 720p at 30 to 60 fps | About 300 MB |

### Audio

- Engine sounds recorded from real Indian trucks, with separate layers for intake, exhaust, turbo, the air brake and the retarder.
- 3D positional traffic sound, plus the region’s ambient sound: temple bells, markets, rain on the cab roof.
- In-cab radio with licensed or original Indian music stations, and support for internet radio streams.
- A GPS voice in English, Hindi and Gujarati at launch, with more languages per region.

## Technical architecture (M0, M8, M8.5)

The game is a TypeScript web app. Truck physics and rendering run on the player’s own machine. There is no game server: one player’s browser, the host, runs the company and owns everything of value, such as money, cargo, jobs and truck ownership. Firebase (Authentication and Firestore) holds accounts and cloud saves. The map streams in tiles, so the first drive starts long before the full world has downloaded.

```mermaid
flowchart TB
  subgraph B["Each player's browser"]
    R["Renderer<br/>WebGPU or WebGL2"]
    P["Vehicle physics<br/>Rapier in WASM, own truck"]
    S["World streaming<br/>map tiles near the truck"]
    C["Company sim<br/>host steps it at 10 Hz"]
  end
  subgraph CDN["Asset CDN"]
    T["Map and asset tiles<br/>Cloud Storage + CDN"]
  end
  subgraph FB["Firebase"]
    A["Authentication<br/>username and PIN"]
    FS["Firestore<br/>company saves, invite codes, users"]
  end
  subgraph P2P["Peer-to-peer room"]
    TR["Trystero<br/>Nostr signalling, WebRTC data + voice"]
  end
  S -- "streams map tiles" --> T
  C -- "save every 8 s" --> FS
  C <-- "WebRTC" --> TR
```

*No game server: the host browser runs the company, Firestore keeps the save.*

Each browser loads only the map tiles near its truck from the CDN. In co-op, every player sends commands and their truck’s position to the host over WebRTC, and the host keeps the company’s books. The host also uploads the company save to Firestore, so any member can open it later.

### Technology choices

| Layer | Recommended choice | Why |
| --- | --- | --- |
| Language | TypeScript, with Rust compiled to WebAssembly for heavy simulation | Matches this repo (TS); WASM gives speed close to native code |
| Rendering | three.js `WebGPURenderer`, as in Rooftop Acres; WebGL2 backend when WebGPU is missing or software-only | One code path for both backends; shared know-how with Rooftop Acres |
| Physics | Rapier (Rust, compiled to WASM) plus a custom tyre and drivetrain model | Fast, deterministic, works in the browser |
| Threads | Web Workers and SharedArrayBuffer for physics, AI traffic and streaming | Keeps the main thread free for rendering |
| Assets | glTF 2.0 with Meshopt, KTX2/Basis textures, map split into 1 km tiles | Small downloads that the GPU can use directly |
| Storage in the browser | IndexedDB and the Cache API, plus a service worker | Assets stay cached between sessions; solo play works offline |
| Networking | Trystero: Nostr relays for signalling, WebRTC data channels, STUN only; BroadcastChannel between tabs for tests | No game server to run or pay for; the same stack as Rooftop Acres |
| Multiplayer model | Host-sequenced lockstep at 10 Hz, local truck prediction, host hand-over | Every copy stays identical, and driving never waits for the network |
| Voice | WebRTC audio per pair of players, signalled over the same room; push-to-talk CB radio | No voice server needed |
| Accounts | Firebase Authentication with username and PIN, as in Rooftop Acres | Nothing extra to remember; works on any device |
| Cloud data | Firestore: `companies/{id}` (gzipped save), `codes/{CODE}`, `users/{name}`, `admins/{name}`; access set in `firestore.rules` | Cloud saves and join-by-code with no backend code. One document holds at most 1 MiB, so big companies split trucks, drivers and contracts into subcollections |
| Hosting | GitHub Pages, as in Rooftop Acres: a workflow builds and pushes `dist/` to the `gh-pages` branch. Map and asset tiles move to Cloud Storage for Firebase behind its CDN before they near the ~1 GB Pages site limit | Static files only, free, no server of our own |
| World pipeline | OpenStreetMap and terrain data into a custom road editor, then hand finishing | Speeds up building the map of India |

### Performance budgets (Medium preset)

- Frame time 16.6 ms: rendering 10 ms, physics 2 ms, traffic AI 2 ms, everything else 2.6 ms.
- Up to 1.5 million triangles and 1,500 draw calls on screen, using instancing and levels of detail.
- Memory under 2.5 GB of GPU and system memory together.
- A new tile streams in within 2 seconds at highway speed, so no grey gaps or pop-in near the road.
- Network: 10 ticks and 10 truck positions per second, under 10 KB/s per player. The host’s upload grows with each player, which sets the co-op limit.

## Monetization, platforms and accessibility (M12–M13)

The recommended model is a free demo plus a one-time purchase of the base game, with paid region expansions. It suits sim players, who usually dislike pay-to-win. Nothing that is sold affects career progress or the economy.

| Revenue stream | What the player gets | Price idea (India) |
| --- | --- | --- |
| Free demo | The Navsari–Surat region and solo career up to stage 2 | Free |
| Base game | Phase 1 map, full career, co-op multiplayer | ₹499 to ₹799 |
| Region expansions | Each new map phase | ₹299 to ₹499 each |
| Cosmetic packs | Paint jobs, truck art, cab accessories, horns | ₹49 to ₹199 |
| Supporter pack | Soundtrack, digital art book, a name badge | ₹299 |

- Payments through UPI, cards and wallets via an Indian payment gateway, with international pricing per region.
- No loot boxes and no paid currency that speeds up career progress.

### Platforms

- Desktop Chrome, Edge and Firefox on Windows, macOS, Linux and ChromeOS at launch. Safari once its WebGPU support is good enough.
- An installable progressive web app (PWA) with offline solo play after the first download.
- Tablets and phones later, on the Low preset with touch controls.

### Accessibility

- Fully remappable controls, one-handed layouts, and assists for steering, braking and parking.
- Colour-blind modes, subtitles for all voice and radio, and an option to scale the interface.
- The game is available in English, Hindi and Gujarati at launch, with more Indian languages per region.

## Milestones, risks and open questions

The game is built in 16 milestones, M0 to M14 plus M8.5. Each one ends playable, tested (unit tests and a Playwright check) and committed, as in Rooftop Acres. The Navsari vertical slice is playable at M5; co-op arrives at M8; version 1.0 ships at M13; map regions follow from M14.

### Milestones / build order

| # | Milestone | Contents | “Done” means |
| --- | --- | --- | --- |
| M0 | Skeleton | Vite, TypeScript, Vitest; folder layout; fixed-step game loop; WebGPU renderer with WebGL2 fallback; flat test track; PWA basics; deploy to GitHub Pages | Test track renders at 60 fps on the reference laptop; deployed |
| M1 | Drive a truck | Rapier physics in WASM; one 4x2 tractor; engine, clutch and gearbox (automatic and manual H); keyboard, gamepad and wheel input; cab and chase cameras; engine sound v1 | Drive, shift and brake smoothly on the test track; physics unit tests pass |
| M2 | Trailers and cargo | Coupling; articulated trailer and jack-knifing; load mass changes handling; damage; top-down reversing camera; delivery bay | Couple a trailer, haul it and reverse it into a bay |
| M3 | Navsari world | World pipeline (OpenStreetMap to road editor to 1 km tiles); Navsari town, Dandi road and NH48 to Surat and Hazira; tile streaming; signs in English, Hindi and Gujarati (map phase 0) | Drive Navsari to Surat at 80 km/h with no pop-in or stalls |
| M4 | Jobs and economy core | Depots and cargo from local industry; quick jobs; pay formula; diesel, tolls and fines; GPS route planner and navigation | First job-to-rupees loop takes under 10 minutes |
| M5 | Indian traffic and road rules | AI traffic (two-wheelers, autos, buses, tractors, animals); signals; toll plazas; weighbridges; RTO checks; fatigue and dhabas; day and night; monsoon rain | A 30-minute drive in traffic with no stuck AI; vertical slice playable |
| M6 | Career and saves | Career stages 1 to 3 (hired driver, owner-operator with a loan, first garage and hired AI drivers); skills; upgrades and servicing; IndexedDB saves, autosave, backups, offline catch-up | First truck bought in 4 to 6 hours of play; close and reopen at any time |
| M7 | Graphics pass 1 | PBR trucks and cab interiors; HDR sky and time of day; shadows, SSAO, TAA and upscaling; wet roads, fog, dust; presets Low to Ultra | Medium hits 60 fps on the reference laptop; Ultra matches the target screenshots |
| M8 | Multiplayer co-op | Trystero room and 5-letter code; host-sequenced lockstep at 10 Hz; local truck prediction and pose playback; state transfer; hashes and resync; host hand-over; local mirrors; roles and permissions; company log; chat | Two to four browsers deliver jobs together; the host leaves and another member takes over |
| M8.5 | Company in the cloud (Firebase) | Firebase Authentication with username and PIN; Firestore `companies/{id}`, `codes/{CODE}`, `users`, `admins`; upload at most every 8 s and on leaving; device-to-cloud reconcile; join by code with nobody online; `firestore.rules` tested in the emulator | Open a company from a new device; join by code while nobody is online |
| M9 | Convoys, voice and team jobs | Convoys up to 16; shared GPS markers; push-to-talk CB radio; split cargo; oversize loads with an escort; public convoy rooms; report, mute and ghosting | Four friends run an oversize team job with voice |
| M10 | Bigger career and all of Gujarat | Career stages 4 and 5 (contracts, several garages, hubs); seasonal demand; map grows to Vadodara, Ahmedabad and the rest of Gujarat | Run a company with three garages across Gujarat |
| M11 | Mumbai and the launch map | Mumbai, JNPT port and the expressway (map phase 1 complete); truck customisation and Indian truck art; photo mode and replays | Full phase 1 map drivable end to end |
| M12 | Audio, accessibility and polish | Recorded engine banks; regional ambience; radio; GPS voice in English, Hindi and Gujarati; remappable controls, colour-blind modes, subtitles; performance pass | Early access build ready |
| M13 | Monetisation and release 1.0 | Free demo and paid split; UPI and card payments; cosmetics store; crash reporting; balance tuning | Release 1.0 |
| M14+ | Region expansions | One milestone per map phase: Western India, North, South, East and North-East, then full India | Each region ships as a playable expansion |

No dates are set yet; they depend on the team size (see Open questions).

### Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Browser graphics fall short of the AAA bar | Players compare it with native games and are disappointed | Focus on the truck, cab, lighting and weather; publish clear presets; run a WebGPU test in pre-production |
| WebGPU support differs between browsers | Some players get the weaker WebGL2 path | Keep a fully tested WebGL2 fallback; track browser support each quarter |
| Download size and streaming stutter | Long waits and pop-in at highway speed | 1 km tiles, aggressive caching, prefetch along the planned GPS route |
| Building India’s map takes years | Slow expansion, players run out of content | A procedural road pipeline from OpenStreetMap data, then hand finishing; a modding toolkit later |
| Peer-to-peer connections fail on strict networks | Some players cannot join co-op from office or college networks | Show a clear error; add a TURN relay later (Rooftop Acres has none yet) |
| The host’s computer is slow or its tab is hidden | The whole company stutters for everyone | Hand over to another member after 3 s hidden or 10 s silent; show each member’s connection quality |
| Cheating in the shared economy | A player inflates money and breaks co-op balance | The host is the authority and stamps who sent each command; state hashes catch altered copies; only members can join (Firestore rules) |
| Firebase and bandwidth costs grow with players | Margins shrink | No game servers; saves upload at most every 8 s; asset tiles cached by the browser and the CDN |
| Trademark and licensing | Legal action over trucks, brands or music | Original truck designs and brands; licence only what is cleared; no copying of other games’ assets |

### Open questions

- [ ] Should version 1 pursue licences for real Indian truck brands, or stay with original designs?
- [ ] What is the team size and budget? Dates for each milestone depend on it.
- [ ] Should the game be free-to-play with cosmetics only, or the demo-plus-purchase model proposed here?
- [ ] Should co-op go up to 16 players, or start at 8? With peer-to-peer, the host’s upload is the limit.
- [ ] Should a TURN relay (a small paid service, not a game server) be added so co-op works on strict networks?
- [ ] Can the co-op code be shared with Rooftop Acres (`net/session.ts`, `net/cloud.ts`) as a common package?
- [ ] Will a modding toolkit for player-made maps and trucks be offered, and when?
- [ ] Which regional languages come after Gujarati: Marathi, Tamil, Bengali or another?
- [ ] Should a Steam desktop build (wrapping the same web app) be offered alongside the browser version?
