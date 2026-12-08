import * as THREE from 'three';
import type { VoxelWorld } from '../world/world';
import type { Input } from '../core/input';
import { applyCurvature } from '../world/voxelMaterial';
import { settings } from '../core/settings';
import { B } from '../core/blocks';

// Planet rover: a blocky six-wheeler for crossing ground faster than on foot without burning ship fuel.
// It hugs the terrain (steps up to 1.5 blocks, stops at walls), tilts to the slope under its wheels and
// skims across liquid. Not saved: summon it beside you with Y once you own one.

export const ROVER_PRICE = 2400;
const TOP = 26; // blocks/s
const REV = 9;
const ACC = 16;
const STEP = 1.6;

const mat = (c: number) => {
  const m = new THREE.MeshLambertMaterial({ color: c, flatShading: true });
  applyCurvature(m);
  return m;
};

export class Rover {
  readonly group = new THREE.Group();
  readonly pos = new THREE.Vector3();
  yaw = 0;
  speed = 0;
  private vy = 0;
  private pitch = 0;
  private roll = 0;
  private wheels: THREE.Mesh[] = [];
  private camYaw = 0;
  private camPitch = 0.25;
  private lights: THREE.Mesh;

  constructor() {
    const body = mat(0xd8d2c4),
      dark = mat(0x2b2a33),
      trim = mat(0xff9a2a),
      glass = mat(0x5ae8ff);
    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      b.position.set(x, y, z);
      this.group.add(b);
      return b;
    };
    // chassis, cab, cargo rack, bumpers (nose +z)
    box(2.6, 0.7, 4.6, body, 0, 1.0, 0);
    box(2.2, 0.9, 1.6, body, 0, 1.8, 0.7);
    box(2.0, 0.6, 0.1, glass, 0, 1.9, 1.52);
    box(0.1, 0.5, 1.2, glass, 1.11, 1.9, 0.7);
    box(0.1, 0.5, 1.2, glass, -1.11, 1.9, 0.7);
    box(2.4, 0.3, 1.6, dark, 0, 1.5, -1.3);
    box(2.8, 0.25, 0.3, trim, 0, 0.75, 2.35);
    box(2.8, 0.25, 0.3, trim, 0, 0.75, -2.35);
    box(0.15, 1.2, 0.15, dark, 0.9, 2.6, -1.8); // antenna
    this.lights = box(1.8, 0.2, 0.08, mat(0xfff3c0), 0, 1.15, 2.33);
    for (const z of [-1.6, 0, 1.6])
      for (const x of [-1.45, 1.45]) {
        const w = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.0, 1.0), dark);
        w.position.set(x, 0.5, z);
        this.group.add(w);
        this.wheels.push(w);
      }
  }

  place(x: number, y: number, z: number, yaw: number) {
    this.pos.set(x, y, z);
    this.yaw = yaw;
    this.speed = 0;
    this.vy = 0;
    this.camYaw = 0;
    this.sync();
  }

  /** Highest standable surface at or below y + STEP in this column. */
  private ground(world: VoxelWorld, x: number, y: number, z: number): number {
    const bx = Math.floor(x),
      bz = Math.floor(z);
    for (let yy = Math.floor(y + STEP); yy > y - 40 && yy > 0; yy--) if (world.solidAt(bx, yy, bz) || world.getBlock(bx, yy, bz) === B.LIQUID) return yy + 1;
    return -1;
  }

  update(dt: number, world: VoxelWorld, input: Input | null) {
    // input: W/S throttle, A/D steer, mouse orbits the camera
    let throttle = 0,
      steer = 0;
    if (input) {
      if (input.down('KeyW')) throttle += 1;
      if (input.down('KeyS')) throttle -= 1;
      if (input.down('KeyA')) steer += 1;
      if (input.down('KeyD')) steer -= 1;
      if (input.locked) {
        this.camYaw -= input.mouseDX * 0.003 * settings.sens;
        this.camPitch = Math.max(-0.1, Math.min(1.1, this.camPitch + input.mouseDY * 0.003 * settings.sens * (settings.invertY ? -1 : 1)));
      }
      this.camYaw *= Math.pow(0.4, dt); // drift back behind the rover
    }
    const target = throttle > 0 ? TOP * throttle : throttle < 0 ? -REV : 0;
    const rate = throttle === 0 ? ACC * 0.7 : Math.sign(target - this.speed) !== Math.sign(this.speed) && this.speed !== 0 ? ACC * 1.6 : ACC;
    this.speed += Math.max(-rate * dt, Math.min(rate * dt, target - this.speed));
    this.yaw += steer * dt * (0.6 + Math.min(1, Math.abs(this.speed) / 10) * 1.2) * Math.sign(this.speed || 1);

    // move, stepping up small ledges and stopping at walls
    const fx = Math.sin(this.yaw),
      fz = Math.cos(this.yaw);
    const nx = this.pos.x + fx * this.speed * dt,
      nz = this.pos.z + fz * this.speed * dt;
    const g = this.ground(world, nx + fx * 1.8 * Math.sign(this.speed || 1), this.pos.y, nz + fz * 1.8 * Math.sign(this.speed || 1));
    if (g >= 0 && g - this.pos.y > STEP) this.speed *= -0.25; // bump
    else {
      this.pos.x = nx;
      this.pos.z = nz;
    }
    const here = this.ground(world, this.pos.x, this.pos.y, this.pos.z);
    if (here >= 0 && here >= this.pos.y - 0.05) {
      this.pos.y += (here - this.pos.y) * Math.min(1, dt * 14);
      this.vy = 0;
    } else {
      this.vy -= 30 * dt;
      this.pos.y = Math.max(here >= 0 ? here : this.pos.y - 1, this.pos.y + this.vy * dt);
    }

    // tilt to the ground under the front/back and left/right wheels
    const sample = (ax: number, az: number) => {
      const gy = this.ground(world, this.pos.x + ax, this.pos.y + 1, this.pos.z + az);
      return gy < 0 ? this.pos.y : gy;
    };
    const rx = Math.cos(this.yaw),
      rz = -Math.sin(this.yaw);
    const front = sample(fx * 1.8, fz * 1.8),
      back = sample(-fx * 1.8, -fz * 1.8);
    const left = sample(rx * 1.3, rz * 1.3),
      right = sample(-rx * 1.3, -rz * 1.3);
    this.pitch += (Math.atan2(back - front, 3.6) - this.pitch) * Math.min(1, dt * 8);
    this.roll += (Math.atan2(right - left, 2.6) - this.roll) * Math.min(1, dt * 8);
    for (const w of this.wheels) w.rotation.x += this.speed * dt * 2;
    this.sync();
  }

  private sync() {
    this.group.position.copy(this.pos);
    this.group.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ');
  }

  /** Chase camera behind the rover. */
  updateCamera(cam: THREE.PerspectiveCamera, world: VoxelWorld) {
    const a = this.yaw + Math.PI + this.camYaw;
    const d = 9;
    const want = new THREE.Vector3(this.pos.x + Math.sin(a) * d * Math.cos(this.camPitch), this.pos.y + 2.5 + Math.sin(this.camPitch) * d, this.pos.z + Math.cos(a) * d * Math.cos(this.camPitch));
    const gy = world.surfaceY(want.x, want.z);
    if (gy > 0 && want.y < gy + 1.5) want.y = gy + 1.5;
    cam.position.copy(want);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.pos.x, this.pos.y + 1.8, this.pos.z);
    cam.aspect = innerWidth / innerHeight;
    cam.fov = settings.fov;
    cam.updateProjectionMatrix();
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    });
    this.group.removeFromParent();
  }
}
