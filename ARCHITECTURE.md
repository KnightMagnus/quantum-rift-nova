# Quantum Rift Nova: architecture and module contracts

Browser voxel space game. TypeScript + Three.js (r187) + Vite, Web Workers for chunk gen and meshing, simplex-noise, IndexedDB saves. Static site (`vite build` → `dist/`, `base: './'`).

Design sensibility: small simple systems that combine into emergent play. Bold, chunky, low-res pixel look. All art is procedural and original. Never reference other games or their creators by name in code, UI or docs.

## Look

- `core/renderer.ts` renders every scene into a low-res target (pixelSize 2 on high quality, 3 on low) and upscales with a Bayer dither + palette crush + faint scanlines. Do not add anti-aliasing or smooth filtering. Use `THREE.NearestFilter` on every texture, and small canvases (16x16 block tiles, up to 192x96 for planet maps) for procedural textures.
- Prefer flat/Lambert materials, vertex colours and hard edges. Glow comes from emissive colours first; the renderer adds a small glow pass (bright pixels blurred at half the low resolution, then dithered back in) plus a light colour grade and vignette. `core/quality.ts` (F4) turns glow and cloud layers off.
- Voxel lighting (`world/voxelMaterial.ts`): flat face normals from screen derivatives give sun-facing faces more light; nights use `uNightTint` moonlight; fog takes a sun-side tint. Set `uSunDir` and `uHasSun` (0 in stations) every frame. Planet spheres use `space/planetShader.ts`, which keeps the terrain texture and adds the terminator, cloud layer, cloud shadows, ocean glint and night glow.
- HUD and panels: cassette-futurist amber CRT (`ui/hud.ts`). Use `ctx.hud.openPanel(title, html)` for modal UIs and the CSS classes there (`button`, `table`, `.good`, `.bad`, `.cy`, `.muted`).

## Units

- Voxel worlds: 1 unit = 1 block. Chunk = 16 x 128 x 16 (`CHUNK`, `HEIGHT` in `world/planet.ts`).
- Space: star at origin. Planet sphere radii 60–170 units, moons 26–40, orbits in the thousands (`core/universe.ts`). Thrusters ≈ 20–80 u/s, pulse drive ≈ 400–1500 u/s, warp = jump between systems from the galaxy map.
- Galaxy: light years. 520 systems in a spiral disc ~300 ly across.

## Seeds

`core/rng.ts`: `hash32(...)`, `Rng`, `Seeds` (galaxy → system → planet → chunk). Everything must be deterministic from seeds. Never use `Math.random()` for anything that generates content (fine for particles/VFX).

## Shared data

- `core/universe.ts`: `galaxy(seed)`, `systemDetail(seed, id)` (2–8 landable bodies, ≥1 station, anomalies: `blackhole` | `ringworld` | `glitch`), `bodyPosition`, `stationPosition`, `FACTIONS`, `worldKeys`.
- `core/state.ts`: `GameState` (credits, inventory `Record<blockOrItemId, count>`, ship blueprint, fuel, warp cells, reputation per faction, discoveries, location...).
- `core/blocks.ts`: block ids `B.*`. Item ids ≥ 200 (`ITEM` in state.ts). Trade-good ids ≥ 300 (`economy/goods.ts`).
- `core/names.ts`: syllable names.
- `core/audio.ts`: `audio.play(cue)`, `audio.setAmbient()`, `audio.playMusic()`.
- `ship/types.ts`: `ShipBlueprint`, `ShipBlock`, `ShipStats`, `ShipPartId`.

## Modes (`core/game.ts`)

`main.ts` owns the loop and calls `mode.update(dt)` then renders `mode.scene`/`mode.camera` through the pixel renderer. Switching: `ctx.switchMode(args)` with `ModeArgs`.

| Mode | File | Owner |
| --- | --- | --- |
| `surface` (planets and station interiors, on foot + low flight) | `surface/surfaceMode.ts` | core |
| `space` (system flight, planets, stations, NPC traffic, pirates, docking, black holes) | `space/spaceMode.ts` | space |
| `galaxy` (map + warp) | `galaxy/galaxyMode.ts` | space |
| `shipyard` (block ship editor) | `ship/shipyard.ts` | ship |

Each mode class: `export class XMode implements Mode { constructor(ctx: GameCtx) }`.

### Transitions

- Orbit → ground: space mode detects the ship entering a planet's atmosphere, plays the start of the entry effect (`ctx.fx.flash`, `ctx.fx.shake`), computes the sphere entry point as `u,v ∈ [0,1)` (equirectangular, u = longitude), then calls `switchMode({mode:'surface', kind:'body', body, arrival:'entry', u, v})`. Surface mode maps `x = u*W, z = v*W` and finishes the effect.
- Ground → orbit: surface mode flies the ship above y≈150, then calls `switchMode({mode:'space', from:'body', body})`. Space mode places the ship just outside the atmosphere, nose pointing away from the planet.
- Docking: in space, fly slowly near a station's hangar and press E → `switchMode({mode:'surface', kind:'station', station, arrival:'dock'})`. Inside, the ship sits on the hangar pad. Walking into the ship and pressing E → `switchMode({mode:'space', from:'station', station})`.
- Warp: galaxy map → pick a system within `stats.warpRange` and spend 1 warp cell → `ctx.setSystem(id)` → `switchMode({mode:'space', from:'warp', fromSystem})`.

### Planet sphere ↔ flat world

A planet's flat world wraps on both axes (`wrapChunks * 16` blocks). The space-view sphere texture is drawn from the same `TerrainGen.column(x, z)` heights/biomes at `x = u*W, z = v*W`, so what you see from orbit matches where you land.

## Module APIs other modules rely on

- `ship/blueprint.ts`: `PARTS` catalog, `shipStats(bp): ShipStats` (pure), `defaultShip(): ShipBlueprint`, `validate`.
- `ship/shipMesh.ts`: `buildShipMesh(bp, opts?): THREE.Group`. Ship nose points +Z, origin at the centre of the bottom face.
- `ship/flight.ts`: `class ShipFlight` arcade 6DOF controller with three tiers: thrusters (+boost) for atmosphere, pulse drive for in-system cruising, warp is galaxy-map only.
- `fauna/fauna.ts`: `class FaunaManager`, `speciesForPlanet(...)`.
- `station/stationGen.ts`: `StationParams`, `StationGen` (voxel source for station interiors), `stationParams(info, sys)`, `stationLayout(params)` (spawn, pad, terminals, shipyard console positions, visitor pads, kiosks, crowd walkways). Grid column 0 is always the hangar: one hall `HANGAR_W` blocks wide running the full length of the station. Station world edits are keyed with an `:h2` suffix since this layout.
- `station/stationLife.ts`: `StationLife` runs the hangar crowd, kiosk vendors and visiting ships (arrive, land, park for sale, lift off, leave). Cosmetic and rebuilt each visit.
- `surface/wrecks.ts`: `wreckSites(planet)` (seeded crash sites on dry land), `salvageFor(site)`, and `Wrecks`, which spawns hulls and beacons near the player. A site's outcome is saved in `GameState.sites[id]`.
- `surface/planetTraffic.ts`: `PlanetTraffic`: cosmetic flyovers and a visitor ship cycling on the nearest outpost pad (buyable while parked, like station pads).
- `economy/missions.ts`: `offersFor(system, station, time)` (seeded job board, new every 600 s), `startMission` (records the counter a job is measured from), `missionProgress`, `canTurnIn`, `MissionTracker` (HUD line and ready toasts). Accepted jobs live in `GameState.missions`.
- `core/guide.ts`: first-steps goals checked against the save (`GameState.flags`, stats, discoveries); `collectGuide` pays each once.
- `core/settings.ts`: per-machine settings in localStorage (sensitivity, invert Y, FOV, volumes, guide).
- Cloud shadows: `CLOUD_GLSL` in `world/voxelMaterial.ts` is the one cloud density field; the sky's cloud deck and the voxel shader both use it, so shadows line up with the clouds.
- `surface/scanPulse.ts`: `ScanPulse.fire(world, origin)` finds ore clusters in a radius and pins markers on them.
- `ship/forSale.ts`: `saleShip(seed)` (seeded premade hull with livery and price), `tradeInValue`, `swapPrice`.
- `actors/humanoid.ts`: `buildHumanoid(look)` returns a blocky figure with a walk cycle; `ASTRONAUT` is the player's suit, `crowdLook(seed)` for NPCs.
- `economy/market.ts` (pure prices/trading), `economy/tradeUI.ts`: `openTradePanel(ctx, station)`.

## Building, light and bases

- `core/blocks.ts`: ids are append-only. Ids 0..55 use `tile = id`; tiles 56..63 are legacy side faces; every block from id 56 on gets an explicit tile from `T()` (atlas is 16x16 tiles of 8 px = 128x128, `ATLAS_COLS/ROWS`). Extra def fields: `light` (RGB 0..15 emission), `shape` (non-cube, see `world/shapes.ts`), `facing`, `cutout`, `colH` (collision height), `leaky` (not airtight), `noStep`, `climbable`, `variantOf` (orientation/open variants fold back to one inventory item), `cat` (build-menu category). `orientBlock(item, facing, normal)` picks the variant to place; `TOGGLE` maps doors/airlocks/hatches open<->closed. `OPAQUE`/`LIGHT_*` lookup tables are the hot path.
- Light (`world/light.ts`): per chunk in the worker, over the chunk padded by `LIGHT_PAD` (13) blocks on x/z (`VoxelWorld.padVolume`). Sky light 15 down open columns then flood-fills (-1 per block, liquids -2 per block straight down); block light flood-fills RGB from emitters, stopped by opaque blocks. Stations disable sky light (full ambient). The mesher bakes flat per-face light (the cell a face looks into) into a `light` vertex attribute (RGBA8: block RGB + sky); quads only merge across equal light. `setBlock` re-meshes neighbours within `LIGHT_PAD` only when opacity or emission changed.
- Shapes: stairs, slabs, ladders, railings, pipes, pots, light strips, doors, open airlocks, hatches are drawn by a box pass after the greedy pass; they never cull neighbours.
- `world/building.ts`: `toggleDoor` (whole stacked door/airlock), `sealedRoom` (pressurisation flood fill: sealed if the air pocket closes within N cells without reaching open sky / unloaded chunks), `findBases` (Base Computers are read from the `EditStore`, so bases persist with world edits; names in `GameState.baseNames`), `baseAt` (claim radius 32, wrap aware).
- `economy/crafting.ts`: `RECIPES`, `craft`, `craftable` (pure). `ui/buildMenu.ts`: build catalogue + crafting panel (Tab / C). Bases panel: B.

## Tests

Vitest, files in `tests/*.test.ts`. Test pure logic (no WebGL): determinism, generation, meshing, save diffs, ship stats, market maths. `npm test`.
