import { settings } from '../core/settings';
import * as THREE from 'three';
import type { Input } from '../core/input';
import type { ShipStats } from './types';
import { setExhaust } from './shipMesh';

// Arcade 6DOF ship controller. Three speed tiers:
//  - thrusters (W/S throttle, Shift afterburner) for atmosphere and dogfights
//  - pulse drive (hold J or Tab to spool) for crossing a system; blocked near bodies, stations and in combat
//  - warp is galaxy-map only, not handled here
// Every number comes from ShipStats, so a ship flies the way it was built.

export interface FlightOpts {
  env: 'atmosphere' | 'space';
  /** false near planets/stations/in combat */
  canPulse: boolean;
  /** units/s^2 pulling down world -Y (atmosphere only) */
  gravity?: number;
}

export type FlightEvent = 'pulse-spool' | 'pulse-start' | 'pulse-stop' | 'pulse-blocked' | 'boost-start' | 'boost-empty';

const UP = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3();
const _lat = new THREE.Vector3();
const _right = new THREE.Vector3();
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const approach = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

export class ShipFlight {
  /** world velocity including vertical hover/strafe (units/s) */
  readonly velocity = new THREE.Vector3();
  /** -0.3..1 */
  throttle = 0;
  pulsing = false;
  boosting = false;
  /** 0..1 afterburner tank */
  boostMeter = 1;
  /** 0..1 pulse spool progress */
  pulseCharge = 0;
  /** forward component of velocity */
  forwardSpeed = 0;
  /** mouse sensitivity multiplier */
  sensitivity = 1;
  invertY = false;
  /** events raised during the last update (for audio/HUD) */
  events: FlightEvent[] = [];

  private planar = new THREE.Vector3();
  private vlift = 0;
  private stick = new THREE.Vector2();
  private ang = new THREE.Vector3(); // pitch, yaw, roll rates
  private pulseReleased = false;
  private blockedShown = false;

  constructor(public stats: ShipStats) {}

  setStats(stats: ShipStats) {
    this.stats = stats;
  }

  speed(): number {
    return this.velocity.length();
  }

  /** Kill all motion (docking, landing, mode switch). */
  reset() {
    this.velocity.set(0, 0, 0);
    this.planar.set(0, 0, 0);
    this.vlift = 0;
    this.stick.set(0, 0);
    this.ang.set(0, 0, 0);
    this.throttle = 0;
    this.forwardSpeed = 0;
    this.pulsing = false;
    this.pulseCharge = 0;
    this.boosting = false;
  }

  /** Set an initial velocity (e.g. leaving an atmosphere at speed). */
  setVelocity(v: THREE.Vector3) {
    this.planar.copy(v);
    this.vlift = 0;
    this.velocity.copy(v);
  }

  stopPulse() {
    if (!this.pulsing) return;
    this.pulsing = false;
    this.pulseCharge = 0;
    this.events.push('pulse-stop');
  }

  /** 'thrusters' | 'boost' | 'spooling' | 'pulse' for the HUD */
  mode(): string {
    if (this.pulsing) return 'pulse';
    if (this.pulseCharge > 0) return 'spooling';
    if (this.boosting) return 'boost';
    return 'thrusters';
  }

  update(dt: number, input: Input, obj: THREE.Object3D, opts: FlightOpts): void {
    dt = Math.min(dt, 0.1);
    this.events = [];
    const s = this.stats;
    const atmo = opts.env === 'atmosphere';

    // ---- rotation: mouse drives a virtual stick that drifts back to centre ----
    this.stick.x += input.mouseDX * 0.0035 * this.sensitivity * settings.sens;
    this.stick.y += input.mouseDY * 0.0035 * this.sensitivity * settings.sens * (this.invertY !== settings.invertY ? -1 : 1);
    if (this.stick.lengthSq() > 1) this.stick.normalize();
    this.stick.multiplyScalar(Math.exp(-2.5 * dt));

    const roll = (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0);
    let turn = atmo ? s.atmoTurnRate : s.turnRate;
    if (this.pulsing) turn *= 0.35;
    else if (this.boosting) turn *= 0.8;

    // positive rotateX = nose down; positive yaw about +Y = nose left; positive rotateZ = right wing down
    let tPitch = this.stick.y * turn;
    let tYaw = -this.stick.x * turn;
    let tRoll: number;
    _fwd.set(0, 0, 1).applyQuaternion(obj.quaternion);
    if (atmo) {
      tYaw -= roll * turn * 0.6;
      _right.set(1, 0, 0).applyQuaternion(obj.quaternion);
      const bank = Math.asin(clamp(_right.y, -1, 1)); // >0 banked right
      const bankTarget = clamp(roll * 0.5 + this.stick.x * 0.6, -0.8, 0.8);
      tRoll = clamp((bankTarget - bank) * 3, -turn * 1.5, turn * 1.5);
      // keep the nose off the vertical so world-up yaw stays sane
      if (_fwd.y > 0.95 && tPitch < 0) tPitch = 0;
      if (_fwd.y < -0.95 && tPitch > 0) tPitch = 0;
    } else {
      tRoll = roll * turn * 1.3;
    }
    this.ang.x = approach(this.ang.x, tPitch, 8, dt);
    this.ang.y = approach(this.ang.y, tYaw, 8, dt);
    this.ang.z = approach(this.ang.z, tRoll, 8, dt);
    obj.rotateX(this.ang.x * dt);
    if (atmo) obj.rotateOnWorldAxis(UP, this.ang.y * dt);
    else obj.rotateY(this.ang.y * dt);
    obj.rotateZ(this.ang.z * dt);
    _fwd.set(0, 0, 1).applyQuaternion(obj.quaternion);

    // ---- throttle ----
    if (input.down('KeyW')) this.throttle = Math.min(1, this.throttle + 0.7 * dt);
    if (input.down('KeyS')) this.throttle = Math.max(-0.3, this.throttle - 0.9 * dt);

    // ---- pulse drive ----
    const pulseHeld = input.down('KeyJ') || input.down('Tab');
    const pulsePressed = input.pressed('KeyJ') || input.pressed('Tab');
    const pulseOk = !atmo && opts.canPulse && s.pulseSpeed > 0;
    if (this.pulsing) {
      if (!pulseHeld) this.pulseReleased = true;
      if (!pulseOk || input.pressed('KeyS') || (this.pulseReleased && pulsePressed)) {
        this.stopPulse();
        if (input.pressed('KeyS')) this.throttle = Math.min(this.throttle, 0.5);
      }
    } else if (pulseHeld && pulseOk) {
      if (this.pulseCharge === 0) this.events.push('pulse-spool');
      this.pulseCharge = Math.min(1, this.pulseCharge + dt / Math.max(0.3, s.pulseSpool));
      if (this.pulseCharge >= 1) {
        this.pulsing = true;
        this.pulseReleased = false;
        this.throttle = 1;
        this.events.push('pulse-start');
      }
    } else {
      if (pulseHeld && !this.blockedShown) {
        this.events.push('pulse-blocked');
        this.blockedShown = true;
      }
      this.pulseCharge = Math.max(0, this.pulseCharge - dt * 1.5);
    }
    if (!pulseHeld) this.blockedShown = false;

    // ---- afterburner ----
    const boostHeld = input.down('ShiftLeft') || input.down('ShiftRight');
    const wasBoosting = this.boosting;
    this.boosting = boostHeld && !this.pulsing && this.boostMeter > 0 && s.boostSpeed > 0;
    if (this.boosting) {
      this.boostMeter = Math.max(0, this.boostMeter - dt / Math.max(1, s.boostTime));
      if (!wasBoosting) this.events.push('boost-start');
      if (this.boostMeter === 0) this.events.push('boost-empty');
    } else if (!boostHeld) {
      this.boostMeter = Math.min(1, this.boostMeter + dt * 0.12);
    }

    // ---- forward speed curve ----
    let target: number;
    let accel = s.accel;
    if (this.pulsing) {
      target = s.pulseSpeed;
      accel = s.pulseSpeed / 1.5;
    } else if (this.boosting) {
      target = s.boostSpeed;
      accel = s.accel * 2;
    } else target = this.throttle * s.topSpeed;

    let f = this.planar.dot(_fwd);
    _lat.copy(this.planar).addScaledVector(_fwd, -f);
    if (f < target) f = Math.min(target, f + accel * dt);
    else if (f > s.boostSpeed * 1.05) f = target + (f - target) * Math.exp(-2.5 * dt); // dropping out of pulse
    else f = Math.max(target, f - accel * 1.2 * dt);

    // drift: sideways velocity bleeds off, faster in air and under pulse
    _lat.multiplyScalar(Math.exp(-(atmo ? 3 : this.pulsing ? 4 : 0.9) * dt));
    this.planar.copy(_fwd).multiplyScalar(f).add(_lat);

    // ---- atmosphere: cap, hover lift, vertical strafe ----
    if (atmo) {
      const cap = Math.max(s.boostSpeed, 1);
      if (this.planar.length() > cap) this.planar.setLength(approach(this.planar.length(), cap, 4, dt));
      const strafe = (input.down('Space') ? 1 : 0) - (input.down('ControlLeft') || input.down('ControlRight') ? 1 : 0);
      const g = opts.gravity ?? 0;
      const speedFrac = clamp(Math.abs(f) / Math.max(1, s.topSpeed * 0.5), 0, 1);
      const sink = g * (1 - s.lift) * (1 - speedFrac) * 1.5;
      const vTarget = strafe * Math.max(8, s.topSpeed * 0.45) - sink;
      this.vlift += clamp(vTarget - this.vlift, -s.accel * 0.8 * dt - g * dt, s.accel * 0.8 * dt);
    } else {
      this.vlift = approach(this.vlift, 0, 3, dt);
    }

    this.forwardSpeed = f;
    this.velocity.copy(this.planar).addScaledVector(UP, this.vlift);
    obj.position.addScaledVector(this.velocity, dt);

    // ---- flames ----
    const level = this.pulsing ? 1 : Math.max(0, f / Math.max(1, s.topSpeed), this.throttle);
    const boost = this.boosting ? 1 : this.pulsing ? 0.6 : 0;
    const shipObj = obj.userData.exhausts ? obj : obj.children.find((c) => c.userData.exhausts);
    if (shipObj) setExhaust(shipObj, clamp(level, 0, 1), boost);
  }
}
