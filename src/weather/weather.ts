import * as THREE from 'three';
import { hash32, Rng } from '../core/rng';
import type { PlanetParams } from '../world/planet';
import { audio } from '../core/audio';

// Weather + suit hazards. Deterministic from planet seed and universe time:
// two players on the same world at the same time see the same storm.

export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'storm' | 'acid' | 'snow' | 'blizzard' | 'ash' | 'dust' | 'glitch';
export type HazardKind = 'none' | 'heat' | 'cold' | 'spores' | 'radiation' | 'acid' | 'flux' | 'vacuum' | 'errors';

export interface HazardReading {
  kind: HazardKind;
  level: number; // 0..1 (after shelter)
  raw: number;
}

const PERIOD = 150; // seconds per weather cell

interface WeatherLook {
  color: number;
  fall: number; // units/s downward
  drift: number;
  count: number;
  size: number;
  fogMul: number; // multiplies fog far distance
}

const LOOKS: Record<WeatherKind, WeatherLook> = {
  clear: { color: 0xffffff, fall: 0, drift: 0, count: 0, size: 2, fogMul: 1 },
  cloudy: { color: 0xffffff, fall: 0, drift: 0, count: 0, size: 2, fogMul: 0.85 },
  rain: { color: 0x9fc8ff, fall: 28, drift: 2, count: 1400, size: 2, fogMul: 0.7 },
  storm: { color: 0xb8d8ff, fall: 36, drift: 9, count: 2200, size: 2, fogMul: 0.5 },
  acid: { color: 0xa6ff3a, fall: 22, drift: 4, count: 1800, size: 3, fogMul: 0.55 },
  snow: { color: 0xffffff, fall: 3, drift: 2, count: 1600, size: 3, fogMul: 0.65 },
  blizzard: { color: 0xf0f8ff, fall: 6, drift: 18, count: 2600, size: 3, fogMul: 0.32 },
  ash: { color: 0xff7a2a, fall: 2, drift: 3, count: 1400, size: 2, fogMul: 0.5 },
  dust: { color: 0xd8a868, fall: 1, drift: 22, count: 2200, size: 3, fogMul: 0.35 },
  glitch: { color: 0xff3cf0, fall: -3, drift: 0, count: 900, size: 3, fogMul: 0.8 },
};

function tableFor(p: PlanetParams): [WeatherKind, number][] {
  switch (p.special ?? p.archetype) {
    case 'Frozen':
      return [['clear', 3], ['cloudy', 2], ['snow', 4], ['blizzard', 2]];
    case 'Ochre Desert':
      return [['clear', 6], ['dust', 3], ['storm', 1]];
    case 'Volcanic':
      return [['clear', 2], ['ash', 5], ['storm', 2]];
    case 'Fungal':
      return [['clear', 3], ['cloudy', 2], ['acid', 3], ['rain', 2]];
    case 'Rift-Torn':
      return [['clear', 3], ['acid', 3], ['storm', 2], ['glitch', 1]];
    case 'glitch':
      return [['glitch', 4], ['clear', 2], ['acid', 1]];
    case 'ringworld':
      return [['clear', 6], ['cloudy', 2], ['rain', 1]];
    case 'Coral':
      return [['clear', 3], ['rain', 4], ['storm', 2]];
    default:
      return [['clear', 5], ['cloudy', 2], ['rain', 3], ['storm', 1]];
  }
}

export function hazardKindFor(p: PlanetParams): HazardKind {
  if (p.special === 'glitch') return 'errors';
  if (p.special === 'ringworld') return 'vacuum';
  return (
    ({ Verdant: 'radiation', 'Ochre Desert': 'heat', Frozen: 'cold', Fungal: 'spores', Volcanic: 'heat', Crystal: 'radiation', Coral: 'spores', 'Rift-Torn': 'flux' } as Record<string, HazardKind>)[p.archetype] ?? 'none'
  );
}

/** Pure: which weather is active at a time (exported for tests). */
export function weatherAt(p: PlanetParams, time: number): { kind: WeatherKind; next: WeatherKind; blend: number } {
  const cell = Math.floor(time / PERIOD);
  const pick = (c: number) => {
    const r = new Rng(hash32('weather', p.seed, c));
    const t = tableFor(p);
    return r.weighted(
      t.map((x) => x[0]),
      t.map((x) => x[1]),
    );
  };
  const f = time / PERIOD - cell;
  return { kind: pick(cell), next: pick(cell + 1), blend: Math.max(0, (f - 0.85) / 0.15) };
}

export class Weather {
  readonly group = new THREE.Group();
  kind: WeatherKind = 'clear';
  intensity = 0; // 0..1 fade in/out
  readonly hazardKind: HazardKind;
  private points: THREE.Points;
  private pos: Float32Array;
  private mat: THREE.PointsMaterial;
  private aurora: THREE.Mesh;
  private auroraMat: THREE.ShaderMaterial;
  private auroraWorld: boolean;
  private lightningTimer = 4;
  private thunderQueue: number[] = [];
  flash = 0;
  private readonly N = 2600;
  private readonly BOX = 36;

  constructor(readonly params: PlanetParams) {
    this.hazardKind = hazardKindFor(params);
    this.pos = new Float32Array(this.N * 3);
    for (let i = 0; i < this.N * 3; i++) this.pos[i] = (Math.random() - 0.5) * this.BOX * 2;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.mat = new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.group.add(this.points);

    // Aurora: a few tall ribbons with animated pixel bands, additive
    this.auroraWorld = ['Frozen', 'Rift-Torn', 'Crystal'].includes(params.archetype) || params.special === 'glitch';
    const hue = new Rng(hash32('aurora', params.seed)).range(0.25, 0.85);
    this.auroraMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uAmt: { value: 0 }, uC1: { value: new THREE.Color().setHSL(hue, 0.9, 0.55) }, uC2: { value: new THREE.Color().setHSL(hue + 0.15, 0.9, 0.6) } },
      vertexShader: `varying vec2 vUv; uniform float uTime; void main(){ vUv=uv; vec3 p=position; p.z += sin(p.x*0.004 + uTime*0.2)*120.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);} `,
      fragmentShader: `varying vec2 vUv; uniform float uTime, uAmt; uniform vec3 uC1, uC2;
        void main(){ float x = floor(vUv.x*160.0)/160.0; float y = floor(vUv.y*24.0)/24.0;
          float band = 0.5+0.5*sin(x*40.0 + uTime*0.7 + sin(x*13.0 - uTime*0.4)*2.0);
          float fall = pow(1.0 - y, 1.5) * smoothstep(0.0, 0.15, y);
          float a = band * fall * uAmt;
          gl_FragColor = vec4(mix(uC1, uC2, y) * a, a); }`,
    });
    this.aurora = new THREE.Mesh(new THREE.PlaneGeometry(1600, 260, 64, 1), this.auroraMat);
    this.aurora.position.set(0, 330, -500);
    this.aurora.rotation.x = 0.25;
    this.aurora.frustumCulled = false;
    this.group.add(this.aurora);
  }

  /** daylight 0..1, camera position for particles. Returns fog multiplier. */
  update(dt: number, time: number, daylight: number, cam: THREE.Vector3, sheltered: boolean): number {
    const w = weatherAt(this.params, time);
    if (w.kind !== this.kind) {
      this.intensity = Math.max(0, this.intensity - dt * 0.5);
      if (this.intensity <= 0) this.kind = w.kind;
    } else this.intensity = Math.min(1, this.intensity + dt * 0.25);
    const look = LOOKS[this.kind];
    this.mat.color.setHex(look.color).multiplyScalar(this.kind === 'glitch' ? 1 : 0.22 + 0.78 * daylight); // rain and snow sink into the dark at night
    this.mat.size = look.size;
    this.mat.opacity = 0.85 * this.intensity;
    const active = Math.floor(look.count * this.intensity * (sheltered ? 0.25 : 1));
    const geom = this.points.geometry;
    geom.setDrawRange(0, active);
    // particles live in a box that follows the camera, wrapping
    const B = this.BOX,
      p = this.pos;
    const tt = time;
    for (let i = 0; i < active; i++) {
      const k = i * 3;
      p[k] += (look.drift + Math.sin(i + tt) * look.drift * 0.2) * dt;
      p[k + 1] -= look.fall * dt * (0.8 + (i % 5) * 0.08);
      p[k + 2] += Math.cos(i * 1.3 + tt * 0.5) * look.drift * 0.3 * dt;
      if (this.kind === 'glitch' && Math.random() < dt * 0.5) p[k] = (Math.random() - 0.5) * B * 2;
      for (let a = 0; a < 3; a++) {
        if (p[k + a] > B) p[k + a] -= B * 2;
        else if (p[k + a] < -B) p[k + a] += B * 2;
      }
    }
    geom.attributes.position.needsUpdate = true;
    this.points.position.copy(cam);

    // lightning
    this.flash = Math.max(0, this.flash - dt * 4);
    if ((this.kind === 'storm' || this.kind === 'acid') && this.intensity > 0.6) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.flash = 0.55 + Math.random() * 0.3;
        this.thunderQueue.push(0.4 + Math.random() * 1.6);
        this.lightningTimer = 3 + Math.random() * 9;
      }
    }
    this.thunderQueue = this.thunderQueue.filter((t, i, a) => {
      a[i] = t - dt;
      if (a[i] <= 0) {
        audio.play('thunder', 0.8, 0.8 + Math.random() * 0.4);
        return false;
      }
      return true;
    });

    // aurora: nights on cold/rift/crystal worlds, or any night during a glitch
    const night = 1 - Math.min(1, daylight * 2.5);
    this.auroraMat.uniforms.uTime.value = time;
    const target = (this.auroraWorld ? 1 : 0) * night * (this.kind === 'clear' || this.kind === 'cloudy' || this.kind === 'glitch' ? 1 : 0.3);
    this.auroraMat.uniforms.uAmt.value += (target * 0.9 - this.auroraMat.uniforms.uAmt.value) * Math.min(1, dt);
    this.aurora.visible = this.auroraMat.uniforms.uAmt.value > 0.01;
    this.aurora.position.set(cam.x, 330, cam.z - 500);

    return 1 - (1 - look.fogMul) * this.intensity;
  }

  get auroraActive() {
    return this.aurora.visible;
  }

  /** Suit hazard at this moment. */
  hazard(daylight: number, sheltered: boolean, inShip: boolean, riftZone: boolean): HazardReading {
    const k = this.hazardKind;
    let raw = 0;
    const storm = ['storm', 'acid', 'blizzard', 'ash', 'dust', 'glitch'].includes(this.kind) ? this.intensity : 0;
    switch (k) {
      case 'heat':
        raw = 0.15 + daylight * 0.45 + storm * 0.4;
        break;
      case 'cold':
        raw = 0.15 + (1 - daylight) * 0.45 + storm * 0.45;
        break;
      case 'spores':
        raw = 0.1 + storm * 0.6;
        break;
      case 'radiation':
        raw = daylight * 0.12 + storm * 0.5;
        break;
      case 'flux':
        raw = 0.2 + storm * 0.5;
        break;
      case 'errors':
        raw = 0.25 + storm * 0.4;
        break;
      case 'vacuum':
        raw = 0;
        break;
    }
    if (this.kind === 'acid') raw = Math.max(raw, 0.6 * this.intensity);
    if (riftZone) raw += 0.25;
    raw = Math.min(1, raw);
    let level = raw;
    if (sheltered) level *= 0.15;
    if (inShip) level = 0;
    const kind: HazardKind = this.kind === 'acid' && k !== 'flux' ? 'acid' : riftZone && k === 'none' ? 'flux' : k;
    return { kind, level, raw };
  }

  dispose() {
    this.points.geometry.dispose();
    this.mat.dispose();
    this.aurora.geometry.dispose();
    this.auroraMat.dispose();
  }
}

export const WEATHER_LABEL: Record<WeatherKind, string> = {
  clear: 'CLEAR',
  cloudy: 'OVERCAST',
  rain: 'RAIN',
  storm: 'ELECTRICAL STORM',
  acid: 'ACID RAIN',
  snow: 'SNOW',
  blizzard: 'BLIZZARD',
  ash: 'ASH STORM',
  dust: 'DUST STORM',
  glitch: 'REALITY FAULT',
};
