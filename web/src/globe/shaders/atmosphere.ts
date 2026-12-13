/**
 * Outer Atmosphere Limb Shell Shader (drawn on back faces of 1.030 R sphere).
 * Shares exact Rayleigh + Mie + Chappuis Ozone single-scattering physics with earth.ts!
 */
import { GLSL_ATMOSPHERE, GLSL_COMMON } from './common'

export const ATMO_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
uniform float uScale;
out vec3 vPos;
void main() {
  vPos = aPos * uScale;
  gl_Position = uViewProj * vec4(vPos, 1.0);
}
`

export const ATMO_FRAG = `#version 300 es
precision highp float;
${GLSL_COMMON}
${GLSL_ATMOSPHERE}

uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform float uIntensity;
uniform float uReveal;
in vec3 vPos;
out vec4 fragColor;

void main() {
  vec3 ro = uCamPos;
  vec3 rd = normalize(vPos - ro);

  vec2 atmHit = raySphere(ro, rd, ATM_RADIUS);
  if (atmHit.y <= 0.0) discard;
  vec2 earthHit = raySphere(ro, rd, 1.0);

  // Only shade the sky / limb outside the Earth disc (surface aerial perspective handles the disc!)
  // A missed ray returns (+1e9, -1e9). Test the exit as well as the entry.
  if (earthHit.x > 0.0 && earthHit.y >= earthHit.x) discard;

  float tStart = max(0.0, atmHit.x);
  float tEnd = atmHit.y;

  vec3 inScatter, trans;
  integrateAtmosphere(ro, rd, tStart, tEnd, normalize(uSunDir), uIntensity, inScatter, trans);

  // Soft outer rim feathering to keep the upper edge silky smooth
  float tca = -dot(ro, rd);
  float b = length(ro + rd * max(tca, 0.0));
  float outerFade = 1.0 - smoothstep(1.018, ATM_RADIUS, b);
  inScatter *= outerFade * uReveal;

  if (max(inScatter.r, max(inScatter.g, inScatter.b)) < 0.0005) discard;
  fragColor = vec4(inScatter, 1.0);
}
`
