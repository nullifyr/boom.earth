/**
 * Point-sprite shaders: inertial Hipparcos stars and the regional/continental sensor + overview
 * event field with built-in 900 ms real-time arrival impact rings (zero per-pick mesh overhead).
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { COMMON, glsl, OUTPUT } from './chunks'

// ───────────────────────────── stars ─────────────────────────────

export const starsVertex = glsl`
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aTint;
  uniform float uPx;
  uniform float uReveal;
  varying float vAlpha;
  varying vec3 vTint;
  varying float vSize;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vSize = aSize * uPx;
    float s = max(vSize, 1.0);
    vAlpha = aAlpha * uReveal * min(1.0, vSize * vSize);
    vSize = s;
    vTint = aTint;
    gl_PointSize = s + 1.0;
  }
`

export const starsFragment = glsl`
  varying float vAlpha;
  varying vec3 vTint;
  varying float vSize;
  void main() {
    float r = length(gl_PointCoord - 0.5) * (vSize + 1.0);
    float a = vAlpha * (1.0 - smoothstep(vSize * 0.5 - 0.5, vSize * 0.5 + 0.5, r));
    if (a < 0.003) discard;
    gl_FragColor = vec4(vTint, a);
    ${OUTPUT}
  }
`

// ───────────────────────────── sensor & overview event field ─────────────────────────────

/**
 * Unified GPU point-sprite renderer for sensors and orbital overview event marks:
 *   aState == 0 : ambient online station          -> quiet dot in --bone
 *   aState == 1 : direct boom pick                -> filled diamond ◆ in HDR --signal
 *   aState == 2 : ducted boom pick (tropo/strato) -> outline diamond ◇ in --ice
 *   aState == 3 : quiet station inside carpet     -> outline circle ○ in --bone
 *   aState == 4 : earthquake / blast pick         -> ring + center dot ◎ in --ice
 *   aState == 5 : overview sonic_boom mark        -> filled diamond ◆ in HDR --signal
 *   aState == 6 : overview likely_boom mark       -> outline diamond ◇ in --signal
 *   aState == 7 : overview earthquake mark        -> ring + dot ◎ in --ice
 *   aState == 8 : overview not_a_boom mark        -> outline circle ○ in --bone-2
 *
 *   aState == 9 : measured pick on unresolved fit -> ring + center dot in --bone
 *   aPulse in (0, 1): normalized 900 ms real-time arrival impact ring drawn right inside the sprite.
 */
export const sensorsVertex = glsl`
  ${COMMON}
  attribute float aState;
  attribute float aHover;
  attribute float aPulse;   // 0 = none, (0, 1) = expanding 900 ms real-time impact ring
  uniform float uPx;
  uniform float uReveal;
  uniform vec3 uBone;
  uniform vec3 uSignal;
  uniform vec3 uIce;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vShape;     // 0 dot, 1 filled diamond, 2 outline diamond, 3 outline circle, 4 ring+dot
  varying float vGlyphPx;   // base glyph size in device px
  varying float vTotalPx;   // point sprite quad size in device px
  varying float vPulse;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;

    vec3 N = normalize(position);
    vec3 V = normalize(cameraPosition - position);
    float facing = dot(N, V);
    if (facing < 0.02) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      vGlyphPx = 1.0;
      vTotalPx = 1.0;
      vShape = 0.0;
      vColor = uBone;
      vPulse = 0.0;
      return;
    }

    float cssSize = 4.0;
    float alpha = pow(0.58, 2.2);
    vec3 col = uBone;
    float shape = 0.0;

    if (aState > 0.5 && aState < 1.5) {
      cssSize = 10.0;
      alpha = 1.0;
      col = uSignal * 1.32;
      shape = 1.0;
    } else if (aState >= 1.5 && aState < 2.5) {
      cssSize = 9.5;
      alpha = 0.94;
      col = uIce * 1.12;
      shape = 2.0;
    } else if (aState >= 2.5 && aState < 3.5) {
      cssSize = 8.0;
      alpha = 0.78;
      col = uBone;
      shape = 3.0;
    } else if (aState >= 3.5 && aState < 4.5) {
      cssSize = 9.5;
      alpha = 0.94;
      col = uIce * 1.12;
      shape = 4.0;
    } else if (aState >= 4.5 && aState < 5.5) {
      cssSize = 11.0;
      alpha = 1.0;
      col = uSignal * 1.35;
      shape = 1.0;
    } else if (aState >= 5.5 && aState < 6.5) {
      cssSize = 10.5;
      alpha = 0.95;
      col = uSignal * 1.15;
      shape = 2.0;
    } else if (aState >= 6.5 && aState < 7.5) {
      cssSize = 10.0;
      alpha = 0.92;
      col = uIce * 1.12;
      shape = 4.0;
    } else if (aState >= 8.5) {
      cssSize = 9.5;
      alpha = 0.94;
      col = uBone;
      shape = 4.0;
    } else if (aState >= 7.5) {
      cssSize = 8.5;
      alpha = 0.72;
      col = uBone;
      shape = 3.0;
    }

    if (aHover > 0.5) {
      cssSize = max(cssSize + 2.5, 11.0);
      alpha = 1.0;
    }

    float pulseActive = step(0.001, aPulse) * step(aPulse, 0.999);
    float glyphPx = cssSize * uPx;
    // Expand point sprite only during the 900 ms impact ring so idle sprites stay tight and cheap
    float totalPx = pulseActive > 0.5 ? max(glyphPx + 4.0 * uPx, 52.0 * uPx) : glyphPx + 4.0 * uPx;

    vGlyphPx = glyphPx;
    vTotalPx = totalPx;
    vShape = shape;
    vColor = col;
    vPulse = aPulse * pulseActive;
    vAlpha = alpha * smoothstep(0.02, 0.14, facing) * uReveal;
    gl_PointSize = totalPx;
  }
`

export const sensorsFragment = glsl`
  ${COMMON}
  uniform float uPx;
  uniform vec3 uInk;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vShape;
  varying float vGlyphPx;
  varying float vTotalPx;
  varying float vPulse;

  float stroke(float d, float w) { return 1.0 - smoothstep(w * 0.5 - 0.5, w * 0.5 + 0.5, abs(d)); }
  float fillCov(float d) { return 1.0 - smoothstep(-0.5, 0.5, d); }

  void main() {
    vec2 p = (gl_PointCoord - 0.5) * vTotalPx;
    float R = vGlyphPx * 0.5;
    float w = max(1.0, uPx);

    float mark = 0.0;
    float halo = 0.0;

    if (vShape < 0.5) {
      float d = length(p) - R * 0.72;
      mark = fillCov(d);
      halo = fillCov(d - 1.4 * uPx) * 0.42;
    } else if (vShape < 1.5) {
      float d = (abs(p.x) + abs(p.y) - R) * 0.70710678;
      mark = fillCov(d);
      halo = (1.0 - smoothstep(0.0, 2.0 * uPx, d)) * 0.6;
    } else if (vShape < 2.5) {
      float d = (abs(p.x) + abs(p.y) - R) * 0.70710678;
      mark = stroke(d, w * 1.1);
      halo = stroke(d, w * 3.0) * 0.5;
    } else if (vShape < 3.5) {
      float d = length(p) - R * 0.82;
      mark = stroke(d, w * 1.05);
      halo = stroke(d, w * 2.8) * 0.5;
    } else {
      float d = length(p) - R * 0.82;
      float c = fillCov(length(p) - 1.4 * uPx);
      mark = max(stroke(d, w * 1.05), c);
      halo = max(stroke(d, w * 2.8), c) * 0.5;
    }

    // Crisp 900 ms real-time arrival impact ring (1 px ease-out ring, fades cleanly to 0)
    float ringA = 0.0;
    if (vPulse > 0.001) {
      float k = 1.0 - pow(1.0 - vPulse, 3.0);
      float ringR = mix(R * 1.1, vTotalPx * 0.46, k);
      float fade = pow(1.0 - vPulse, 1.55);
      float rDist = length(p) - ringR;
      ringA = stroke(rDist, w * mix(1.6, 0.9, vPulse)) * fade;
    }

    float flash = vPulse > 0.001 ? pow(1.0 - vPulse, 2.4) * 0.55 : 0.0;
    vec3 col = mix(uInk, vColor * (1.0 + flash), mark);
    float a = max(mark, halo) * vAlpha;
    if (ringA > 0.003) {
      a = max(a, ringA * vAlpha);
      col = mix(col, vColor * 1.25, ringA);
    }
    if (a < 0.003) discard;
    gl_FragColor = vec4(col, a);
    ${OUTPUT}
  }
`
