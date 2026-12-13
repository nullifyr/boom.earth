/**
 * Surface overlay shaders: restrained hyperbolic boom carpet outline with 10-sim-second
 * isochrone contours, tangent-plane place reticle, and screen-space 1px instanced hairlines.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { CLOUD_COVER, COMMON, glsl, OUTPUT } from './chunks'

// ───────────────────────────── boom carpet ribbon ─────────────────────────────

export const ribbonVertex = glsl`
  attribute float aAlong;   // curved shock arrival time t_arrive_rel_s (s)
  attribute float aSide;    // -1 left primary cutoff ... 0 track centre ... +1 right primary cutoff
  attribute float aU;       // 0 ... 1 along-track normalized coordinate
  varying float vAlong;
  varying float vSide;
  varying float vU;
  varying vec3 vPos;
  void main() {
    vAlong = aAlong;
    vSide = aSide;
    vU = aU;
    vPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  }
`

export const ribbonFragment = glsl`
  ${COMMON}
  ${CLOUD_COVER}
  uniform float uNow;         // current replay time rel_s
  uniform float uPx;
  uniform int uKind;          // 0 = solid primary carpet, 1 = dashed likely carpet, 2 = track only
  uniform vec3 uColor;        // verdict colour (signal / ice / bone)
  uniform vec3 uEdgeColor;    // unswept edge + isochrone contour colour (bone)
  uniform vec3 uFrontColor;   // HDR wavefront core (> 1.0 reaches bloom)
  uniform float uFill;
  uniform float uTrack;
  uniform float uOpacity;
  uniform vec3 uSunDir;
  uniform sampler2D uClouds;
  uniform float uHasClouds;
  uniform float uCloudOffset;
  uniform float uGlowPx;
  uniform float uRate;
  uniform float uLive;
  uniform float uFreshPx;
  varying float vAlong;
  varying float vSide;
  varying float vU;
  varying vec3 vPos;

  float line(float d, float fw, float widthPx) {
    float px = abs(d) / max(fw, 1e-6);
    return 1.0 - smoothstep(widthPx * 0.5 - 0.5, widthPx * 0.5 + 0.5, px);
  }

  vec4 over(vec4 src, vec4 dst) {
    float a = src.a + dst.a * (1.0 - src.a);
    vec3 c = a > 1e-5 ? (src.rgb * src.a + dst.rgb * dst.a * (1.0 - src.a)) / a : src.rgb;
    return vec4(c, a);
  }

  void main() {
    float fwA = max(fwidth(vAlong), 1e-5);
    float fwS = max(fwidth(vSide), 1e-5);
    float lead = uNow - vAlong;              // > 0 behind the hyperbolic shockfront
    float swept = smoothstep(-fwA, fwA, lead);
    float ends = smoothstep(0.0, 0.07, vU) * smoothstep(1.0, 0.93, vU);

    float w = uPx;
    float edgeD = 1.0 - abs(vSide);
    float edge = line(edgeD, fwS, w) * step(0.5, abs(vSide));
    float track = line(vSide, fwS, w) * uTrack;

    float dashPx = vAlong / fwA / max(uPx, 1.0);
    float dash = step(0.45, fract(dashPx / 11.0));

    float daylight = smoothstep(-0.08, 0.2, dot(normalize(vPos), normalize(uSunDir)));
    float cover = 0.0;
    if (uHasClouds > 0.5) {
      vec3 n = normalize(vPos);
      vec2 uv = vec2(0.5 + atan(-n.z, n.x) / TWO_PI + uCloudOffset, 0.5 + asin(clamp(n.y, -1.0, 1.0)) / PI);
      cover = cloudCover(textureLod(uClouds, uv, 3.0).r);
    }

    vec4 acc = vec4(uColor, 0.0);
    if (uKind == 2) {
      acc = vec4(uColor, track * mix(0.3, 0.85, swept));
    } else {
      // Fresh-exposure wash right behind the front (exact reference decay: 0.16 s real time; NO persistent slab)
      float realBehind = uRate > 0.001 ? max(lead, 0.0) / uRate : 1e3;
      float leadPx0 = max(lead, 0.0) / fwA / max(uPx, 1.0);
      float fresh = exp(-realBehind / 0.16) * exp(-leadPx0 / max(uFreshPx, 1.0)) * swept;
      float fillA = uFill * 2.2 * fresh * mix(0.5, 1.0, daylight) * (1.0 - 0.6 * cover);
      acc = vec4(uColor, min(1.0, fillA));

      // 10-sim-second hyperbolic isochrone contours behind the wavefront: crisp bone 1px hairlines (alpha 0.14)
      float isoCoord = vAlong * 0.1;
      float isoDist = abs(fract(isoCoord + 0.5) - 0.5);
      float isoFw = max(fwidth(isoCoord), 1e-5);
      float isoLine = line(isoDist, isoFw, w) * swept * step(abs(vSide), 0.985);
      isoLine *= smoothstep(1.5, 5.0, abs(lead) / fwA);
      acc = over(vec4(uEdgeColor, isoLine * 0.14), acc);

      // Carpet lateral cutoff edges: faint bone ahead of front, verdict colour behind (exact reference alpha)
      float edgeOn = uKind == 1 ? edge * dash : edge;
      vec3 edgeCol = mix(uEdgeColor, uColor, swept);
      acc = over(vec4(edgeCol, edgeOn * mix(0.16, 0.6, swept)), acc);

      // Ground track centerline (quieter than edges)
      float trackA = track * 0.22 * swept * (uKind == 1 ? 1.0 : dash);
      acc = over(vec4(uColor, trackA), acc);

      // Curved hyperbolic Mach wavefront core + short trailing halo (parks quiet when uLive == 0)
      float leadPx = lead / fwA / max(uPx, 1.0);
      float core = line(lead, fwA, w * 1.5);
      float halo = leadPx > 0.0 ? exp(-leadPx / max(uGlowPx, 1.0)) : exp(leadPx / 1.5);
      float frontA = max(core, halo * 0.32 * uLive) * mix(0.14, 1.0, uLive) * mix(0.75, 1.0, daylight);
      vec3 frontCol = mix(uColor, uFrontColor, core);
      acc = over(vec4(frontCol, min(1.0, frontA)), acc);
    }

    float a = acc.a * ends * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(acc.rgb, a);
    ${OUTPUT}
  }
`

// ───────────────────────────── place reticle ─────────────────────────────

export const reticleVertex = glsl`
  varying vec2 vP;
  uniform float uSizePx;
  void main() {
    vP = (uv - 0.5) * uSizePx;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const reticleFragment = glsl`
  ${COMMON}
  uniform float uPx;
  uniform float uRing;
  uniform float uRingBase;
  uniform float uLock;
  uniform float uFlash;
  uniform float uPulse;
  uniform vec3 uColor;
  uniform vec3 uInk;
  uniform float uOpacity;
  varying vec2 vP;

  float strokePx(float d, float fw, float w) {
    float px = abs(d) / max(fw, 1e-6);
    return 1.0 - smoothstep(w * 0.5 - 0.5, w * 0.5 + 0.5, px);
  }

  void main() {
    vec2 p = vP;
    float r = length(p);
    float fw = max(fwidth(r), 1e-5);
    float w = uPx;
    float R = uRing;

    float ring = strokePx(r - R, fw, w);
    float tIn = uRingBase + 4.0;
    float tOut = tIn + 9.0;
    vec2 ap = abs(p);
    float fwx = max(fwidth(p.x), 1e-5);
    float fwy = max(fwidth(p.y), 1e-5);
    float tickH = strokePx(p.y, fwy, w) * step(tIn, ap.x) * step(ap.x, tOut);
    float tickV = strokePx(p.x, fwx, w) * step(tIn, ap.y) * step(ap.y, tOut);
    float ticks = max(tickH, tickV) * uLock;
    float dotR = 2.0;
    float dotC = 1.0 - smoothstep(dotR - 0.5 * fw, dotR + 0.5 * fw, r);
    float mark = max(max(ring, ticks), dotC);
    float halo = max(strokePx(r - R, fw, w * 4.5), max(dotC, 1.0 - smoothstep(dotR + 1.5, dotR + 3.5, r)));
    halo = max(halo, max(tickH, tickV) * uLock);

    float k = 1.0 - pow(1.0 - sat01(uPulse), 3.0);
    float pulseR = uRingBase * (1.0 + 5.0 * k);
    float fadeP = pow(1.0 - sat01(uPulse), 1.6) * step(0.001, uPulse) * step(uPulse, 0.999);
    float pulse = strokePx(r - pulseR, fw, w * mix(2.0, 1.0, uPulse)) * fadeP;

    float a = max(mark, halo * 0.55) * uOpacity;
    vec3 col = mix(uInk, uColor * (1.0 + 0.8 * uFlash), mark);
    a = max(a, pulse * uOpacity);
    col = mix(col, uColor * 1.5, pulse);
    if (a < 0.003) discard;
    gl_FragColor = vec4(col, a);
    ${OUTPUT}
  }
`

// ───────────────────────────── screen-space hairlines ─────────────────────────────

export const hairlineVertex = glsl`
  attribute vec3 aStart;
  attribute vec3 aEnd;
  attribute vec2 aAlpha;
  attribute float aPhase;
  uniform vec2 uResolution;
  uniform float uWidth;
  uniform float uPx;
  varying float vAlpha;
  varying float vAlongPx;
  varying float vSide;
  varying float vHalf;

  void main() {
    vec4 s = modelViewMatrix * vec4(aStart, 1.0);
    vec4 e = modelViewMatrix * vec4(aEnd, 1.0);
    float nearZ = projectionMatrix[3][2] / (projectionMatrix[2][2] - 1.0);
    if (s.z > -nearZ && e.z > -nearZ) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    if (s.z > -nearZ) s = mix(s, e, (s.z + nearZ) / (s.z - e.z));
    if (e.z > -nearZ) e = mix(e, s, (e.z + nearZ) / (e.z - s.z));
    vec4 cs = projectionMatrix * s;
    vec4 ce = projectionMatrix * e;
    vec2 ss = cs.xy / cs.w * uResolution * 0.5;
    vec2 se = ce.xy / ce.w * uResolution * 0.5;
    vec2 dir = se - ss;
    float len = length(dir);
    dir = len > 1e-4 ? dir / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    float hw = uWidth * uPx * 0.5 + 1.0;
    vec4 c = position.x < 0.5 ? cs : ce;
    vec2 along = dir * (position.x < 0.5 ? -0.5 : 0.5);
    c.xy += (nrm * position.y * hw + along) / (uResolution * 0.5) * c.w;
    gl_Position = c;
    vAlpha = position.x < 0.5 ? aAlpha.x : aAlpha.y;
    // Cancel perspective interpolation so spacing stays constant in CSS pixels.
    vAlongPx = (aPhase + (position.x < 0.5 ? -0.5 : len + 0.5) / uPx) * c.w;
    vSide = position.y * hw;
    vHalf = uWidth * uPx * 0.5;
  }
`

export const hairlineFragment = glsl`
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uDashLength;
  uniform float uDashGap;
  varying float vAlpha;
  varying float vAlongPx;
  varying float vSide;
  varying float vHalf;
  void main() {
    float cov = 1.0 - smoothstep(vHalf - 0.5, vHalf + 0.5, abs(vSide));
    float dash = 1.0;
    if (uDashLength > 0.0 && uDashGap > 0.0) {
      float cycle = uDashLength + uDashGap;
      float distancePx = vAlongPx * gl_FragCoord.w;
      float halfDash = uDashLength * 0.5;
      float phase = abs(mod(distancePx + 0.5 * uDashGap, cycle) - 0.5 * cycle);
      float edge = max(0.5 * fwidth(distancePx), 0.35);
      dash = 1.0 - smoothstep(halfDash - edge, halfDash + edge, phase);
    }
    float a = cov * dash * vAlpha * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(uColor, a);
    ${OUTPUT}
  }
`
