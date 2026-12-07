import * as THREE from 'three';
import type { VoxelWorld, RayHit } from '../world/world';
import { BLOCKS, B, ATLAS_COLS, TILE_PX } from '../core/blocks';
import type { Input } from '../core/input';
import type { GameState } from '../core/state';
import { audio } from '../core/audio';
import { applyCurvature } from '../world/voxelMaterial';

// First-person explorer: walk, jump, jetpack, swim, mine, place.

const HALF_W = 0.3;
const HEIGHT_P = 1.8;
const EYE = 1.62;
const REACH = 6;

export class Player {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  onGround = false;
  inLiquid = false;
  headInLiquid = false;
  gravity = 25;
  gravityScale = 1; // rift zones / glitch flips (negative = inverted)
  frozen = true; // until chunks load
  readonly camera: THREE.PerspectiveCamera;
  readonly highlight: THREE.LineSegments;
  private mineTarget: RayHit | null = null;
  private mineProgress = 0;
  private stepTimer = 0;
  hotbar: number[] = [];
  selected = 0;
  lookHit: RayHit | null = null;
  canEdit = true;
  onHotbarChange?: () => void;
  private hotbarSig = '';

  constructor(
    public world: VoxelWorld,
    readonly input: Input,
    readonly state: GameState,
  ) {
    this.camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.08, 2000);
    const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004));
    this.highlight = new THREE.LineSegments(g, applyCurvature(new THREE.LineBasicMaterial({ color: 0xffd060 })));
    this.highlight.visible = false;
    this.highlight.renderOrder = 5;
  }

  get eye(): THREE.Vector3 {
    return new THREE.Vector3(this.pos.x, this.pos.y + EYE, this.pos.z);
  }

  forward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  private collides(x: number, y: number, z: number): boolean {
    const x0 = Math.floor(x - HALF_W),
      x1 = Math.floor(x + HALF_W);
    const y0 = Math.floor(y),
      y1 = Math.floor(y + HEIGHT_P - 0.001);
    const z0 = Math.floor(z - HALF_W),
      z1 = Math.floor(z + HALF_W);
    for (let by = y0; by <= y1; by++) for (let bz = z0; bz <= z1; bz++) for (let bx = x0; bx <= x1; bx++) if (this.world.solidAt(bx, by, bz)) return true;
    return false;
  }

  /** Is the given block cell overlapping the player's body? */
  occupies(bx: number, by: number, bz: number): boolean {
    return bx + 1 > this.pos.x - HALF_W && bx < this.pos.x + HALF_W && by + 1 > this.pos.y && by < this.pos.y + HEIGHT_P && bz + 1 > this.pos.z - HALF_W && bz < this.pos.z + HALF_W;
  }

  /** Place the player standing on the highest ground at (x,z). Returns false if column not loaded. */
  dropTo(x: number, z: number, fromY = 120): boolean {
    if (!this.world.isLoadedAt(x, z)) return false;
    let y = Math.min(fromY, 126);
    while (y > 1 && !this.world.solidAt(x, y - 1, z)) y--;
    while (this.collides(x, y, z) && y < 126) y++;
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    return true;
  }

  update(dt: number, lookEnabled: boolean) {
    const inp = this.input;
    if (lookEnabled && inp.locked) {
      this.yaw -= inp.mouseDX * 0.0024;
      this.pitch -= inp.mouseDY * 0.0024;
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch));
    }
    if (!this.frozen) this.physics(dt);
    this.camera.position.set(this.pos.x, this.pos.y + EYE, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    if (lookEnabled) this.interact(dt);
    else this.highlight.visible = false;
    this.refreshHotbar();
  }

  private physics(dt: number) {
    const inp = this.input;
    const suit = this.state.suit;
    const feet = this.world.getBlock(this.pos.x, this.pos.y + 0.2, this.pos.z);
    const head = this.world.getBlock(this.pos.x, this.pos.y + EYE, this.pos.z);
    this.inLiquid = feet > 0 && !!BLOCKS[feet]?.liquid;
    this.headInLiquid = head > 0 && !!BLOCKS[head]?.liquid;

    let mx = 0,
      mz = 0;
    if (inp.down('KeyW')) mz -= 1;
    if (inp.down('KeyS')) mz += 1;
    if (inp.down('KeyA')) mx -= 1;
    if (inp.down('KeyD')) mx += 1;
    const len = Math.hypot(mx, mz) || 1;
    const sprint = inp.down('ShiftLeft') || inp.down('ShiftRight');
    const speed = (this.inLiquid ? 3 : sprint ? 8.5 : 5.2) * (this.onGround || this.inLiquid ? 1 : 0.9);
    const sin = Math.sin(this.yaw),
      cos = Math.cos(this.yaw);
    const wx = ((mx * cos + mz * sin) / len) * speed;
    const wz = ((-mx * sin + mz * cos) / len) * speed;
    const accel = this.onGround ? 14 : 4;
    this.vel.x += (wx - this.vel.x) * Math.min(1, accel * dt);
    this.vel.z += (wz - this.vel.z) * Math.min(1, accel * dt);

    const g = this.gravity * this.gravityScale;
    if (this.inLiquid) {
      this.vel.y -= g * 0.25 * dt;
      this.vel.y *= 1 - Math.min(1, 3 * dt);
      if (inp.down('Space')) this.vel.y = Math.min(this.vel.y + 30 * dt, 4);
    } else {
      this.vel.y -= g * dt;
      if (inp.down('Space')) {
        if (this.onGround) {
          this.vel.y = Math.sqrt(2 * Math.abs(g) * 1.25) * Math.sign(this.gravityScale || 1);
          this.onGround = false;
        } else if (suit.jet > 0 && this.vel.y < 6) {
          // jetpack
          this.vel.y += (g + 14) * dt * Math.sign(this.gravityScale || 1);
          suit.jet = Math.max(0, suit.jet - dt * 0.35);
        }
      }
    }
    if (this.onGround) suit.jet = Math.min(1, suit.jet + dt * 0.5);
    this.vel.y = Math.max(-60, Math.min(this.gravityScale < 0 ? 5 : 60, this.vel.y));

    // axis-separated movement with 1-block auto step
    const p = this.pos;
    const nx = p.x + this.vel.x * dt;
    if (!this.collides(nx, p.y, p.z)) p.x = nx;
    else if (this.onGround && !this.collides(nx, p.y + 1.01, p.z) && !this.collides(p.x, p.y + 1.01, p.z)) {
      p.y += 1.01;
      p.x = nx;
    } else this.vel.x = 0;
    const nz = p.z + this.vel.z * dt;
    if (!this.collides(p.x, p.y, nz)) p.z = nz;
    else if (this.onGround && !this.collides(p.x, p.y + 1.01, nz) && !this.collides(p.x, p.y + 1.01, p.z)) {
      p.y += 1.01;
      p.z = nz;
    } else this.vel.z = 0;
    const ny = p.y + this.vel.y * dt;
    const falling = this.vel.y * Math.sign(this.gravityScale || 1) <= 0;
    if (!this.collides(p.x, ny, p.z)) {
      p.y = ny;
      this.onGround = false;
    } else {
      // snap flush against the block we hit
      const snapped = this.vel.y < 0 ? Math.floor(ny) + 1 : Math.floor(ny + HEIGHT_P) - HEIGHT_P - 0.001;
      if (!this.collides(p.x, snapped, p.z)) p.y = snapped;
      if (falling) this.onGround = true;
      this.vel.y = 0;
    }
    if (this.onGround && (Math.abs(this.vel.x) + Math.abs(this.vel.z) > 1)) {
      this.stepTimer -= dt;
      if (this.stepTimer <= 0) {
        audio.play('step', 0.6, 0.8 + Math.random() * 0.4);
        this.stepTimer = sprint ? 0.28 : 0.4;
      }
    }
  }

  private interact(dt: number) {
    const inp = this.input;
    const hit = this.world.raycast(this.eye, this.forward(), REACH);
    this.lookHit = hit;
    if (hit) {
      this.highlight.visible = true;
      this.highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    } else this.highlight.visible = false;

    // hotbar select
    if (this.hotbar.length) {
      for (let i = 0; i < 9; i++) if (inp.pressed('Digit' + (i + 1)) && i < this.hotbar.length) this.selected = i;
      if (inp.wheel) this.selected = (this.selected + inp.wheel + this.hotbar.length) % this.hotbar.length;
      this.selected = Math.min(this.selected, this.hotbar.length - 1);
    }
    if (!inp.locked || !this.canEdit) return;

    // mining
    if (hit && inp.held(0)) {
      const def = BLOCKS[hit.block];
      if (!this.mineTarget || this.mineTarget.x !== hit.x || this.mineTarget.y !== hit.y || this.mineTarget.z !== hit.z) {
        this.mineTarget = hit;
        this.mineProgress = 0;
      }
      if (def.hardness !== Infinity) {
        this.mineProgress += dt;
        if (Math.random() < dt * 10) audio.play('mine', 0.5, 0.9 + Math.random() * 0.3);
        const t = Math.min(1, this.mineProgress / def.hardness);
        const s = 1.004 - t * 0.5;
        this.highlight.scale.setScalar(s);
        if (this.mineProgress >= def.hardness) {
          this.world.setBlock(hit.x, hit.y, hit.z, B.AIR);
          const drop = def.drops ?? hit.block;
          this.state.inventory[drop] = (this.state.inventory[drop] ?? 0) + 1;
          this.state.stats.mined++;
          audio.play('pickup');
          this.mineTarget = null;
          this.mineProgress = 0;
          this.highlight.scale.setScalar(1);
        }
      }
    } else {
      this.mineTarget = null;
      this.mineProgress = 0;
      this.highlight.scale.setScalar(1);
    }

    // placing
    if (hit && inp.clicked(2) && this.hotbar.length) {
      const id = this.hotbar[this.selected];
      const px = hit.x + hit.nx,
        py = hit.y + hit.ny,
        pz = hit.z + hit.nz;
      const cur = this.world.getBlock(px, py, pz);
      if ((cur === 0 || BLOCKS[cur]?.liquid) && !this.occupies(px, py, pz) && (this.state.inventory[id] ?? 0) > 0) {
        if (this.world.setBlock(px, py, pz, id)) {
          this.state.inventory[id]--;
          if (this.state.inventory[id] <= 0) delete this.state.inventory[id];
          this.state.stats.placed++;
          audio.play('place');
        }
      }
    }
  }

  private refreshHotbar() {
    const inv = this.state.inventory;
    const ids = Object.keys(inv)
      .map(Number)
      .filter((id) => id < 200 && BLOCKS[id]?.placeable && inv[id] > 0)
      .sort((a, b) => a - b)
      .slice(0, 9);
    const sig = ids.map((i) => i + ':' + inv[i]).join(',') + '|' + this.selected;
    if (sig === this.hotbarSig) return;
    const prevId = this.hotbar[this.selected];
    this.hotbar = ids;
    const keep = ids.indexOf(prevId);
    if (keep >= 0) this.selected = keep;
    this.selected = Math.max(0, Math.min(this.selected, ids.length - 1));
    this.hotbarSig = ids.map((i) => i + ':' + inv[i]).join(',') + '|' + this.selected;
    this.onHotbarChange?.();
  }

  /** Render hotbar into a container using tiles from the world atlas. */
  drawHotbar(el: HTMLElement) {
    const atlas = this.world.atlas.image as HTMLCanvasElement;
    el.innerHTML = '';
    this.hotbar.forEach((id, i) => {
      const slot = document.createElement('div');
      slot.className = 'slot' + (i === this.selected ? ' sel' : '');
      const c = document.createElement('canvas');
      c.width = c.height = TILE_PX;
      const def = BLOCKS[id];
      const t = def.tileTop ?? def.tile;
      c.getContext('2d')!.drawImage(atlas, (t % ATLAS_COLS) * TILE_PX, Math.floor(t / ATLAS_COLS) * TILE_PX, TILE_PX, TILE_PX, 0, 0, TILE_PX, TILE_PX);
      slot.appendChild(c);
      const b = document.createElement('b');
      b.textContent = String(this.state.inventory[id]);
      slot.appendChild(b);
      slot.title = def.name;
      el.appendChild(slot);
    });
  }
}
