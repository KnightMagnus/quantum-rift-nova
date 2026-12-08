# Quantum Rift Nova

A voxel space-exploration prototype that runs in the browser. You land on procedurally generated planets, mine and build with blocks, scan the wildlife, assemble your own ship block by block, and fly it from the ground to orbit and on to other star systems.

Everything comes from one galaxy seed: 520 star systems, each with 2 to 8 landable planets and moons and at least one station. Only your edits to the world are saved; the rest regenerates on load.

## Play

**Windows:** download `QuantumRiftNova.zip` from the latest [release](../../releases), unzip it, and double-click `Play Quantum Rift Nova.bat`. A console window starts a small local web server (PowerShell, nothing to install) and opens the game in your browser. Keep that window open while you play.

**macOS / Linux:** run `play.command` from the same zip (needs `python3`).

The game is a static site, so the launcher only serves files. Saves live in the browser's IndexedDB for `http://localhost:8737`, which means they stay tied to that browser.

**From source:**

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
```

## What's in the prototype

- **Planets.** Each planet is a flat world that wraps on both axes (256 to 1024 blocks around), drawn with a curved horizon. From orbit the same terrain is painted onto a sphere, so the coastline you see from space is the one you land on. 3 to 4 biomes per planet out of 24 (salt flats, red mesas, mangroves, giant mushroom forests, bone plains, floating isles and more). Underground there are tunnels, caverns, glowing chambers and ore veins in depth bands; on top, oceans with shelves and trenches, frozen polar seas, and rare landmarks you can spot from far off: stone arches, crystal spires, buttes with waterfalls, hoodoos, ruins, giant fossils and impact craters. Trading outposts dot the land too: a hut with a trade terminal, a lit landing pad and a beacon mast, where you can sell ore and refuel without flying to orbit. Reaching any landmark logs it as a discovery for credits, and every ruin hides a cache at the foot of its monolith. Ships land on outpost pads, sit there for sale for a minute or so and leave, and other traffic crosses the sky overhead now and then.
- **Companions.** Feed a creature with G (Caps from a planter, or Ferrox for rock-eaters) and it follows you around and stops attacking. Big ones can be ridden: face your companion and press E, steer with WASD and gallop with Shift.
- **Fauna.** 3 to 7 species per planet, assembled from voxel parts (eight body plans with horns, crests, tails, wings and shells) and named from a seeded syllable language. They graze, flee, herd, hunt, fly or burrow. Scanning them (F) logs a discovery and pays credits. Holding the mining beam on a creature scares it off, and it leaves you alone for a while.
- **Weather and hazards.** Day/night cycles, rain, electrical storms, acid rain, blizzards, ash and dust storms, aurora at night. Each world type has a hazard your suit shield absorbs; shelter overhead and the ship protect you, and Lumite ore recharges the suit.
- **Ships.** A ship is a set of blocks, and the blocks decide its stats: thrusters for acceleration, reactors for power, wings for turning in atmosphere, pulse drive rings for in-system cruising, warp coils for jump range, cargo bays, shields and lasers. Ships are edited in the station shipyard, or you can buy one of three premade hulls.
- **Space.** Nebula regions tint the sky, some planets have rings, some systems have binary or trinary stars, and asteroid belts can be mined with the ship's beam (hold RMB). Stations come in five shapes: wheel, spire, module cluster, industrial frame and hollowed asteroid, each with its own interior layout.
- **Shipyard.** Mirror building (X on by default), 16-colour paint with fills and stripes, wedge, corner and slab hull shapes, undo/redo, and a design library with copy-paste design codes. Parts include heat sinks, gyroscopes, landing gear, mining lasers, fuel scoops, afterburners and decor.
- **Building.** About 120 block types including coloured hull plates, glass, stairs, slabs, ladders, pipes, doors, airlocks and coloured lamps. Light spreads from lamps and glowing ores, so caves are dark until you light them. A Base Computer claims a 32-block radius; a sealed room inside a claim reads PRESSURISED and keeps hazards out. Tab opens the build catalogue with 51 crafting recipes, B lists your bases and teleports you to any of them in the current system, with your ship sent along.
- **Three speeds.** Thrusters and boost for flying over a planet, the pulse drive for crossing a system, and warp jumps between systems from the galaxy map (each jump spends a warp cell).
- **Orbit to ground.** Fly into a planet's atmosphere for an entry burn that drops you over the matching spot on the surface. Climb above altitude 150 to leave again.
- **Stations.** Every station has a long open hangar down one side, with a landing pad for you and five or six more for visitors. Ships fly in through the open mouth, park for a minute or two and leave again, and any ship sitting on a pad is for sale, with your current ship taken in part exchange. Vendors staff a row of kiosks along the back wall: trade goods, ship broker, suit outfitter (five upgrade marks against hazards and jetpack drain), shipyard and cantina. Behind the hangar the rest of the station is built from modular rooms (market, shipyard bay, observation dome, reactor, habs, an empty room for building). Dock by flying slowly into the hangar and pressing E.
- **Crashed ships.** Every planet hides three to eight wrecks, each throwing an orange beacon you can see from far off, and the HUD shows the bearing to the nearest one. Salvage a wreck for credits and fuel or warp cells, or pay to patch it up and fly it away in place of your current ship. The hulls are solid, so you can climb on them.
- **Jobs.** Every station cantina has a job board with three jobs that change every ten minutes: deliveries to other stations, ore orders, species surveys, flight logs from crashed ships and pirate bounties. Up to three at a time, tracked on the HUD and in the journal.
- **First steps, menu and journal.** A small goal card, which only shows steps you can do where you are, walks new players through the core loop, from the first scan to the first warp, with a few credits for each step. P opens the pause menu (mouse sensitivity, invert Y, field of view, volumes, graphics, save and quit) and L the journal (jobs, first steps, milestones, discoveries, record). Ten milestones (mining, building, species, worlds, landmarks, systems, jobs, bounties, salvage, wealth) each have bronze, silver and gold tiers that pay out when reached.
- **Compass and markers.** A compass strip above the hotbar shows your ship, your bases, the nearest landmark, the nearest crashed ship, fresh meteor craters and anything you dropped. K drops a personal waypoint beam; K near it clears it.
- **Planters.** A plant pot you place grows a crop of caps you can harvest with E every 5 minutes, or every 2.5 inside a base. Some harvests also give Hydro Seeds.
- **Meteor falls.** On clear nights a burning rock now and then streaks down within walking distance and blasts a basalt crater lined with ferrox, lumite, rift crystal and sometimes quantium.
- **Space events.** Lost cargo pods drift into view ahead of your ship every few minutes; fly into one to scoop it. Stalled freighters send distress calls while pirates attack them, and saving one pays credits and reputation.
- **Station crowd.** Walk up to anyone in a station and press E for a tip about the system or the game.
- **Death.** Dying on foot leaves a third of your items (job cargo excepted) at the spot under a red beacon; walk back and press E to pick them up. Dying in space costs your trade cargo and some credits, and a station tows you in.
- **Cells.** Fuel Cells load themselves when the ship's tank drops below 15% and refill 40% of it. Shield Cells fully recharge the suit when you press R without Lumite.
- **Corvette.** The ship broker also sells a corvette, a ship big enough to walk around in (25,000 cr, less your trade-in). In space, I leaves the helm and puts you on its bridge; walk its decks, then go back to the helm and press E to fly on. A module bay terminal on the bridge fits up to six modules (cargo hold, fuel bay, shield room, gun deck, crew quarters, survey lab, warp core), and each one changes both the stats and the rooms you walk through.
- **Capital ship.** Any station ship broker sells a long-hull carrier for 60,000 cr. It jumps with you on every warp and parks near your arrival point, and you dock in its hangar like a station, with the same kiosks, trade terminal and walkable decks.
- **Carrier crew.** The cantina terminal on your capital ship is a command desk. Hire up to six crew and send them on timed expeditions: a mining run, trade run, salvage sweep or deep survey. They take 5 to 15 minutes of play time, cost credits up front, and bring back ore, cargo or credits. More crew means bigger hauls and fewer runs that come back empty.
- **Rift gates.** Old stone rings stand on about half of all planets and show on the compass as ◎. Feed one 5 lumite to wake it. From any woken gate you can step through to any other, across systems, and your ship comes along and lands beside the far ring.
- **Fishing.** Look at open water, acid or lava and press X to cast. When the bobber dips you have about a second and a half to press X again. Water gives silverfin and the odd glassfin, acid gives acid eels, and lava gives ember carp, the best price of the lot. Fish go in the cargo hold and sell at trade terminals.
- **Derelict freighters.** About a third of systems have a dead freighter drifting in a planet's orbit lane, marked on the overlay. Slow down within about 250 m and press E to board. Inside it's dark and lit only by emergency lamps. Pry open the cargo caches room by room, force the vault at the far end for a warp cell and quantium, then walk back to the airlock.
- **Outpost settlements.** Look at a planet trading outpost's terminal and press O for the overseer's office. Take charge for 8,000 cr, then pay for building projects that add dwellings, a hydro farm and a comms tower to the outpost itself. The settlement earns credits by the hour while you're away, and the strongbox holds four hours' worth. Every 15 minutes or so the settlers bring a request, and your answer moves their mood and the income.
- **Wardens.** Many planets have old automated keepers, and the HUD shows how active they are, from none to aggressive. Dig greedily, rare ore most of all, and they notice; keep digging and a patrol of drones comes after you. Burn them down with the mining beam for salvage, outrun them past about 110 m, or get in your ship. Beat three patrols in a row and they pull back, and the locals pay a 500 cr bounty. Digging inside your own base claim never draws them.
- **Storm crystals.** When a severe storm, blizzard, acid storm or ash or dust storm sets in, glowing crystal clusters push up out of the ground near you, marked ✧ on the compass. Walk up and press E to break one loose; they sell for about 140 cr each. They fade a little after the weather clears, so you have to go out in it.
- **Cave networks.** About 30% of planets are cavernous, shown as CAVES on the space target card and CAVE NETWORKS on the HUD. Round sinkholes drop from the surface into a band of wide winding galleries and tall halls, lit by glow bulbs on the floors and geode crystals and lumite in the ceilings. Every planet still has the smaller tunnels and caverns under its crust.
- **Binoculars.** Hold Z on foot for 5x zoom with a rangefinder that names the block you are looking at.
- **Ship recall.** U on foot calls your parked ship over to land a few steps away, for 2 fuel.
- **Rover.** The suit outfitter sells a six-wheeled rover (2,400 cr). Press Y on any planet to deploy it beside you. It does 26 m/s, climbs small ledges, skims across water and needs no fuel.
- **Mining tool.** The suit outfitter also sells five tool marks; each mines 30% faster and widens the scanner pulse by 6 m.
- **Save slots.** Three slots on the title screen, each showing its system, credits and play time.
- **Suit scanner.** Q sends out a pulse that marks the ore deposits within about 28 blocks for half a minute, richest first.
- **Look.** Everything renders at half screen resolution (a third on the low setting) with ordered dithering and a crushed palette. Block faces take light from the sun's direction, nights are lit by a dim blue moon, haze brightens toward the sun, and a deck of blocky clouds drifts overhead, dragging its shadows across the ground. From orbit, planets show a stepped day/night line, drifting pixel clouds with shadows, glinting oceans and glowing lava seas on the night side. Block textures are 16 by 16 texels with a little grain. F4 switches to a faster low setting with chunkier pixels and no glow or clouds.
- **Economy.** Station prices depend on the system's economy, a seeded variance, recent player trades and your reputation with the faction that owns the system.
- **Traffic.** Traders fly between stations and planets, police patrol, and pirates turn up more often in lawless systems. Shooting traders or police costs reputation.
- **Anomalies.** Black holes pull your ship in and throw you to a distant system if you cross the event horizon. Ringworld fragments are engineered strips over a void. Glitch planets have terraced terrain, floating error cubes, gravity flips and malformed creatures.

## Controls

| On foot | |
| --- | --- |
| WASD, Shift | move, sprint |
| Space | jump; hold in the air for the jetpack |
| Hold LMB / RMB | mine / place |
| 1–9, wheel | pick a block |
| F | scan |
| Q | scanner pulse: marks ore deposits within about 28 blocks |
| R | recharge suit with Lumite or a Shield Cell |
| E | board ship, use terminals and kiosks, inspect a ship for sale |
| V | first / third person |
| Y | deploy your rover (E to drive, WASD, E to get out) |
| P / L | pause menu and settings / journal |
| F2 / F4 | hide the HUD / graphics quality |

| Ship | |
| --- | --- |
| Mouse, W/S | steer, throttle |
| A/D | strafe (atmosphere), roll (space) |
| Space / Ctrl | climb / descend in atmosphere |
| Shift | boost |
| Hold Tab or J | pulse drive |
| LMB | lasers, if the ship has them |
| T / G / X | cycle target / galaxy map / jettison cargo |
| E | land, or request docking |

H shows the controls in game, M mutes, N changes radio station, F4 toggles graphics quality, ESC releases the mouse or closes a panel.

## Code

TypeScript, Three.js, Vite. Chunk generation and greedy meshing run in Web Workers. Noise is `simplex-noise` driven by a seeded hash RNG.

| Path | Contents |
| --- | --- |
| `src/core` | seeds and RNG, name generator, block registry, universe (galaxy, systems), pixel renderer, input, audio |
| `src/world` | terrain generator, greedy mesher, chunk worker, chunk streaming, curved-horizon material |
| `src/surface`, `src/player`, `src/weather` | on-foot and low-altitude play, sky, weather and hazards |
| `src/actors` | blocky humanoids: the player's suit and station crowds |
| `src/fauna` | species generation, creature meshes, creature AI |
| `src/ship` | part catalogue, stat calculation, ship meshes, flight model, shipyard editor |
| `src/space`, `src/galaxy` | system flight, NPC traffic, combat, docking, galaxy map and warp |
| `src/station`, `src/economy` | station interior generator, hangar life (crowds, visiting ships), goods, prices, trade screen |
| `src/save` | IndexedDB saves and the world edit diffs |

`ARCHITECTURE.md` lists the module contracts.

The pixel look comes from rendering at a third of the screen resolution, then upscaling with a 4×4 ordered dither and a reduced colour depth. All textures are generated at runtime from each planet's palette.

## Tests

```sh
npm test         # vitest: seeds, terrain, meshing, save diffs, ship stats, universe, stations, economy, fauna
npm run smoke    # headless Chrome run through every game mode (needs `vite preview` on port 4173)
```

CI runs the type check, the unit tests, a production build and the browser smoke test on every push.

## Audio

Wind is synthesised in the browser: a breeze on every planet that picks up with altitude and in storms, and drops when you shelter or sit in the ship.

The sound effects, ambient loops and the five radio stations come from Quantum Rift 1. Sound cues load from `public/audio/sfx/`, the radio from `public/audio/radio/<station>/`. N cycles the radio (off, then each station); M mutes everything. When a cue's file is missing the game plays a small synthesized blip instead.
