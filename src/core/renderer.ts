import * as THREE from 'three';
import { quality } from './quality';

// Pixel renderer: draw the 3D scene into a low-res target, then upscale with hard pixels,
// a 4x4 Bayer ordered dither and a per-channel palette crush. That's the whole "8-bit" look.
// On top: a small glow pass (bright pixels blurred at half the low resolution, then dithered
// back in, so halos come out as stippled pixel rings rather than smooth bloom), a gentle colour
// grade and a vignette.

export class PixelRenderer {
  readonly gl: THREE.WebGLRenderer;
  private target: THREE.WebGLRenderTarget;
  private post: THREE.ShaderMaterial;
  private postScene = new THREE.Scene();
  private postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private glowA: THREE.WebGLRenderTarget;
  private glowB: THREE.WebGLRenderTarget;
  private bright: THREE.ShaderMaterial;
  private blur: THREE.ShaderMaterial;
  private fxQuad: THREE.Mesh;
  private fxScene = new THREE.Scene();
  /** Glow on/off (F4 toggles graphics quality). */
  glow = true;
  /** Screen pixels per rendered pixel: 2 on high quality, 3 on low (F4). */
  get pixelSize() {
    return quality.high ? 2 : 3;
  }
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
    tGlow: { value: null as THREE.Texture | null },
    uGlow: { value: 0.85 },
    uVignette: { value: 0.35 },
    uSat: { value: 1.12 },
    uContrast: { value: 1.06 },
  };

  constructor(readonly canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(1);
    this.target = new THREE.WebGLRenderTarget(1, 1, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, depthBuffer: true });
    const gopt = { magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, depthBuffer: false, type: THREE.HalfFloatType };
    this.glowA = new THREE.WebGLRenderTarget(1, 1, gopt);
    this.glowB = new THREE.WebGLRenderTarget(1, 1, gopt);
    const vs = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
    this.bright = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uThresh: { value: 0.85 } },
      depthTest: false,
      depthWrite: false,
      vertexShader: vs,
      fragmentShader: `uniform sampler2D tSrc; uniform float uThresh; varying vec2 vUv;
        void main(){ vec3 c = texture2D(tSrc, vUv).rgb; float l = max(c.r, max(c.g, c.b));
          gl_FragColor = vec4(c * smoothstep(uThresh, uThresh + 0.35, l), 1.0); }`,
    });
    this.blur = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2(1, 0) } },
      depthTest: false,
      depthWrite: false,
      vertexShader: vs,
      fragmentShader: `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
        void main(){
          vec3 c = texture2D(tSrc, vUv).rgb * 0.227;
          c += (texture2D(tSrc, vUv + uDir * 1.38).rgb + texture2D(tSrc, vUv - uDir * 1.38).rgb) * 0.316;
          c += (texture2D(tSrc, vUv + uDir * 3.23).rgb + texture2D(tSrc, vUv - uDir * 3.23).rgb) * 0.07;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.fxQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bright);
    this.fxQuad.frustumCulled = false;
    this.fxScene.add(this.fxQuad);
    this.post = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tScene;
        uniform vec2 uRes;
        uniform sampler2D tGlow;
        uniform float uLevels, uDither, uFlash, uTintAmt, uScan, uGlitch, uTime, uGlow, uVignette, uSat, uContrast;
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
          c += texture2D(tGlow, (px + 0.5) / uRes).rgb * uGlow;
          c = mix(c, c * uTint, uTintAmt);
          // grade: a touch more saturation and contrast, highlights roll off instead of clipping flat
          float luma = dot(c, vec3(0.299, 0.587, 0.114));
          c = mix(vec3(luma), c, uSat);
          c = c / (1.0 + max(c - 1.0, 0.0) * 0.5);
          // vignette in whole low-res pixels
          vec2 vq = (px + 0.5) / uRes - 0.5;
          c *= 1.0 - uVignette * smoothstep(0.25, 0.75, dot(vq, vq) * 2.2);
          // ordered dither + palette crush, in sRGB-ish space so steps look even
          vec3 s = pow(max(c, 0.0), vec3(1.0 / 2.2));
          s = (s - 0.5) * uContrast + 0.5;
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
    this.glowA.setSize(Math.max(1, lw >> 1), Math.max(1, lh >> 1));
    this.glowB.setSize(Math.max(1, lw >> 1), Math.max(1, lh >> 1));
    this.uniforms.uRes.value.set(lw, lh);
  }

  get aspect() {
    return innerWidth / innerHeight;
  }

  render(scene: THREE.Scene, camera: THREE.Camera) {
    const gl = this.gl;
    gl.setRenderTarget(this.target);
    gl.render(scene, camera);
    if (this.glow && quality.high) {
      const w = this.glowA.width,
        h = this.glowA.height;
      this.fxQuad.material = this.bright;
      this.bright.uniforms.tSrc.value = this.target.texture;
      gl.setRenderTarget(this.glowA);
      gl.render(this.fxScene, this.postCam);
      this.fxQuad.material = this.blur;
      for (let i = 0; i < 2; i++) {
        this.blur.uniforms.tSrc.value = this.glowA.texture;
        this.blur.uniforms.uDir.value.set(1 / w, 0);
        gl.setRenderTarget(this.glowB);
        gl.render(this.fxScene, this.postCam);
        this.blur.uniforms.tSrc.value = this.glowB.texture;
        this.blur.uniforms.uDir.value.set(0, 1 / h);
        gl.setRenderTarget(this.glowA);
        gl.render(this.fxScene, this.postCam);
      }
      this.uniforms.tGlow.value = this.glowA.texture;
      this.uniforms.uGlow.value = 0.6;
    } else this.uniforms.uGlow.value = 0;
    gl.setRenderTarget(null);
    this.uniforms.tScene.value = this.target.texture;
    if (!this.uniforms.tGlow.value) this.uniforms.tGlow.value = this.target.texture;
    gl.render(this.postScene, this.postCam);
  }
}
