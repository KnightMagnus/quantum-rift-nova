// Shared ship contracts. The ship module (ship/*) implements these; space + surface modes consume them.

export type ShipPartId =
  | 'hull' | 'cockpit' | 'thruster' | 'reactor' | 'fuel' | 'cargo' | 'wing'
  | 'pulse' | 'warp' | 'shield' | 'laser' | 'scanner' | 'light' | 'glass' | 'armor';

export interface ShipBlock {
  x: number;
  y: number;
  z: number;
  part: ShipPartId;
  /** facing for directional parts (thruster/laser): 0..5 = +x,-x,+y,-y,+z,-z. Default 5 (thrust points -z, ship flies +z). */
  dir?: number;
  color?: number; // palette index for paintable parts
}

export interface ShipBlueprint {
  name: string;
  blocks: ShipBlock[];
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
}
