import * as THREE from 'three';
import type { PlanetParams } from '../world/planet';

// Orbital planet look. The surface keeps the terrain-derived texture (so what you see from orbit is where you
// land) and adds: a stepped day/night terminator, ocean glint, a night-side glow on lava worlds, an
// atmosphere rim, and shadows from a procedural cloud layer. Clouds are domain-warped noise sampled on a
// snapped grid over the sphere, so they come out as chunky pixel blobs that drift and change slowly.

const NOISE = /* glsl */ `
float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm3(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vn3(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
// raw cloud density for a unit direction in cloud space: snapped to a grid for the pixel look, warped for swirls
float cloudDensity(vec3 dir, float seed, float t) {
  vec3 q = floor(dir * 46.0) / 46.0;
  vec3 p = q * 3.2 + seed;
  vec2 w = vec2(fbm3(p + vec3(0.0, t * 0.02, 0.0)), fbm3(p + vec3(5.2, 1.3, t * 0.015)));
  float d = fbm3(p + vec3(w * 1.8, w.x - w.y) + vec3(t * 0.01, 0.0, 0.0));
  return d + (1.0 - abs(q.y)) * 0.06; // a little denser toward the equator
}
float cloudField(vec3 dir, float seed, float t, float cover) {
  float th = 0.62 - cover * 0.35;
  return step(th, cloudDensity(dir, seed, t));
}
vec3 rotY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
`;

export interface PlanetLook {
  surface: THREE.ShaderMaterial;
  clouds: THREE.ShaderMaterial | null;
  /** Per frame: world centre of the planet, cloud spin relative to the body, time. */
  update(center: THREE.Vector3, cloudAngle: number, time: number, clouds?: boolean): void;
}

const rgb = (c: [number, number, number]) => new THREE.Color(c[0] / 255, c[1] / 255, c[2] / 255);

export function planetCloudCover(p: PlanetParams): number {
  if (p.special === 'glitch' || p.special === 'ringworld') return 0;
  const wet = p.biomes.reduce((a, b) => a + b.wet, 0) / Math.max(1, p.biomes.length);
  return Math.min(0.45, (p.liquid === 'none' ? 0.06 : 0.16) + wet * 0.22);
}

export function makePlanetLook(p: PlanetParams, map: THREE.Texture, seed: number): PlanetLook {
  const cover = planetCloudCover(p);
  const liquidGlows = p.liquid === 'lava';
  const shared = {
    uCenter: { value: new THREE.Vector3() },
    uCloudAngle: { value: 0 },
    uTime: { value: 0 },
    uSeed: { value: (seed % 1000) * 0.731 },
    uCover: { value: cover },
  };
  const surface = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uMap: { value: map },
      uLiquid: { value: rgb(p.palette.liquid) },
      uSky: { value: rgb(p.palette.sky) },
      uGlow: { value: liquidGlows ? 1 : p.liquid === 'acid' ? 0.4 : 0 },
      uHasLiquid: { value: p.liquid === 'none' ? 0 : 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vW; varying vec3 vN;
      void main() {
        vUv = uv;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform vec3 uCenter, uLiquid, uSky; uniform float uCloudAngle, uTime, uSeed, uCover, uGlow, uHasLiquid;
      varying vec2 vUv; varying vec3 vW; varying vec3 vN;
      ${NOISE}
      void main() {
        vec3 tex = texture2D(uMap, vUv).rgb;
        vec3 n = normalize(vN);
        vec3 L = normalize(-uCenter); // the star sits at the origin
        vec3 V = normalize(cameraPosition - vW);
        float ndl = dot(n, L);
        // stepped terminator with a thin warm fringe
        float day = clamp(floor(clamp(ndl * 1.4 + 0.15, 0.0, 1.0) * 5.0 + 0.5) / 5.0, 0.0, 1.0);
        float fringe = (1.0 - smoothstep(0.0, 0.22, abs(ndl))) * 0.35;
        vec3 col = tex * (0.035 + day * 1.05) + tex * vec3(1.0, 0.55, 0.3) * fringe * step(-0.05, ndl);
        // oceans: liquid-coloured pixels get a hard sun glint
        float wet = uHasLiquid * (1.0 - smoothstep(0.06, 0.16, distance(tex, uLiquid)));
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(n, H), 0.0), 60.0) * step(0.0, ndl);
        col += vec3(1.0, 0.95, 0.85) * step(0.35, spec) * wet * 0.55;
        // cloud shadows, sampled a little toward the star so they fall beside their clouds
        if (uCover > 0.0) {
          vec3 dir = normalize(vW - uCenter);
          float sh = cloudField(rotY(normalize(dir + L * 0.025), -uCloudAngle), uSeed, uTime, uCover);
          col *= 1.0 - sh * 0.4 * day;
        }
        // night side: lava seas and acid pools glow
        float night = 1.0 - smoothstep(-0.05, 0.15, ndl);
        float hot = uGlow * wet * night;
        col += uLiquid * hot * (0.7 + 0.3 * step(0.5, fract(sin(dot(floor(vUv * 256.0), vec2(12.9, 78.2))) * 43758.5)));
        // atmosphere rim, brighter on the lit limb
        float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0);
        col += uSky * rim * (0.1 + 0.9 * smoothstep(-0.2, 0.4, ndl)) * 0.55;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  let clouds: THREE.ShaderMaterial | null = null;
  if (cover > 0) {
    clouds = new THREE.ShaderMaterial({
      uniforms: { ...shared, uTint: { value: rgb(p.palette.horizon).lerp(new THREE.Color(1, 1, 1), 0.75) } },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vW; varying vec3 vN;
        void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uCenter, uTint; uniform float uCloudAngle, uTime, uSeed, uCover;
        varying vec3 vW; varying vec3 vN;
        ${NOISE}
        void main() {
          vec3 dir = normalize(vW - uCenter);
          float d = cloudDensity(rotY(dir, -uCloudAngle), uSeed, uTime);
          float th = 0.62 - uCover * 0.35;
          if (d < th || uCover <= 0.0) discard;
          vec3 L = normalize(-uCenter);
          float ndl = dot(normalize(vN), L);
          float lit = clamp(floor(clamp(ndl * 1.5 + 0.2, 0.0, 1.0) * 4.0 + 0.5) / 4.0, 0.0, 1.0);
          // thick cores are brighter than thin edges
          float core = step(th + 0.06, d);
          vec3 col = uTint * (0.03 + lit * (0.85 + core * 0.2));
          col += vec3(1.0, 0.5, 0.25) * (1.0 - smoothstep(0.0, 0.25, abs(ndl))) * 0.25;
          gl_FragColor = vec4(col, 0.92);
          #include <colorspace_fragment>
        }`,
    });
  }
  return {
    surface,
    clouds,
    update(center, cloudAngle, time, clouds = true) {
      shared.uCover.value = clouds ? cover : 0;
      shared.uCenter.value.copy(center);
      shared.uCloudAngle.value = cloudAngle;
      shared.uTime.value = time;
    },
  };
}
