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
};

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
    vertexShader: /* glsl */ `
      ${CURVE_GLSL}
      attribute vec2 st;
      attribute vec3 info;
      attribute vec4 light;
      varying vec2 vSt;
      varying vec3 vInfo;
      varying vec4 vLight;
      varying float vDist;
      varying vec3 vNormalish;
      void main() {
        vSt = st;
        vInfo = info;
        vLight = light;
        vec4 wp = curveWorld(modelMatrix * vec4(position, 1.0));
        vDist = length(wp.xyz - cameraPosition);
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
      varying vec2 vSt;
      varying vec3 vInfo;
      varying vec4 vLight;
      varying float vDist;
      void main() {
        float tile = vInfo.x;
        vec2 cell = vec2(mod(tile, ${ATLAS_COLS}.0), floor(tile / ${ATLAS_COLS}.0));
        vec2 f = vec2(fract(vSt.x), 1.0 - fract(vSt.y));
        f = clamp(f, 0.001, 0.999);
        vec4 tex = texture2D(uAtlas, (cell + f) / vec2(${ATLAS_COLS}.0, ${ATLAS_ROWS}.0));
        if (tex.a < 0.05) discard;
        // flood-filled light: sky (scaled by daylight) + coloured block light, squared for a punchy falloff
        float sky = vLight.a * vLight.a;
        vec3 blk = vLight.rgb * vLight.rgb * 1.35;
        vec3 amb = vec3(sky * mix(0.18, 1.0, uDaylight)) * mix(vec3(1.0), uSunTint, 0.35);
        vec3 lit = max(amb, blk) + min(amb, blk) * 0.5 + 0.025;
        vec3 col = tex.rgb * vInfo.y * min(lit, vec3(1.35));
        if (vInfo.z > 0.5) col = tex.rgb * mix(1.0, 1.15, 1.0 - uDaylight);
        float fog = smoothstep(uFogNear, uFogFar, vDist);
        col = mix(col, uFogColor * mix(0.15, 1.0, uDaylight), fog);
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
