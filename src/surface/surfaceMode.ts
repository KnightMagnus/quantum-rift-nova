import { settings } from '../core/settings';
import type { MarketSite } from '../economy/market';
import type { Economy } from '../core/universe';
import { TOOL_SPEED } from '../player/player';
import { setFlag } from '../core/guide';
import * as THREE from 'three';
import type { GameCtx, Mode, ModeArgs } from '../core/game';
import { VoxelWorld } from '../world/world';
import { Player } from '../player/player';
import { Sky, type SkyBody } from './sky';
import { Weather, WEATHER_LABEL, type HazardReading } from '../weather/weather';
import { worldUniforms, applyCurvature } from '../world/voxelMaterial';
import { TerrainGen } from '../world/terrain';
import type { PlanetParams } from '../world/planet';
import type { StationParams } from '../station/stationGen';
import { worldKeys, bodyPosition, FACTIONS, stationPosition, systemDetail } from '../core/universe';
import { B, BLOCKS, FLORA_BLOCKS } from '../core/blocks';
import { audio } from '../core/audio';
import { hash32, hashFloat, Rng } from '../core/rng';
import { buildShipMesh, setExhaust, shipStats, makeFauna, stationParamsFor, stationLayoutFor, type FaunaLike } from '../integration';
import type { ShipStats } from '../ship/types';
import { findBases, baseAt, sealedRoom, toggleDoor, blockLabel, BASE_RADIUS, type BaseInfo } from '../world/building';
import { openBuildMenu } from '../ui/buildMenu';
import { Names } from '../core/names';
import { isToggleable } from '../core/blocks';
import { StationLife } from '../station/stationLife';
import { ScanPulse, SCAN_COOLDOWN, pulseRadius } from './scanPulse';
import { Wrecks, salvageFor, type WreckSite } from './wrecks';
import { PlanetTraffic, type PadVisitor } from './planetTraffic';
import { Rover, ROVER_PRICE } from './rover';
import { offersFor, startMission, missionProgress, canTurnIn, cargoNote, MAX_MISSIONS, MissionTracker } from '../economy/missions';
import { ITEM, autoFuelCell } from '../core/state';
import type { SaleShip } from '../ship/forSale';
import { stationLayout, type Kiosk } from '../station/stationGen';
import { swapPrice, tradeInValue, specLine } from '../ship/forSale';
import { cargoCapacity, cargoUsed, TG, goodName } from '../economy/goods';
import { esc } from '../ui/hud';
import { cropGrowth } from './crops';
import { Meteors } from './meteors';
import { corvetteParams, corvetteKey, corvetteLayout, corvetteBlueprint, MODULES, MAX_MODULES, CORVETTE_PRICE, STARTER_MODULES, corvetteActive, type CorvetteModule } from '../ship/corvette';
import { EXPEDITIONS, MAX_CREW, crewCost, expeditionReward, stowReward, type ExpeditionKind } from '../economy/expeditions';
import { PortalGate, portalSite, portalKey, portalArrival, WAKE_COST, type KnownPortal } from './portals';
import { FishingLine, fishLiquid, biteDelay, catchFor, CAST_RANGE } from './fishing';
import { derelictParams, derelictKey, derelictLayout, derelictLoot, cacheId } from '../station/derelict';
import { SETTLE_PRICE, MAX_LEVEL, MAX_STORE_HOURS, LEVEL_NAMES, LEVEL_PROJECT, newSettlement, accrued, openRequest, applyChoice, incomePerHour, upgradeCost, projectPlan, type Choice } from './settlement';
import { Wardens, wardenActivity, mineHeat, ACTIVITY_LABEL } from './wardens';
import { StormCrystals, isSevere } from './stormCrystals';
import { disposeShipMesh } from '../ship/shipMesh';

const _moon = new THREE.Color(0.45, 0.55, 1.0);
const TP_KEY = 'qrnova.thirdPerson';
const LANDMARK_VALUE: Record<string, number> = { arch: 40, spire: 60, butte: 40, falls: 60, hoodoos: 40, ruins: 80, fossil: 80, crater: 60, outpost: 30 };
const TAU_ = Math.PI * 2;

const KIOSK_LABEL: Record<Kiosk['kind'], string> = { trade: 'Trade goods', ships: 'Ship broker', suit: 'Suit outfitter', shipyard: 'Shipyard (rebuild your ship)', cantina: 'Cantina' };
export const SUIT_MAX = 5;
export const SUIT_RESIST = 0.12; // hazard damage cut per mark
export const SUIT_JET = 0.1; // jetpack drain cut per mark
export const TOOL_MAX = 4;
export const toolUpgradeCost = (lvl: number) => Math.round(300 * Math.pow(lvl + 1, 1.7) / 10) * 10;
export const suitUpgradeCost = (lvl: number) => Math.round(400 * Math.pow(lvl + 1, 1.6) / 10) * 10;

function cantinaTips(system: string, bodies: string[], faction: string): string[] {
  const b = (i: number) => bodies[i % Math.max(1, bodies.length)] ?? 'the inner worlds';
  return [
    `Glowing crystal on ${b(1)} sells well anywhere with a research lab.`,
    `Storms on ${b(2)} will strip a cheap suit in minutes. Get it upgraded first.`,
    `${faction} patrols leave you alone if you buy the right people a drink.`,
    `Somebody parked a racer on pad three last week and sold it for a fortune.`,
    `Warp cells are cheaper at research stations. Stock up before you leave ${system}.`,
    `Caves on ${b(0)} go deep. Bring lights, and mark your way back with blocks.`,
    `Fly slow near the hangar mouth or traffic control gets twitchy.`,
    `A Base Computer claims the land around it. Build one before you build anything big.`,
  ];
}

const SHIP_CALL_FUEL = 2;
export const CARRIER_PRICE = 60000;
const CARRIER_NAME_HINT = 'long-hull carrier';

function compassWord(b: number) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((b % TAU_) + TAU_) % TAU_) / (TAU_ / 8)) % 8];
}

const SMALL_TALK = [
  'Clear nights bring falling rocks. The craters are full of good ore.',
  'Put a planter down at your base. Fresh caps every couple of minutes.',
  'The cantina board changes every ten minutes. The good jobs go fast.',
  'Crashed ships throw an orange beacon. Follow it before somebody else does.',
  'Ruins always hide something at the foot of the monolith.',
  'A rover from the outfitter beats walking. Press Y once you own one.',
  'Ships land at planet outposts too. Some of them are cheap.',
  'Fuel cells load themselves when your tank runs low. Carry a few.',
  'If a creature comes at you, hold your mining beam on it. They hate that.',
  'Drop where you fall and the suit keeps a beacon on your stuff. Go back for it.',
  'I heard the galaxy has a centre. Nobody I know has been.',
  'Hangar control gets twitchy if you come in fast. Below thirty, friend.',
];

// On-foot + low-altitude flight mode for planets and station interiors.

const ASCENT_Y = 150;
const ENTRY_Y = 138;
const c3 = (c: [number, number, number]) => new THREE.Color(c[0] / 255, c[1] / 255, c[2] / 255);

type Phase = 'loading' | 'play' | 'ascending';

export class SurfaceMode implements Mode {
  readonly name = 'surface' as const;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera = new THREE.PerspectiveCamera();

  private world: VoxelWorld | null = null;
  private player: Player | null = null;
  private sky: Sky | null = null;
  private weather: Weather | null = null;
  private fauna: FaunaLike | null = null;
  private terrain: TerrainGen | null = null;
  /** Debug / screenshots: pin the time of day (0..1, 0.25 = noon, 0.75 = midnight). */
  dayOverride: number | null = null;
  life: StationLife | null = null;
  private pulse: ScanPulse | null = null;
  private pulseCd = 0;
  private wrecks: Wrecks | null = null;
  private gate: PortalGate | null = null;
  private fishing: FishingLine | null = null;
  private wardens: Wardens | null = null;
  private crystals: StormCrystals | null = null;
  private wasSevere = false;
  private fishPrompt: string | null = null;
  private traffic: PlanetTraffic | null = null;
  /** set while a teleport hands a new location to the next enter(); stops exit() from overwriting it */
  private holdLocation = false;
  private lmTimer = 0;
  private rover: Rover | null = null;
  private driving = false;
  private riding = false;
  private saddle = new THREE.Vector3();
  private jobs = new MissionTracker();
  private graveMesh: THREE.Mesh | null = null;
  private wayMesh: THREE.Mesh | null = null;
  private meteors: Meteors | null = null;
  private helm: [number, number, number] | null = null;
  private bay: [number, number, number] | null = null;
  private binoOn = false;
  private binoEl: HTMLDivElement | null = null;
  private binoTick = 0;
  private recall: { fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t: number; dur: number } | null = null;
  private hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  private sun = new THREE.DirectionalLight(0xffffff, 1);

  private kind: 'body' | 'station' | 'ship' | 'derelict' = 'body';
  private wreck: { seed: number; name: string; airlock: [number, number, number]; caches: [number, number, number][] } | null = null;
  private index = 0; // body or station index
  private planet: PlanetParams | null = null;
  private stationP: StationParams | null = null;
  private phase: Phase = 'loading';
  private arrival = 'load';
  private spawnX = 0;
  private spawnZ = 0;
  /** entry point height inside a corvette or derelict, where a downed player wakes */
  private spawnY = 60;
  private loadTimer = 0;

  // ship
  private shipObj: THREE.Group | null = null;
  private stats: ShipStats | null = null;
  private shipPos = new THREE.Vector3();
  private shipVel = new THREE.Vector3();
  private shipYaw = 0;
  private shipPitch = 0;
  private shipRoll = 0;
  private throttle = 0;
  private inShip = false;
  private landing = false;
  private shipParked = true;

  private hazard: HazardReading = { kind: 'none', level: 0, raw: 0 };
  private hazardTimer = 0;
  private sheltered = false;
  private riftZone = false;
  private glitchTimer = 0;
  private gravFlipUntil = 0;
  private dead = 0;
  private lastLowShield = 0;
  private hotbarDirty = true;

  // bases
  private bases: BaseInfo[] = [];
  private basesDirty = true;
  private base: BaseInfo | null = null;
  private pressurised = false;
  private sealTimer = 0;

  constructor(readonly ctx: GameCtx) {}

  enter(args: ModeArgs) {
    if (args.mode !== 'surface') return;
    this.holdLocation = false;
    this.wreck = null;
    const ctx = this.ctx;
    const sys = ctx.system();
    this.scene = new THREE.Scene();
    this.kind = args.kind;
    this.index = args.kind === 'body' ? args.body : args.kind === 'station' ? args.station : -1;
    if (args.kind === 'station') setFlag(ctx.state, 'docked');
    this.arrival = args.arrival;
    this.phase = 'loading';
    this.loadTimer = 0;
    this.dead = 0;
    let key: string;
    if (args.kind === 'body') {
      const body = sys.bodies[args.body];
      this.planet = body.params;
      this.stationP = null;
      key = worldKeys.body(ctx.state.galaxySeed, sys.id, args.body);
      this.world = new VoxelWorld(body.params, key, ctx.edits, 7);
      this.terrain = new TerrainGen(body.params);
      worldUniforms.uCurve.value = body.params.special === 'ringworld' ? 0.0004 : 0.9 / (body.params.wrapChunks * 16);
    } else if (args.kind === 'ship') {
      const c = ctx.state.corvette!;
      this.stationP = corvetteParams(c);
      this.planet = null;
      this.terrain = null;
      key = corvetteKey(c);
      this.world = new VoxelWorld(this.stationP, key, ctx.edits, 3);
      worldUniforms.uCurve.value = 0;
    } else if (args.kind === 'derelict') {
      this.stationP = derelictParams(args.seed, args.name);
      this.planet = null;
      this.terrain = null;
      key = derelictKey(args.seed);
      this.world = new VoxelWorld(this.stationP, key, ctx.edits, 3);
      worldUniforms.uCurve.value = 0;
    } else {
      const info = sys.stations[args.station];
      this.stationP = stationParamsFor(info, sys);
      this.planet = null;
      this.terrain = null;
      // ':h2' = open-hangar layout; edits made in the old layout would land in the wrong rooms
      key = (info.carrier ? worldKeys.carrier(ctx.state.galaxySeed, info.seed) : worldKeys.station(ctx.state.galaxySeed, sys.id, args.station)) + ':h2';
      this.world = new VoxelWorld(this.stationP, key, ctx.edits, 5);
      worldUniforms.uCurve.value = 0;
    }
    const world = this.world;
    this.scene.add(world.group);
    this.player = new Player(world, ctx.input, ctx.state);
    this.player.gravity = this.planet ? this.planet.gravity : (this.stationP?.gravity ?? 22);
    this.player.onHotbarChange = () => (this.hotbarDirty = true);
    this.camera = this.player.camera;
    this.scene.add(this.player.highlight, this.player.ghost, this.player.body.root);
    this.pulse = new ScanPulse();
    this.scene.add(this.pulse.group);
    if (this.planet) {
      const st = ctx.state;
      this.wrecks = new Wrecks(this.planet, world.W, sys.faction, (id) => !!st.sites?.[id]);
      this.scene.add(this.wrecks.group);
      this.crystals = new StormCrystals(this.planet.palette.ore);
      this.scene.add(this.crystals.group);
      const act = wardenActivity(this.planet);
      if (act) {
        this.wardens = new Wardens(act);
        this.scene.add(this.wardens.group);
      }
      if (fishLiquid(this.planet)) {
        this.fishing = new FishingLine();
        this.scene.add(this.fishing.group);
      }
      const ps = portalSite(this.planet);
      if (ps) {
        this.gate = new PortalGate(ps, world.W, !!st.portals?.[portalKey(sys.id, this.index)]);
        this.scene.add(this.gate.group);
      }
      this.player.extraSolid = (x, y, z) => this.wrecks?.solidAt(x, y, z) ?? false;
      this.traffic = new PlanetTraffic(this.planet.seed, sys.faction);
      this.scene.add(this.traffic.group);
      this.meteors = new Meteors();
      this.scene.add(this.meteors.root);
    }
    try {
      this.player.thirdPerson = localStorage.getItem(TP_KEY) === '1';
    } catch {
      /* private mode */
    }
    this.basesDirty = true;
    this.base = null;
    this.pressurised = false;
    this.player.onBreak = (id, x, y, z) => {
      if (id === B.BASE_COMPUTER) this.basesDirty = true;
      if (id === B.PLANT_POT && this.ctx.state.crops) delete this.ctx.state.crops[this.cropKey(x, y, z)];
      // digging inside your own base claim never bothers the wardens
      if (this.wardens && !this.base && this.wardens.addHeat(mineHeat(id, this.wardens.activity), this.player!.pos)) {
        audio.play('alert');
        this.ctx.hud.toast('WARDENS ALERTED · shoot them down with the beam, or get to your ship', 'warn', 5000);
      }
    };
    this.player.onPlace = (id, x, y, z) => {
      if (id === B.PLANT_POT) {
        (this.ctx.state.crops ??= {})[this.cropKey(x, y, z)] = this.ctx.state.time;
        this.ctx.hud.toast('Planter sown · ready to harvest in a few minutes', 'info');
        return;
      }
      if (id !== B.BASE_COMPUTER) return;
      setFlag(this.ctx.state, 'base');
      this.basesDirty = true;
      const w = this.world!;
      const bid = `${w.key}|${w.wrapB(x)},${y},${w.wrapB(z)}`;
      const names = (this.ctx.state.baseNames ??= {});
      names[bid] ??= `${Names.generic(hash32('base', x, y, z, this.ctx.state.galaxySeed))} Outpost`;
      audio.play('complete');
      this.ctx.hud.toast(`BASE ESTABLISHED: ${names[bid].toUpperCase()} · claim radius ${BASE_RADIUS} m`, 'good', 4000);
      this.ctx.save();
    };
    this.scene.add(this.hemi, this.sun, this.sun.target);

    // sky + weather
    const pal = this.planet ? this.planet.palette : this.stationP!.palette;
    const others: SkyBody[] = [];
    if (this.planet) {
      const me = sys.bodies[args.kind === 'body' ? args.body : 0];
      const myPos = bodyPosition(sys, me.index, ctx.state.time);
      for (const b of sys.bodies) {
        if (b.index === me.index) continue;
        const p = bodyPosition(sys, b.index, ctx.state.time);
        const d = new THREE.Vector3(p[0] - myPos[0], 0, p[2] - myPos[2]);
        const dist = d.length() || 1;
        const near = b.parent === me.index || me.parent === b.index;
        const size = Math.min(120, Math.max(6, (b.radius / dist) * 1400 * (near ? 1.5 : 1)));
        d.normalize();
        d.y = 0.25 + hashFloat('skyy', b.seed) * 0.6;
        others.push({ color: b.params.palette.tops[0], size, dir: d, ring: b.kind === 'ringworld' });
      }
    }
    let cover = 0;
    if (this.planet && this.planet.special !== 'ringworld') {
      const bs = this.planet.biomes;
      const wet = bs.reduce((a, b) => a + b.wet, 0) / Math.max(1, bs.length);
      cover = Math.min(0.85, 0.12 + wet * 0.6 + (this.planet.liquid === 'water' ? 0.12 : 0));
    }
    this.sky = new Sky(pal, this.planet ? this.planet.seed : this.stationP!.seed, others, sys.starColor === '#1a0a24' ? '#b070ff' : sys.starColor, cover);
    this.scene.add(this.sky.group);
    if (this.sky.cloudLayer) this.scene.add(this.sky.cloudLayer);
    if (this.planet) {
      this.weather = new Weather(this.planet);
      this.scene.add(this.weather.group);
    } else this.weather = null;
    worldUniforms.uSunTint.value.copy(c3(pal.sun));

    // ship
    this.stats = shipStats(ctx.state.ship);
    this.shipObj = buildShipMesh(ctx.state.ship, { curved: args.kind === 'body' });
    this.scene.add(this.shipObj);
    this.inShip = false;
    this.landing = false;
    this.throttle = 0;
    this.shipVel.set(0, 0, 0);
    this.shipPitch = this.shipRoll = 0;

    // spawn
    const W = world.W;
    const loc = ctx.state.location;
    if (args.kind === 'body') {
      if (args.arrival === 'entry') {
        this.spawnX = (args.u ?? 0.5) * W;
        this.spawnZ = (args.v ?? 0.5) * W;
        if (this.planet?.special === 'ringworld') this.spawnZ = W * 0.5;
        this.inShip = true;
        this.shipParked = false;
        this.shipPos.set(this.spawnX, ENTRY_Y, this.spawnZ);
        this.shipYaw = hashFloat('entryyaw', ctx.state.time | 0) * Math.PI * 2;
        this.shipPitch = -0.25;
        this.throttle = 0.6;
        ctx.fx.flash = Math.max(ctx.fx.flash, 1);
        ctx.fx.tint = [1, 0.55, 0.2];
        ctx.fx.tintAmt = 0.8;
        ctx.fx.shake = 1;
        audio.play('entry');
      } else if (loc.mode === 'surface' && loc.body === args.body && loc.shipPos) {
        this.spawnX = loc.pos[0];
        this.spawnZ = loc.pos[2];
        this.inShip = loc.inShip;
        const sp = loc.shipPos ?? loc.pos;
        this.shipPos.set(sp[0], sp[1], sp[2]);
        this.shipParked = !loc.inShip;
        this.player.pos.set(loc.pos[0], loc.pos[1], loc.pos[2]);
      } else {
        // pick a deterministic landing site on dry land
        const s = this.findLandingSite(hash32('spawn', this.planet!.seed));
        this.spawnX = s[0];
        this.spawnZ = s[1];
        this.shipPos.set(s[0] + 3, 0, s[1]);
        this.shipParked = true;
      }
    } else if (args.kind === 'derelict') {
      const L = derelictLayout(args.seed);
      this.spawnX = L.spawn[0];
      this.spawnZ = L.spawn[2];
      this.player.pos.set(L.spawn[0], L.spawn[1], L.spawn[2]);
      this.spawnY = L.spawn[1];
      this.shipPos.set(0, -999, 0);
      this.shipParked = true;
      this.shipObj.visible = false;
      this.wreck = { seed: args.seed, name: args.name, airlock: L.airlock, caches: L.caches };
      audio.play('dock');
      ctx.hud.toast(`BOARDED THE ${args.name.toUpperCase()} · no power, no crew · the airlock is behind you`, 'warn', 5000);
    } else if (args.kind === 'ship') {
      // inside your own ship: no parked ship mesh, spawn on the bridge
      const L = corvetteLayout(ctx.state.corvette!);
      this.spawnX = L.spawn[0];
      this.spawnZ = L.spawn[2];
      this.player.pos.set(L.spawn[0], L.spawn[1], L.spawn[2]);
      this.spawnY = L.spawn[1];
      this.shipPos.set(0, -999, 0);
      this.shipParked = true;
      this.shipObj.visible = false;
      this.helm = L.helm;
      this.bay = L.bay;
    } else {
      const layout = stationLayoutFor(this.stationP!);
      const useSaved = args.arrival === 'load' && loc.mode === 'station' && loc.station === args.station;
      const sp = useSaved ? loc.pos : layout.spawn;
      this.spawnX = sp[0];
      this.spawnZ = sp[2];
      this.player.pos.set(sp[0], sp[1], sp[2]);
      this.shipPos.set(layout.pad[0], layout.pad[1], layout.pad[2]);
      this.shipParked = true;
      this.shipYaw = layout.padFacing ?? 0;
      if (args.arrival === 'dock') audio.play('dock');
      this.life = new StationLife(stationLayout(this.stationP!), this.stationP!.seed, this.stationP!.faction ?? 0);
      this.scene.add(this.life.group);
    }
    this.player.pos.x = this.player.pos.x || this.spawnX;
    this.player.pos.z = this.player.pos.z || this.spawnZ;
    this.player.frozen = true;

    // fauna
    this.fauna = null;
    if (this.planet && args.kind === 'body') {
      const body = sys.bodies[args.body];
      this.fauna = makeFauna({ world, planet: this.planet, planetName: body.name, scene: this.scene, seed: body.seed });
      if (this.fauna?.group && !this.fauna.group.parent) this.scene.add(this.fauna.group);
      this.discover('planet', `planet:${sys.id}:${args.body}`, body.name, 50 + body.params.wrapChunks * 2);
      if (body.glitch || body.kind === 'ringworld') this.discover('anomaly', `anomaly:${sys.id}:${args.body}`, body.name + (body.glitch ? ' (Glitch World)' : ' (Ringworld Fragment)'), 400);
    }

    ctx.hud.showCross(true);
    ctx.hud.showHotbar(true);
    this.hotbarDirty = true;
    audio.setAmbient(this.kind !== 'body' ? 'station' : null);
    ctx.input.lock();
  }

  private findLandingSite(seed: number): [number, number] {
    const t = this.terrain!;
    const W = t.W;
    for (let i = 0; i < 200; i++) {
      const x = hashFloat('ls', seed, i) * W,
        z = hashFloat('lz', seed, i) * W;
      const c = t.column(x, z);
      if (this.planet!.special === 'ringworld') return [x, W * 0.5];
      if (c.height > this.planet!.seaLevel + 1 && c.rift < 0.3 && !t.caveShaft(x, z, 6)) return [x, z];
    }
    return [W * 0.5, W * 0.5];
  }

  exit() {
    this.saveLocation();
    audio.setWind(0, 1);
    this.life?.dispose();
    this.life = null;
    this.player?.body.dispose();
    this.pulse?.dispose();
    this.pulse = null;
    this.wrecks?.dispose();
    this.wrecks = null;
    this.gate?.dispose();
    this.gate = null;
    this.fishing?.dispose();
    this.fishing = null;
    this.wardens?.dispose();
    this.wardens = null;
    this.crystals?.dispose();
    this.crystals = null;
    this.fishPrompt = null;
    this.traffic?.dispose();
    this.traffic = null;
    this.meteors?.dispose();
    this.meteors = null;
    this.rover?.dispose();
    this.rover = null;
    this.driving = false;
    this.riding = false;
    this.graveMesh = null;
    this.wayMesh = null;
    this.recall = null;
    this.binoEl?.remove();
    this.binoEl = null;
    if (this.player) this.player.zoom = 1;
    this.fauna?.dispose();
    this.fauna = null;
    this.shipObj?.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.shipObj = null;
    this.world?.dispose();
    this.world = null;
    this.sky?.dispose();
    this.weather?.dispose();
    this.ctx.hud.clear();
    this.ctx.hud.showHotbar(false);
    this.ctx.hud.hotbarEl.innerHTML = '';
    this.ctx.fx.glitch = 0;
    worldUniforms.uDaylight.value = 1;
    worldUniforms.uHasSun.value = 1;
    worldUniforms.uCloudCover.value = 0;
  }

  onEscape(): boolean {
    return false;
  }

  /** true inside a station interior, false on a planet */
  get inStation(): boolean {
    return this.kind === 'station';
  }

  /** Shortest wrapped delta (planets wrap; stations don't). */
  private wd(d: number): number {
    if (!this.world || !this.world.wraps) return d;
    const W = this.world.W;
    return d - Math.round(d / W) * W;
  }

  update(dt: number) {
    const ctx = this.ctx;
    const world = this.world!,
      player = this.player!;
    const state = ctx.state;

    // --- day/night + fog ---
    let daylight = 1;
    let dayPhase = 0.3;
    if (this.planet) {
      dayPhase = (state.time / this.planet.dayLength + hashFloat('dayoff', this.planet.seed)) % 1;
    } else dayPhase = 0.75; // stations: starry outside
    if (this.dayOverride !== null) dayPhase = this.dayOverride;
    const focus = this.inShip ? this.shipPos : player.pos;
    world.update(focus.x, focus.z);

    this.sky!.update(this.camera, dayPhase, this.weather ? this.weather.intensity * (['storm', 'acid', 'blizzard', 'dust', 'ash'].includes(this.weather.kind) ? 0.8 : this.weather.kind === 'cloudy' ? 0.5 : 0.2) : 0);
    daylight = this.planet ? this.sky!.daylight : 1;
    let fogMul = 1;
    if (this.weather) fogMul = this.weather.update(dt, state.time, daylight, this.camera.position, this.sheltered || this.inShip);
    if (this.crystals && this.weather) {
      const severe = isSevere(this.weather.kind, this.weather.intensity) && !this.inShip;
      const fp0 = this.player!.pos;
      this.crystals.update(dt, state.time, severe, fp0.x, fp0.z, (x, z) => this.crystalGround(x, z), Math.random);
      if (severe && !this.wasSevere) ctx.hud.toast('SEVERE WEATHER · storm crystals will grow nearby (✧ on the compass)', 'warn', 5000);
      this.wasSevere = severe;
    }
    const flash = this.weather?.flash ?? 0;
    worldUniforms.uDaylight.value = Math.min(1, daylight + flash * 0.6);
    const far = world.viewRadius * 16 - 6;
    worldUniforms.uFogFar.value = far * fogMul;
    worldUniforms.uFogNear.value = far * fogMul * 0.45;
    const pal = this.planet ? this.planet.palette : this.stationP!.palette;
    const fogC = c3(pal.fog);
    if (this.weather && this.weather.intensity > 0) fogC.lerp(new THREE.Color(0.45, 0.45, 0.5), this.weather.intensity * 0.4);
    if (!this.planet) fogC.setRGB(0.05, 0.05, 0.09);
    worldUniforms.uFogColor.value.copy(fogC);
    worldUniforms.uTime.value = state.time;
    worldUniforms.uSunDir.value.copy(this.sky!.sunDir);
    worldUniforms.uHasSun.value = this.planet ? 1 : 0;
    if (this.kind === 'derelict') {
      // no power: night-level ambient, only the surviving lamps light the decks
      worldUniforms.uHasSun.value = 1;
      worldUniforms.uDaylight.value = 0.03;
    }
    // props, ships and creatures: dim blue moonlight at night instead of a flat grey
    // three's Lambert divides by pi, so props need about twice the light to sit level with the voxels
    this.hemi.intensity = this.planet ? 0.2 + daylight * 2.0 : 2.6;
    this.hemi.color.setRGB(1, 1, 1).lerp(_moon, 1 - daylight);
    this.sun.intensity = this.planet ? daylight * 2.2 : 0.8;
    this.sun.position.copy(this.sky!.sunDir).multiplyScalar(100).add(this.camera.position);
    this.sun.target.position.copy(this.camera.position);

    // --- loading ---
    if (this.phase === 'loading') {
      this.loadTimer += dt;
      const x = this.inShip ? this.shipPos.x : this.spawnX,
        z = this.inShip ? this.shipPos.z : this.spawnZ;
      ctx.hud.center(this.arrival === 'entry' ? 'ENTERING ATMOSPHERE' : this.kind === 'ship' || this.kind === 'derelict' ? '' : this.kind === 'station' ? 'DOCKING...' : 'LANDING...');
      const ready = world.isMeshedAt(x, z) && world.isLoadedAt(this.shipPos.x, this.shipPos.z);
      if (this.inShip) {
        // entry: keep the ship gliding while terrain streams in
        this.updateShipCamera(dt);
        this.flyShip(dt, false);
      }
      if (ready || this.loadTimer > 20) {
        if (!this.inShip) {
          const keep = player.pos.y > 1 && (this.kind !== 'body' || this.arrival === 'load') && !world.solidAt(player.pos.x, player.pos.y + 0.5, player.pos.z);
          if (!keep && this.kind === 'station') {
            // saved spot is inside a wall (older layout): start at the hangar spawn instead
            const sp = stationLayoutFor(this.stationP!).spawn;
            player.pos.set(sp[0], sp[1], sp[2]);
            player.vel.set(0, 0, 0);
          } else if (!keep) player.dropTo(x, z, 120);
        }
        if (this.shipParked) this.settleShip();
        player.frozen = false;
        this.phase = 'play';
        ctx.hud.center('');
        if (this.kind === 'body' && this.arrival === 'entry') {
          const body = ctx.system().bodies[this.index];
          ctx.hud.toast(`${body.name.toUpperCase()}  ·  ${body.params.archetype.toUpperCase()}`, 'good', 4000);
        }
      }
      this.placeShipMesh();
      player.update(dt, !this.inShip);
      if (this.inShip) this.updateShipCamera(dt);
      this.fx(dt);
      return;
    }

    if (this.phase === 'ascending') {
      this.flyShip(dt, true);
      this.shipVel.y = Math.max(this.shipVel.y, 40);
      this.updateShipCamera(dt);
      this.placeShipMesh();
      ctx.fx.flash = Math.min(1, ctx.fx.flash + dt * 0.9);
      ctx.fx.shake = 0.6;
      if (ctx.fx.flash >= 1) {
        audio.play('undock');
        ctx.switchMode({ mode: 'space', from: 'body', body: this.index });
      }
      return;
    }

    // --- play ---
    if (this.dead > 0) {
      this.dead -= dt;
      ctx.hud.center('SUIT FAILURE', true);
      if (this.dead <= 0) this.respawn();
      this.fx(dt);
      return;
    }

    player.frozen = this.inShip || this.driving || this.riding;
    if (this.riding) {
      const inp = ctx.input;
      const free = !ctx.hud.panelOpen;
      const f = (inp.down('KeyW') ? 1 : 0) - (inp.down('KeyS') ? 1 : 0),
        rgt = (inp.down('KeyD') ? 1 : 0) - (inp.down('KeyA') ? 1 : 0);
      const y = player.yaw;
      const dx = free ? -Math.sin(y) * f + Math.cos(y) * rgt : 0,
        dz = free ? -Math.cos(y) * f - Math.sin(y) * rgt : 0;
      const seat = this.fauna?.ride?.(dx, dz, free && (inp.down('ShiftLeft') || inp.down('ShiftRight')), this.saddle);
      if (!seat) this.riding = false;
      else {
        player.pos.copy(seat);
        player.vel.set(0, 0, 0);
      }
      this.environment(dt);
      player.update(dt, free);
    } else if (this.driving && this.rover) {
      this.rover.update(dt, this.world!, ctx.hud.panelOpen ? null : ctx.input);
      player.pos.set(this.rover.pos.x, this.rover.pos.y + 1, this.rover.pos.z);
      player.vel.set(0, 0, 0);
      player.update(dt, false);
      this.rover.updateCamera(this.camera, this.world!);
    } else if (this.inShip) {
      player.pos.copy(this.shipPos);
      this.flyShip(dt, true); // may land and move the player out
      player.update(dt, false);
      if (this.inShip) this.updateShipCamera(dt);
    } else {
      this.environment(dt);
      player.update(dt, !ctx.hud.panelOpen);
    }
    this.placeShipMesh();
    this.interactions();
    if (!this.world) return; // an interaction switched modes and tore this world down
    this.fauna?.update(dt, this.inShip ? this.shipPos : player.pos, daylight);
    this.life?.update(dt);
    const fp = this.inShip ? this.shipPos : player.pos;
    this.wrecks?.update(fp.x, fp.z, state.time, () => -1);
    this.gate?.update(fp.x, fp.z, state.time, () => -1);
    this.updateGrave(state.time);
    this.updateWaypoint();
    this.updateRecall(dt);
    this.updateBinoculars(dt);
    if (this.meteors && this.world) {
      const hit = this.meteors.update(dt, this.world, fp, daylight < 0.3 && !this.base);
      if (hit) {
        const dx = this.wd(hit.x - fp.x),
          dz = this.wd(hit.z - fp.z);
        const dist = Math.hypot(dx, dz);
        ctx.fx.shake = Math.max(ctx.fx.shake, Math.max(0.15, 0.8 - dist / 250));
        ctx.fx.flash = Math.max(ctx.fx.flash, 0.25);
        audio.play('explode', Math.max(0.3, 1 - dist / 300));
        ctx.hud.toast(`METEOR IMPACT · ${Math.round(dist)} m ${compassWord(Math.atan2(dx, -dz))} · fresh ore in the crater`, 'warn', 4500);
      }
    }
    // the mining beam scares off creatures it touches
    if (!this.inShip && ctx.input.locked && ctx.input.held(0) && this.player && this.fauna?.zap) this.fauna.zap(this.player.eye, this.player.forward(), 7, dt);
    if (this.kind === 'body') {
      // wind: a breeze everywhere, stronger with altitude and in rough weather, muffled indoors and in the ship
      const g = this.world!.surfaceY(fp.x, fp.z);
      const alt = g > 0 ? Math.max(0, fp.y - g) : 0;
      const w = this.weather;
      const rough = w && ['storm', 'blizzard', 'dust', 'ash', 'acid'].includes(w.kind) ? w.intensity : 0;
      const lvl = (0.18 + Math.min(0.35, alt / 120) + rough * 0.6) * (this.sheltered ? 0.3 : 1) * (this.inShip ? 0.25 : 1);
      audio.setWind(lvl, dt);
    }
    this.lmTimer -= dt;
    if (this.lmTimer <= 0 && this.terrain && this.planet && !this.inShip) {
      this.lmTimer = 0.5;
      const near = this.terrain.nearestLandmark(fp.x, fp.z, 16);
      if (near) {
        const body = ctx.system().bodies[this.index];
        this.discover('landmark', `landmark:${this.planet.seed}:${near.lm.seed}`, `${near.lm.name}, ${body?.name ?? 'unknown world'}`, LANDMARK_VALUE[near.lm.kind] ?? 40);
      }
    }
    if (this.traffic && this.terrain) {
      const W = this.world!.W;
      const posts = this.terrain.landmarksNear(fp.x - 220, fp.z - 220, fp.x + 220, fp.z + 220).filter((l) => l.kind === 'outpost');
      let best: (typeof posts)[number] | null = null,
        bd = 220;
      for (const l of posts) {
        const d = Math.hypot(this.wd(l.x - fp.x), this.wd(l.z - fp.z));
        if (d < bd) {
          bd = d;
          best = l;
        }
      }
      this.traffic.update(dt, fp.x, fp.z, best, W);
    }
    const bite = this.inShip ? 0 : (this.fauna?.attackDamage?.() ?? 0);
    if (bite > 0) {
      const suit = state.suit;
      if (suit.shield > 0) suit.shield = Math.max(0, suit.shield - bite);
      else suit.energy = Math.max(0, suit.energy - bite);
      ctx.fx.shake = Math.max(ctx.fx.shake, 0.4);
      ctx.fx.tint = [1, 0.2, 0.2];
      ctx.fx.tintAmt = 0.5;
      audio.play('hit');
      if (suit.energy <= 0) this.die('MAULED');
    }
    if (this.wardens) {
      const w = this.wardens;
      if (w.alerted && this.inShip) {
        w.standDown();
        ctx.hud.toast('THE WARDENS LOSE INTEREST', 'info', 3000);
      }
      const aim = !this.inShip && !ctx.hud.panelOpen && ctx.input.held(0) && ctx.input.locked ? { o: player.eye.clone(), d: player.forward() } : null;
      const r = w.update(dt, player.pos, this.inShip, aim, (x, z) => this.world!.surfaceY(x, z), (x, y, z) => this.world!.solidAt(x, y, z));
      if (r.hurt > 0 && this.dead <= 0) {
        const suit = state.suit;
        if (suit.shield > 0) suit.shield = Math.max(0, suit.shield - r.hurt);
        else suit.energy = Math.max(0, suit.energy - r.hurt);
        ctx.fx.shake = Math.max(ctx.fx.shake, 0.5);
        ctx.fx.tint = [1, 0.35, 0.15];
        ctx.fx.tintAmt = 0.5;
        audio.play('hit');
        if (suit.energy <= 0) this.die('BROUGHT DOWN BY WARDENS');
      }
      for (const _k of r.killed) {
        audio.play('explode');
        state.inventory[B.FERROX] = (state.inventory[B.FERROX] ?? 0) + 3;
        state.inventory[B.LUMITE] = (state.inventory[B.LUMITE] ?? 0) + 2;
        if (Math.random() < 0.15) state.inventory[B.QUANTIUM] = (state.inventory[B.QUANTIUM] ?? 0) + 1;
        state.stats.wardens = (state.stats.wardens ?? 0) + 1;
        this.hotbarDirty = true;
        ctx.hud.toast('WARDEN DOWN · salvaged 3 Ferrox, 2 Lumite', 'good', 2500);
      }
      if (r.ended && 'beaten' in r && r.beaten) {
        state.credits += 500;
        ctx.hud.toast('THE WARDENS PULL BACK · +500 cr bounty from the locals', 'good', 4000);
      } else if (r.ended && !this.inShip) ctx.hud.toast('THE WARDENS LOSE INTEREST', 'info', 3000);
    }
    if (!this.inShip && ctx.input.pressed('KeyF')) this.scan();
    this.pulseCd -= dt;
    this.pulse?.update(dt, this.camera.position);
    if (!this.inShip && ctx.input.pressed('KeyQ')) this.firePulse();
    if (!this.inShip && !ctx.hud.panelOpen && ctx.input.pressed('KeyY')) this.summonRover();
    if (!this.inShip && ctx.input.pressed('KeyV')) {
      player.thirdPerson = !player.thirdPerson;
      try {
        localStorage.setItem(TP_KEY, player.thirdPerson ? '1' : '0');
      } catch {
        /* private mode */
      }
    }
    if (!this.inShip && (ctx.input.pressed('Tab') || ctx.input.pressed('KeyC'))) {
      if (ctx.hud.panelOpen) ctx.hud.closePanel();
      else this.openBuild();
    }
    if (this.kind === 'body' && !ctx.hud.panelOpen && ctx.input.pressed('KeyK')) this.toggleWaypoint();
    if (this.kind === 'body' && !this.inShip && !this.driving && !ctx.hud.panelOpen && ctx.input.pressed('KeyU')) this.callShip();
    if (this.kind === 'body' && !this.inShip && !this.driving && !this.riding && !ctx.hud.panelOpen && ctx.input.pressed('KeyG')) this.feedCreature();
    this.updateFishing(dt, daylight);
    if (ctx.input.pressed('KeyB')) {
      if (ctx.hud.panelOpen) ctx.hud.closePanel();
      else this.openBasesPanel();
    }
    if (this.hotbarDirty) {
      this.hotbarDirty = false;
      player.drawHotbar(ctx.hud.hotbarEl);
    }
    this.hud();
    this.fx(dt);
    this.saveLocation();
  }

  // ---------- environment: hazards, gravity anomalies, glitches ----------
  private environment(dt: number) {
    const ctx = this.ctx,
      player = this.player!,
      world = this.world!,
      suit = ctx.state.suit;
    this.hazardTimer -= dt;
    if (this.hazardTimer <= 0) {
      this.hazardTimer = 0.25;
      const up = new THREE.Vector3(0, 1, 0);
      this.sheltered = !!world.raycast(player.eye, up, 40);
      if (this.terrain) {
        const c = this.terrain.column(player.pos.x, player.pos.z);
        this.riftZone = c.rift > 0.5;
      }
      this.hazard = this.weather ? this.weather.hazard(this.sky!.daylight, this.sheltered, false, this.riftZone) : { kind: 'none', level: 0, raw: 0 };
      this.updateBase(0.25);
      if (this.base) this.hazard = { ...this.hazard, level: this.pressurised ? 0 : this.hazard.level * 0.6 };
    }
    // gravity
    let gs = this.riftZone ? 0.45 : 1;
    if (this.planet?.special === 'glitch') {
      const t = ctx.state.time;
      const zone = hash32('gflip', this.planet.seed, Math.floor(player.pos.x / 24), Math.floor(player.pos.z / 24), Math.floor(t / 9));
      if (zone % 7 === 0 && t > this.gravFlipUntil + 6) this.gravFlipUntil = t + 2;
      if (t < this.gravFlipUntil) {
        if (gs > 0) ctx.hud.center("GRAVITY ERROR", true);
        gs = -0.3;
      } else if (player.gravityScale < 0) ctx.hud.center("");
      this.glitchTimer -= dt;
      if (this.glitchTimer <= 0) {
        this.glitchTimer = 2 + Math.random() * 6;
        ctx.fx.glitch = 0.8;
        this.glitchBlock();
      }
    }
    player.gravityScale = gs;

    // suit
    const lvl = this.hazard.level;
    const drowning = player.headInLiquid;
    if (lvl > 0.05 || drowning) {
      const dmg = lvl * 0.025 * (1 - SUIT_RESIST * (suit.upgrades ?? 0)) + (drowning ? 0.05 : 0);
      if (suit.shield > 0 && !drowning) suit.shield = Math.max(0, suit.shield - dmg * dt);
      else suit.energy = Math.max(0, suit.energy - dmg * 0.8 * dt);
      if (suit.shield < 0.25 && ctx.state.time - this.lastLowShield > 12) {
        this.lastLowShield = ctx.state.time;
        audio.play('lowshield');
        ctx.hud.toast(`SUIT SHIELD LOW · ${this.hazard.kind.toUpperCase()}  [R] recharge with Lumite`, 'warn');
      }
    } else {
      suit.shield = Math.min(1, suit.shield + dt * (this.pressurised ? 0.08 : 0.02));
      if (this.sheltered) suit.energy = Math.min(1, suit.energy + dt * (this.pressurised ? 0.04 : 0.01));
    }
    if (ctx.input.pressed('KeyR')) {
      const inv = ctx.state.inventory;
      if (suit.shield >= 1 && suit.energy >= 1) ctx.hud.toast('SUIT ALREADY FULLY CHARGED');
      else if ((inv[B.LUMITE] ?? 0) > 0) {
        inv[B.LUMITE]--;
        if (!inv[B.LUMITE]) delete inv[B.LUMITE];
        setFlag(ctx.state, 'recharge');
        suit.shield = Math.min(1, suit.shield + 0.5);
        suit.energy = Math.min(1, suit.energy + 0.35);
        audio.play('levelup');
        ctx.hud.toast('SUIT RECHARGED', 'good');
      } else if ((inv[ITEM.SHIELD_CELL] ?? 0) > 0) {
        inv[ITEM.SHIELD_CELL]--;
        if (!inv[ITEM.SHIELD_CELL]) delete inv[ITEM.SHIELD_CELL];
        setFlag(ctx.state, 'recharge');
        suit.shield = 1;
        suit.energy = Math.min(1, suit.energy + 0.2);
        audio.play('levelup');
        ctx.hud.toast(`SHIELD CELL USED. ${inv[ITEM.SHIELD_CELL] ?? 0} LEFT.`, 'good');
      } else {
        audio.play('error');
        ctx.hud.toast('NEED LUMITE ORE OR A SHIELD CELL TO RECHARGE', 'warn');
      }
    }
    if (suit.energy <= 0) this.die('SUIT FAILURE');
    if (player.pos.y < -20) this.die('LOST TO THE VOID');
  }

  // ---------- bases ----------
  private updateBase(dt: number) {
    const w = this.world!,
      p = this.player!;
    if (this.basesDirty) {
      this.bases = findBases(this.ctx.edits, w.key);
      this.basesDirty = false;
    }
    this.base = baseAt(this.bases, p.pos.x, p.pos.z, w.wraps ? w.W : 0);
    p.jetDrain = (this.base ? 0.3 : 1) * (1 - SUIT_JET * (this.ctx.state.suit.upgrades ?? 0));
    this.sealTimer -= dt;
    if (!this.base) this.pressurised = false;
    else if (this.sealTimer <= 0) {
      this.sealTimer = 0.5;
      const was = this.pressurised;
      this.pressurised = sealedRoom((x, y, z) => w.getBlock(x, y, z), p.pos.x, p.pos.y + 0.5, p.pos.z, 3000).sealed;
      if (this.pressurised && !was) {
        audio.play('dock');
        this.ctx.hud.toast('PRESSURISED · hazards sealed out', 'good');
      }
    }
  }

  baseName(b: BaseInfo): string {
    return this.ctx.state.baseNames?.[b.id] ?? 'Unnamed Base';
  }

  // ---------- station kiosks ----------
  private useKiosk(k: Kiosk) {
    const ctx = this.ctx;
    audio.play('open');
    ctx.input.unlock();
    switch (k.kind) {
      case 'trade':
        ctx.openTrade(this.index);
        break;
      case 'shipyard':
        ctx.switchMode({ mode: 'shipyard', station: this.index });
        break;
      case 'ships':
        this.openShipBroker();
        break;
      case 'suit':
        this.openSuitShop();
        break;
      case 'cantina':
        if (ctx.system().stations[this.index]?.carrier) this.openCommand();
        else this.openCantina();
        break;
    }
  }

  private openShipBroker() {
    const ctx = this.ctx;
    const list = this.life?.parked() ?? [];
    const rows = list
      .map((v, i) => {
        const net = swapPrice(ctx.state.ship, v.offer!);
        return `<tr><td>${v.offer!.bp.name}<div class="muted">${v.offer!.cls} · ${specLine(v.offer!.bp)}</div></td><td>${v.offer!.price} cr</td><td class="${net > ctx.state.credits ? 'bad' : 'good'}">${net >= 0 ? net : '+' + -net} cr</td><td><button data-buy="${i}" ${net > ctx.state.credits ? 'disabled' : ''}>BUY</button></td></tr>`;
      })
      .join('');
    const el = ctx.hud.openPanel(
      'SHIP BROKER',
      `<p class="muted">Every ship parked on a pad is for sale while it sits here. Your ${ctx.state.ship.name || 'ship'} ${ctx.state.ship.kept ? 'goes into storage here (no part exchange)' : `goes in part exchange for <span class="cy">${tradeInValue(ctx.state.ship)} cr</span>`}. Credits: ${ctx.state.credits}.</p>` +
        (rows ? `<table><tr><th>Ship</th><th>Price</th><th>You pay</th><th></th></tr>${rows}</table>` : '<p>No ships on the pads right now. Traffic comes and goes; check back soon.</p>') +
        this.corvetteOffer() +
        this.carrierOffer(),
    );
    el.querySelectorAll<HTMLButtonElement>('button[data-buy]').forEach((b) => (b.onclick = () => this.buyShip(list[Number(b.dataset.buy)])));
    const vb = el.querySelector<HTMLButtonElement>('#buy-corvette');
    if (vb) vb.onclick = () => this.buyCorvette();
    const cb = el.querySelector<HTMLButtonElement>('#buy-carrier');
    if (cb) cb.onclick = () => this.buyCarrier();
  }

  private corvetteOffer(): string {
    const st = this.ctx.state;
    const trade = tradeInValue(st.ship);
    if (corvetteActive(st.ship, st.corvette)) return `<h3>CORVETTE</h3><p class="muted">You are flying the <b>${esc(st.corvette!.name)}</b>. In space, press I to leave the helm and walk around inside. Change its modules at the module bay terminal on its bridge.</p>`;
    if (st.corvette) {
      return `<h3>CORVETTE</h3><p>Your <b>${esc(st.corvette.name)}</b> is in storage here. Switch back to it, and your current ship goes for <span class="cy">${trade} cr</span>.</p><p><button id="buy-corvette">FLY THE CORVETTE</button></p>`;
    }
    const net = CORVETTE_PRICE - trade;
    const can = st.credits >= net;
    return (
      `<h3>CORVETTE</h3><p>A ship big enough to walk around in: a bridge, an engine room and room for ${MAX_MODULES} modules (cargo, fuel, shields, guns, quarters, a survey lab or a warp core). It comes with crew quarters and a cargo hold. In space, press I to leave the helm and walk its decks.</p>` +
      `<p><b>${CORVETTE_PRICE.toLocaleString()} cr</b>, you pay <b class="${can ? 'good' : 'bad'}">${net.toLocaleString()} cr</b> after trading in your ship.  <button id="buy-corvette" ${can ? '' : 'disabled'}>BUY CORVETTE</button></p>`
    );
  }

  private buyCorvette() {
    const ctx = this.ctx;
    const st = ctx.state;
    const trade = tradeInValue(st.ship);
    if (!st.corvette) {
      if (st.credits < CORVETTE_PRICE - trade) return;
      st.credits -= CORVETTE_PRICE - trade;
      const seed = hash32('corvette', st.galaxySeed, Math.floor(st.time));
      st.corvette = { name: `${Names.generic(seed)} Wren`, seed, modules: [...STARTER_MODULES] };
    } else st.credits += trade;
    st.ship = corvetteBlueprint(st.corvette);
    st.shipFuel = Math.min(st.shipFuel, shipStats(st.ship).fuelCap);
    audio.play('levelup');
    ctx.hud.closePanel();
    ctx.hud.toast(`NOW FLYING THE ${st.corvette.name.toUpperCase()} · in space, press I to walk inside`, 'good', 6000);
    ctx.save();
    // redraw the ship on the pad
    this.shipObj?.removeFromParent();
    this.shipObj = buildShipMesh(st.ship, { curved: false });
    this.scene.add(this.shipObj);
    this.stats = shipStats(st.ship);
  }

  /** Module bay terminal on the corvette bridge: add and remove modules. */
  private openModuleBay(msg = '') {
    const ctx = this.ctx;
    const st = ctx.state;
    const c = st.corvette!;
    ctx.input.unlock();
    const rows = c.modules
      .map((m, i) => `<tr><td>${i + 1}. ${MODULES[m].name}</td><td class="muted">${MODULES[m].desc}</td><td><button data-rm="${i}">REMOVE (+${Math.round(MODULES[m].price / 2)} cr)</button></td></tr>`)
      .join('');
    const full = c.modules.length >= MAX_MODULES;
    const shop = (Object.keys(MODULES) as CorvetteModule[])
      .map((k) => `<tr><td>${MODULES[k].name}</td><td class="muted">${MODULES[k].desc}</td><td><button data-add="${k}" ${full || st.credits < MODULES[k].price ? 'disabled' : ''}>ADD ${MODULES[k].price} cr</button></td></tr>`)
      .join('');
    const s = shipStats(st.ship);
    const el = ctx.hud.openPanel(
      'MODULE BAY',
      `<p class="good">${msg}</p><p>${esc(c.name)} · ${c.modules.length}/${MAX_MODULES} modules · cargo ${s.cargo} · fuel ${s.fuelCap} · shield ${s.shield} · guns ${s.firepower} · warp ${s.warpRange.toFixed(1)} ly · speed ${s.topSpeed}</p>` +
        `<h3>FITTED</h3><table>${rows || '<tr><td class="muted">nothing fitted</td></tr>'}</table><h3>ADD A MODULE</h3><table>${shop}</table>` +
        `<p class="muted">New modules go in behind the last one. Each change rebuilds the decks and puts you back on the bridge.</p>`,
    );
    el.querySelectorAll<HTMLButtonElement>('button[data-rm]').forEach(
      (b) =>
        (b.onclick = () => {
          const i = Number(b.dataset.rm);
          const next = c.modules.filter((_, j) => j !== i);
          const ns = shipStats(corvetteBlueprint({ ...c, modules: next }));
          if (cargoUsed(st.inventory) > cargoCapacity(ns.cargo)) return this.openModuleBay('Empty some cargo first: the hold would be too small.');
          st.credits += Math.round(MODULES[c.modules[i]].price / 2);
          this.refitCorvette(next);
        }),
    );
    el.querySelectorAll<HTMLButtonElement>('button[data-add]').forEach(
      (b) =>
        (b.onclick = () => {
          const k = b.dataset.add as CorvetteModule;
          if (c.modules.length >= MAX_MODULES || st.credits < MODULES[k].price) return;
          st.credits -= MODULES[k].price;
          this.refitCorvette([...c.modules, k]);
        }),
    );
  }

  private refitCorvette(modules: CorvetteModule[]) {
    const ctx = this.ctx;
    const st = ctx.state;
    st.corvette!.modules = modules;
    st.ship = corvetteBlueprint(st.corvette!);
    st.shipFuel = Math.min(st.shipFuel, shipStats(st.ship).fuelCap);
    audio.play('complete');
    ctx.hud.closePanel();
    ctx.hud.toast('REFIT COMPLETE · the decks have been rebuilt', 'good');
    ctx.save();
    // rebuild the interior around the new module list
    ctx.switchMode({ mode: 'surface', kind: 'ship', arrival: 'helm' });
  }

  private carrierOffer(): string {
    const st = this.ctx.state;
    if (st.carrier) return `<h3>CAPITAL SHIP</h3><p class="muted">You own the <b>${esc(st.carrier.name)}</b>. It jumps with you and parks near your arrival point in every system. Fly slowly into its hangar and press E to board.</p>`;
    const can = st.credits >= CARRIER_PRICE;
    return (
      `<h3>CAPITAL SHIP</h3><p>A ${CARRIER_NAME_HINT} with a full hangar deck, crew quarters and its own trade terminal. It follows you on every warp and waits near your arrival point, so you always have somewhere to dock, refuel and sell.</p>` +
      `<p><b>${CARRIER_PRICE.toLocaleString()} cr</b>  <button id="buy-carrier" ${can ? '' : 'disabled'}>BUY CARRIER</button>${can ? '' : ' <span class="bad">not enough credits</span>'}</p>`
    );
  }

  private buyCarrier() {
    const ctx = this.ctx;
    const st = ctx.state;
    if (st.carrier || st.credits < CARRIER_PRICE) return;
    st.credits -= CARRIER_PRICE;
    const seed = hash32('carrier', st.galaxySeed, Math.floor(st.time));
    const sys = ctx.system();
    const at = stationPosition(sys, Math.min(this.index, sys.stations.length - 1), st.time);
    st.carrier = { name: `${Names.generic(seed)} Reach`, seed, system: st.systemId, pos: [at[0] + 520, at[1] + 40, at[2] + 340], yaw: 0.6 };
    audio.play('levelup');
    ctx.hud.closePanel();
    ctx.hud.toast(`CAPITAL SHIP ACQUIRED: ${st.carrier.name.toUpperCase()} · it is waiting outside the station`, 'good', 6000);
    ctx.save();
  }

  private openShipOffer(v: NonNullable<ReturnType<StationLife['parkedNear']>> | PadVisitor) {
    const ctx = this.ctx;
    const o = v.offer!;
    const net = swapPrice(ctx.state.ship, o);
    ctx.input.unlock();
    const el = ctx.hud.openPanel(
      o.bp.name.toUpperCase(),
      `<p>${o.cls} for sale · asking <b>${o.price} cr</b></p><p class="muted">${specLine(o.bp)}</p>` +
        `<p>${ctx.state.ship.kept ? `Your ${ctx.state.ship.name} goes into storage here.` : `Trade-in for your ${ctx.state.ship.name || 'ship'}: <span class="cy">${tradeInValue(ctx.state.ship)} cr</span>.`} You pay <b class="${net > ctx.state.credits ? 'bad' : 'good'}">${net >= 0 ? net + ' cr' : 'nothing, and get ' + -net + ' cr back'}</b>.</p>` +
        `<button id="buy-ship" ${net > ctx.state.credits ? 'disabled' : ''}>BUY AND SWAP</button>`,
    );
    const b = el.querySelector<HTMLButtonElement>('#buy-ship');
    if (b) b.onclick = () => this.buyShip(v);
  }

  private buyShip(v: NonNullable<ReturnType<StationLife['parkedNear']>> | PadVisitor) {
    const ctx = this.ctx;
    const st = ctx.state;
    if (!v.offer || v.phase !== 'parked') {
      ctx.hud.toast('THAT SHIP HAS ALREADY LEFT', 'warn');
      ctx.hud.closePanel();
      return;
    }
    const net = swapPrice(st.ship, v.offer);
    if (net > st.credits) {
      ctx.hud.toast('NOT ENOUGH CREDITS', 'warn');
      return;
    }
    const nextStats = shipStats(v.offer.bp);
    if (cargoUsed(st.inventory) > cargoCapacity(nextStats.cargo)) {
      ctx.hud.toast('TOO MUCH CARGO FOR THAT HOLD. SELL SOME FIRST.', 'warn', 4000);
      return;
    }
    st.credits -= net;
    st.ship = v.offer.bp;
    st.shipHull = 1;
    st.shipFuel = nextStats.fuelCap;
    this.stats = nextStats;
    // swap the mesh on our pad
    if (this.shipObj) {
      this.shipObj.removeFromParent();
      disposeShipMesh(this.shipObj);
    }
    const onPlanet = this.kind === 'body';
    this.shipObj = buildShipMesh(st.ship, { curved: onPlanet });
    this.scene.add(this.shipObj);
    if (onPlanet && 'outpost' in v) {
      // the new ship stays on the outpost pad where it landed; the old one is traded in
      this.shipPos.copy(v.pad);
      this.shipParked = true;
      this.traffic?.sold(v);
    } else if ('visit' in v && !('outpost' in v)) this.life?.sold(v);
    this.placeShipMesh();
    audio.play('buy');
    ctx.hud.closePanel();
    ctx.hud.toast(onPlanet ? `BOUGHT THE ${st.ship.name.toUpperCase()}. SHE IS ON THE OUTPOST PAD.` : `BOUGHT THE ${st.ship.name.toUpperCase()}. SHE IS WAITING ON YOUR PAD.`, 'good', 5000);
    ctx.save();
  }

  private openSuitShop() {
    const ctx = this.ctx;
    const suit = ctx.state.suit;
    const lvl = suit.upgrades ?? 0;
    const cost = suitUpgradeCost(lvl);
    const tool = suit.tool ?? 0;
    const toolCost = toolUpgradeCost(tool);
    const el = ctx.hud.openPanel(
      'SUIT OUTFITTER',
      `<p>Exosuit mark <b>${lvl + 1}</b> of ${SUIT_MAX + 1}. Each mark hardens the shell against hazards (−${Math.round(SUIT_RESIST * 100)}% damage) and makes the jetpack ${Math.round(SUIT_JET * 100)}% thriftier.</p>` +
        (lvl >= SUIT_MAX ? '<p class="good">Fully upgraded.</p>' : `<button id="suit-up" ${cost > ctx.state.credits ? 'disabled' : ''}>UPGRADE TO MARK ${lvl + 2}: ${cost} cr</button>`) +
        `<h3>MINING TOOL</h3><p>Tool mark <b>${tool + 1}</b> of ${TOOL_MAX + 1}. Each mark mines ${Math.round(TOOL_SPEED * 100)}% faster and widens the scanner pulse by 6 m (now ${pulseRadius(tool)} m).</p>` +
        (tool >= TOOL_MAX ? '<p class="good">Fully upgraded.</p>' : `<button id="tool-up" ${toolCost > ctx.state.credits ? 'disabled' : ''}>UPGRADE TOOL TO MARK ${tool + 2}: ${toolCost} cr</button>`) +
        `<h3>ROVER</h3>${ctx.state.rover ? '<p class="good">You own a rover. Press Y on any planet to deploy it beside you.</p>' : `<p>Six-wheeled ground rover: ${26} m/s, climbs small ledges, no fuel. Deploy it anywhere on a planet with Y.</p><button id="rover-buy" ${ROVER_PRICE > ctx.state.credits ? 'disabled' : ''}>BUY ROVER: ${ROVER_PRICE} cr</button>`}` +
        `<p><button id="suit-fill" ${ctx.state.credits < 30 ? 'disabled' : ''}>RECHARGE SHIELD AND LIFE SUPPORT: 30 cr</button></p>`,
    );
    const up = el.querySelector<HTMLButtonElement>('#suit-up');
    if (up)
      up.onclick = () => {
        if (ctx.state.credits < cost) return;
        ctx.state.credits -= cost;
        suit.upgrades = lvl + 1;
        audio.play('levelup');
        ctx.hud.toast(`SUIT UPGRADED TO MARK ${lvl + 2}`, 'good');
        this.openSuitShop();
      };
    const tup = el.querySelector<HTMLButtonElement>('#tool-up');
    if (tup)
      tup.onclick = () => {
        if (ctx.state.credits < toolCost) return;
        ctx.state.credits -= toolCost;
        suit.tool = tool + 1;
        audio.play('levelup');
        ctx.hud.toast(`MINING TOOL UPGRADED TO MARK ${tool + 2}`, 'good');
        this.openSuitShop();
      };
    const rb = el.querySelector<HTMLButtonElement>('#rover-buy');
    if (rb)
      rb.onclick = () => {
        if (ctx.state.credits < ROVER_PRICE || ctx.state.rover) return;
        ctx.state.credits -= ROVER_PRICE;
        ctx.state.rover = true;
        audio.play('buy');
        ctx.hud.toast('ROVER BOUGHT. PRESS Y ON A PLANET TO DEPLOY IT.', 'good', 4500);
        this.openSuitShop();
      };
    const fill = el.querySelector<HTMLButtonElement>('#suit-fill');
    if (fill)
      fill.onclick = () => {
        if (ctx.state.credits < 30) return;
        ctx.state.credits -= 30;
        suit.energy = suit.shield = suit.jet = 1;
        audio.play('buy');
        this.openSuitShop();
      };
  }

  private lootCache(id: string, i: number, vault: boolean) {
    const ctx = this.ctx;
    const st = ctx.state;
    const l = derelictLoot(this.wreck!.seed, i, vault);
    st.sites = { ...(st.sites ?? {}), [id]: 'salvaged' };
    st.credits += l.credits;
    for (const [it, n] of l.items) st.inventory[it] = (st.inventory[it] ?? 0) + n;
    this.hotbarDirty = true;
    audio.play(vault ? 'levelup' : 'pickup');
    const what = [`${l.credits} cr`, ...l.items.map(([it, n]) => `${n}× ${goodName(it)}`)].join(', ');
    ctx.hud.toast(`${vault ? 'VAULT CRACKED' : 'CACHE'}: ${what}`, 'good', 5000);
    const left = this.wreck!.caches.filter((_, k) => !st.sites![cacheId(this.wreck!.seed, k)]).length;
    if (left === 0) {
      st.stats.derelicts = (st.stats.derelicts ?? 0) + 1;
      ctx.hud.toast(`THE ${this.wreck!.name.toUpperCase()} IS PICKED CLEAN`, 'info', 4000);
    }
    ctx.save();
  }

  /** X casts a line into nearby liquid; X again when the bobber dips reels the catch in. */
  private updateFishing(dt: number, daylight: number) {
    const f = this.fishing;
    if (!f) return;
    const ctx = this.ctx;
    const st = ctx.state;
    const p = this.player!;
    const onFoot = !this.inShip && !this.driving && !this.riding && !ctx.hud.panelOpen;
    const X = onFoot && ctx.input.pressed('KeyX');
    this.fishPrompt = null;
    if (f.state === 'idle') {
      if (!X) return;
      // march the look ray: plants don't block the line, solid ground does
      const o = p.eye.clone(),
        d = p.forward();
      let hit: [number, number, number] | null = null;
      for (let t = 0.5; t < CAST_RANGE && !hit; t += 0.25) {
        const x = Math.floor(o.x + d.x * t),
          y = Math.floor(o.y + d.y * t),
          z = Math.floor(o.z + d.z * t);
        const id = this.world!.getBlock(x, y, z);
        if (BLOCKS[id]?.liquid && id !== B.TAR) hit = [x, y, z];
        else if (BLOCKS[id]?.solid) break;
      }
      if (!hit) {
        ctx.hud.toast('LOOK AT OPEN LIQUID NEARBY TO CAST', 'warn', 2000);
        return;
      }
      while (BLOCKS[this.world!.getBlock(hit[0], hit[1] + 1, hit[2])]?.liquid) hit[1]++;
      f.cast(new THREE.Vector3(hit[0] + 0.5, hit[1] + 0.9, hit[2] + 0.5), biteDelay(hash32('bite', Math.floor(st.time * 10)), daylight < 0.3));
      audio.play('click');
      return;
    }
    const hand = p.eye.clone().add(p.forward().multiplyScalar(0.6)).add(new THREE.Vector3(0, -0.3, 0));
    if (!onFoot || p.pos.distanceTo(f.spot) > CAST_RANGE + 4) {
      f.stop();
      return;
    }
    const ev = f.update(dt, st.time, hand);
    if (ev === 'bite') audio.play('alert');
    if (ev === 'lost') {
      ctx.hud.toast('IT GOT AWAY', 'warn', 2000);
      return;
    }
    if (f.state === 'cast') {
      this.fishPrompt = 'Line out · wait for the bobber to dip · [X] reel in';
      if (X) {
        f.stop();
        ctx.hud.toast('NOTHING ON THE LINE', 'info', 1500);
      }
    } else if (f.state === 'bite') {
      this.fishPrompt = 'SOMETHING BIT! [X] NOW';
      if (X) {
        f.stop();
        const c = catchFor(fishLiquid(this.planet!)!, hash32('catch', this.planet!.seed, Math.floor(st.time * 10)));
        if (c.fish && cargoUsed(st.inventory) + c.count > cargoCapacity((this.stats ?? shipStats(st.ship)).cargo)) {
          ctx.hud.toast('CARGO FULL · you let it go', 'warn', 2500);
          return;
        }
        st.inventory[c.id] = (st.inventory[c.id] ?? 0) + c.count;
        if (c.fish) st.stats.fish = (st.stats.fish ?? 0) + 1;
        this.hotbarDirty = true;
        audio.play(c.fish ? 'complete' : 'pickup');
        ctx.hud.toast(c.fish ? `CAUGHT: ${goodName(c.id).toUpperCase()}` : `REELED IN ${c.count}× ${goodName(c.id).toUpperCase()}`, 'good', 3000);
      }
    }
  }

  /** Rift gate: wake it with lumite, then step through to any other woken gate. */
  private useGate() {
    const ctx = this.ctx;
    const st = ctx.state;
    const gate = this.gate!;
    const sys = ctx.system();
    const here = portalKey(sys.id, this.index);
    if (!gate.awake) {
      if ((st.inventory[B.LUMITE] ?? 0) < WAKE_COST) {
        audio.play('error');
        ctx.hud.toast(`THE RING NEEDS ${WAKE_COST} LUMITE TO WAKE`, 'warn');
        return;
      }
      st.inventory[B.LUMITE] -= WAKE_COST;
      if (st.inventory[B.LUMITE] <= 0) delete st.inventory[B.LUMITE];
      st.portals = { ...(st.portals ?? {}), [here]: { system: sys.id, body: this.index, x: gate.site.x, z: gate.site.z, name: sys.bodies[this.index].name } };
      st.stats.gates = Object.keys(st.portals).length;
      gate.setAwake(true);
      audio.play('levelup');
      ctx.fx.flash = Math.max(ctx.fx.flash, 0.6);
      ctx.fx.tint = [0.7, 0.5, 1];
      ctx.fx.tintAmt = 0.5;
      ctx.hud.toast('RIFT GATE AWAKE · it joins your gate network', 'good', 5000);
      ctx.save();
      return;
    }
    const others = Object.entries(st.portals ?? {}).filter(([k]) => k !== here);
    ctx.input.unlock();
    const rows = others
      .map(([k, g], i) => {
        const s = systemDetail(st.galaxySeed, g.system);
        return `<tr><td>${esc(g.name)}<br><span class="muted">${esc(s.name)} system${g.system === sys.id ? ' · this system' : ''}</span></td><td><button data-go="${i}" data-key="${k}">STEP THROUGH</button></td></tr>`;
      })
      .join('');
    const el = ctx.hud.openPanel(
      'RIFT GATE',
      `<p class="muted">The ring hums. Through the surface you can see every other gate you have woken.</p>` +
        (rows ? `<table>${rows}</table>` : '<p>This is the only gate you have woken so far. Find another ring on a different planet and wake it to open a route.</p>') +
        '<p class="muted">Your ship follows you through and lands beside the far gate.</p>',
    );
    el.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((b) => (b.onclick = () => this.travelGate(st.portals![b.dataset.key!])));
  }

  private travelGate(g: KnownPortal) {
    const ctx = this.ctx;
    const st = ctx.state;
    ctx.hud.closePanel();
    this.riding = false;
    const [x, z] = portalArrival(g);
    if (g.system !== st.systemId) ctx.setSystem(g.system);
    st.location = { mode: 'surface', body: g.body, pos: [x, 0, z], shipPos: [x + 6, 0, z + 4], inShip: false };
    this.holdLocation = true;
    audio.play('jump');
    ctx.fx.flash = 1;
    ctx.fx.tint = [0.7, 0.5, 1];
    ctx.fx.tintAmt = 1;
    ctx.save();
    ctx.switchMode({ mode: 'surface', kind: 'body', body: g.body, arrival: 'load' });
  }

  /** The carrier's command desk: hire crew, send them out on expeditions, collect what they bring back. */
  private openCommand() {
    const ctx = this.ctx;
    const st = ctx.state;
    const c = st.carrier;
    if (!c) return;
    const crew = c.crew ?? 1;
    const e = c.expedition;
    let body = `<p class="muted">The ${esc(c.name)} runs on a skeleton crew of <b>${crew}</b>. More hands bring back bigger hauls and run into less trouble.</p>`;
    if (crew < MAX_CREW) body += `<p><button id="hire" ${st.credits < crewCost(crew) ? 'disabled' : ''}>HIRE CREW MEMBER (${crewCost(crew).toLocaleString()} cr)</button></p>`;
    if (e) {
      const info = EXPEDITIONS[e.kind];
      const left = info.minutes * 60 - (st.time - e.start);
      body += `<h3>OUT ON A ${info.name.toUpperCase()}</h3>` +
        (left > 0 ? `<p>Back in about <b>${Math.ceil(left / 60)} min</b>.</p>` : `<p class="good">The shuttle is back in the hangar.</p><p><button id="collect">COLLECT</button></p>`);
    } else {
      body += `<h3>EXPEDITIONS</h3><table>${(Object.keys(EXPEDITIONS) as ExpeditionKind[])
        .map((k) => {
          const x = EXPEDITIONS[k];
          return `<tr><td>${x.name}<br><span class="muted">${x.desc} ${x.minutes} min.</span></td><td style="white-space:nowrap">${x.cost} cr</td><td><button data-send="${k}" ${st.credits < x.cost ? 'disabled' : ''}>SEND</button></td></tr>`;
        })
        .join('')}</table>`;
    }
    const el = ctx.hud.openPanel('COMMAND DESK', body);
    const hire = el.querySelector<HTMLButtonElement>('#hire');
    if (hire)
      hire.onclick = () => {
        if (st.credits < crewCost(crew)) return;
        st.credits -= crewCost(crew);
        c.crew = crew + 1;
        audio.play('buy');
        ctx.save();
        this.openCommand();
      };
    el.querySelectorAll<HTMLButtonElement>('[data-send]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.send as ExpeditionKind;
        if (c.expedition || st.credits < EXPEDITIONS[k].cost) return;
        st.credits -= EXPEDITIONS[k].cost;
        c.expedition = { kind: k, start: st.time, seed: hash32('expedition', c.seed, Math.floor(st.time)), crew };
        audio.play('accept');
        ctx.hud.toast(`${EXPEDITIONS[k].name.toUpperCase()} LAUNCHED · back in ${EXPEDITIONS[k].minutes} min`, 'good', 4000);
        ctx.save();
        this.openCommand();
      };
    });
    const col = el.querySelector<HTMLButtonElement>('#collect');
    if (col && e)
      col.onclick = () => {
        const r = expeditionReward(e);
        // trade goods only fill the hold's free space; the rest is sold off at the desk
        const fit = stowReward(r, cargoCapacity(shipStats(st.ship).cargo) - cargoUsed(st.inventory));
        r.goods = fit.goods;
        r.credits += fit.sold;
        st.credits += r.credits;
        for (const [id, n] of r.goods) st.inventory[id] = (st.inventory[id] ?? 0) + n;
        if (fit.soldUnits) r.note += ` Hold full: ${fit.soldUnits} crates sold at the desk.`;
        c.expedition = undefined;
        st.stats.expeditions = (st.stats.expeditions ?? 0) + 1;
        audio.play(r.ok ? 'complete' : 'error');
        const what = [r.credits ? `${r.credits} cr` : '', ...r.goods.map(([id, n]) => `${n}× ${goodName(id)}`)].filter(Boolean).join(', ');
        ctx.hud.toast(r.ok ? `${r.note.toUpperCase()} ${what}` : r.note.toUpperCase(), r.ok ? 'good' : 'warn', 6000);
        ctx.save();
        this.openCommand();
      };
  }

  private openCantina() {
    const ctx = this.ctx;
    const st = ctx.state;
    const sys = ctx.system();
    const fac = FACTIONS[sys.faction];
    const tips = cantinaTips(sys.name, sys.bodies.map((b) => b.name), fac?.name ?? 'the locals');
    const tip = tips[Math.floor(st.time / 30) % tips.length];
    const mine = st.missions ?? [];
    const taken = new Set(mine.map((m) => m.id));
    const offers = offersFor(sys, this.index, st.time).filter((m) => !taken.has(m.id));
    const freeSlots = () => cargoCapacity((this.stats ?? shipStats(st.ship)).cargo) - cargoUsed(st.inventory);
    const activeRows = mine
      .map((m, i) => {
        const pr = missionProgress(m, st);
        const here = canTurnIn(m, sys.id, this.index);
        const where = m.system !== sys.id ? 'posted in another system' : m.kind === 'deliver' && !here ? `hand in at ${sys.stations[m.targetStation!]?.name}` : '';
        return `<tr><td>${m.title}<br><span class="muted">${m.giver} · ${pr.have}/${m.count}${where ? ' · ' + where : ''}</span></td><td style="white-space:nowrap">${m.reward} cr</td>
          <td><button data-done="${i}" ${pr.done && here ? '' : 'disabled'}>HAND IN</button> <button data-drop="${i}">DROP</button></td></tr>`;
      })
      .join('');
    const offerRows = offers
      .map((m, i) => {
        const full = mine.length >= MAX_MISSIONS;
        const noRoom = m.kind === 'deliver' && freeSlots() < m.count;
        return `<tr><td>${m.title}${cargoNote(m) ? `<br><span class="muted">${cargoNote(m)}</span>` : ''}</td><td style="white-space:nowrap">${m.reward} cr</td>
          <td><button data-take="${i}" ${full || noRoom ? 'disabled' : ''}>${noRoom ? 'NO CARGO ROOM' : 'ACCEPT'}</button></td></tr>`;
      })
      .join('');
    ctx.input.unlock();
    const el = ctx.hud.openPanel(
      'CANTINA',
      `<p class="muted">Low light, loud music, somebody's drone serving drinks.</p><p>"${tip}"</p>` +
        `<h3>JOB BOARD</h3>${offerRows ? `<table>${offerRows}</table>` : '<p class="muted">Nothing posted right now. The board changes every ten minutes.</p>'}` +
        (mine.length ? `<h3>YOUR JOBS (${mine.length}/${MAX_MISSIONS})</h3><table>${activeRows}</table>` : '') +
        `<p><button id="round" ${st.credits < 25 ? 'disabled' : ''}>BUY A ROUND (25 cr): +REPUTATION WITH ${(fac?.name ?? 'LOCALS').toUpperCase()}</button></p>`,
    );
    el.querySelectorAll<HTMLButtonElement>('[data-take]').forEach((b) => {
      b.onclick = () => {
        const m = offers[Number(b.dataset.take)];
        if ((st.missions ?? []).length >= MAX_MISSIONS) return;
        if (m.kind === 'deliver') {
          if (freeSlots() < m.count) return;
          st.inventory[m.item!] = (st.inventory[m.item!] ?? 0) + m.count;
        }
        st.missions = [...(st.missions ?? []), startMission(m, st)];
        audio.play('accept');
        ctx.hud.toast(`JOB ACCEPTED: ${m.title.toUpperCase()}`, 'good', 3500);
        ctx.save();
        this.openCantina();
      };
    });
    el.querySelectorAll<HTMLButtonElement>('[data-done]').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.done);
        const m = mine[i];
        if (!missionProgress(m, st).done || !canTurnIn(m, sys.id, this.index)) return;
        if (m.kind === 'deliver' || m.kind === 'gather') {
          st.inventory[m.item!] -= m.count;
          if (st.inventory[m.item!] <= 0) delete st.inventory[m.item!];
        }
        st.credits += m.reward;
        const rep = st.reputation;
        rep[sys.faction] = Math.min(100, (rep[sys.faction] ?? 0) + m.rep);
        st.missions = mine.filter((_, k) => k !== i);
        st.stats.jobs = (st.stats.jobs ?? 0) + 1;
        audio.play('levelup');
        ctx.hud.toast(`JOB DONE  +${m.reward} cr  ·  REPUTATION ${rep[sys.faction]}`, 'good', 4000);
        ctx.save();
        this.openCantina();
      };
    });
    el.querySelectorAll<HTMLButtonElement>('[data-drop]').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.drop);
        const m = mine[i];
        // a dropped delivery goes back to the client
        if (m.kind === 'deliver') {
          st.inventory[m.item!] = Math.max(0, (st.inventory[m.item!] ?? 0) - m.count);
          if (!st.inventory[m.item!]) delete st.inventory[m.item!];
        }
        st.missions = mine.filter((_, k) => k !== i);
        ctx.hud.toast(m.kind === 'deliver' ? 'JOB DROPPED. THE CARGO WAS RETURNED.' : 'JOB DROPPED', 'warn');
        this.openCantina();
      };
    });
    const b = el.querySelector<HTMLButtonElement>('#round');
    if (b)
      b.onclick = () => {
        if (st.credits < 25) return;
        st.credits -= 25;
        const rep = st.reputation;
        rep[sys.faction] = Math.min(100, (rep[sys.faction] ?? 0) + 2);
        audio.play('accept');
        ctx.hud.toast(`${(fac?.name ?? 'THE LOCALS').toUpperCase()} REMEMBER THE ROUND. REPUTATION ${rep[sys.faction]}`, 'good');
        ctx.hud.closePanel();
      };
  }

  private openBasesPanel() {
    const ctx = this.ctx;
    const all = findBases(ctx.edits);
    const sys = ctx.system();
    const here = this.world!.key;
    const where = (wk: string) => {
      if (/^g\d+:carrier\d+/.test(wk)) return ctx.state.carrier?.name ?? 'CAPITAL SHIP';
      if (wk.startsWith('corvette:')) return ctx.state.corvette?.name ?? 'CORVETTE';
      // station keys carry a layout suffix (':h2')
      const m = /^g\d+:s(\d+):(b|st)(\d+)(?::\w+)?$/.exec(wk);
      if (!m) return wk;
      const sid = Number(m[1]),
        i = Number(m[3]);
      if (sid !== sys.id) return `SYSTEM #${sid} · ${m[2] === 'b' ? 'BODY' : 'STATION'} ${i}`;
      return m[2] === 'b' ? (sys.bodies[i]?.name ?? `BODY ${i}`) : (sys.stations[i]?.name ?? `STATION ${i}`);
    };
    /** body index if the base is on another planet of this system, else -1 */
    const otherBody = (wk: string) => {
      const m = /^g\d+:s(\d+):b(\d+)$/.exec(wk);
      return m && Number(m[1]) === sys.id && wk !== here ? Number(m[2]) : -1;
    };
    const rows = all
      .map((b, i) => {
        const same = b.worldKey === here;
        const body = otherBody(b.worldKey);
        return `<tr><td>${this.baseName(b)}</td><td>${where(b.worldKey)}</td><td>${b.x}, ${b.y}, ${b.z}</td>
          <td>${same || body >= 0 ? `<button data-tp="${i}"${this.inShip || this.driving ? ' disabled' : ''}>TELEPORT</button>` : '<span class="muted">another system</span>'}
          <button data-rn="${i}">RENAME</button></td></tr>`;
      })
      .join('');
    ctx.input.unlock();
    const panel = ctx.hud.openPanel(
      'BASES',
      all.length
        ? `<table><tr><th>NAME</th><th>WORLD</th><th>POS</th><th></th></tr>${rows}</table>
           <p class="muted" style="font-size:12px">Each Base Computer claims ${BASE_RADIUS} m: hazards are weaker inside, sealed rooms are pressurised (no hazard, fast suit recharge) and the jetpack lasts three times longer.</p>`
        : `<p>No bases yet. Craft a <span class="cy">Base Computer</span> (4 Ferrox, 2 Lumite, 2 Glass) in the build catalogue [TAB] or buy one at a station, then place it.</p>`,
    );
    panel.onclick = (e) => {
      const el = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!el || el.disabled) return;
      if (el.dataset.tp) {
        const b = all[Number(el.dataset.tp)];
        const body = otherBody(b.worldKey);
        if (body >= 0) {
          // another world in this system: the teleporter sends you, and your ship is waiting beside the base
          ctx.state.location = { mode: 'surface', body, pos: [b.x + 1.5, b.y + 2, b.z + 0.5], shipPos: [b.x + 6.5, b.y + 1, b.z + 0.5], inShip: false };
          audio.play('arrive');
          ctx.hud.closePanel();
          ctx.fx.flash = 1;
          ctx.hud.toast(`TELEPORTING TO ${this.baseName(b).toUpperCase()}`, 'good');
          this.holdLocation = true;
          ctx.switchMode({ mode: 'surface', kind: 'body', body, arrival: 'load' });
          return;
        }
        const p = this.player!;
        // the base chunk may not be streamed in yet: drop next to the computer, or above it until it loads
        if (!p.dropTo(b.x + 1.5, b.z + 0.5, b.y + 3)) p.pos.set(b.x + 1.5, b.y + 2, b.z + 0.5);
        p.vel.set(0, 0, 0);
        audio.play('arrive');
        ctx.hud.closePanel();
        ctx.hud.toast(`TELEPORTED TO ${this.baseName(b).toUpperCase()}`, 'good');
      } else if (el.dataset.rn) {
        this.renameBase(all[Number(el.dataset.rn)]);
      }
    };
  }

  private renameBase(b: BaseInfo) {
    const ctx = this.ctx;
    const panel = ctx.hud.openPanel(
      'BASE COMPUTER',
      `<p>NAME <input id="base-name" maxlength="28" value="${this.baseName(b).replace(/"/g, '')}" style="font:inherit;background:#140a02;color:#ffb340;border:2px solid #a8661a;padding:4px;width:260px"/> <button id="base-ok">SAVE</button></p>
       <p class="muted">POS ${b.x}, ${b.y}, ${b.z} · claim radius ${BASE_RADIUS} m</p>`,
    );
    ctx.input.unlock();
    const inp = panel.querySelector('#base-name') as HTMLInputElement;
    inp.focus();
    const save = () => {
      const v = inp.value.trim().slice(0, 28);
      if (v) (ctx.state.baseNames ??= {})[b.id] = v;
      audio.play('buy');
      ctx.hud.closePanel();
      ctx.save();
    };
    (panel.querySelector('#base-ok') as HTMLButtonElement).onclick = save;
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') save();
    };
  }

  private openBuild() {
    const ctx = this.ctx,
      p = this.player!;
    ctx.input.unlock();
    openBuildMenu({
      hud: ctx.hud,
      atlas: this.world!.atlas.image as HTMLCanvasElement,
      inventory: ctx.state.inventory,
      pin: (id) => p.pin(id),
      selectedId: () => p.hotbar[p.selected],
      onClose: () => {
        this.hotbarDirty = true;
        ctx.input.lock();
      },
    });
  }

  /** Glitch worlds: a nearby block hops somewhere else. */
  private glitchBlock() {
    const world = this.world!,
      p = this.player!.pos;
    for (let i = 0; i < 6; i++) {
      const x = Math.floor(p.x + (Math.random() - 0.5) * 20),
        z = Math.floor(p.z + (Math.random() - 0.5) * 20);
      const y = world.surfaceY(x, z);
      if (y <= 1) continue;
      const b = world.getBlock(x, y, z);
      if (b <= 0 || BLOCKS[b].liquid || BLOCKS[b].hardness === Infinity) continue;
      const ny = y + 3 + Math.floor(Math.random() * 4);
      if (world.getBlock(x, ny, z) !== 0 || this.player!.occupies(x, ny, z)) continue;
      world.setBlock(x, y, z, B.AIR);
      world.setBlock(x, ny, z, b);
      return;
    }
  }

  private die(reason: string) {
    if (this.dead > 0) return;
    this.dead = 2.5;
    if (this.riding) {
      this.riding = false;
      this.fauna?.dismount?.();
    }
    this.ctx.hud.center(reason, true);
    audio.play('explode');
    const st = this.ctx.state;
    const inv = st.inventory;
    // a third of what you carry stays where you fell; walk back to pick it up (an older drop is lost)
    const items: Record<number, number> = {};
    let lost = 0;
    const cargo = new Set((st.missions ?? []).filter((m) => m.kind === 'deliver').map((m) => m.item));
    for (const k of Object.keys(inv)) {
      const id = Number(k);
      if (cargo.has(id)) continue;
      const n = Math.floor(inv[id] * 0.3);
      if (n <= 0) continue;
      inv[id] -= n;
      items[id] = n;
      lost += n;
      if (inv[id] <= 0) delete inv[id];
    }
    const p = this.player!.pos;
    if (lost > 0 && this.world) {
      st.grave = { world: this.world.key, x: p.x, y: Math.max(p.y, 1), z: p.z, items };
      this.graveMesh?.removeFromParent();
      this.graveMesh = null;
    }
    this.ctx.hud.toast(lost ? `DROPPED ${lost} ITEMS WHERE YOU FELL. GO BACK FOR THEM.` : 'SUIT REBOOTED', 'warn', 5000);
  }

  private respawn() {
    const s = this.ctx.state.suit;
    s.energy = 0.6;
    s.shield = 0.5;
    this.ctx.hud.center('');
    // a patrol that brought you down goes home, so you don't wake into the same crossfire
    if (this.wardens?.alerted) this.wardens.standDown();
    const p = this.player!;
    p.vel.set(0, 0, 0);
    // stand clear of the hull, not inside it
    if (this.shipPos.y < -100) {
      // inside a corvette or a derelict there is no parked ship to wake beside: back to the entry point
      p.pos.set(this.spawnX, this.spawnY, this.spawnZ);
      return;
    }
    const off = ((this.shipObj?.userData.radius as number | undefined) ?? 2) + 2;
    if (!p.dropTo(this.shipPos.x + off, this.shipPos.z)) p.pos.set(this.shipPos.x + off, this.shipPos.y + 2, this.shipPos.z);
  }

  /** Open ground for a storm crystal: not on water or up in a tree, where nobody could reach it. -1 for none. */
  private crystalGround(x: number, z: number): number {
    const w = this.world!;
    const y = w.surfaceY(x, z);
    if (y <= 0) return -1;
    const b = w.getBlock(x, y, z);
    if (BLOCKS[b]?.liquid || FLORA_BLOCKS.has(b)) return -1;
    return y;
  }

  // ---------- ship ----------
  private settleShip() {
    const w = this.world!;
    if (this.kind !== 'body') return;
    // settle onto the ground under the hull, so a ship parked beneath a floating isle stays there
    const y = this.shipPos.y > 1 ? w.groundBelow(this.shipPos.x, this.shipPos.z, this.shipPos.y + 3) : w.surfaceY(this.shipPos.x, this.shipPos.z);
    if (y > 0) this.shipPos.y = y + 1;
    else if (this.shipPos.y <= 0) this.shipPos.y = 60;
  }

  private placeShipMesh() {
    const o = this.shipObj;
    if (!o) return;
    const p = this.player!.pos;
    const ref = this.inShip ? this.shipPos : p;
    o.position.set(ref.x + this.wd(this.shipPos.x - ref.x), this.shipPos.y, ref.z + this.wd(this.shipPos.z - ref.z));
    o.rotation.set(-this.shipPitch, this.shipYaw, this.shipRoll, 'YXZ');
    const boost = this.inShip && (this.ctx.input.down('ShiftLeft') || this.ctx.input.down('ShiftRight')) ? 1 : 0;
    setExhaust(o, this.inShip ? Math.max(0.15, Math.abs(this.throttle)) : 0, boost);
  }

  private flyShip(dt: number, control: boolean) {
    const inp = this.ctx.input,
      st = this.stats!,
      world = this.world!;
    if (this.landing) {
      const g = world.groundBelow(this.shipPos.x, this.shipPos.z, this.shipPos.y + 3);
      this.shipPitch *= 1 - Math.min(1, dt * 3);
      this.shipRoll *= 1 - Math.min(1, dt * 3);
      this.shipVel.multiplyScalar(1 - Math.min(1, dt * 3));
      this.shipPos.y -= 8 * dt;
      if (g > 0 && this.shipPos.y <= g + 1) {
        this.shipPos.y = g + 1;
        this.landing = false;
        this.inShip = false;
        this.shipParked = true;
        const p = this.player!;
        const side = new THREE.Vector3(Math.cos(this.shipYaw), 0, -Math.sin(this.shipYaw)).multiplyScalar(3.5);
        if (!p.dropTo(this.shipPos.x + side.x, this.shipPos.z + side.z, this.shipPos.y + 4)) p.pos.set(this.shipPos.x + side.x, this.shipPos.y + 1, this.shipPos.z + side.z);
        p.yaw = this.shipYaw + Math.PI;
        p.pitch = 0;
        audio.play('dock');
        this.ctx.save();
      }
      return;
    }
    if (control && inp.locked) {
      this.shipYaw -= inp.mouseDX * 0.0022 * settings.sens * (st.atmoTurnRate || st.turnRate);
      this.shipPitch = Math.max(-1.2, Math.min(1.2, this.shipPitch - inp.mouseDY * 0.0022 * settings.sens * (settings.invertY ? -1 : 1) * (st.atmoTurnRate || st.turnRate)));
    }
    if (control) {
      if (inp.down('KeyW')) this.throttle = Math.min(1, this.throttle + dt * 0.8);
      if (inp.down('KeyS')) this.throttle = Math.max(-0.3, this.throttle - dt * 0.8);
    }
    const boosting = control && (inp.down('ShiftLeft') || inp.down('ShiftRight')) && this.ctx.state.shipFuel > 0;
    const maxV = boosting ? Math.min(110, st.boostSpeed) : Math.min(55, st.topSpeed);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.shipPitch, this.shipYaw, 0, 'YXZ'));
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const target = fwd.multiplyScalar(this.throttle * maxV);
    if (control) {
      if (inp.down('Space')) target.y += st.topSpeed * 0.5;
      if (inp.down('ControlLeft') || inp.down('KeyC')) target.y -= st.topSpeed * 0.5;
      if (inp.down('KeyA')) target.add(new THREE.Vector3(Math.cos(this.shipYaw), 0, -Math.sin(this.shipYaw)).multiplyScalar(st.topSpeed * 0.4));
      if (inp.down('KeyD')) target.add(new THREE.Vector3(-Math.cos(this.shipYaw), 0, Math.sin(this.shipYaw)).multiplyScalar(st.topSpeed * 0.4));
    }
    const k = Math.min(1, (st.accel / Math.max(10, maxV)) * dt * 2.5);
    this.shipVel.lerp(target, k);
    if (boosting) {
      this.ctx.state.shipFuel = Math.max(0, this.ctx.state.shipFuel - dt * 0.8);
      if (this.stats && autoFuelCell(this.ctx.state, this.stats.fuelCap)) this.ctx.hud.toast('FUEL CELL LOADED', 'good');
    }
    const turn = control && inp.locked ? -inp.mouseDX * 0.02 : 0;
    this.shipRoll += (Math.max(-0.6, Math.min(0.6, turn)) - this.shipRoll) * Math.min(1, dt * 4);
    this.shipPos.addScaledVector(this.shipVel, dt);

    // terrain collision: keep the hull above the ground under it (not on top of a floating isle overhead)
    const g = world.groundBelow(this.shipPos.x, this.shipPos.z, this.shipPos.y + 3);
    if (g > 0 && this.shipPos.y < g + 1.2) {
      this.shipPos.y = g + 1.2;
      if (this.shipVel.y < 0) this.shipVel.y = 0;
      this.shipVel.multiplyScalar(0.9);
    }
    if (world.solidAt(this.shipPos.x, this.shipPos.y + 0.5, this.shipPos.z)) {
      this.shipPos.y += 2;
      this.shipVel.multiplyScalar(0.5);
    }
    if (this.shipPos.y > ASCENT_Y && this.phase === 'play' && this.kind === 'body') {
      this.phase = 'ascending';
      this.ctx.hud.center('BREAKING ATMOSPHERE');
    }
  }

  private camPos = new THREE.Vector3();
  private updateShipCamera(dt: number) {
    const cam = this.camera;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.shipPitch * 0.6, this.shipYaw, 0, 'YXZ'));
    const back = new THREE.Vector3(0, 3.5, -13).applyQuaternion(q);
    const o = this.shipObj!.position;
    const want = new THREE.Vector3().copy(o).add(back);
    const g = this.world!.surfaceY(want.x, want.z);
    if (g > 0 && want.y < g + 2) want.y = g + 2;
    if (this.camPos.lengthSq() === 0 || this.camPos.distanceTo(want) > 40) this.camPos.copy(want);
    this.camPos.lerp(want, Math.min(1, dt * 6));
    cam.position.copy(this.camPos);
    cam.up.set(0, 1, 0);
    cam.lookAt(new THREE.Vector3(0, 1.5, 6).applyQuaternion(q).add(o));
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
  }

  // ---------- interactions ----------
  private interactions() {
    const ctx = this.ctx,
      inp = ctx.input,
      p = this.player!;
    let prompt: string | null = null;
    const E = inp.pressed('KeyE');
    if (this.inShip) {
      const g = this.world!.groundBelow(this.shipPos.x, this.shipPos.z, this.shipPos.y + 3);
      const alt = g > 0 ? this.shipPos.y - g : 99;
      if (this.landing) prompt = 'LANDING...';
      else if (alt < 14) {
        prompt = '[E] Land and disembark';
        if (E) {
          this.landing = true;
          this.throttle = 0;
        }
      } else prompt = `ALT ${Math.round(this.shipPos.y)}  ·  climb above ${ASCENT_Y} to reach orbit`;
    } else {
      const dx = this.wd(this.shipPos.x - p.pos.x),
        dz = this.wd(this.shipPos.z - p.pos.z),
        dy = this.shipPos.y - p.pos.y;
      const near = Math.hypot(dx, dz) < 4.5 && Math.abs(dy) < 4;
      const look = p.lookHit;
      const nearPt = (q: [number, number, number] | null, r: number) => !!q && Math.hypot(p.pos.x - q[0], p.pos.z - q[2]) < r && Math.abs(p.pos.y - q[1]) < 2;
      const cache = this.wreck ? this.wreck.caches.findIndex((c) => Math.hypot(p.pos.x - (c[0] + 0.5), p.pos.z - (c[2] + 0.5)) < 2 && Math.abs(p.pos.y - c[1]) < 2) : -1;
      if (this.wreck && nearPt(this.wreck.airlock, 2.2)) {
        prompt = '[E] Cycle the airlock and return to your ship';
        if (E) {
          audio.play('undock');
          ctx.switchMode({ mode: 'space', from: 'load' });
          return;
        }
      } else if (this.wreck && cache >= 0) {
        const id = cacheId(this.wreck.seed, cache);
        const vault = cache === this.wreck.caches.length - 1;
        if (ctx.state.sites?.[id]) prompt = vault ? 'The vault is empty' : 'Empty. Someone got here first. (You.)';
        else {
          prompt = vault ? '[E] Force the vault' : '[E] Pry open the cargo cache';
          if (E) this.lootCache(id, cache, vault);
        }
      } else if (this.kind === 'ship' && nearPt(this.helm, 1.8)) {
        prompt = '[E] Take the helm';
        if (E) {
          audio.play('click');
          ctx.switchMode({ mode: 'space', from: 'load' });
          return;
        }
      } else if (this.kind === 'ship' && nearPt(this.bay, 2.2)) {
        prompt = '[E] Module bay';
        if (E) this.openModuleBay();
      } else if (this.riding) {
        prompt = `Riding ${this.fauna?.companionName ?? ''}  ·  WASD, Shift to gallop  ·  [E] Dismount`;
        if (E) {
          this.riding = false;
          this.fauna?.dismount?.();
          p.dropTo(p.pos.x + 1.5, p.pos.z, p.pos.y + 3);
        }
      } else if (this.kind === 'body' && !this.inShip && !this.driving && this.fauna?.mountable?.(p.pos) && this.lookingAtCompanion()) {
        prompt = `[E] Ride ${this.fauna.companionName}`;
        if (E) {
          this.riding = true;
          audio.play('click');
        }
      } else if (this.driving && this.rover) {
        prompt = `[E] Get out  ·  ${Math.round(Math.abs(this.rover.speed))} m/s`;
        if (E) this.leaveRover();
        // checked before boarding: you often fall beside the ship, and E there must pick the items up
      } else if (this.graveHere() && Math.hypot(this.wd(ctx.state.grave!.x - p.pos.x), this.wd(ctx.state.grave!.z - p.pos.z)) < 3 && Math.abs(ctx.state.grave!.y - p.pos.y) < 4) {
        prompt = '[E] Recover your dropped items';
        if (E) this.recoverGrave();
      } else if (near) {
        if (this.kind === 'station') {
          prompt = '[E] Board ship and undock';
          if (E) {
            audio.play('undock');
            ctx.switchMode({ mode: 'space', from: 'station', station: this.index });
            return;
          }
        } else {
          prompt = '[E] Board ship';
          if (E) {
            setFlag(ctx.state, 'boarded');
            this.inShip = true;
            this.shipParked = false;
            this.throttle = 0;
            this.shipVel.set(0, 6, 0);
            this.camPos.set(0, 0, 0);
            audio.play('undock');
          }
        }
      } else if (this.rover && !ctx.hud.panelOpen && Math.hypot(this.wd(this.rover.pos.x - p.pos.x), this.wd(this.rover.pos.z - p.pos.z)) < 4 && Math.abs(this.rover.pos.y - p.pos.y) < 3) {
        prompt = '[E] Drive rover';
        if (E) {
          this.driving = true;
          audio.play('accept');
        }
      } else if (this.traffic && !ctx.hud.panelOpen && this.traffic.parkedNear(p.pos)) {
        const v = this.traffic.parkedNear(p.pos)!;
        prompt = `[E] ${v.offer!.cls} for sale: ${v.offer!.bp.name} (${v.offer!.price} cr)`;
        if (E) this.openShipOffer(v);
      } else if (this.ruinCache() && !ctx.hud.panelOpen) {
        prompt = '[E] Pry open the cache at the foot of the monolith';
        if (E) this.openRuinCache();
      } else if (this.crystals && !this.inShip && !ctx.hud.panelOpen && this.crystals.near(p.pos.x, p.pos.y, p.pos.z) >= 0) {
        prompt = '[E] Break off the storm crystal';
        if (E) {
          const st = ctx.state;
          if (cargoUsed(st.inventory) + 1 > cargoCapacity((this.stats ?? shipStats(st.ship)).cargo)) ctx.hud.toast('CARGO FULL', 'warn', 2000);
          else {
            this.crystals.remove(this.crystals.near(p.pos.x, p.pos.y, p.pos.z));
            st.inventory[TG.STORM_CRYSTAL] = (st.inventory[TG.STORM_CRYSTAL] ?? 0) + 1;
            st.stats.crystals = (st.stats.crystals ?? 0) + 1;
            audio.play('pickup');
            ctx.hud.toast('STORM CRYSTAL · sells well at research and tech markets', 'good', 2500);
          }
        }
      } else if (this.gate && !ctx.hud.panelOpen && this.gate.distance(p.pos.x, p.pos.z) < 6 && Math.abs(p.pos.y - this.gate.site.y) < 8) {
        const lum = ctx.state.inventory[B.LUMITE] ?? 0;
        prompt = this.gate.awake ? '[E] Rift gate · choose a destination' : `[E] Wake the rift gate (${WAKE_COST} lumite, you have ${lum})`;
        if (E) this.useGate();
      } else if (this.wrecks && !ctx.hud.panelOpen && this.wrecks.near(p.pos.x, p.pos.y, p.pos.z)) {
        const w = this.wrecks.near(p.pos.x, p.pos.y, p.pos.z)!;
        prompt = `[E] Crashed ${w.offer.cls.toLowerCase()}: ${w.offer.bp.name}`;
        if (E) this.openWreck(w.site, w.offer);
      } else if (this.life && !ctx.hud.panelOpen && !this.life.kioskAt(p.pos) && !this.life.parkedNear(p.pos) && this.life.walkerNear(p.pos) >= 0) {
        const wi = this.life.walkerNear(p.pos);
        prompt = '[E] Talk';
        if (E) {
          this.life.holdWalker(wi, p.pos, 5);
          const sys = ctx.system();
          const lines = [...cantinaTips(sys.name, sys.bodies.map((b) => b.name), FACTIONS[sys.faction]?.name ?? 'the locals'), ...SMALL_TALK];
          const line = lines[hash32('talk', wi, Math.floor(ctx.state.time / 20)) % lines.length];
          audio.play('hail', 0.5);
          ctx.hud.toast(`"${line}"`, 'info', 5000);
        }
      } else if (this.life && !ctx.hud.panelOpen && (this.life.kioskAt(p.pos) || this.life.parkedNear(p.pos))) {
        const k = this.life.kioskAt(p.pos);
        if (k) {
          prompt = `[E] ${k.kind === 'cantina' && ctx.system().stations[this.index]?.carrier ? 'Command desk (crew and expeditions)' : KIOSK_LABEL[k.kind]}`;
          if (E) this.useKiosk(k);
        } else {
          const v = this.life.parkedNear(p.pos)!;
          const net = swapPrice(ctx.state.ship, v.offer!);
          prompt = `[E] Inspect ${v.offer!.bp.name} (${v.offer!.cls})  ·  ${net >= 0 ? net + ' cr after trade-in' : 'you get ' + -net + ' cr'}`;
          if (E) this.openShipOffer(v);
        }
      } else if (look && look.dist < 5 && isToggleable(look.block)) {
        const open = !BLOCKS[look.block].solid;
        prompt = `[E] / RMB  ${open ? 'Close' : 'Open'} ${blockLabel(look.block).toLowerCase()}`;
        if (E && toggleDoor(this.world!, look.x, look.y, look.z)) audio.play('open');
      } else if (look && look.dist < 5 && look.block === B.BASE_COMPUTER) {
        const w = this.world!;
        const b = this.bases.find((x) => x.x === w.wrapB(look.x) && x.y === look.y && x.z === w.wrapB(look.z));
        prompt = `[E] Base computer${b ? ' · ' + this.baseName(b) : ''}  ·  [B] bases`;
        if (E && b) this.renameBase(b);
      } else if (look && look.dist < 4 && look.block === B.PLANT_POT && ctx.state.crops?.[this.cropKey(look.x, look.y, look.z)] !== undefined) {
        const key = this.cropKey(look.x, look.y, look.z);
        const grown = cropGrowth(ctx.state.time - ctx.state.crops[key], !!this.base);
        if (grown < 1) prompt = `Planter · ${Math.floor(grown * 100)}% grown${this.base ? ' (base: double speed)' : ''}`;
        else {
          prompt = '[E] Harvest planter';
          if (E) this.harvest(key);
        }
      } else if (look && look.dist < 4 && look.block === B.TERMINAL) {
        const post = this.kind === 'body' ? this.outpostSite() : null;
        prompt = post ? `[E] ${post.name} trade terminal  ·  [O] Overseer's office` : '[E] Trade terminal';
        if (post && inp.pressed('KeyO')) this.openOffice();
        if (E && (post || this.kind === 'station')) {
          audio.play('open');
          ctx.input.unlock();
          ctx.openTrade(post ?? this.index);
        }
      } else if (look && look.dist < 4 && look.block === B.SHIPYARD) {
        prompt = '[E] Shipyard';
        if (E) {
          audio.play('open');
          ctx.switchMode({ mode: 'shipyard', station: this.index });
          return;
        }
      }
    }
    if (this.fishPrompt) prompt = this.fishPrompt;
    ctx.hud.prompt(prompt);
  }

  private cropKey(x: number, y: number, z: number) {
    const w = this.world!;
    return `${w.key}|${w.wrapB(x)},${y},${w.wrapB(z)}`;
  }

  private harvest(key: string) {
    const st = this.ctx.state;
    const n = 2 + (hash32('crop', key, Math.floor(st.time)) % 3);
    st.inventory[B.SHROOM] = (st.inventory[B.SHROOM] ?? 0) + n;
    let extra = '';
    const free = cargoCapacity((this.stats ?? shipStats(st.ship)).cargo) - cargoUsed(st.inventory);
    if (free > 0 && hash32('seed', key, Math.floor(st.time)) % 5 === 0) {
      st.inventory[TG.HYDRO_SEEDS] = (st.inventory[TG.HYDRO_SEEDS] ?? 0) + 1;
      extra = ' + 1 Hydro Seeds';
    }
    st.crops![key] = st.time;
    audio.play('pickup');
    this.ctx.hud.toast(`Harvested ${n} ${blockLabel(B.SHROOM)}${extra}`, 'good');
    this.hotbarDirty = true;
  }

  private discover(kind: 'planet' | 'species' | 'anomaly' | 'landmark', id: string, name: string, value: number) {
    const st = this.ctx.state;
    if (st.discoveries[id]) return false;
    st.discoveries[id] = { kind, name, at: st.time, value };
    st.credits += value;
    audio.play('complete');
    this.ctx.hud.toast(`DISCOVERED ${kind.toUpperCase()}: ${name}  +${value} cr`, 'good', 3500);
    return true;
  }

  // ---------- rover ----------
  private summonRover() {
    const ctx = this.ctx;
    if (!ctx.state.rover) {
      ctx.hud.toast('NO ROVER. THE SUIT OUTFITTER AT ANY STATION SELLS ONE.', 'warn', 3500);
      return;
    }
    if (this.kind !== 'body' || this.inShip || this.driving) return;
    const p = this.player!;
    const fx = -Math.sin(p.yaw),
      fz = -Math.cos(p.yaw);
    const x = p.pos.x + fx * 5,
      z = p.pos.z + fz * 5;
    const g = this.world!.surfaceY(x, z);
    if (g <= 0) return;
    if (!this.rover) {
      this.rover = new Rover();
      this.scene.add(this.rover.group);
    }
    this.rover.place(x, g, z, p.yaw + Math.PI);
    audio.play('arrive');
    ctx.hud.toast('ROVER DEPLOYED  ·  [E] DRIVE', 'good');
  }

  private leaveRover() {
    const r = this.rover!;
    this.driving = false;
    const p = this.player!;
    const sx = Math.cos(r.yaw) * 2.6,
      sz = -Math.sin(r.yaw) * 2.6;
    if (!p.dropTo(r.pos.x + sx, r.pos.z + sz, r.pos.y + 4)) p.pos.set(r.pos.x + sx, r.pos.y + 2, r.pos.z + sz);
    p.vel.set(0, 0, 0);
    r.speed = 0;
  }

  // ---------- ruin caches ----------
  /** id of the unopened cache at the ruins the player is standing in, if any */
  private ruinCache(): string | null {
    if (!this.terrain || !this.planet || this.inShip) return null;
    const p = this.player!.pos;
    const near = this.terrain.nearestLandmark(p.x, p.z, 6);
    if (!near || near.lm.kind !== 'ruins' || Math.abs(p.y - near.lm.y) > 4) return null;
    const id = `cache:${this.planet.seed}:${near.lm.seed}`;
    return this.ctx.state.caches?.includes(id) ? null : id;
  }

  private openRuinCache() {
    const id = this.ruinCache();
    if (!id) return;
    const st = this.ctx.state;
    const r = new Rng(hash32('cache', id));
    const credits = r.int(12, 40) * 10;
    st.credits += credits;
    const loot: string[] = [`${credits} cr`];
    const roll = r.next();
    if (roll < 0.2) {
      st.warpCells++;
      loot.push('a warp cell');
    } else if (roll < 0.5) {
      st.inventory[B.QUANTIUM] = (st.inventory[B.QUANTIUM] ?? 0) + 3;
      loot.push('3 Quantium');
    } else if (roll < 0.75) {
      st.inventory[ITEM.SHIELD_CELL] = (st.inventory[ITEM.SHIELD_CELL] ?? 0) + 1;
      loot.push('a shield cell');
    } else {
      st.inventory[ITEM.FUEL_CELL] = (st.inventory[ITEM.FUEL_CELL] ?? 0) + 2;
      loot.push('2 fuel cells');
    }
    (st.caches ??= []).push(id);
    audio.play('complete');
    this.ctx.hud.toast(`CACHE OPENED: ${loot.join(', ').toUpperCase()}`, 'good', 4500);
    this.ctx.save();
  }

  // ---------- planet outposts ----------
  private outpostLandmark() {
    if (!this.terrain || !this.planet) return null;
    const p = this.player!.pos;
    const near = this.terrain.nearestLandmark(p.x, p.z, 16);
    return near && near.lm.kind === 'outpost' ? near.lm : null;
  }

  /** The overseer's office: take charge of an outpost, grow it, settle requests, collect its earnings. */
  private openOffice() {
    const ctx = this.ctx;
    const st = ctx.state;
    const post = this.outpostSite();
    const lm = this.outpostLandmark();
    if (!post || !lm) return;
    ctx.input.unlock();
    audio.play('open');
    const s = st.settlements?.[post.key];
    if (!s) {
      const can = st.credits >= SETTLE_PRICE;
      const el = ctx.hud.openPanel(
        "OVERSEER'S OFFICE",
        `<p>${esc(post.name)} has no overseer. A dozen settlers, a pad and a trade hut. Take charge and it will grow with your investment, and pay you a share of what it earns.</p>` +
          `<p><b>${SETTLE_PRICE.toLocaleString()} cr</b> <button id="settle" ${can ? '' : 'disabled'}>TAKE CHARGE</button>${can ? '' : ' <span class="bad">not enough credits</span>'}</p>`,
      );
      const b = el.querySelector<HTMLButtonElement>('#settle');
      if (b)
        b.onclick = () => {
          if (st.credits < SETTLE_PRICE) return;
          st.credits -= SETTLE_PRICE;
          st.settlements = { ...(st.settlements ?? {}), [post.key]: newSettlement(post.name, st.time) };
          audio.play('levelup');
          ctx.hud.toast(`YOU ARE NOW OVERSEER OF ${post.name.toUpperCase()}`, 'good', 5000);
          ctx.save();
          this.openOffice();
        };
      return;
    }
    const money = accrued(s, st.time);
    const req = openRequest(s, post.key, st.time);
    const choice = (c: Choice, k: string) => `<button data-pick="${k}" ${st.credits < c.cost ? 'disabled' : ''}>${c.label.toUpperCase()}${c.cost ? ` (${c.cost} cr)` : ''}</button>`;
    const next = s.level < MAX_LEVEL ? upgradeCost(s.level) : 0;
    const el = ctx.hud.openPanel(
      "OVERSEER'S OFFICE",
      `<p><b>${esc(s.name)}</b> · ${LEVEL_NAMES[s.level]} (level ${s.level}/${MAX_LEVEL}) · ${4 + s.level * 8} settlers</p>` +
        `<p>Mood <span class="${s.happiness >= 0.5 ? 'good' : 'bad'}">${Math.round(s.happiness * 100)}%</span> · earning <b>${incomePerHour(s)} cr/hour</b> (the strongbox holds ${MAX_STORE_HOURS} hours)</p>` +
        `<p>Strongbox: <b>${money} cr</b> <button id="collect" ${money > 0 ? '' : 'disabled'}>COLLECT</button></p>` +
        (req ? `<h3>A SETTLER'S REQUEST</h3><p>"${req.req.text}"</p><p>${choice(req.req.a, 'a')} ${choice(req.req.b, 'b')}</p>` : '<p class="muted">No requests right now. Settlers bring a new one every 15 minutes or so.</p>') +
        (next ? `<h3>NEXT PROJECT</h3><p>${LEVEL_PROJECT[s.level]}: grows the settlement to a ${LEVEL_NAMES[s.level + 1].toLowerCase()}.</p><p><button id="grow" ${st.credits < next ? 'disabled' : ''}>BUILD (${next.toLocaleString()} cr)</button></p>` : '<p class="good">The settlement is fully grown.</p>'),
    );
    const col = el.querySelector<HTMLButtonElement>('#collect');
    if (col)
      col.onclick = () => {
        const m = accrued(s, st.time);
        st.credits += m;
        s.since = st.time;
        audio.play('sell');
        ctx.hud.toast(`COLLECTED ${m} CR FROM ${s.name.toUpperCase()}`, 'good', 3000);
        ctx.save();
        this.openOffice();
      };
    el.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((b) => {
      b.onclick = () => {
        if (!req) return;
        const c = b.dataset.pick === 'a' ? req.req.a : req.req.b;
        if (st.credits < c.cost) return;
        // bank earnings at the old rate before the rate changes
        st.credits += accrued(s, st.time) - c.cost;
        s.since = st.time;
        applyChoice(s, c, req.slot);
        audio.play('accept');
        ctx.save();
        this.openOffice();
      };
    });
    const grow = el.querySelector<HTMLButtonElement>('#grow');
    if (grow)
      grow.onclick = () => {
        if (s.level >= MAX_LEVEL || st.credits < upgradeCost(s.level)) return;
        st.credits -= upgradeCost(s.level);
        st.credits += accrued(s, st.time);
        s.since = st.time;
        s.level++;
        s.happiness = Math.min(1, s.happiness + 0.05);
        const w = this.world!;
        for (const [dx, dy, dz, b] of projectPlan(s.level)) {
          const x = w.wrapB(lm.x + dx),
            y = lm.y + dy,
            z = w.wrapB(lm.z + dz);
          w.setBlock(x, y, z, b);
          // the hydro farm's planters grow crops like any you place yourself
          if (b === B.PLANT_POT) (st.crops ??= {})[this.cropKey(x, y, z)] = st.time;
        }
        audio.play('levelup');
        ctx.hud.toast(`${s.name.toUpperCase()} IS NOW A ${LEVEL_NAMES[s.level].toUpperCase()}`, 'good', 5000);
        ctx.save();
        this.openOffice();
      };
  }
  /** Market for the trading outpost the player is standing in. */
  private outpostSite(): MarketSite | null {
    if (!this.terrain || !this.planet) return null;
    const p = this.player!.pos;
    const near = this.terrain.nearestLandmark(p.x, p.z, 16);
    if (!near || near.lm.kind !== 'outpost') return null;
    const econ: Economy[] = ['Mining', 'Frontier', 'Agrarian', 'Industrial'];
    return {
      key: `outpost:${this.planet.seed}:${near.lm.seed}`,
      seed: near.lm.seed,
      economy: econ[near.lm.seed % econ.length],
      faction: this.ctx.system().faction,
      name: `${Names.generic(hash32('outpost', near.lm.seed))} Outpost`,
    };
  }

  // ---------- dropped items ----------
  private graveHere(): boolean {
    const g = this.ctx.state.grave;
    return !!g && !!this.world && g.world === this.world.key;
  }

  private updateGrave(t: number) {
    if (!this.graveHere()) {
      if (this.graveMesh) {
        this.graveMesh.removeFromParent();
        this.graveMesh = null;
      }
      return;
    }
    const g = this.ctx.state.grave!;
    if (!this.graveMesh) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xff4f6a, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      applyCurvature(mat);
      this.graveMesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 40, 0.5), mat);
      this.scene.add(this.graveMesh);
    }
    const ref = this.inShip ? this.shipPos : this.player!.pos;
    this.graveMesh.position.set(ref.x + this.wd(g.x - ref.x), g.y + 20, ref.z + this.wd(g.z - ref.z));
    (this.graveMesh.material as THREE.MeshBasicMaterial).opacity = Math.floor(t * 3) % 2 ? 0.6 : 0.35;
  }

  /** Hold Z on foot: 5x binoculars with a rangefinder readout. */
  private updateBinoculars(dt: number) {
    const p = this.player;
    if (!p) return;
    const ctx = this.ctx;
    const on = !this.inShip && !this.driving && !ctx.hud.panelOpen && ctx.input.locked && ctx.input.down('KeyZ');
    const goal = on ? 5 : 1;
    p.zoom += (goal - p.zoom) * Math.min(1, dt * 10);
    if (Math.abs(p.zoom - goal) < 0.01) p.zoom = goal;
    // eyepiece vignette
    if (!this.binoEl) {
      this.binoEl = document.createElement('div');
      Object.assign(this.binoEl.style, { position: 'absolute', inset: '0', pointerEvents: 'none', background: 'radial-gradient(ellipse 46% 62% at 50% 50%, transparent 80%, rgba(0,0,0,0.92) 100%)' });
      ctx.hud.root.prepend(this.binoEl); // under the HUD panels
    }
    this.binoEl.style.opacity = String(Math.max(0, Math.min(1, (p.zoom - 1) / 2)));
    if (!on) {
      if (this.binoOn) ctx.hud.center('');
      this.binoOn = false;
      return;
    }
    this.binoOn = true;
    this.binoTick -= dt;
    if (this.binoTick > 0) return;
    this.binoTick = 0.15;
    const hit = this.world!.raycast(p.eye, p.forward(), 400, true);
    let txt = 'RANGE  ---';
    if (hit) txt = `${Math.round(hit.dist)} m · ${blockLabel(hit.block).toUpperCase()}`;
    ctx.hud.center(txt);
  }

  /** Facing your companion (within about 40 degrees), so E means "ride" and not something else. */
  private lookingAtCompanion(): boolean {
    const p = this.player!;
    const c = this.fauna?.companionPos;
    if (!c) return false;
    const f = p.forward();
    const dx = c.x - p.pos.x,
      dz = c.z - p.pos.z;
    const l = Math.hypot(dx, dz) || 1;
    return (f.x * dx + f.z * dz) / (Math.hypot(f.x, f.z) * l || 1) > 0.75;
  }

  /** G: feed the creature you are looking at. A fed creature follows you; a big one can be ridden. */
  private feedCreature() {
    const ctx = this.ctx;
    const p = this.player!;
    const t = this.fauna?.feedTarget?.(p.eye, p.forward(), 5);
    if (!t) {
      ctx.hud.toast('Look at a creature within a few steps to feed it', 'info');
      return;
    }
    if (t.tamed) {
      ctx.hud.toast(`${t.name} is already your companion${t.rideable ? ' · [E] to ride' : ''}`, 'info');
      return;
    }
    const inv = ctx.state.inventory;
    if ((inv[t.food] ?? 0) < 1) {
      audio.play('error');
      ctx.hud.toast(`${t.name} wants ${blockLabel(t.food)}. You have none (planters grow Caps)`, 'warn');
      return;
    }
    inv[t.food]--;
    if (!inv[t.food]) delete inv[t.food];
    this.hotbarDirty = true;
    const name = this.fauna!.feed!(p.eye, p.forward(), 5);
    if (!name) return;
    ctx.state.stats.tamed = (ctx.state.stats.tamed ?? 0) + 1;
    audio.play('levelup', 0.6);
    ctx.hud.toast(`${name.toUpperCase()} TAMED · it follows you now${t.rideable ? '. It is big enough to ride: look at it and press E' : ''}`, 'good', 5000);
  }

  /** U on foot: the parked ship flies over and lands beside you. */
  private callShip() {
    const st = this.ctx.state;
    if (this.recall) return;
    const p = this.player!.pos;
    const dist = Math.hypot(this.wd(this.shipPos.x - p.x), this.wd(this.shipPos.z - p.z));
    if (dist < 30) {
      this.ctx.hud.toast('Your ship is right here', 'info');
      return;
    }
    if (st.shipFuel < SHIP_CALL_FUEL) {
      audio.play('error');
      this.ctx.hud.toast(`Not enough fuel to call the ship (needs ${SHIP_CALL_FUEL})`, 'warn');
      return;
    }
    const rad = ((this.shipObj?.userData.radius as number | undefined) ?? 3) + 2.5;
    const f = this.player!.forward().setY(0);
    // looking straight up (out of a sinkhole, say) leaves no heading: use the body's yaw
    if (f.lengthSq() < 1e-4) f.set(-Math.sin(this.player!.yaw), 0, -Math.cos(this.player!.yaw));
    f.normalize();
    const side = new THREE.Vector3(-f.z, 0, f.x).normalize();
    // land a little ahead and to the side so it never drops on your head. The topmost block is the landing
    // spot: under an overhang, a floating isle or in a cave the ship would set down on top of it, out of reach,
    // so try spots all around you (the bottom of a narrow sinkhole has room in some direction)
    let tx = 0,
      tz = 0,
      g = Infinity;
    for (let i = 0; i < 16 && g > p.y + 3; i++) {
      const a = (i % 8) * (Math.PI / 4),
        r = i < 8 ? rad : rad * 0.7;
      const ca = Math.cos(a),
        sa = Math.sin(a);
      // i = 0 is the old spot: ahead and a little to the side
      const dx = (f.x * ca - side.x * sa) * r + (i === 0 ? side.x * rad * 0.6 : 0),
        dz = (f.z * ca - side.z * sa) * r + (i === 0 ? side.z * rad * 0.6 : 0);
      tx = p.x + dx;
      tz = p.z + dz;
      g = this.world!.surfaceY(tx, tz);
    }
    if (g > p.y + 3) {
      audio.play('error');
      this.ctx.hud.toast('No clear sky to land in here. Step out into the open and call again', 'warn');
      return;
    }
    st.shipFuel -= SHIP_CALL_FUEL;
    const fx = p.x + this.wd(this.shipPos.x - p.x),
      fz = p.z + this.wd(this.shipPos.z - p.z);
    this.recall = { fx, fy: this.shipPos.y, fz, tx, ty: (g > 0 ? g : p.y) + 1, tz, t: 0, dur: Math.min(9, 2.5 + dist / 60) };
    this.shipParked = false;
    audio.play('undock', 0.7);
    this.ctx.hud.toast(`Ship inbound · ${Math.round(dist)} m away  (−${SHIP_CALL_FUEL} fuel)`, 'good');
  }

  private updateRecall(dt: number) {
    const r = this.recall;
    if (!r) return;
    r.t += dt;
    const k = Math.min(1, r.t / r.dur);
    const e = k * k * (3 - 2 * k);
    const lift = Math.sin(Math.PI * k) * (25 + r.dur * 6);
    this.shipPos.set(r.fx + (r.tx - r.fx) * e, r.fy + (r.ty - r.fy) * e + lift, r.fz + (r.tz - r.fz) * e);
    const yaw = Math.atan2(-(r.tx - r.fx), -(r.tz - r.fz));
    this.shipYaw += ((((yaw - this.shipYaw) % TAU_) + TAU_ * 1.5) % TAU_ - Math.PI) * Math.min(1, dt * 3);
    this.shipPitch = k < 0.5 ? 0.15 : -0.1 * (1 - k);
    if (this.shipObj) setExhaust(this.shipObj, 0.6, 0);
    if (k >= 1) {
      this.recall = null;
      this.shipPitch = 0;
      this.shipParked = true;
      this.settleShip();
      audio.play('dock', 0.6);
      this.ctx.hud.toast('Ship landed nearby  ·  walk up and press E to board', 'good');
    }
  }

  private wayHere() {
    const w = this.ctx.state.waypoint;
    return w && this.world && w.world === this.world.key ? w : null;
  }

  /** K drops a waypoint where you stand (or in the ship, below you); K near it picks it up again. */
  private toggleWaypoint() {
    const st = this.ctx.state;
    const at = this.inShip ? this.shipPos : this.player!.pos;
    const cur = this.wayHere();
    if (cur && Math.hypot(this.wd(cur.x - at.x), this.wd(cur.z - at.z)) < 10) {
      st.waypoint = undefined;
      audio.play('click');
      this.ctx.hud.toast('Waypoint cleared', 'info');
      return;
    }
    st.waypoint = { world: this.world!.key, x: at.x, y: this.inShip ? this.world!.surfaceY(Math.floor(at.x), Math.floor(at.z)) + 1 : at.y, z: at.z };
    audio.play('place');
    this.ctx.hud.toast(`Waypoint ${cur ? 'moved' : 'set'} · shown on the compass  [K] here again to clear`, 'good');
  }

  private updateWaypoint() {
    const w = this.wayHere();
    if (!w) {
      this.wayMesh?.removeFromParent();
      this.wayMesh = null;
      return;
    }
    if (!this.wayMesh) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x5ae8ff, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      applyCurvature(mat);
      this.wayMesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 60, 0.4), mat);
      this.scene.add(this.wayMesh);
    }
    const ref = this.inShip ? this.shipPos : this.player!.pos;
    this.wayMesh.position.set(ref.x + this.wd(w.x - ref.x), w.y + 30, ref.z + this.wd(w.z - ref.z));
  }

  private recoverGrave() {
    const st = this.ctx.state;
    const g = st.grave;
    if (!g) return;
    let n = 0;
    for (const [k, v] of Object.entries(g.items)) {
      st.inventory[Number(k)] = (st.inventory[Number(k)] ?? 0) + v;
      n += v;
    }
    st.grave = undefined;
    this.graveMesh?.removeFromParent();
    this.graveMesh = null;
    audio.play('pickup');
    this.ctx.hud.toast(`RECOVERED ${n} ITEMS`, 'good');
  }

  // ---------- crashed ships ----------
  private openWreck(site: WreckSite, offer: SaleShip) {
    const ctx = this.ctx;
    const st = ctx.state;
    const loot = salvageFor(site);
    const repair = Math.round(offer.price * 0.15 / 10) * 10;
    ctx.input.unlock();
    const el = ctx.hud.openPanel(
      'CRASHED SHIP',
      `<p>A ${offer.cls.toLowerCase()}, the <b>${offer.bp.name}</b>, half buried and still ticking. No pilot in sight.</p><p class="muted">${specLine(offer.bp)}</p>` +
        `<p><button id="w-salvage">SALVAGE: ${loot.credits} cr${loot.fuelCells ? `, ${loot.fuelCells} fuel cell${loot.fuelCells > 1 ? 's' : ''}` : ''}${loot.warpCells ? ', 1 warp cell' : ''}</button></p>` +
        `<p><button id="w-claim" ${repair > st.credits ? 'disabled' : ''}>CLAIM AND REPAIR: ${repair} cr</button> <span class="muted">Your ${st.ship.name || 'ship'} is left here for scrap.</span></p>`,
    );
    const done = (how: 'salvaged' | 'claimed') => {
      st.sites = st.sites ?? {};
      st.sites[site.id] = how;
      this.wrecks?.remove(site.id);
      ctx.hud.closePanel();
      ctx.save();
    };
    el.querySelector<HTMLButtonElement>('#w-salvage')!.onclick = () => {
      st.credits += loot.credits;
      if (loot.fuelCells) st.inventory[ITEM.FUEL_CELL] = (st.inventory[ITEM.FUEL_CELL] ?? 0) + loot.fuelCells;
      st.warpCells += loot.warpCells;
      audio.play('pickup');
      ctx.hud.toast(`SALVAGED ${loot.credits} cr${loot.fuelCells ? ` + ${loot.fuelCells} FUEL` : ''}${loot.warpCells ? ' + WARP CELL' : ''}`, 'good', 4000);
      done('salvaged');
    };
    const claim = el.querySelector<HTMLButtonElement>('#w-claim')!;
    claim.onclick = () => {
      if (st.credits < repair) return;
      const next = shipStats(offer.bp);
      if (cargoUsed(st.inventory) > cargoCapacity(next.cargo)) {
        ctx.hud.toast('TOO MUCH CARGO FOR THAT HOLD. SELL SOME FIRST.', 'warn', 4000);
        return;
      }
      st.credits -= repair;
      st.ship = offer.bp;
      st.shipHull = 1;
      st.shipFuel = next.fuelCap;
      this.stats = next;
      if (this.shipObj) {
        this.shipObj.removeFromParent();
        disposeShipMesh(this.shipObj);
      }
      this.shipObj = buildShipMesh(st.ship, { curved: true });
      this.scene.add(this.shipObj);
      // the claimed ship takes the wreck's place, ready to fly
      this.shipPos.set(site.x, site.y + 1, site.z);
      this.shipParked = true;
      this.settleShip();
      this.placeShipMesh();
      audio.play('levelup');
      ctx.hud.toast(`THE ${st.ship.name.toUpperCase()} IS YOURS. PRESS E BESIDE IT TO FLY.`, 'good', 5000);
      done('claimed');
    };
  }

  /** Q: suit scanner pulse marks nearby ore deposits. */
  private firePulse() {
    const ctx = this.ctx;
    if (!this.pulse || !this.world || !this.player) return;
    if (this.pulseCd > 0) {
      ctx.hud.toast(`SCANNER RECHARGING (${Math.ceil(this.pulseCd)} s)`, 'warn', 1200);
      return;
    }
    this.pulseCd = SCAN_COOLDOWN;
    setFlag(ctx.state, 'pulse');
    audio.play('scan');
    const res = this.pulse.fire(this.world, this.player.pos, pulseRadius(ctx.state.suit.tool ?? 0));
    const parts = Object.entries(res.counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([n, c]) => `${c} ${n.replace(' Ore', '')}`);
    ctx.hud.toast(parts.length ? `SCANNER: ${parts.join(' · ')} blocks, ${res.markers} marked` : `SCANNER: no deposits within ${pulseRadius(ctx.state.suit.tool ?? 0)} m`, parts.length ? 'good' : 'info', 4000);
  }

  private scan() {
    const p = this.player!;
    const st = this.ctx.state;
    audio.play('scan');
    st.stats.scans++;
    const res = this.fauna?.scan?.(p.eye, p.forward(), 40);
    if (res) {
      if (res.kind === 'mineral') this.ctx.hud.toast(`SCAN: ${res.name.toUpperCase()} · ${res.description}`);
      else if (!this.discover('species', res.key, res.name, res.value)) this.ctx.hud.toast(`${res.name} (already logged)`);
      else if (res.description) this.ctx.hud.toast(res.description, 'info', 5000);
      return;
    }
    const hit = this.world!.raycast(p.eye, p.forward(), 30, true);
    if (!hit) {
      this.ctx.hud.toast('SCAN: nothing in range');
      return;
    }
    const def = BLOCKS[hit.block];
    const isFlora = FLORA_BLOCKS.has(hit.block);
    if (isFlora && this.planet) {
      const sys = this.ctx.system();
      const body = sys.bodies[this.index];
      const id = `flora:${body.seed}:${hit.block}`;
      const fname = `${body.name.split(' ')[0]} ${def.name}${hit.block === B.CANOPY1 || hit.block === B.TRUNK1 ? ' B' : ''}`;
      if (!this.discover('species', id, fname, 25)) this.ctx.hud.toast(`${fname} (already logged)`);
      return;
    }
    this.ctx.hud.toast(`SCAN: ${def.name.toUpperCase()} · value ${def.value} cr${def.emissive ? ' · energetic' : ''}`);
  }

  // ---------- HUD ----------
  private hud() {
    const ctx = this.ctx,
      st = ctx.state,
      p = this.player!;
    const sys = ctx.system();
    const loc = this.kind === 'body' ? sys.bodies[this.index] : null;
    const W = this.world!.W;
    const x = Math.floor(this.world!.wrapB(p.pos.x)),
      z = Math.floor(this.world!.wrapB(p.pos.z));
    let biome = '';
    if (this.terrain && this.planet) {
      const c = this.terrain.column(x, z);
      biome = c.rift > 0.5 ? 'RIFT SCAR' : this.planet.biomes[c.biome].name.toUpperCase();
      if (c.frozen) biome += ' (FROZEN SEA)';
      const near = this.terrain.nearestLandmark(x, z, 140);
      if (near) biome += `\nLANDMARK ${near.lm.name.toUpperCase()}  ${Math.round(near.dist)} m`;
    }
    const lines = [
      `${sys.name.toUpperCase()}  [${FACTIONS[sys.faction].name}]`,
      loc ? `${loc.name}  ·  ${loc.kind === 'moon' ? 'MOON' : loc.kind === 'ringworld' ? 'RINGWORLD' : 'PLANET'}  ·  ${loc.params.archetype}` : (this.kind === 'ship' ? ctx.state.corvette?.name : this.kind === 'derelict' ? `${this.wreck?.name} (derelict)` : sys.stations[this.index]?.name) ?? 'STATION',
      biome ? `BIOME ${biome}` : '',
      `POS ${x}, ${Math.floor(p.pos.y)}, ${z}${this.world!.wraps ? `  / ${W}` : ''}`,
      this.planet ? `GRAVITY ${(this.planet.gravity * (p.gravityScale || 1) / 25).toFixed(2)} g${this.riftZone ? '  (RIFT)' : ''}${p.gravityScale < 0 ? '  INVERTED' : ''}` : '',
      this.terrain?.cavernous ? `CAVE NETWORKS${p.pos.y < this.terrain.column(p.pos.x, p.pos.z).height - 4 ? '  ·  UNDERGROUND' : '  ·  look for sinkholes'}` : '',
      this.wardens ? (this.wardens.alerted ? `WARDENS ALERTED  ·  ${this.wardens.count} drones  ·  ${Math.ceil(this.wardens.alert)} s` : `WARDENS ${ACTIVITY_LABEL[this.wardens.activity]}${this.wardens.heat > 0.3 ? `  ·  WATCHING ${'!'.repeat(Math.ceil(this.wardens.heat * 3))}` : ''}`) : '',
    ].filter(Boolean);
    const here = this.inShip ? this.shipPos : p.pos;
    const look = this.camera.getWorldDirection(new THREE.Vector3());
    const heading = Math.atan2(look.x, -look.z);
    const bearingTo = (x: number, z: number) => {
      const dx = this.wd(x - here.x),
        dz = this.wd(z - here.z);
      return { bearing: Math.atan2(dx, -dz), dist: Math.hypot(dx, dz) };
    };
    const marks: { glyph: string; color: string; bearing: number; dist?: number }[] = [];
    if (this.kind === 'body') {
      if (!this.inShip) marks.push({ glyph: '▲', color: '#5ae8ff', ...bearingTo(this.shipPos.x, this.shipPos.z) });
      for (const b of this.bases ?? []) {
        const m = bearingTo(b.x, b.z);
        if (m.dist > 6) marks.push({ glyph: '■', color: '#7dff8a', ...m });
      }
      const wp = this.wayHere();
      if (wp) {
        const m = bearingTo(wp.x, wp.z);
        if (m.dist > 4) marks.push({ glyph: '✚', color: '#5ae8ff', ...m });
      }
      for (const c of this.crystals?.list ?? []) marks.push({ glyph: '✧', color: '#cfefff', ...bearingTo(c.x, c.z) });
      if (this.gate) {
        const g = this.gate.bearing(here.x, here.z);
        if (g.dist > 8 && (g.dist < 700 || this.gate.awake)) marks.push({ glyph: '◎', color: '#b48cff', ...g });
      }
      for (const c of this.meteors?.craters ?? []) marks.push({ glyph: '✹', color: '#ffa040', ...bearingTo(c.x, c.z) });
      if (this.graveHere()) marks.push({ glyph: '●', color: '#ff4f6a', ...bearingTo(st.grave!.x, st.grave!.z) });
      if (this.terrain) {
        const lm = this.terrain.nearestLandmark(here.x, here.z, 400);
        if (lm && lm.dist > 20) marks.push({ glyph: '▼', color: '#ffd27a', ...bearingTo(lm.lm.x, lm.lm.z) });
      }
    }
    const sig = this.wrecks?.nearestSignal(here.x, here.z);
    if (sig) marks.push({ glyph: '◆', color: '#ff8a2a', bearing: sig.bearing, dist: sig.dist });
    ctx.hud.setCompass(this.kind === 'body' ? heading : null, marks);
    if (sig && sig.dist < 600) {
      const rel = ((((sig.bearing - heading) % TAU_) + TAU_ * 1.5) % TAU_) - Math.PI;
      const arrow = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][((Math.round(rel / (Math.PI / 4)) % 8) + 8) % 8];
      lines.push(`SIGNAL ${arrow} ${Math.round(sig.dist)} m  (crashed ship)`);
    }
    if (this.base && !this.inShip) lines.push(`BASE ${this.baseName(this.base).toUpperCase()}${this.pressurised ? '  ·  PRESSURISED' : '  ·  UNSEALED'}`);
    const job = this.jobs.line(ctx.state);
    if (job) lines.push(job);
    for (const t of this.jobs.check(ctx.state)) ctx.hud.toast(`JOB READY: ${t.toUpperCase()}. HAND IT IN AT A CANTINA.`, 'good', 4500);
    ctx.hud.setLeft(lines.join('\n'));
    const w = this.weather;
    const right = [
      `${st.credits.toLocaleString()} CR`,
      this.pressurised && !this.inShip ? 'ATMOSPHERE PRESSURISED' : w ? `WEATHER ${WEATHER_LABEL[w.kind]}${w.auroraActive ? ' + AURORA' : ''}` : this.kind === 'derelict' ? 'NO POWER  ·  EMERGENCY AIR' : 'PRESSURISED',
      this.inShip ? 'HAZARD SHIELDED (SHIP)' : this.hazard.kind !== 'none' ? `HAZARD ${this.hazard.kind.toUpperCase()} ${Math.round(this.hazard.level * 100)}%${this.sheltered ? ' (SHELTER)' : ''}` : 'HAZARD NONE',
      this.inShip ? `SPEED ${Math.round(this.shipVel.length())}  FUEL ${Math.round(st.shipFuel)}` : `[F] SCAN  [TAB] BUILD  [B] BASES  [H] HELP`,
    ];
    ctx.hud.setRight(right.join('\n'));
    const s = st.suit;
    ctx.hud.setBars([
      ['SHIELD', s.shield, 'cyan'],
      ['LIFE SUPPORT', s.energy, s.energy < 0.3 ? 'red' : 'amber'],
      ['JETPACK', s.jet, 'amber'],
    ]);
    ctx.hud.showCross(!this.inShip && !this.driving);
  }

  private fx(dt: number) {
    const fx = this.ctx.fx;
    fx.flash = Math.max(this.weather?.flash ? this.weather.flash * 0.35 : 0, fx.flash - dt * (this.phase === 'ascending' ? 0 : 0.6));
    fx.tintAmt = Math.max(0, fx.tintAmt - dt * 0.35);
    fx.shake = Math.max(0, fx.shake - dt * 0.5);
    fx.glitch = Math.max(this.planet?.special === 'glitch' ? 0.08 : 0, fx.glitch - dt * 1.5);
  }

  private saveLocation() {
    // inside the corvette the saved spot stays the ship's place in space
    if (this.holdLocation || this.kind === 'ship' || this.kind === 'derelict') return;
    const st = this.ctx.state;
    const p = this.player;
    if (!p || this.phase === 'loading') return;
    const w = this.world!;
    if (this.kind === 'body') {
      st.location = {
        mode: 'surface',
        body: this.index,
        pos: [w.wrapB(p.pos.x), p.pos.y, w.wrapB(p.pos.z)],
        shipPos: [w.wrapB(this.shipPos.x), this.shipPos.y, w.wrapB(this.shipPos.z)],
        inShip: this.inShip,
      };
    } else st.location = { mode: 'station', station: this.index, pos: [p.pos.x, p.pos.y, p.pos.z] };
  }
}
