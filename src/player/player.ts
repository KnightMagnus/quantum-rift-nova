import { settings } from '../core/settings';
import * as THREE from 'three';
import type { VoxelWorld, RayHit } from '../world/world';
import { BLOCKS, B, ATLAS_COLS, ATLAS_ROWS, TILE_PX, itemOf, orientBlock, yawToFacing, doorUpper, isDoorPart, isToggleable } from '../core/blocks';
import { toggleDoor } from '../world/building';
import type { Input } from '../core/input';
import type { GameState } from '../core/state';
import { audio } from '../core/audio';
import { applyCurvature } from '../world/voxelMaterial';
import { collisionBoxes, type Box } from '../world/shapes';
import { buildHumanoid, ASTRONAUT, type Humanoid } from '../actors/humanoid';

/** mining speed gained per tool mark */
export const TOOL_SPEED = 0.3;
const FULL_CELL: Box[] = [{ min: [0, 0, 0], max: [1, 1, 1] }];

// First-person explorer: walk, jump, jetpack, swim, mine, place.

const HALF_W = 0.3;
const HEIGHT_P = 1.8;
const EYE = 1.62;
const REACH = 6;

export class Player {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  yaw = 0;
  /** Props that are not world blocks (wreck hulls) but should block movement like full cells. */
  extraSolid: ((x: number, y: number, z: number) => boolean) | null = null;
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
  /** Binocular magnification (1 = normal view). Narrows the FOV and slows the mouse to match. */
  zoom = 1;
  canEdit = true;
  onHotbarChange?: () => void;
  /** Called after a block is placed (surface mode names bases). */
  onPlace?: (id: number, x: number, y: number, z: number) => void;
  onBreak?: (id: number, x: number, y: number, z: number) => void;
  /** Jetpack drain multiplier (lower inside a base claim). */
  jetDrain = 1;
  onLadder = false;
  private smoothEye: number | null = null;
  /** The astronaut you see in third person (and in mirrors, one day). */
  readonly body: Humanoid;
  /** V toggles a chase camera behind the suit. */
  thirdPerson = false;
  private camDist = 0;
  private hotbarSig = '';
  private placeTimer = 0;
  readonly ghost: THREE.Mesh;
  private ghostTile = -1;

  constructor(
    public world: VoxelWorld,
    readonly input: Input,
    readonly state: GameState,
  ) {
    this.camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.08, 2000);
    this.body = buildHumanoid(ASTRONAUT, true);
    this.body.root.visible = false;
    const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004));
    this.highlight = new THREE.LineSegments(g, applyCurvature(new THREE.LineBasicMaterial({ color: 0xffd060 })));
    this.highlight.visible = false;
    this.highlight.renderOrder = 5;
    const gm = applyCurvature(new THREE.MeshBasicMaterial({ map: world.atlas, transparent: true, opacity: 0.45, depthWrite: false, color: 0xffe0a0 }));
    this.ghost = new THREE.Mesh(new THREE.BoxGeometry(1.01, 1.01, 1.01), gm);
    this.ghost.visible = false;
    this.ghost.renderOrder = 4;
  }

  /** Point the ghost cube's UVs at one atlas tile. */
  private setGhostTile(t: number) {
    if (t === this.ghostTile) return;
    this.ghostTile = t;
    const uv = this.ghost.geometry.getAttribute('uv') as THREE.BufferAttribute;
    const u0 = (t % ATLAS_COLS) / ATLAS_COLS,
      v0 = Math.floor(t / ATLAS_COLS) / ATLAS_ROWS;
    for (let i = 0; i < uv.count; i++) {
      const fu = i % 2,
        fv = (i >> 1) % 2; // box face vertex order: (0,1),(1,1),(0,0),(1,0)
      uv.setXY(i, u0 + (fu ? 1 : 0) / ATLAS_COLS, v0 + (fv ? 1 : 0) / ATLAS_ROWS);
    }
    uv.needsUpdate = true;
  }

  get eye(): THREE.Vector3 {
    return new THREE.Vector3(this.pos.x, this.pos.y + EYE, this.pos.z);
  }

  forward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  private collides(x: number, y: number, z: number): boolean {
    return this.collideTop(x, y, z) !== -Infinity;
  }

  /** Highest collision top among the solid cells the body overlaps (-Infinity if free, +Infinity for no-step blocks). */
  private collideTop(x: number, y: number, z: number): number {
    const x0 = Math.floor(x - HALF_W),
      x1 = Math.floor(x + HALF_W);
    const y0 = Math.floor(y),
      y1 = Math.floor(y + HEIGHT_P - 0.001);
    const z0 = Math.floor(z - HALF_W),
      z1 = Math.floor(z + HALF_W);
    let top = -Infinity;
    for (let by = y0; by <= y1; by++)
      for (let bz = z0; bz <= z1; bz++)
        for (let bx = x0; bx <= x1; bx++) {
          const prop = !this.world.solidAt(bx, by, bz);
          if (prop && !this.extraSolid?.(bx, by, bz)) continue;
          const id = prop ? -1 : this.world.getBlock(bx, by, bz);
          const d = BLOCKS[id];
          const boxes = id >= 0 ? collisionBoxes(id) : FULL_CELL;
          for (const b of boxes) {
            const t = by + b.max[1];
            if (t <= y + 0.0005) continue; // standing on top of a low box (slab, stair step)
            if (by + b.min[1] >= y + HEIGHT_P) continue;
            if (bx + b.max[0] <= x - HALF_W || bx + b.min[0] >= x + HALF_W) continue;
            if (bz + b.max[2] <= z - HALF_W || bz + b.min[2] >= z + HALF_W) continue;
            top = Math.max(top, d?.noStep ? Infinity : t);
          }
        }
    return top;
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
      this.yaw -= (inp.mouseDX * 0.0024 * settings.sens) / this.zoom;
      this.pitch -= ((inp.mouseDY * 0.0024 * settings.sens) / this.zoom) * (settings.invertY ? -1 : 1);
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch));
    }
    if (!this.frozen) this.physics(dt);
    // ease the view up after an auto-step so stairs feel like a ramp, not a jolt
    const eyeY = this.pos.y + EYE;
    if (this.smoothEye === null || eyeY < this.smoothEye || eyeY - this.smoothEye > 1.2) this.smoothEye = eyeY;
    else this.smoothEye += (eyeY - this.smoothEye) * Math.min(1, dt * 18);
    this.camera.position.set(this.pos.x, this.smoothEye, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    // chase camera: pull back along the view line (and a little over the shoulder), stopping short of walls
    const want = this.thirdPerson && !this.frozen ? 4 : 0;
    this.camDist += (want - this.camDist) * Math.min(1, dt * 8);
    if (this.camDist > 0.05) {
      const back = this.forward().multiplyScalar(-1);
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const origin = this.camera.position.clone().addScaledVector(right, 0.55 * (this.camDist / 4)).add(new THREE.Vector3(0, 0.25 * (this.camDist / 4), 0));
      const hit = this.world.raycast(origin, back, this.camDist + 0.3);
      const d = hit ? Math.max(0.2, hit.dist - 0.3) : this.camDist;
      this.camera.position.copy(origin).addScaledVector(back, d);
    }
    const showBody = this.camDist > 0.8;
    this.body.root.visible = showBody;
    if (showBody) {
      this.body.root.position.copy(this.pos);
      this.body.root.rotation.y = this.yaw;
      this.body.animate(dt, this.onGround ? Math.hypot(this.vel.x, this.vel.z) : 0);
    }
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.fov = settings.fov / this.zoom;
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
    const lb = this.world.getBlock(this.pos.x, this.pos.y + 0.4, this.pos.z),
      lh = this.world.getBlock(this.pos.x, this.pos.y + 1.2, this.pos.z);
    this.onLadder = (lb > 0 && !!BLOCKS[lb]?.climbable) || (lh > 0 && !!BLOCKS[lh]?.climbable);
    if (this.onLadder && !this.inLiquid) {
      // climb: W or Space up, S / Shift down, otherwise cling and slide slowly
      const up = inp.down('Space') || inp.down('KeyW');
      const down = inp.down('KeyS') || inp.down('ControlLeft');
      const target = up ? 4 : down ? -4 : -0.6;
      this.vel.y += (target - this.vel.y) * Math.min(1, 12 * dt);
      this.vel.x *= 0.6;
      this.vel.z *= 0.6;
    } else if (this.inLiquid) {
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
          suit.jet = Math.max(0, suit.jet - dt * 0.35 * this.jetDrain);
        }
      }
    }
    if (this.onGround || this.onLadder) suit.jet = Math.min(1, suit.jet + dt * 0.5 / Math.max(0.25, this.jetDrain));
    this.vel.y = Math.max(-60, Math.min(this.gravityScale < 0 ? 5 : 60, this.vel.y));

    // axis-separated movement with 1-block auto step
    const p = this.pos;
    const nx = p.x + this.vel.x * dt;
    const tx = this.collideTop(nx, p.y, p.z);
    if (tx === -Infinity) p.x = nx;
    else if ((this.onGround || this.onLadder) && tx - p.y <= 1.01 && !this.collides(nx, tx + 0.001, p.z) && !this.collides(p.x, tx + 0.001, p.z)) {
      p.y = tx + 0.001;
      p.x = nx;
    } else this.vel.x = 0;
    const nz = p.z + this.vel.z * dt;
    const tz = this.collideTop(p.x, p.y, nz);
    if (tz === -Infinity) p.z = nz;
    else if ((this.onGround || this.onLadder) && tz - p.y <= 1.01 && !this.collides(p.x, tz + 0.001, nz) && !this.collides(p.x, tz + 0.001, p.z)) {
      p.y = tz + 0.001;
      p.z = nz;
    } else this.vel.z = 0;
    const ny = p.y + this.vel.y * dt;
    const falling = this.vel.y * Math.sign(this.gravityScale || 1) <= 0;
    if (!this.collides(p.x, ny, p.z)) {
      p.y = ny;
      this.onGround = false;
    } else {
      // snap flush against the block we hit (slabs: their collision top)
      const top = this.collideTop(p.x, ny, p.z);
      const snapped = this.vel.y < 0 ? (isFinite(top) && top <= p.y + 0.0005 + 1 ? top : Math.floor(ny) + 1) : Math.floor(ny + HEIGHT_P) - HEIGHT_P - 0.001;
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
    // third person: aim along the camera's view line so the crosshair is honest, but keep the reach from the suit
    const tp = this.camDist > 0.05;
    const aimFrom = tp ? this.camera.position.clone() : this.eye;
    const back = tp ? this.camera.position.distanceTo(this.eye) : 0;
    const hit = this.world.raycast(aimFrom, this.forward(), REACH + back);
    if (hit && tp) hit.dist = Math.max(0, hit.dist - back);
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
    this.updateGhost(hit);
    if (!inp.locked || !this.canEdit) return;

    // pick block (middle click)
    if (hit && inp.clicked(1)) {
      const item = itemOf(hit.block);
      if ((this.state.inventory[item] ?? 0) > 0) this.pin(item);
      else audio.play('error');
    }

    // mining
    if (hit && inp.held(0)) {
      const def = BLOCKS[hit.block];
      if (!this.mineTarget || this.mineTarget.x !== hit.x || this.mineTarget.y !== hit.y || this.mineTarget.z !== hit.z) {
        this.mineTarget = hit;
        this.mineProgress = 0;
      }
      if (def.hardness !== Infinity) {
        this.mineProgress += dt * (1 + TOOL_SPEED * (this.state.suit.tool ?? 0));
        if (Math.random() < dt * 10) audio.play('mine', 0.5, 0.9 + Math.random() * 0.3);
        const t = Math.min(1, this.mineProgress / def.hardness);
        const s = 1.004 - t * 0.5;
        this.highlight.scale.setScalar(s);
        if (this.mineProgress >= def.hardness) {
          this.world.setBlock(hit.x, hit.y, hit.z, B.AIR);
          // doors are two blocks: take the other half with it
          if (isDoorPart(hit.block)) {
            for (const dy of [-1, 1]) if (isDoorPart(this.world.getBlock(hit.x, hit.y + dy, hit.z))) this.world.setBlock(hit.x, hit.y + dy, hit.z, B.AIR);
          }
          this.onBreak?.(hit.block, hit.x, hit.y, hit.z);
          const drop = def.drops ?? itemOf(hit.block);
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

    // placing: click, or hold to repeat
    this.placeTimer -= dt;
    const shift = inp.down('ShiftLeft') || inp.down('ShiftRight');
    if (hit && inp.clicked(2) && isToggleable(hit.block) && !shift) {
      if (toggleDoor(this.world, hit.x, hit.y, hit.z)) audio.play('open');
      this.placeTimer = 0.35;
      return;
    }
    if (hit && this.hotbar.length && (inp.clicked(2) || (inp.held(2) && this.placeTimer <= 0))) {
      if (this.tryPlace(hit)) this.placeTimer = inp.clicked(2) ? 0.3 : 0.14;
      else if (inp.clicked(2)) this.placeTimer = 0.3;
    }
  }

  /** Block that would be placed against `hit` with the current selection (oriented), or 0. */
  placement(hit: RayHit): { id: number; x: number; y: number; z: number } | null {
    const item = this.hotbar[this.selected];
    if (item === undefined) return null;
    const x = hit.x + hit.nx,
      y = hit.y + hit.ny,
      z = hit.z + hit.nz;
    const id = orientBlock(item, yawToFacing(this.yaw), [hit.nx, hit.ny, hit.nz]);
    return { id, x, y, z };
  }

  private canPlaceAt(x: number, y: number, z: number, id: number): boolean {
    const cur = this.world.getBlock(x, y, z);
    if (!(cur === 0 || BLOCKS[cur]?.liquid)) return false;
    return !(BLOCKS[id].solid && this.occupies(x, y, z));
  }

  private tryPlace(hit: RayHit): boolean {
    const pl = this.placement(hit);
    if (!pl) return false;
    const item = this.hotbar[this.selected];
    const { id, x, y, z } = pl;
    if ((this.state.inventory[item] ?? 0) <= 0 || !this.canPlaceAt(x, y, z, id)) return false;
    const upper = isDoorPart(id) ? doorUpper(id) : 0;
    if (upper && !this.canPlaceAt(x, y + 1, z, upper)) return false;
    if (!this.world.setBlock(x, y, z, id)) return false;
    if (upper) this.world.setBlock(x, y + 1, z, upper);
    this.state.inventory[item]--;
    if (this.state.inventory[item] <= 0) delete this.state.inventory[item];
    this.state.stats.placed++;
    audio.play('place');
    this.onPlace?.(id, x, y, z);
    return true;
  }

  private updateGhost(hit: RayHit | null) {
    const pl = hit && this.canEdit ? this.placement(hit) : null;
    if (!pl || !this.canPlaceAt(pl.x, pl.y, pl.z, pl.id)) {
      this.ghost.visible = false;
      return;
    }
    const d = BLOCKS[pl.id];
    this.setGhostTile(d.tileSide ?? d.tile);
    this.ghost.visible = true;
    const tall = isDoorPart(pl.id);
    this.ghost.scale.set(1, tall ? 2 : 1, 1);
    this.ghost.position.set(pl.x + 0.5, pl.y + (tall ? 1 : 0.5), pl.z + 0.5);
  }

  /** Put an item at the front of the hotbar and select it (build menu / pick block). */
  pin(item: number) {
    const pins = (this.state.hotbarPins ??= []);
    const i = pins.indexOf(item);
    if (i >= 0) pins.splice(i, 1);
    pins.unshift(item);
    pins.length = Math.min(pins.length, 9);
    this.hotbarSig = '';
    this.refreshHotbar();
    this.selected = Math.max(0, this.hotbar.indexOf(item));
    this.hotbarSig = '';
    this.refreshHotbar();
  }

  private refreshHotbar() {
    const inv = this.state.inventory;
    const owned = (id: number) => id < 200 && BLOCKS[id]?.placeable && inv[id] > 0;
    const pins = (this.state.hotbarPins ?? []).filter(owned);
    const rest = Object.keys(inv)
      .map(Number)
      .filter((id) => owned(id) && !pins.includes(id))
      .sort((a, b) => a - b);
    const ids = [...pins, ...rest].slice(0, 9);
    const sig = ids.map((i) => i + ':' + inv[i]).join(',') + '|' + this.selected;
    if (sig === this.hotbarSig) return;
    const prevId = this.hotbar[this.selected];
    this.hotbar = ids;
    const keep = ids.indexOf(prevId);
    if (keep >= 0 && this.hotbarSig !== '') this.selected = keep;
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
