/**
 * Restrained additive Mach shock cone curtain and faceted supersonic aircraft shaders.
 * Exact reference alpha discipline: no streaming pushbroom scan lines, no apex flare.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { COMMON, glsl, OUTPUT } from './chunks'

// ───────────────────────────── supersonic delta-wing aircraft ─────────────────────────────

export const aircraftVertex = glsl`
  attribute float aPart;
  varying vec3 vN;
  varying vec3 vPos;
  varying float vPart;
  void main() {
    vN = normalize(mat3(modelMatrix) * normal);
    vPart = aPart;
    vPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  }
`

export const aircraftFragment = glsl`
  ${COMMON}
  uniform vec3 uSunDir;
  uniform vec3 uBone;
  uniform vec3 uInk;
  uniform vec3 uSignal;
  uniform float uOpacity;
  varying vec3 vN;
  varying vec3 vPos;
  varying float vPart;

  void main() {
    vec3 N = normalize(vN);
    if (!gl_FrontFacing) N = -N;
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vPos);
    float ndl = max(dot(N, L), 0.0);
    float rim = pow(sat01(1.0 - max(dot(N, V), 0.0)), 2.5);
    vec3 col = uBone * (0.42 + 0.65 * ndl) + uBone * rim * 0.22;
    if (vPart > 0.5 && vPart < 1.5) {
      col = uSignal * 1.25;
    } else if (vPart >= 1.5) {
      col = uInk * 2.5 + uBone * 0.14;
    }
    gl_FragColor = vec4(col, uOpacity);
    ${OUTPUT}
  }
`

// ───────────────────────────── Mach shock cone curtain ─────────────────────────────

/**
 * Translucent additive Mach shock cone descending from the supersonic aircraft (aV = 0)
 * down to the curved hyperbolic ground wavefront (aV = 1). Restrained reference light budget:
 * glass-thin additive envelope with subtle brightening toward the ground and lateral cone edges.
 */
export const curtainVertex = glsl`
  attribute float aV;   // 0 at aircraft apex -> 1 at hyperbolic ground footprint
  attribute float aS;   // -1 left lateral cutoff -> +1 right lateral cutoff
  varying float vV;
  varying float vS;
  void main() {
    vV = aV;
    vS = aS;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const curtainFragment = glsl`
  ${COMMON}
  uniform vec3 uColor;
  uniform vec3 uBone;
  uniform float uOpacity;
  varying float vV;
  varying float vS;
  void main() {
    vec3 tint = mix(uBone, uColor, 0.45);
    float body = mix(0.0015, 0.02, vV * vV);
    float edge = smoothstep(0.86, 1.0, abs(vS)) * 0.008;
    float a = (body + edge) * uOpacity;
    if (a < 0.0002) discard;
    gl_FragColor = vec4(tint, a);
    ${OUTPUT}
  }
`
