import * as THREE from 'three';

// Pixel renderer: draw the 3D scene into a low-res target, then upscale with hard pixels,
// a 4x4 Bayer ordered dither and a per-channel palette crush. That's the whole "8-bit" look.

export class PixelRenderer {
  readonly gl: THREE.WebGLRenderer;
  private target: THREE.WebGLRenderTarget;
  private post: THREE.ShaderMaterial;
  private postScene = new THREE.Scene();
  private postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  pixelSize = 3;
  readonly uniforms = {
    tScene: { value: null as THREE.Texture | null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uLevels: { value: 20 },
    uDither: { value: 0.6 },
    uFlash: { value: 0 }, // white flash (atmospheric entry)
    uTint: { value: new THREE.Color(1, 1, 1) },
    uTintAmt: { value: 0 },
    uScan: { value: 0.12 }, // CRT scanline strength
    uGlitch: { value: 0 }, // glitch planets / black hole lensing
    uTime: { value: 0 },
  };

  constructor(readonly canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(1);
    this.target = new THREE.WebGLRenderTarget(1, 1, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, depthBuffer: true });
    this.post = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tScene;
        uniform vec2 uRes;
        uniform float uLevels, uDither, uFlash, uTintAmt, uScan, uGlitch, uTime;
        uniform vec3 uTint;
        varying vec2 vUv;
        float bayer(vec2 p) {
          int x = int(mod(p.x, 4.0)), y = int(mod(p.y, 4.0));
          int i = x + y * 4;
          float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
          return m[i] / 16.0 - 0.5;
        }
        float h(float n){ return fract(sin(n) * 43758.5453); }
        void main() {
          vec2 uv = vUv;
          if (uGlitch > 0.0) {
            float row = floor(uv.y * uRes.y / 6.0);
            float g = step(1.0 - uGlitch * 0.35, h(row + floor(uTime * 12.0)));
            uv.x += g * (h(row * 3.1 + uTime) - 0.5) * 0.08 * uGlitch;
          }
          vec2 px = floor(uv * uRes);
          vec3 c = texture2D(tScene, (px + 0.5) / uRes).rgb;
          if (uGlitch > 0.0) {
            c.r = texture2D(tScene, (px + vec2(uGlitch * 2.0, 0.0) + 0.5) / uRes).r;
          }
          c = mix(c, c * uTint, uTintAmt);
          // ordered dither + palette crush, in sRGB-ish space so steps look even
          vec3 s = pow(max(c, 0.0), vec3(1.0 / 2.2));
          s += bayer(px) * uDither / uLevels;
          s = floor(s * uLevels + 0.5) / uLevels;
          s *= 1.0 - uScan * step(0.5, mod(px.y, 2.0)) * 0.5;
          s = mix(s, vec3(1.0), uFlash);
          gl_FragColor = vec4(clamp(s, 0.0, 1.0), 1.0);
        }
      `,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.post);
    quad.frustumCulled = false;
    this.postScene.add(quad);
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const w = innerWidth,
      h = innerHeight;
    this.gl.setSize(w, h);
    const lw = Math.max(1, Math.floor(w / this.pixelSize)),
      lh = Math.max(1, Math.floor(h / this.pixelSize));
    this.target.setSize(lw, lh);
    this.uniforms.uRes.value.set(lw, lh);
  }

  get aspect() {
    return innerWidth / innerHeight;
  }

  render(scene: THREE.Scene, camera: THREE.Camera) {
    this.gl.setRenderTarget(this.target);
    this.gl.render(scene, camera);
    this.gl.setRenderTarget(null);
    this.uniforms.tScene.value = this.target.texture;
    this.gl.render(this.postScene, this.postCam);
  }
}
