/**
 * Photoreal graded Earth surface shader (linear HDR) with frequency-separated regional
 * context-patch sharpening (`PAINT` / `uCtx*` / `uDayLod`) and exact `watched.earth` tuning.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { CLOUD_COVER, COMMON, glsl, OUTPUT, PAINT, TANGENT_FRAME } from './chunks'

export const earthVertex = glsl`
  varying vec3 vPos;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  }
`

export const earthFragment = glsl`
  ${COMMON}
  ${TANGENT_FRAME}
  ${CLOUD_COVER}
  ${PAINT}

  uniform float uDayLod;
  uniform sampler2D uDetailMap;
  uniform sampler2D uPriorMap;
  uniform vec4 uDetailUv;
  uniform vec4 uPriorUv;
  uniform float uDetailOn;
  uniform float uPriorOn;
  uniform float uCloudFade;

  vec4 terrainTile(sampler2D tex, vec4 bounds, float visibility, vec2 surface) {
    vec2 uv = patchCoord(surface, bounds);
    vec2 p = vec2(uv.x, 1.0 - uv.y);
    vec3 value = textureGrad(tex, p, dFdx(p), dFdy(p)).rgb;
    float mask = visibility * patchMask(uv, vec2(0.075));
    // No-data pixels at the edge of the land mosaic retain the global ocean.
    mask *= smoothstep(0.0003, 0.004, luma(value));
    return vec4(value, mask);
  }
  uniform sampler2D uDay;
  uniform sampler2D uNight;
  uniform sampler2D uClouds;
  uniform sampler2D uData;
  uniform vec2 uDataTexel;
  uniform vec3 uSunDir;
  uniform float uCloudOffset;
  uniform float uSunIntensity;
  uniform float uBump;
  uniform float uCloudHeight;
  uniform vec3 uCityColor;
  uniform vec3 uTwilightColor;
  uniform vec3 uHazeColor;
  uniform vec3 uNightTint;
  uniform float uReveal;

  varying vec3 vPos;
  varying vec2 vUv;

  vec3 gradeDay(vec3 c, float ocean) {
    float l = luma(c);
    // -12% saturation, cool-neutral balance
    c = mix(vec3(l), c, 0.88) * vec3(0.96, 0.99, 1.03);
    // Oceans pulled toward deep ink-navy
    vec3 sea = mix(vec3(l), c, 0.55) * vec3(0.46, 0.56, 0.7);
    return mix(c, sea, ocean);
  }

  void main() {
    vec3 N = normalize(vPos);
    vec3 V = normalize(cameraPosition - vPos);
    vec3 L = normalize(uSunDir);
    float NdL = dot(N, L);
    vec3 E, Nn;
    tangentFrame(N, E, Nn);
    float cosLat = max(length(N.xz), 0.04);

    // Regional high-resolution context patch (detail from patch, low-frequency tone from global map)
    vec2 suv = sphereUv(N);
    vec4 ctx = vec4(0.0);
    if (uCtxOn > 0.001) {
      vec3 ctxLow;
      ctx = contextSample(suv, ctxLow);
      vec3 dayLow = textureLod(uDay, vUv, uDayLod).rgb;
      float ctxWater = 1.0 - smoothstep(0.002, 0.01, luma(ctx.rgb));
      ctx.rgb = max(dayLow + (ctx.rgb - ctxLow), vec3(0.0));
      ctx.a *= 1.0 - ctxWater;
    }

    // Elevation (R) + ocean mask (G)
    vec4 data = texture2D(uData, vUv);
    float ocean = smoothstep(0.35, 0.65, data.g);
    float land = 1.0 - ocean;

  #ifdef LITE
    vec3 Nb = N;
  #else
    vec2 du = vec2(uDataTexel.x * 1.5, 0.0);
    vec2 dv = vec2(0.0, uDataTexel.y * 1.5);
    float hE = texture2D(uData, vUv + du).r;
    float hW = texture2D(uData, vUv - du).r;
    float hN = texture2D(uData, vUv + dv).r;
    float hS = texture2D(uData, vUv - dv).r;
    vec2 slope = vec2((hE - hW) / (2.0 * du.x * TWO_PI * cosLat), (hN - hS) / (2.0 * dv.y * PI));
    float reliefMask = land * smoothstep(0.02, 0.12, cosLat);
    vec3 Nb = normalize(N - uBump * reliefMask * (slope.x * E + slope.y * Nn));
  #endif

    // Cloud shadows
    vec2 cloudUv = vUv + vec2(uCloudOffset, 0.0);
    float cloudHere = cloudCover(texture2D(uClouds, cloudUv).r);
  #ifdef LITE
    float cloudShadow = cloudHere;
  #else
    vec2 sunT = vec2(dot(L, E), dot(L, Nn));
    vec2 shift = sunT * (uCloudHeight / max(NdL, 0.12)) * vec2(1.0 / (TWO_PI * cosLat), 1.0 / PI);
    float cloudShadow = cloudCover(texture2D(uClouds, cloudUv + shift).r);
  #endif

    // Day side
    vec3 dayTex = texture2D(uDay, vUv).rgb;
    dayTex = mix(dayTex, ctx.rgb, ctx.a);
    float detailed = 0.0;
    if (uPriorOn > 0.001 || uDetailOn > 0.001) {
      vec4 prior = terrainTile(uPriorMap, uPriorUv, uPriorOn, suv);
      vec4 tile = terrainTile(uDetailMap, uDetailUv, uDetailOn, suv);
      detailed = min(1.0, prior.a + tile.a);
      vec3 terrain = (prior.rgb * prior.a + tile.rgb * tile.a) / max(0.001, prior.a + tile.a);
      dayTex = mix(dayTex, terrain, detailed);
    }
    vec3 albedo = pow(max(gradeDay(dayTex, ocean), vec3(0.0)), vec3(1.12)) * 1.06;
    float dayMix = smoothstep(-0.05, 0.09, NdL);
    float lambert = sat01((NdL + 0.04) / 1.04);
    float relief = clamp(1.0 + (dot(Nb, L) - NdL) * 2.2, 0.62, 1.32);
    vec3 day = albedo * uSunIntensity * lambert * mix(1.0, relief, smoothstep(0.0, 0.08, NdL));
    float lowSun = gauss((NdL - 0.03) / 0.11);
    day *= mix(vec3(1.0), vec3(1.0, 0.74, 0.55), lowSun * 0.5);
    day *= 1.0 - 0.38 * uCloudFade * cloudShadow * smoothstep(0.0, 0.2, NdL);

    // Ocean specular glint (Schlick Fresnel)
    vec3 H = normalize(L + V);
    float NdH = max(dot(N, H), 0.0);
    float VdH = max(dot(V, H), 0.0);
    float fres = 0.02 + 0.98 * pow(sat01(1.0 - VdH), 5.0);
    float spec = pow(NdH, 220.0) * 0.55 + pow(NdH, 28.0) * 0.045;
    spec *= (0.35 + fres) * ocean * (1.0 - 0.9 * cloudHere) * smoothstep(0.0, 0.25, NdL);
    day += vec3(1.0, 0.97, 0.92) * spec * uSunIntensity;

    // Day-side Rayleigh haze toward limb
    float NdV = max(dot(N, V), 0.0);
    float limb = pow(sat01(1.0 - NdV), 3.2);
    float hazeLight = smoothstep(0.02, 0.45, NdL);
    day = mix(day, uHazeColor * uSunIntensity * 0.4 * hazeLight, limb * 0.7 * smoothstep(-0.02, 0.2, NdL));

    // Night side + sodium amber city lights (> 1.0 HDR cores reach bloom threshold)
    vec3 nightTex = texture2D(uNight, vUv).rgb;
    float nl = luma(nightTex);
    float earthshine = luma(dayTex) * 0.012;
    vec3 nightBase = vec3(0.0046, 0.0057, 0.0070) * mix(1.3, 1.0, ocean) + uNightTint * earthshine + vec3(nl) * uNightTint * 0.25;
    float lights = smoothstep(0.014, 0.55, nl);
    lights = pow(lights, 1.45);
    float lightsOn = 1.0 - smoothstep(-0.14, 0.03, NdL);
    vec3 cityTint = mix(uCityColor, vec3(1.0, 0.8, 0.58), lights * lights * lights * 0.8);
    vec3 city = cityTint * lights * (1.0 - 0.45 * cloudHere) * 1.7;
    // Close views retain shaded terrain after sunset. Large-scale night
    // lights are softened so they do not obscure the finer surface.
    vec3 moonlit = vec3(0.012, 0.016, 0.021) + dayTex * vec3(0.14, 0.18, 0.23);
    vec3 night = mix(nightBase, moonlit, detailed) + city * lightsOn * (1.0 - detailed * 0.93);
    day = max(day, moonlit * detailed);

    vec3 col = mix(night, day, dayMix);

    // Subtle warm terminator band
    float dusk = gauss((NdL + 0.035) / 0.05);
    col += uTwilightColor * dusk * 0.003;

    gl_FragColor = vec4(col * uReveal, 1.0);
    ${OUTPUT}
  }
`

export const earthFallbackFragment = glsl`
  ${COMMON}
  uniform vec3 uSunDir;
  uniform vec3 uLine;
  uniform vec3 uInk;
  varying vec3 vPos;
  varying vec2 vUv;
  float gridLine(float x, float steps) {
    float f = abs(fract(x * steps + 0.5) - 0.5) / max(fwidth(x * steps), 1e-5);
    return 1.0 - sat01(f);
  }
  void main() {
    vec3 N = normalize(vPos);
    float day = smoothstep(-0.05, 0.2, dot(N, normalize(uSunDir)));
    float g = max(gridLine(vUv.x, 24.0), gridLine(vUv.y, 12.0));
    vec3 col = uInk * (0.8 + 0.6 * day) + uLine * g * (0.05 + 0.08 * day);
    gl_FragColor = vec4(col, 1.0);
    ${OUTPUT}
  }
`
