import * as THREE from 'three';
import { Rng, hash32 } from '../core/rng';
import type { PlanetPalette } from '../world/planet';

// Sky dome for planet surfaces: gradient, blocky sun, starfield, and other bodies of the system hanging in the sky.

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
  private starMat: THREE.PointsMaterial;
  private sun: THREE.Mesh;
  private bodies: THREE.Mesh[] = [];
  private bodyDirs: THREE.Vector3[] = [];
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  daylight = 1;
  private tilt: number;

  constructor(pal: PlanetPalette, seed: number, others: SkyBody[], starColor = '#fff4ea') {
    const r = new Rng(hash32('sky', seed));
    this.tilt = r.range(-0.5, 0.5);
    this.domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: c3(pal.sky) },
        uHorizon: { value: c3(pal.horizon) },
        uNight: { value: new THREE.Color(0.02, 0.02, 0.06) },
        uSunDir: { value: this.sunDir },
        uSunCol: { value: c3(pal.sun) },
        uDay: { value: 1 },
        uStorm: { value: 0 },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
      fragmentShader: `varying vec3 vDir; uniform vec3 uZenith, uHorizon, uNight, uSunCol; uniform vec3 uSunDir; uniform float uDay, uStorm;
        void main(){
          float h = clamp(vDir.y, -0.2, 1.0);
          float band = floor(pow(1.0 - max(h, 0.0), 2.0) * 10.0) / 10.0; // stepped gradient = pixel-art sky
          vec3 day = mix(uZenith, uHorizon, band);
          vec3 grey = vec3(dot(day, vec3(0.33)));
          day = mix(day, grey * 0.7, uStorm);
          float sunset = pow(max(0.0, 1.0 - abs(uSunDir.y) * 3.0), 2.0) * max(0.0, dot(normalize(vDir.xz + 0.0001), normalize(uSunDir.xz + 0.0001))) * (1.0 - h);
          vec3 col = mix(uNight, day, uDay) + uSunCol * sunset * 0.5 * (1.0 - uStorm);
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
    this.starMat = new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, color: 0xffffff, transparent: true, depthWrite: false });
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

  /** dayPhase: 0..1 over a full day. storm: 0..1 greys the sky. */
  update(cam: THREE.Camera, dayPhase: number, storm: number) {
    this.group.position.copy(cam.position);
    const a = dayPhase * Math.PI * 2;
    this.sunDir.set(Math.cos(a), Math.sin(a), this.tilt).normalize();
    this.daylight = THREE.MathUtils.smoothstep(this.sunDir.y, -0.12, 0.28);
    this.domeMat.uniforms.uDay.value = this.daylight;
    this.domeMat.uniforms.uStorm.value = storm;
    this.starMat.opacity = Math.max(0, 1 - this.daylight * 1.6) * (1 - storm * 0.8);
    this.stars.rotation.z = a;
    this.sun.position.copy(this.sunDir).multiplyScalar(1200);
    this.sun.lookAt(cam.position);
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
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    });
  }
}
