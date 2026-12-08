// Shared ship contracts. The ship module (ship/*) implements these; space + surface modes consume them.

export type ShipPartId =
  | 'hull' | 'cockpit' | 'thruster' | 'reactor' | 'fuel' | 'cargo' | 'wing'
  | 'pulse' | 'warp' | 'shield' | 'laser' | 'scanner' | 'light' | 'glass' | 'armor'
  // sandbox expansion
  | 'radiator' | 'gyro' | 'gear' | 'miner' | 'podS' | 'podL' | 'afterburner'
  | 'antenna' | 'greeble' | 'headlight' | 'hangar' | 'scoop' | 'strip';

/** Block silhouette. cube is the default; the others are cut-down hull shapes for nicer outlines. */
export type ShipShape = 'cube' | 'wedge' | 'corner' | 'slab';

export interface ShipBlock {
  x: number;
  y: number;
  z: number;
  part: ShipPartId;
  /** facing for directional parts (thruster/laser): 0..5 = +x,-x,+y,-y,+z,-z. Default 5 (thrust points -z, ship flies +z). */
  dir?: number;
  color?: number; // palette index for paintable parts
  /** silhouette for shapeable parts (hull, armour, window). Missing = cube. */
  shape?: ShipShape;
  /** orientation of the shape: wedge 0..11 (cut edge), corner 0..7 (cut vertex), slab 0..5 (face it hugs) */
  rot?: number;
}

export interface ShipBlueprint {
  name: string;
  blocks: ShipBlock[];
  /** The hull stays yours when you swap ships (a corvette goes into storage), so it is worth nothing in part exchange. */
  kept?: boolean;
}

export interface ShipStats {
  valid: boolean;
  problems: string[]; // human readable reasons why invalid / warnings
  blockCount: number;
  mass: number; // tonnes
  thrust: number; // kN-ish
  power: number; // reactor output
  powerUse: number;
  accel: number; // units/s^2
  topSpeed: number; // units/s
  boostSpeed: number; // thruster afterburner (atmosphere + combat)
  pulseSpeed: number; // in-system pulse drive cruise speed (0 = no pulse drive)
  pulseSpool: number; // seconds to spool up the pulse drive
  turnRate: number; // rad/s
  cargo: number; // slots
  fuelCap: number;
  warpRange: number; // light years per jump (0 = no warp)
  shield: number;
  hullHp: number;
  firepower: number;
  scanRange: number;
  value: number; // credits
  atmoTurnRate: number; // rad/s in atmosphere (wings help here)
  lift: number; // 0..1 share of gravity cancelled by wings + down-facing thrusters at rest
  boostTime: number; // seconds of afterburner on a full meter
  powerFactor: number; // 0..1, <1 when systems draw more than the reactors make
  // ---- optional extras (always filled by shipStats; optional so older producers stay valid) ----
  /** mining speed multiplier. 1 for any ship (the cockpit's cutter); mining lasers raise it. */
  miningPower?: number;
  /** fuel units per second gathered near a star (0 = no scoop) */
  fuelScoop?: number;
  /** landing gear legs fitted */
  landingGear?: number;
  /** true with 2+ landing gear legs: touchdowns are gentle */
  softLanding?: boolean;
  /** forward headlights fitted */
  headlights?: number;
  /** heat sinks fitted (each extends the afterburner) */
  heatSinks?: number;
}
