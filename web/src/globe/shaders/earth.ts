/**
 * Next-Gen Photoreal Earth Surface Shader:
 *  - Global 4k AVIF day + night + 2k elevation/ocean + 1-channel R8 cloud shadow
 *  - Regional Sentinel-2 10m cloudless terrain trimmed cleanly by 30m Terrarium DEM land mask!
 *  - Real 30-90m GPU normal-mapped mountain hillshading + valley cavity AO
 *  - 10m-sharp Night City Lights: VIIRS 4k city mask × Sentinel-2 bright urban reflectance!
 *  - Integrated 8-step Rayleigh + Mie + Ozone aerial perspective across the Earth disc
 */
import { GLSL_ATMOSPHERE, GLSL_COMMON, GLSL_TERRARIUM } from './common'

export const EARTH_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
uniform mat4 uViewProj;
out vec3 vPos;
out vec2 vUv;
void main() {
  vPos = aPos;
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`

export const EARTH_FRAG = `#version 300 es
precision highp float;
${GLSL_COMMON}
${GLSL_ATMOSPHERE}
${GLSL_TERRARIUM}

uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform float uCloudOffset;
uniform float uCloudFade;
uniform float uAtmoOn;
uniform float uDemOn;
uniform float uReveal;

uniform sampler2D uDay;
uniform sampler2D uNight;
uniform sampler2D uData;
uniform sampler2D uClouds;

// Regional Sentinel-2 10m + Terrarium DEM patch
uniform sampler2D uDetailColor;
uniform sampler2D uDetailDem;
uniform vec4 uDetailBounds;
uniform float uDetailColorOn;
uniform float uDetailDemOn;
uniform vec4 uDemBounds;

in vec3 vPos;
in vec2 vUv;
out vec4 fragColor;

vec2 patchUv(vec2 suv, vec4 b) {
  float dx = suv.x - b.x;
  dx -= floor(dx + 0.5);
  return vec2(0.5 + dx / b.z, 0.5 + (suv.y - b.y) / b.w);
}

float edgeMask(vec2 p, float feather) {
  vec2 a = smoothstep(vec2(0.0), vec2(feather), p) * smoothstep(vec2(0.0), vec2(feather), 1.0 - p);
  return a.x * a.y;
}

vec3 gradeDay(vec3 c, float ocean) {
  float l = luma(c);
  c = mix(vec3(l), c, 0.94) * vec3(1.01, 0.99, 0.97);
  // Deep aerospace sapphire-navy oceans (no muddy slate!)
  vec3 sea = mix(vec3(l), c, 0.55) * vec3(0.18, 0.34, 0.56);
  return mix(c, sea, ocean);
}

void main() {
  vec3 N = normalize(vPos);
  vec3 V = normalize(uCamPos - vPos);
  vec3 L = normalize(uSunDir);
  float NdL = dot(N, L);
  float NdV = max(dot(N, V), 0.0);

  vec3 E, Nn;
  tangentFrame(N, E, Nn);
  float cosLat = max(length(N.xz), 0.04);

  vec2 suv = vec2(0.5 + atan(-N.z, N.x) / TWO_PI, 0.5 - asin(clamp(N.y, -1.0, 1.0)) / PI);

  // Global elevation (R) & ocean mask (G)
  vec4 gData = texture(uData, vUv);
  float ocean = smoothstep(0.36, 0.64, gData.g);
  float land = 1.0 - ocean;

  // Global orbital bump normal
  vec2 gTex = 1.0 / vec2(textureSize(uData, 0));
  float ghE = texture(uData, vUv + vec2(gTex.x * 1.5, 0.0)).r;
  float ghW = texture(uData, vUv - vec2(gTex.x * 1.5, 0.0)).r;
  float ghN = texture(uData, vUv - vec2(0.0, gTex.y * 1.5)).r;
  float ghS = texture(uData, vUv + vec2(0.0, gTex.y * 1.5)).r;
  vec2 gSlope = vec2((ghE - ghW) / (3.0 * gTex.x * TWO_PI * cosLat), (ghN - ghS) / (3.0 * gTex.y * PI));
  vec3 Nb = normalize(N - 0.018 * land * smoothstep(0.03, 0.14, cosLat) * (gSlope.x * E + gSlope.y * Nn));

  // Regional 30-90m Terrarium DEM (computed FIRST so its exact coastline trims Sentinel-2 cleanly!)
  vec3 dayTex = texture(uDay, vUv).rgb;
  vec3 s2Raw = vec3(0.0);
  float detailed = 0.0;
  float neighborhood = 0.0;
  float demBlend = 0.0;
  float demLandMask = 1.0;
  float demAO = 1.0;
  float demElevNorm = 0.0;

  vec2 dUv = patchUv(suv, uDetailBounds);
  vec2 dUvDx = dFdx(dUv), dUvDy = dFdy(dUv);
  float inPatch = step(0.001, dUv.x) * step(dUv.x, 0.999) * step(0.001, dUv.y) * step(dUv.y, 0.999);

  if (inPatch > 0.5 && uDetailDemOn > 0.001 && uDemOn > 0.5) {
    float m = uDetailDemOn * edgeMask(dUv, 0.14);
    // Web Mercator Y from sin(latitude). The footprint wraps at the date line.
    float mercY = 0.5 - 0.5 * log((1.0 + N.y) / (1.0 - N.y)) / TWO_PI;
    vec2 demUv = patchUv(vec2(suv.x, mercY), uDemBounds);
    vec2 stepUv = 1.25 / vec2(textureSize(uDetailDem, 0));
    float hC = sampleTerrariumMeters(uDetailDem, demUv);
    float hE = sampleTerrariumMeters(uDetailDem, demUv + vec2(stepUv.x, 0.0));
    float hW = sampleTerrariumMeters(uDetailDem, demUv - vec2(stepUv.x, 0.0));
    float hN = sampleTerrariumMeters(uDetailDem, demUv - vec2(0.0, stepUv.y));
    float hS = sampleTerrariumMeters(uDetailDem, demUv + vec2(0.0, stepUv.y));

    float dxMeters = max(100.0, 2.0 * stepUv.x * uDemBounds.z * 40075017.0 * cosLat);
    float dyMeters = max(100.0, 2.0 * stepUv.y * uDemBounds.w * 40075017.0 * cosLat);
    float exag = 2.8;
    vec2 slope = vec2((hE - hW) / dxMeters, (hN - hS) / dyMeters) * exag;
    vec3 Ndem = normalize(N - (slope.x * E + slope.y * Nn));

    // Exact 30m shoreline mask: ocean stays mirror-smooth & Sentinel-2 ocean tile boxes get trimmed!
    float demLand = smoothstep(1.0, 14.0, hC);
    demLandMask = mix(1.0, demLand, m);
    ocean = mix(ocean, 1.0 - demLand, m);
    land = 1.0 - ocean;

    demBlend = m * demLand;
    Nb = normalize(mix(Nb, Ndem, demBlend));

    float lap = (hE + hW + hN + hS) * 0.25 - hC;
    demAO = clamp(1.0 - lap * 0.0032, 0.72, 1.08);
    demElevNorm = clamp(hC / 3000.0, 0.0, 1.0);
  }

  if (inPatch > 0.5 && uDetailColorOn > 0.001) {
    s2Raw = textureGrad(uDetailColor, dUv, dUvDx, dUvDy).rgb;
    if (NdL < 0.04) {
      neighborhood = luma(textureGrad(uDetailColor, dUv, 4.0 * dUvDx, 4.0 * dUvDy).rgb);
    }
    // Trim Sentinel-2 cleanly to DEM land where DEM is active -> eliminates blocky ocean tile squares!
    float validPx = smoothstep(0.0008, 0.008, luma(s2Raw)) * demLandMask;
    float m = uDetailColorOn * edgeMask(dUv, 0.14) * validPx;
    dayTex = mix(dayTex, s2Raw, m);
    detailed = m;
  }

  // Cloud shadow from 1-channel R8 macro cloud map
  vec2 cloudUv = vec2(fract(vUv.x + uCloudOffset), vUv.y);
  float cloudHere = smoothstep(0.18, 0.78, texture(uClouds, cloudUv).r);
  vec2 sunT = vec2(dot(L, E), dot(L, Nn));
  vec2 shOff = sunT * (0.0030 / max(NdL, 0.14)) * vec2(1.0 / (TWO_PI * cosLat), -1.0 / PI);
  float cloudShadow = smoothstep(0.18, 0.78, texture(uClouds, vec2(fract(cloudUv.x + shOff.x), clamp(cloudUv.y + shOff.y, 0.0, 1.0))).r);

  // Day-side physically shaded terrain
  vec3 albedo = pow(max(gradeDay(dayTex, ocean), vec3(0.0)), vec3(1.08)) * 1.14;
  albedo *= mix(1.0, 0.92 + 0.16 * demElevNorm, demBlend);

  float lambert = sat01((dot(Nb, L) + 0.04) / 1.04);
  float macroLight = sat01((NdL + 0.04) / 1.04);
  vec3 skyFill = vec3(0.14, 0.21, 0.34) * smoothstep(-0.08, 0.35, NdL) * (0.42 + 0.58 * demAO);
  vec3 sunTint = mix(vec3(1.0, 0.58, 0.32), vec3(1.0, 0.97, 0.92), smoothstep(-0.04, 0.24, NdL));
  vec3 directSun = sunTint * mix(macroLight, lambert, mix(0.65, 1.0, demBlend)) * demAO;
  vec3 day = albedo * (directSun * 1.28 + skyFill * 0.24);
  day *= 1.0 - 0.38 * uCloudFade * cloudShadow * smoothstep(0.0, 0.22, NdL);

  // Ocean Schlick-Fresnel solar specular glint
  vec3 H = normalize(L + V);
  float NdH = max(dot(N, H), 0.0);
  float VdH = max(dot(V, H), 0.0);
  float fres = 0.02 + 0.98 * pow(sat01(1.0 - VdH), 5.0);
  float spec = pow(NdH, 280.0) * 0.95 + pow(NdH, 26.0) * 0.075;
  spec *= (0.35 + fres) * ocean * (1.0 - 0.88 * cloudHere * uCloudFade) * smoothstep(0.0, 0.22, NdL);
  day += vec3(1.0, 0.95, 0.86) * spec * 1.4;

  // Night side: moody moonlit 30m DEM topography + 10m-sharpened urban city lights!
  vec3 nightTex = texture(uNight, vUv).rgb;
  float nl = luma(nightTex);
  float lights = pow(smoothstep(0.014, 0.50, nl), 1.5);
  float lightsOn = 1.0 - smoothstep(-0.12, 0.04, NdL);
  vec3 cityCol = mix(vec3(1.0, 0.46, 0.12), vec3(1.0, 0.80, 0.48), lights * lights * 0.85);

  // Sharpen the coarse light map using daytime reflectance and local contrast.
  float contrast = fwidth(luma(s2Raw));
  float ridge = max(0.0, luma(s2Raw) - neighborhood);
  float streets = smoothstep(0.012, 0.19, ridge) * smoothstep(0.025, 0.20, contrast);
  float regional = 1.0 - smoothstep(0.16, 0.48, length(uCamPos) - 1.0);
  // The broad orbital glow should never compete with the signal when zoomed in.
  float fineLights = lights * mix(0.042, 0.019 + 0.53 * streets, detailed);
  float cityIntensity = mix(2.2 * lights, fineLights, regional);
  cityCol = mix(cityCol, vec3(1.0, 0.49, 0.13), regional);
  vec3 city = cityCol * cityIntensity * lightsOn * (1.0 - 0.50 * cloudHere * uCloudFade);

  // Raking blue-silver moonlight over DEM mountain ridges (sculpts Santa Catalinas & Aleutian volcanoes at night!)
  vec3 moonDir = normalize(mix(-L, normalize(N + 0.65 * E + 0.50 * Nn), 0.72));
  float moonDiff = sat01(dot(Nb, moonDir));
  float moonRelief = mix(0.32, 1.85, moonDiff) * demAO;
  vec3 nightOcean = vec3(0.0022, 0.0042, 0.0085);
  vec3 nightLand = vec3(0.0055, 0.0085, 0.0145) + vec3(0.010, 0.015, 0.024) * luma(dayTex);
  vec3 nightBase = mix(nightLand, nightOcean, ocean) * mix(1.0, moonRelief, demBlend);
  vec3 moonlitDetail = (vec3(0.004, 0.007, 0.015) + dayTex * vec3(0.018, 0.028, 0.052)) * moonRelief;
  vec3 night = mix(nightBase, moonlitDetail, detailed) + city;

  float dayMix = smoothstep(-0.07, 0.10, NdL);
  vec3 col = mix(night, day, dayMix);

  // Restrained warm golden terminator bleed (visible without overpowering Canada!)
  float term = gauss((NdL + 0.018) / 0.055);
  col += vec3(0.11, 0.036, 0.014) * term * (0.20 + 0.50 * luma(albedo)) * land;

  // Integrated Surface Aerial Perspective (Rayleigh + Mie + Ozone!)
  if (uAtmoOn > 0.5) {
    vec3 rd = -V;
    vec2 atmHit = raySphere(uCamPos, rd, ATM_RADIUS);
    float distSurf = length(vPos - uCamPos);
    float tStart = max(0.0, atmHit.x);
    float tEnd = min(distSurf, atmHit.y);
    if (tEnd > tStart) {
      vec3 inScatter, trans;
      float camAlt = length(uCamPos) - 1.0;
      float apScale = mix(0.45, 0.85, smoothstep(0.02, 0.35, camAlt));
      integrateAtmosphere(uCamPos, rd, tStart, tEnd, L, 1.55 * apScale, inScatter, trans);
      col = col * mix(vec3(1.0), trans, 0.50) + inScatter * 0.65;
    }
  } else {
    float limb = pow(sat01(1.0 - NdV), 3.2);
    col = mix(col, vec3(0.45, 0.56, 0.70) * 0.4 * smoothstep(0.02, 0.45, NdL), limb * 0.7);
  }

  fragColor = vec4(col * uReveal, 1.0);
}
`
