/**
 * Exponential Rayleigh atmosphere rim drawn on back faces of a thin shell.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { COMMON, glsl, OUTPUT } from './chunks'

export const atmosphereVertex = glsl`
  varying vec3 vPos;
  void main() {
    vPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  }
`

export const atmosphereFragment = glsl`
  ${COMMON}
  uniform vec3 uSunDir;
  uniform float uShell;
  uniform float uScaleHeight;
  uniform vec3 uRayleigh;
  uniform vec3 uHorizon;
  uniform vec3 uTwilightColor;
  uniform float uIntensity;
  uniform float uReveal;
  varying vec3 vPos;

  void main() {
    vec3 ro = cameraPosition;
    vec3 rd = normalize(vPos - ro);
    float tca = -dot(ro, rd);
    vec3 pc = ro + rd * tca;
    float b = length(pc);
    if (b < 1.0) discard;
    float h = b - 1.0;
    vec3 n = pc / b;
    vec3 L = normalize(uSunDir);

    float od = exp(-h / uScaleHeight);
    od *= 1.0 - smoothstep(0.55, 1.0, h / (uShell - 1.0));

    float mu = dot(n, L);
    float lit = smoothstep(-0.22, 0.28, mu);
    float cosT = dot(rd, L);
    float rayleigh = 0.75 * (1.0 + cosT * cosT);
    float forward = pow(max(cosT, 0.0), 10.0) * smoothstep(-0.25, 0.1, mu);
    float twilight = gauss((mu - 0.02) / 0.14);

    vec3 tint = mix(uHorizon, uRayleigh, smoothstep(0.0, 2.5 * uScaleHeight, h));
    vec3 col = tint * rayleigh * lit + uHorizon * forward * 1.6;
    col = mix(col, uTwilightColor * 0.9, twilight * 0.35 * lit);
    col *= od * uIntensity * uReveal;
    gl_FragColor = vec4(col, 1.0);
    ${OUTPUT}
  }
`
