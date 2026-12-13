/** Raw WebGL2 point-sprite shaders for stations, catalog events, and the focus reticle. */
import { GLSL_COMMON } from './common'

/**
 * Sensor state values are deliberately kept in the vertex stream. This lets the
 * event layer merge the station directory, picks, quiet stations, and catalog
 * without allocating a mesh per marker.
 *
 * 0 ambient station, 1 direct pick, 2 ducted pick, 3 quiet station,
 * 4 seismic or other pick, 5 sonic-boom event, 6 likely-boom event,
 * 7 earthquake event, 8 point-acoustic event, 9 unresolved pick.
 */
export const SENSORS_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aState;
layout(location = 2) in float aPulse;
layout(location = 3) in float aPressure;
layout(location = 4) in float aHover;

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uPx;
uniform vec3 uBone;
uniform vec3 uSignal;
uniform vec3 uIce;

out vec3 vColor;
out float vAlpha;
out float vShape;
out float vGlyphPx;
out float vTotalPx;
out float vPulse;
out float vPressure;

void main() {
  vec3 N = normalize(aPos);
  float facing = dot(N, normalize(uCamPos - aPos));
  if (facing < 0.02) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vAlpha = 0.0;
    vGlyphPx = 1.0;
    vTotalPx = 1.0;
    vShape = 0.0;
    vColor = uBone;
    vPulse = 0.0;
    vPressure = 0.0;
    return;
  }

  gl_Position = uViewProj * vec4(aPos, 1.0);

  float css = 4.0;
  float alpha = 0.45;
  float shape = 0.0;
  vec3 col = uBone;

  if (aState > 0.5 && aState < 1.5) {
    css = 10.5; alpha = 1.0; col = uSignal * 1.45; shape = 1.0;
  } else if (aState >= 1.5 && aState < 2.5) {
    css = 9.5; alpha = 0.92; col = uIce * 1.15; shape = 2.0;
  } else if (aState >= 2.5 && aState < 3.5) {
    css = 8.0; alpha = 0.78; col = uBone; shape = 3.0;
  } else if (aState >= 3.5 && aState < 4.5) {
    css = 9.5; alpha = 0.94; col = uIce * 1.12; shape = 4.0;
  } else if (aState >= 4.5 && aState < 5.5) {
    css = 11.0; alpha = 1.0; col = uSignal * 1.35; shape = 1.0;
  } else if (aState >= 5.5 && aState < 6.5) {
    css = 10.5; alpha = 0.95; col = uSignal * 1.15; shape = 2.0;
  } else if (aState >= 6.5 && aState < 7.5) {
    css = 10.0; alpha = 0.92; col = uIce * 1.12; shape = 4.0;
  } else if (aState >= 8.5) {
    // An unresolved measured pick is intentionally bone, never signal orange.
    css = 9.5; alpha = 0.94; col = uBone * 1.1; shape = 4.0;
  } else if (aState >= 7.5) {
    css = 8.5; alpha = 0.72; col = uBone; shape = 3.0;
  }

  if (aHover > 0.5) {
    css = max(css + 2.5, 11.0);
    alpha = 1.0;
  }

  float pulseActive = step(0.001, aPulse) * step(aPulse, 0.999);
  float glyphPx = css * uPx;
  float totalPx = pulseActive > 0.5 ? max(glyphPx + 6.0 * uPx, 68.0 * uPx) : glyphPx + 4.0 * uPx;

  vGlyphPx = glyphPx;
  vTotalPx = totalPx;
  vShape = shape;
  vColor = col;
  vPulse = aPulse * pulseActive;
  vPressure = aPressure;
  vAlpha = alpha * smoothstep(0.02, 0.14, facing);
  gl_PointSize = totalPx;
}
`

export const SENSORS_FRAG = `#version 300 es
precision highp float;
${GLSL_COMMON}

uniform float uPx;
uniform vec3 uInk;
in vec3 vColor;
in float vAlpha;
in float vShape;
in float vGlyphPx;
in float vTotalPx;
in float vPulse;
in float vPressure;
out vec4 fragColor;

float stroke(float d, float w) {
  return 1.0 - smoothstep(w * 0.5 - 0.5, w * 0.5 + 0.5, abs(d));
}

float fillCov(float d) {
  return 1.0 - smoothstep(-0.5, 0.5, d);
}

void main() {
  if (vAlpha < 0.005) discard;
  vec2 p = (gl_PointCoord - 0.5) * vTotalPx;
  float R = vGlyphPx * 0.5;
  float w = max(1.0, uPx);

  float mark = 0.0;
  float halo = 0.0;
  if (vShape < 0.5) {
    float d = length(p) - R * 0.72;
    mark = fillCov(d);
    halo = fillCov(d - 1.4 * uPx) * 0.35;
  } else if (vShape < 1.5) {
    float d = (abs(p.x) + abs(p.y) - R) * 0.70710678;
    mark = fillCov(d);
    halo = (1.0 - smoothstep(0.0, 2.2 * uPx, d)) * 0.65;
  } else if (vShape < 2.5) {
    float d = (abs(p.x) + abs(p.y) - R) * 0.70710678;
    mark = stroke(d, w * 1.15);
    halo = stroke(d, w * 3.0) * 0.45;
  } else if (vShape < 3.5) {
    float d = length(p) - R * 0.82;
    mark = stroke(d, w * 1.05);
    halo = stroke(d, w * 2.8) * 0.45;
  } else {
    float d = length(p) - R * 0.82;
    float c = fillCov(length(p) - 1.4 * uPx);
    mark = max(stroke(d, w * 1.1), c);
    halo = max(stroke(d, w * 2.8), c) * 0.5;
  }

  // Pressure arrivals use a primary compression ring and a delayed ice echo.
  // Other picks retain one restrained ring, which keeps seismic marks legible.
  float ring1 = 0.0;
  float ring2 = 0.0;
  if (vPulse > 0.001) {
    float k1 = 1.0 - pow(1.0 - vPulse, 3.0);
    ring1 = stroke(length(p) - mix(R * 1.1, vTotalPx * 0.46, k1),
      w * mix(1.8, 0.9, vPulse)) * pow(1.0 - vPulse, 1.4);
    if (vPressure > 0.5) {
      float p2 = clamp((vPulse - 0.14) / 0.86, 0.0, 1.0);
      if (p2 > 0.001) {
        float k2 = 1.0 - pow(1.0 - p2, 2.6);
        ring2 = stroke(length(p) - mix(R * 1.1, vTotalPx * 0.40, k2), w * 0.9) *
          pow(1.0 - p2, 1.6) * 0.55;
      }
    }
  }

  float flash = vPulse > 0.001 ? pow(1.0 - vPulse, 2.2) * 0.9 : 0.0;
  vec3 ink = vec3(0.005, 0.006, 0.008);
  vec3 col = mix(ink, vColor * (1.0 + flash), mark);
  float a = max(mark, halo) * vAlpha;
  if (ring1 > 0.003) {
    a = max(a, ring1 * vAlpha);
    col = mix(col, vColor * 1.4, ring1);
  }
  if (ring2 > 0.003) {
    a = max(a, ring2 * vAlpha);
    col = mix(col, vec3(0.66, 0.78, 0.83), ring2);
  }
  if (a < 0.003) discard;
  fragColor = vec4(col, a);
}
`

/** Point-sprite implementation of the tangent-plane focus reticle. */
export const PLACE_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uSizePx;
uniform float uDpr;
out float vFacing;
out float vSizePx;
void main() {
  vec3 n = normalize(aPos);
  vFacing = dot(n, normalize(uCamPos - aPos));
  if (vFacing < 0.02) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  gl_Position = uViewProj * vec4(aPos, 1.0);
  gl_PointSize = uSizePx * uDpr;
  vSizePx = gl_PointSize;
}
`

export const PLACE_FRAG = `#version 300 es
precision highp float;
in float vFacing;
in float vSizePx;
uniform float uDpr;
uniform float uRing;
uniform float uLock;
uniform float uOpacity;
uniform vec3 uColor;
uniform vec3 uInk;
out vec4 fragColor;

float stroke(float d, float widthPx) {
  return 1.0 - smoothstep(widthPx * 0.5 - 0.5, widthPx * 0.5 + 0.5, abs(d));
}

void main() {
  if (vFacing < 0.02 || uOpacity < 0.003) discard;
  float sizePx = vSizePx;
  vec2 p = (gl_PointCoord - 0.5) * sizePx;
  float r = length(p);
  float w = max(1.0, uDpr);
  float ring = stroke(r - uRing * uDpr, w);
  float tickIn = (uRing + 4.0) * uDpr;
  float tickOut = (uRing + 13.0) * uDpr;
  vec2 ap = abs(p);
  float tickH = stroke(p.y, w) * step(tickIn, ap.x) * step(ap.x, tickOut);
  float tickV = stroke(p.x, w) * step(tickIn, ap.y) * step(ap.y, tickOut);
  float ticks = max(tickH, tickV) * uLock;
  float dotC = 1.0 - smoothstep(1.5 * uDpr, 2.5 * uDpr, r);
  float mark = max(max(ring, ticks), dotC);
  float halo = max(stroke(r - uRing * uDpr, w * 4.5), dotC);
  float a = max(mark, halo * 0.55) * uOpacity * smoothstep(0.02, 0.14, vFacing);
  vec3 col = mix(uInk, uColor, mark);
  if (a < 0.003) discard;
  fragColor = vec4(col, a);
}
`
