import * as THREE from 'three';
import { ATLAS_COLS, ATLAS_ROWS } from '../core/blocks';

// Shared uniforms so every curved material on a planet bends the same way.
export const worldUniforms = {
  uCurve: { value: 0.0012 }, // horizon drop per block^2 (0 = flat, e.g. stations)
  uFogColor: { value: new THREE.Color(0.7, 0.8, 0.9) },
  uFogNear: { value: 60 },
  uFogFar: { value: 140 },
  uDaylight: { value: 1 }, // 0 night .. 1 noon
  uSunTint: { value: new THREE.Color(1, 1, 1) },
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) }, // toward the sun (moon is the opposite)
  uNightTint: { value: new THREE.Color(0.42, 0.52, 0.95) }, // moonlight colour
  uHasSun: { value: 1 }, // 0 inside stations: no directional light
  // cloud deck shadows: the sky sets these to match its cloud layer (cover 0 = no shadows)
  uCloudCover: { value: 0 },
  uCloudStorm: { value: 0 },
  uCloudSeed: { value: 0 },
  uCloudY: { value: 136 },
};

/** GLSL: the cloud deck's density field, shared by the sky's cloud layer and the ground shadows. */
export const CLOUD_GLSL = /* glsl */ `
uniform float uCloudSeed;
float cloudH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)) + uCloudSeed) * 43758.5453); }
float cloudN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cloudH(i), cloudH(i + vec2(1,0)), f.x), mix(cloudH(i + vec2(0,1)), cloudH(i + vec2(1,1)), f.x), f.y); }
float cloudDens(vec2 c){ return cloudN(c * 0.11) * 0.6 + cloudN(c * 0.31) * 0.3 + cloudN(c * 0.9) * 0.1; }
float cloudThreshold(float cover, float storm){ return 1.0 - mix(cover, 1.0, storm * 0.7) * 0.75; }
vec2 cloudCellAt(vec2 xz, float t){ return floor((xz + vec2(t * 2.2, t * 0.7)) / 8.0); }
`;

/** GLSL: bend world position around the camera to fake a planet's curvature. */
export const CURVE_GLSL = /* glsl */ `
uniform float uCurve;
vec4 curveWorld(vec4 wp) {
  vec2 d = wp.xz - cameraPosition.xz;
  wp.y -= dot(d, d) * uCurve;
  return wp;
}
`;

export function makeVoxelMaterial(atlas: THREE.Texture, transparent: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...worldUniforms, uAtlas: { value: atlas } },
    transparent,
    depthWrite: !transparent,
    side: transparent ? THREE.DoubleSide : THREE.FrontSide,
    defines: transparent ? { TRANSPARENT_PASS: 1 } : {},
    vertexShader: /* glsl */ `
      ${CURVE_GLSL}
      attribute vec2 st;
      attribute vec3 info;
      attribute vec4 light;
      varying vec2 vSt;
      varying vec3 vInfo;
      varying vec4 vLight;
      varying float vDist;
      varying vec3 vWorld;
      varying vec3 vView;
      void main() {
        vSt = st;
        vInfo = info;
        vLight = light;
        vec4 w0 = modelMatrix * vec4(position, 1.0);
        vWorld = w0.xyz;
        vec4 wp = curveWorld(w0);
        vView = wp.xyz - cameraPosition;
        vDist = length(vView);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uDaylight;
      uniform vec3 uSunTint;
      uniform vec3 uSunDir;
      uniform vec3 uNightTint;
      uniform float uHasSun;
      uniform float uTime;
      uniform float uCloudCover;
      uniform float uCloudStorm;
      uniform float uCloudY;
      ${CLOUD_GLSL}
      varying vec2 vSt;
      varying vec3 vInfo;
      varying vec4 vLight;
      varying float vDist;
      varying vec3 vWorld;
      varying vec3 vView;
      float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        float tile = vInfo.x;
        vec2 cell = vec2(mod(tile, ${ATLAS_COLS}.0), floor(tile / ${ATLAS_COLS}.0));
        vec2 f = vec2(fract(vSt.x), 1.0 - fract(vSt.y));
        f = clamp(f, 0.001, 0.999);
        vec4 tex = texture2D(uAtlas, (cell + f) / vec2(${ATLAS_COLS}.0, ${ATLAS_ROWS}.0));
        if (tex.a < 0.05) discard;
        // flat face normal from screen derivatives: every block face gets one hard light value
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        vec3 sunD = normalize(uSunDir);
        float sunLam = max(dot(n, sunD), 0.0);
        float moonLam = max(dot(n, -sunD), 0.0);
        // sky light: bright sun-facing faces by day, a cold dim moonlight at night
        float sky = vLight.a * vLight.a;
        vec3 sunCol = mix(vec3(1.0), uSunTint, 0.35);
        // cloud shadow: follow the ray toward the sun up to the cloud deck and test the same cells the sky draws
        float shade = 0.0;
        if (uCloudCover > 0.0 && sunD.y > 0.08 && vWorld.y < uCloudY) {
          vec2 hit = vWorld.xz + sunD.xz * ((uCloudY - vWorld.y) / sunD.y);
          shade = step(cloudThreshold(uCloudCover, uCloudStorm), cloudDens(cloudCellAt(hit, uTime)));
        }
        vec3 dayAmb = sunCol * (0.78 + 0.34 * sunLam * uHasSun);
        vec3 nightAmb = uNightTint * (0.05 + 0.07 * moonLam * uHasSun);
        float d = mix(uDaylight, 1.0, 1.0 - uHasSun);
        vec3 amb = sky * mix(nightAmb, dayAmb, d);
        // golden hour: warm the sun side, cool the shadow side
        float dusk = (1.0 - abs(d * 2.0 - 1.0)) * uHasSun;
        amb *= mix(vec3(1.0), mix(vec3(0.8, 0.85, 1.05), vec3(1.25, 0.95, 0.7), sunLam), dusk * 0.6);
        vec3 blk = vLight.rgb * vLight.rgb * 1.45;
        vec3 lit = max(amb, blk) + min(amb, blk) * 0.5 + 0.012;
        vec3 col = tex.rgb * vInfo.y * min(lit, vec3(1.4));
        // shadowed ground loses most of its direct sun; lamps and glowing blocks are untouched
        col *= 1.0 - shade * d * (0.22 + 0.2 * sunLam) * (1.0 - max(max(blk.r, blk.g), blk.b) * 0.6);
        if (vInfo.z > 0.5) col = tex.rgb * mix(1.05, 1.25, 1.0 - d);
        #ifdef TRANSPARENT_PASS
        // liquid / glass tops: pixel shimmer and a hard sun glint
        if (n.y > 0.5) {
          vec2 q = floor(vWorld.xz * 4.0);
          float w = hash2(q + floor(uTime * 3.0 + hash2(q) * 4.0));
          col *= 0.92 + 0.16 * step(0.82, w);
          vec3 vd = normalize(vView);
          float spec = pow(max(dot(reflect(vd, n), sunD), 0.0), 48.0) * d * uHasSun;
          col += sunCol * step(0.5, spec + w * 0.25 * spec) * 0.6;
        }
        #endif
        // fog with sun inscatter: haze glows toward the sun, sinks to deep blue at night
        vec3 vd = normalize(vView);
        float fog = smoothstep(uFogNear, uFogFar, vDist);
        float scatter = pow(max(dot(vd, sunD), 0.0), 6.0) * uHasSun;
        vec3 fogDay = mix(uFogColor, uFogColor * 0.6 + sunCol * 0.55, scatter * 0.7);
        vec3 fogNight = uFogColor * 0.03 + uNightTint * 0.02;
        vec3 fogC = mix(fogNight, fogDay, d);
        col = mix(col, fogC, fog);
        gl_FragColor = vec4(col, tex.a);
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Patch any built-in material (Lambert/Basic/Standard) so it curves with the planet and fogs like the terrain.
 * Use this for creatures, ships and props placed on a planet surface.
 */
export function applyCurvature<T extends THREE.Material>(mat: T): T {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCurve = worldUniforms.uCurve;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + CURVE_GLSL)
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        mvPosition = viewMatrix * curveWorld(modelMatrix * mvPosition);
        gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  mat.customProgramCacheKey = () => 'curved';
  return mat;
}
