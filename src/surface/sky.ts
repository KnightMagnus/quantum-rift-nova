import * as THREE from 'three';
import { Rng, hash32 } from '../core/rng';
import type { PlanetPalette } from '../world/planet';
import { CURVE_GLSL, worldUniforms } from '../world/voxelMaterial';
import { quality } from '../core/quality';

// Sky dome for planet surfaces: banded gradient with sun glow, blocky sun and moon, twinkling stars,
// a drifting layer of chunky voxel clouds, and the other bodies of the system hanging in the sky.

const CLOUD_Y = 136; // world height of the cloud deck (just under the climb-to-orbit line)

const c3 = (c: [number, number, number]) => new THREE.Color(c[0] / 255, c[1] / 255, c[2] / 255);

export interface SkyBody {
  color: [number, number, number];
  size: number; // angular size-ish (units at radius 1200)
  dir: THREE.Vector3; // fixed direction on the sky (rotates with the day)
  ring?: boolean;
}

export class Sky {
  readonly group = new THREE.Group();
  private domeMat: THREE.ShaderMaterial;
  private stars: THREE.Points;
  private starMat: THREE.ShaderMaterial;
  private sun: THREE.Mesh;
  private moon: THREE.Mesh;
  private clouds: THREE.Mesh | null = null;
  private cloudMat: THREE.ShaderMaterial | null = null;
  private bodies: THREE.Mesh[] = [];
  private bodyDirs: THREE.Vector3[] = [];
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  daylight = 1;
  private tilt: number;

  constructor(pal: PlanetPalette, seed: number, others: SkyBody[], starColor = '#fff4ea', cloudCover = 0.45) {
    const r = new Rng(hash32('sky', seed));
    this.tilt = r.range(-0.5, 0.5);
    this.domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: c3(pal.sky) },
        uHorizon: { value: c3(pal.horizon) },
        uNight: { value: new THREE.Color(0.006, 0.008, 0.026) },
        uNightHorizon: { value: new THREE.Color(0.02, 0.03, 0.07) },
        uSunDir: { value: this.sunDir },
        uSunCol: { value: c3(pal.sun) },
        uDay: { value: 1 },
        uStorm: { value: 0 },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
      fragmentShader: `varying vec3 vDir; uniform vec3 uZenith, uHorizon, uNight, uNightHorizon, uSunCol; uniform vec3 uSunDir; uniform float uDay, uStorm;
        float q(float v, float n) { return floor(v * n) / n; } // stepped = pixel-art bands
        void main(){
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.2, 1.0);
          float band = q(pow(1.0 - max(h, 0.0), 2.0), 10.0);
          vec3 day = mix(uZenith, uHorizon, band);
          vec3 grey = vec3(dot(day, vec3(0.33)));
          day = mix(day, grey * 0.7, uStorm);
          vec3 night = mix(uNight, uNightHorizon, q(pow(1.0 - max(h, 0.0), 4.0), 6.0));
          float toSun = max(0.0, dot(d, normalize(uSunDir)));
          // sunrise / sunset band that hugs the horizon on the sun side
          float low = pow(max(0.0, 1.0 - abs(uSunDir.y) * 3.0), 2.0);
          float sunset = low * pow(toSun, 1.5) * (1.0 - max(h, 0.0));
          vec3 col = mix(night, day, uDay);
          col += vec3(1.0, 0.45, 0.2) * q(sunset, 5.0) * 0.55 * (1.0 - uStorm);
          // sun glow in hard rings
          float glow = q(pow(toSun, 24.0), 4.0) * 0.35 + q(pow(toSun, 220.0), 2.0) * 0.4;
          col += uSunCol * glow * max(uDay, 0.25) * (1.0 - uStorm * 0.8);
          if (h < 0.0) col *= 0.8;
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 24, 12), this.domeMat);
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this.group.add(dome);

    // stars
    const N = 900;
    const sp = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = r.next() * 2 - 1,
        a = r.next() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      sp[i * 3] = Math.cos(a) * s * 1400;
      sp[i * 3 + 1] = u * 1400;
      sp[i * 3 + 2] = Math.sin(a) * s * 1400;
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const tw = new Float32Array(N);
    for (let i = 0; i < N; i++) tw[i] = r.next();
    sg.setAttribute('tw', new THREE.BufferAttribute(tw, 1));
    this.starMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { opacity: { value: 1 }, uTime: worldUniforms.uTime },
      vertexShader: `attribute float tw; varying float vB; uniform float uTime;
        void main(){ vB = tw; gl_PointSize = tw > 0.93 ? 3.0 : 2.0; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
      fragmentShader: `varying float vB; uniform float opacity, uTime;
        void main(){
          float t = step(0.5, fract(sin(vB * 91.7 + floor(uTime * 2.0 + vB * 7.0)) * 43758.5));
          float b = mix(0.45, 1.0, vB) * mix(0.6, 1.0, t);
          vec3 c = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.75), fract(vB * 13.0));
          gl_FragColor = vec4(c * b, opacity);
        }`,
    });
    this.stars = new THREE.Points(sg, this.starMat);
    this.stars.renderOrder = -9;
    this.stars.frustumCulled = false;
    this.group.add(this.stars);

    // sun: a chunky square, as all good suns should be
    const sunMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(starColor), depthWrite: false, fog: false });
    this.sun = new THREE.Mesh(new THREE.PlaneGeometry(110, 110), sunMat);
    this.sun.renderOrder = -8;
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(190, 190), new THREE.MeshBasicMaterial({ color: new THREE.Color(starColor), transparent: true, opacity: 0.25, depthWrite: false }));
    halo.position.z = -1;
    this.sun.add(halo);
    this.group.add(this.sun);

    // moon: opposite the sun, pale with dark pixel craters
    const mc = document.createElement('canvas');
    mc.width = mc.height = 16;
    const mx = mc.getContext('2d')!;
    mx.fillStyle = '#d8dce8';
    mx.fillRect(2, 0, 12, 16);
    mx.fillRect(0, 2, 16, 12);
    mx.fillRect(1, 1, 14, 14);
    mx.fillStyle = '#9aa0b8';
    for (let i = 0; i < 7; i++) {
      const cx = 2 + Math.floor(r.next() * 11),
        cy = 2 + Math.floor(r.next() * 11),
        cs = 1 + Math.floor(r.next() * 3);
      mx.fillRect(cx, cy, cs, cs);
    }
    const mt = new THREE.CanvasTexture(mc);
    mt.magFilter = mt.minFilter = THREE.NearestFilter;
    mt.colorSpace = THREE.SRGBColorSpace;
    this.moon = new THREE.Mesh(new THREE.PlaneGeometry(70, 70), new THREE.MeshBasicMaterial({ map: mt, transparent: true, depthWrite: false, fog: false }));
    this.moon.renderOrder = -8;
    this.group.add(this.moon);

    if (cloudCover > 0.02) this.makeClouds(pal, seed, cloudCover);

    for (const b of others) {
      const m = new THREE.Mesh(
        new THREE.CircleGeometry(b.size, 10),
        new THREE.MeshBasicMaterial({ color: c3(b.color), depthWrite: false, transparent: true }),
      );
      m.renderOrder = -7;
      if (b.ring) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(b.size * 1.4, b.size * 1.9, 16), new THREE.MeshBasicMaterial({ color: 0xd8c8a0, side: THREE.DoubleSide, transparent: true, opacity: 0.7, depthWrite: false }));
        ring.rotation.x = 1.1;
        m.add(ring);
      }
      this.bodies.push(m);
      this.bodyDirs.push(b.dir.clone().normalize());
      this.group.add(m);
    }
  }

  /** A flat deck of blocky clouds: 8-block cells, thresholded noise, lit tops and dark undersides, bent with the planet. */
  private makeClouds(pal: PlanetPalette, seed: number, cover: number) {
    this.cloudMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uCurve: worldUniforms.uCurve,
        uTime: worldUniforms.uTime,
        uDaylight: worldUniforms.uDaylight,
        uSunDir: { value: this.sunDir },
        uSunCol: { value: c3(pal.sun) },
        uFogColor: worldUniforms.uFogColor,
        uNightTint: worldUniforms.uNightTint,
        uCover: { value: cover },
        uStorm: { value: 0 },
        uSeed: { value: (seed % 997) * 1.37 },
      },
      vertexShader: `${CURVE_GLSL}
        varying vec3 vW; varying float vDist;
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          vec4 c = curveWorld(w);
          vDist = length(c.xz - cameraPosition.xz);
          gl_Position = projectionMatrix * viewMatrix * c;
        }`,
      fragmentShader: `varying vec3 vW; varying float vDist;
        uniform float uTime, uDaylight, uCover, uStorm, uSeed; uniform vec3 uSunDir, uSunCol, uFogColor, uNightTint;
        float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hh(i), hh(i + vec2(1,0)), f.x), mix(hh(i + vec2(0,1)), hh(i + vec2(1,1)), f.x), f.y); }
        float dens(vec2 c){ return vn(c * 0.11) * 0.6 + vn(c * 0.31) * 0.3 + vn(c * 0.9) * 0.1; }
        void main(){
          vec2 p = vW.xz + vec2(uTime * 2.2, uTime * 0.7);
          vec2 cell = floor(p / 8.0);
          float th = 1.0 - mix(uCover, 1.0, uStorm * 0.7) * 0.75;
          if (dens(cell) < th) discard;
          // edge cells read as the cloud's side: a darker rim gives the slabs some thickness
          float edge = 0.0;
          if (dens(cell + vec2(0.0, 1.0)) < th || dens(cell + vec2(1.0, 0.0)) < th) edge = 1.0;
          bool below = cameraPosition.y < vW.y;
          vec3 sun = mix(vec3(1.0), uSunCol, 0.3);
          vec3 day = mix(vec3(1.0), vec3(0.62, 0.64, 0.7), uStorm) * (below ? 0.82 : 1.0) * (1.0 - edge * 0.18);
          float dusk = (1.0 - abs(uDaylight * 2.0 - 1.0));
          day *= mix(vec3(1.0), vec3(1.2, 0.8, 0.6), dusk * 0.7);
          vec3 night = uNightTint * 0.07 * (1.0 - edge * 0.3);
          vec3 col = mix(night, day * sun, uDaylight);
          float fade = 1.0 - smoothstep(380.0, 620.0, vDist);
          col = mix(mix(uFogColor * 0.05, uFogColor, uDaylight), col, fade);
          gl_FragColor = vec4(col, 0.92 * fade);
        }`,
    });
    const g = new THREE.PlaneGeometry(1400, 1400, 28, 28);
    g.rotateX(-Math.PI / 2);
    this.clouds = new THREE.Mesh(g, this.cloudMat);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = 2;
  }

  /** The cloud deck lives in world space, not on the dome: add it to the scene next to the sky group. */
  get cloudLayer(): THREE.Object3D | null {
    return this.clouds;
  }

  /** dayPhase: 0..1 over a full day. storm: 0..1 greys the sky. */
  update(cam: THREE.Camera, dayPhase: number, storm: number) {
    this.group.position.copy(cam.position);
    const a = dayPhase * Math.PI * 2;
    this.sunDir.set(Math.cos(a), Math.sin(a), this.tilt).normalize();
    this.daylight = THREE.MathUtils.smoothstep(this.sunDir.y, -0.12, 0.28);
    this.domeMat.uniforms.uDay.value = this.daylight;
    this.domeMat.uniforms.uStorm.value = storm;
    this.starMat.uniforms.opacity.value = Math.max(0, 1 - this.daylight * 1.6) * (1 - storm * 0.8);
    this.stars.rotation.z = a;
    this.sun.position.copy(this.sunDir).multiplyScalar(1200);
    this.sun.lookAt(cam.position);
    this.moon.position.copy(this.sunDir).multiplyScalar(-1200);
    this.moon.lookAt(cam.position);
    (this.moon.material as THREE.MeshBasicMaterial).opacity = Math.max(0.15, 1 - this.daylight * 0.8);
    if (this.clouds && this.cloudMat) {
      // snap to 8-block steps so the cell grid stays put while the deck follows the camera
      this.clouds.position.set(Math.floor(cam.position.x / 8) * 8, CLOUD_Y, Math.floor(cam.position.z / 8) * 8);
      this.cloudMat.uniforms.uStorm.value = storm;
      this.clouds.visible = quality.high;
    }
    (this.sun.material as THREE.MeshBasicMaterial).transparent = true;
    (this.sun.material as THREE.MeshBasicMaterial).opacity = 1 - storm * 0.7;
    const rot = new THREE.Matrix4().makeRotationZ(a * 0.97);
    this.bodies.forEach((m, i) => {
      const d = this.bodyDirs[i].clone().applyMatrix4(rot);
      m.position.copy(d).multiplyScalar(1250);
      m.lookAt(cam.position);
      (m.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.65 * (1 - this.daylight * 0.6);
      m.visible = d.y > -0.1;
    });
  }

  dispose() {
    this.clouds?.removeFromParent();
    this.clouds?.geometry.dispose();
    this.cloudMat?.dispose();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    });
  }
}
