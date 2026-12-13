/**
 * Shared GLSL chunks for linear HDR globe shaders, including regional `PAINT` context-patch
 * sampling (frequency-separated detail transfer).
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */

export const glsl = (s: TemplateStringsArray, ...v: unknown[]) => String.raw({ raw: s }, ...v)

export const OUTPUT = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`

export const COMMON = glsl`
  #define PI 3.141592653589793
  #define TWO_PI 6.283185307179586
  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  float sat01(float x) { return clamp(x, 0.0, 1.0); }
  // Avoid pow() on signed bases (prevents NaN on Apple GPUs / Metal)
  float gauss(float x) { return exp(-x * x); }
`

export const TANGENT_FRAME = glsl`
  void tangentFrame(vec3 n, out vec3 east, out vec3 north) {
    vec3 e = vec3(n.z, 0.0, -n.x);
    float l = length(e);
    east = l < 1e-6 ? vec3(0.0, 0.0, -1.0) : e / l;
    north = cross(n, east);
  }
`

export const CLOUD_COVER = glsl`
  float cloudCover(float c) { return smoothstep(0.16, 0.78, c); }
`

/**
 * Regional context basemap painted onto the planet (`Imagery.tsx`):
 *   - uCtxMap: GIBS Blue Marble Next Generation 500 m regional patch (±360 km, row 0 = north)
 *   - uCtxUv: (u centre, v centre, u width, v height) in equirectangular sphere UV
 *   - uCtxOn: 0..1 smooth fade weight
 *   - uCtxLod: mip level at the 60 km tone-matching scale so only high-frequency detail transfers
 */
export const PAINT = glsl`
  uniform sampler2D uCtxMap;
  uniform vec4 uCtxUv;
  uniform float uCtxOn;
  uniform float uCtxLod;

  vec2 sphereUv(vec3 n) {
    return vec2(0.5 + atan(-n.z, n.x) / TWO_PI, 0.5 + asin(clamp(n.y, -1.0, 1.0)) / PI);
  }

  vec2 patchCoord(vec2 uv, vec4 b) {
    float dx = uv.x - b.x;
    dx -= floor(dx + 0.5);
    return vec2(0.5 + dx / b.z, 0.5 + (uv.y - b.y) / b.w);
  }

  float patchMask(vec2 p, vec2 f) {
    vec2 a = smoothstep(vec2(0.0), f, p) * smoothstep(vec2(0.0), f, 1.0 - p);
    return a.x * a.y;
  }

  vec4 contextSample(vec2 uv, out vec3 low) {
    vec2 p = patchCoord(uv, uCtxUv);
    vec2 t = vec2(p.x, 1.0 - p.y);
    vec3 c = textureGrad(uCtxMap, t, dFdx(t), dFdy(t)).rgb;
    low = textureLod(uCtxMap, t, uCtxLod).rgb;
    float w = patchMask(p, vec2(0.16)) * uCtxOn;
    return vec4(c, w);
  }
`
