/**
 * Living Procedural Micro-Detail Cloud Shell (103 KB 2k R8 macro mask + seamless 3D FBM wisps):
 *  - Lower, realistic altitude (1.0024 R ~ 15 km)
 *  - Animated curl/FBM breakup adds razor-sharp mesoscale detail without shipping 1.8 MB 4k clouds!
 *  - 2-step directional self-shadowing toward uSunDir + warm Mie silver-lining near the sun
 */
import { GLSL_COMMON } from './common'

export const CLOUDS_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
uniform mat4 uViewProj;
uniform float uScale;
out vec3 vPos;
out vec2 vUv;
void main() {
  vPos = aPos * uScale;
  vUv = aUv;
  gl_Position = uViewProj * vec4(vPos, 1.0);
}
`

export const CLOUDS_FRAG = `#version 300 es
precision highp float;
${GLSL_COMMON}

uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform float uCloudOffset;
uniform float uCloudFade;
uniform float uTime;
uniform float uOpacity;
uniform sampler2D uClouds;

in vec3 vPos;
in vec2 vUv;
out vec4 fragColor;

float sampleCloudDensity(vec3 N, vec2 uv, float drift) {
  float macro = texture(uClouds, vec2(fract(uv.x + drift), uv.y)).r;
  // Seamless 3D procedural wispy detail driven by sphere normal N (zero UV seams!)
  vec3 p = N * 22.0 + vec3(uTime * 0.012, -uTime * 0.005, uTime * 0.008);
  float wisp = fbm3(p);
  float fine = noise3(N * 58.0 - vec3(uTime * 0.018, 0.0, uTime * 0.011));
  // Erode thin cloud margins organically while keeping dense cyclone cores rich
  float shaped = macro + (wisp - 0.52) * 0.24 * smoothstep(0.05, 0.45, macro)
                       + (fine - 0.50) * 0.09 * smoothstep(0.15, 0.60, macro);
  return smoothstep(0.17, 0.78, shaped);
}

void main() {
  if (uCloudFade < 0.005 || uOpacity < 0.005) discard;
  vec3 N = normalize(vPos);
  vec3 V = normalize(uCamPos - vPos);
  vec3 L = normalize(uSunDir);
  float NdL = dot(N, L);
  float NdV = max(dot(N, V), 0.0);

  float cover = sampleCloudDensity(N, vUv, uCloudOffset);
  if (cover < 0.008) discard;

  // Directional 2-step self-shadowing toward sun along tangent plane for 3D puffy cloud relief
  vec3 E, Nn;
  tangentFrame(N, E, Nn);
  float cosLat = max(length(N.xz), 0.05);
  vec2 sunT = vec2(dot(L, E), dot(L, Nn));
  vec2 stepUv = sunT * vec2(0.0014 / cosLat, -0.0014);
  float s1 = texture(uClouds, vec2(fract(vUv.x + uCloudOffset + stepUv.x), clamp(vUv.y + stepUv.y, 0.0, 1.0))).r;
  float s2 = texture(uClouds, vec2(fract(vUv.x + uCloudOffset + stepUv.x * 2.5), clamp(vUv.y + stepUv.y * 2.5, 0.0, 1.0))).r;
  float selfShadow = exp(-max(0.0, (s1 * 0.6 + s2 * 0.4) - cover * 0.55) * 2.2);

  // Subtle Mie forward-scattering silver lining when viewing clouds toward sun/terminator
  float cosT = dot(-V, L);
  float mie = pow(max(cosT, 0.0), 6.0) * (1.0 - cover * 0.65) * smoothstep(-0.15, 0.25, NdL);

  float dayMix = smoothstep(-0.08, 0.14, NdL);
  float lambert = sat01((NdL + 0.10) / 1.10);
  vec3 sunCol = mix(vec3(1.0, 0.58, 0.36), vec3(0.95, 0.96, 0.98), smoothstep(-0.04, 0.24, NdL));
  vec3 skyAmb = vec3(0.22, 0.30, 0.44) * smoothstep(-0.12, 0.25, NdL);
  vec3 lit = sunCol * (0.28 + 0.88 * lambert * selfShadow) + skyAmb * 0.25 + vec3(1.0, 0.88, 0.74) * mie * 0.55;

  // Cool silver-blue moonlit cloud wisps on the night side
  vec3 nightCloud = vec3(0.018, 0.025, 0.038);
  vec3 col = mix(nightCloud, lit, dayMix);

  float limbFade = 1.0 - 0.52 * pow(sat01(1.0 - NdV), 3.6);
  float alpha = cover * mix(0.16, 0.92, dayMix) * uOpacity * uCloudFade * limbFade;
  if (alpha < 0.004) discard;
  fragColor = vec4(col, alpha);
}
`
