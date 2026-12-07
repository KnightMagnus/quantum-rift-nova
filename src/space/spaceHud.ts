import * as THREE from 'three';

// Overlay canvas for space: target brackets, off-screen arrows and a disc radar with elevation stalks.
// Drawn at 1/3 resolution and scaled up with hard pixels to match the renderer.

export interface Blip {
  pos: THREE.Vector3;
  color: string;
  label?: string;
  kind: 'body' | 'station' | 'ship' | 'star';
  selected?: boolean;
  hostile?: boolean;
  /** draw an on-screen marker */
  mark: boolean;
}

const PX = 3;

export class SpaceOverlay {
  readonly canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', imageRendering: 'pixelated', pointerEvents: 'none' });
    parent.appendChild(this.canvas);
    this.g = this.canvas.getContext('2d')!;
  }

  private fit() {
    const w = Math.max(1, Math.floor(innerWidth / PX)),
      h = Math.max(1, Math.floor(innerHeight / PX));
    if (w !== this.w || h !== this.h) {
      this.w = this.canvas.width = w;
      this.h = this.canvas.height = h;
    }
  }

  draw(cam: THREE.PerspectiveCamera, ship: THREE.Object3D, blips: Blip[], radarRange: number, extra: { lead?: THREE.Vector3 | null; warn?: string }) {
    this.fit();
    const g = this.g;
    const W = this.w,
      H = this.h;
    g.clearRect(0, 0, W, H);
    g.imageSmoothingEnabled = false;
    g.font = '6px monospace';
    g.textBaseline = 'top';
    const v = new THREE.Vector3();
    const camDir = new THREE.Vector3();
    cam.getWorldDirection(camDir);

    // --- markers ---
    for (const b of blips) {
      if (!b.mark && !b.selected) continue;
      v.copy(b.pos).project(cam);
      const behind = v.z > 1 || camDir.dot(_d.subVectors(b.pos, cam.position)) < 0;
      let sx = Math.round((v.x * 0.5 + 0.5) * W),
        sy = Math.round((-v.y * 0.5 + 0.5) * H);
      const on = !behind && sx >= 4 && sx < W - 4 && sy >= 4 && sy < H - 4;
      g.fillStyle = g.strokeStyle = b.color;
      if (on) {
        const s = b.selected ? 7 : 3;
        if (b.kind === 'ship' || b.selected) {
          // corner brackets
          g.fillRect(sx - s, sy - s, 3, 1);
          g.fillRect(sx - s, sy - s, 1, 3);
          g.fillRect(sx + s - 2, sy - s, 3, 1);
          g.fillRect(sx + s, sy - s, 1, 3);
          g.fillRect(sx - s, sy + s, 3, 1);
          g.fillRect(sx - s, sy + s - 2, 1, 3);
          g.fillRect(sx + s - 2, sy + s, 3, 1);
          g.fillRect(sx + s, sy + s - 2, 1, 3);
        } else if (b.kind === 'station') {
          g.fillRect(sx - 2, sy, 5, 1);
          g.fillRect(sx, sy - 2, 1, 5);
        } else {
          g.fillRect(sx - 1, sy - 1, 3, 1);
          g.fillRect(sx - 1, sy + 1, 3, 1);
          g.fillRect(sx - 1, sy, 1, 1);
          g.fillRect(sx + 1, sy, 1, 1);
        }
        if (b.label && (b.selected || b.kind !== 'ship')) g.fillText(b.label, sx + (b.selected ? 9 : 5), sy - 3);
      } else if (b.selected || b.hostile) {
        // clamp to an edge arrow
        let dx = v.x,
          dy = -v.y;
        if (behind) {
          dx = -dx;
          dy = -dy;
        }
        const m = Math.max(Math.abs(dx), Math.abs(dy)) || 1;
        sx = Math.round(W / 2 + (dx / m) * (W / 2 - 8));
        sy = Math.round(H / 2 + (dy / m) * (H / 2 - 8));
        g.save();
        g.translate(sx, sy);
        g.rotate(Math.atan2(dy, dx));
        g.fillRect(0, -1, 4, 3);
        g.fillRect(4, 0, 2, 1);
        g.restore();
      }
    }
    if (extra.lead) {
      v.copy(extra.lead).project(cam);
      if (v.z < 1) {
        const sx = Math.round((v.x * 0.5 + 0.5) * W),
          sy = Math.round((-v.y * 0.5 + 0.5) * H);
        g.strokeStyle = '#ff4f4f';
        g.strokeRect(sx - 1.5, sy - 1.5, 3, 3);
      }
    }

    // --- radar: tilted disc, bottom right ---
    const R = Math.min(34, Math.floor(H * 0.16));
    const cx = W - R - 8,
      cy = H - Math.round(R * 0.6) - 10;
    g.fillStyle = 'rgba(18,10,4,0.75)';
    g.beginPath();
    g.ellipse(cx, cy, R + 3, R * 0.55 + 3, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#a8661a';
    for (const k of [1, 0.5]) {
      g.beginPath();
      g.ellipse(cx, cy, R * k, R * 0.55 * k, 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = '#a8661a';
    g.fillRect(cx - R, cy, R * 2, 1);
    g.fillRect(cx, cy - Math.round(R * 0.55), 1, Math.round(R * 1.1));
    const inv = ship.quaternion.clone().invert();
    const order = blips.slice().sort((a, b) => (a.selected ? 1 : 0) - (b.selected ? 1 : 0));
    for (const b of order) {
      if (b.kind === 'star') continue;
      v.subVectors(b.pos, ship.position).applyQuaternion(inv); // ship local frame: +Z nose, -X is screen right
      const d = v.length();
      if (b.kind === 'ship' && d > radarRange) continue;
      // log-ish compression so near things spread out, far ones hug the rim
      const k = Math.min(1, Math.log10(1 + (d / radarRange) * 9));
      const s = d > 0 ? (k * R) / d : 0;
      const px = Math.round(cx - v.x * s);
      const pz = Math.round(cy - v.z * s * 0.55);
      const py = Math.round(Math.max(-R, Math.min(R, v.y * s * 0.8)));
      g.fillStyle = b.color;
      g.globalAlpha = 0.6;
      g.fillRect(px, Math.min(pz, pz - py), 1, Math.abs(py) + 1);
      g.globalAlpha = 1;
      const sz = b.selected ? 3 : b.kind === 'ship' ? 2 : 2;
      g.fillRect(px - (sz >> 1), pz - py - (sz >> 1), sz, sz);
    }
    if (extra.warn) {
      g.fillStyle = Math.floor(performance.now() / 300) % 2 ? '#ff4f4f' : '#7a1f1f';
      const tw = g.measureText(extra.warn).width;
      g.fillText(extra.warn, Math.round(W / 2 - tw / 2), Math.round(H * 0.22));
    }
  }

  dispose() {
    this.canvas.remove();
  }
}

const _d = new THREE.Vector3();
