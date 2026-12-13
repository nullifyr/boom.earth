/**
 * Museum-Grade Supersonic Boom & Tactical Overlay Shaders:
 *  1. Physical N-Wave Ground Carpet (+ΔP HDR orange compression crest, −ΔP cool-ice rarefaction dip,
 *     faint tail shock, graduated 30s major / 10s fading whisper isochrones)
 *  2. Schlieren Fresnel Mach Shock Cone (analytic cone normals -> glassy silhouette rim glow +
 *     apex compression caustics + bright ground-contact seam)
 *  3. Sculpted Aerospace Supersonic Silhouette (brushed titanium rim + dark canopy + HDR afterburners)
 *  4. Screen-space anti-aliased Instanced Hairlines (vector coastlines, uncertainty fans, contrail, 3D Pa needles)
 */
import { GLSL_COMMON } from './common'

// ───────────────────────────── 1. Physical N-Wave Carpet Ribbon ─────────────────────────────

export const RIBBON_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aAlong;
layout(location = 2) in float aSide;
layout(location = 3) in float aU;
uniform mat4 uViewProj;
out float vAlong;
out float vSide;
out float vU;
out vec3 vPos;
void main() {
  vAlong = aAlong;
  vSide = aSide;
  vU = aU;
  vPos = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`

export const RIBBON_FRAG = `#version 300 es
precision highp float;
${GLSL_COMMON}

uniform float uNow;
uniform float uPx;
uniform int uKind;        // 0 = solid confirmed boom, 1 = dashed likely, 2 = track only
uniform vec3 uColor;      // signal orange (#ff6a1a linear)
uniform vec3 uIce;        // rarefaction ice (#a9c7d3 linear)
uniform vec3 uBone;       // isochrone bone (#ece8e0 linear)
uniform float uOpacity;
uniform float uLive;      // 1 during active sweep, 0.2 when parked
uniform vec3 uSunDir;

in float vAlong;
in float vSide;
in float vU;
in vec3 vPos;
out vec4 fragColor;

float pxLine(float d, float fw, float widthPx) {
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
  float lead = uNow - vAlong;          // > 0 behind the advancing Mach front
  float swept = smoothstep(-fwA, fwA, lead);
  float ends = smoothstep(0.0, 0.06, vU) * (1.0 - smoothstep(0.94, 1.0, vU));
  float w = max(1.0, uPx);

  float edge = pxLine(1.0 - abs(vSide), fwS, w) * step(0.5, abs(vSide));
  float track = pxLine(vSide, fwS, w);
  float dashPx = vAlong / fwA / w;
  float dash = step(0.45, fract(dashPx / 12.0));

  float daylight = smoothstep(-0.12, 0.22, dot(normalize(vPos), normalize(uSunDir)));
  vec4 acc = vec4(uColor, 0.0);

  if (uKind == 2) {
    acc = vec4(uBone, track * mix(0.28, 0.72, swept));
  } else {
    float leadPx = lead / fwA / w;

    // ── Physical N-Wave Ground Pressure Profile (+ΔP compression -> −ΔP rarefaction -> tail shock)
    // 1. Subtle warm pressure wash directly behind bow shock
    float fresh = exp(-max(lead, 0.0) / 14.0) * exp(-max(leadPx, 0.0) / 36.0) * swept;
    float lateralFalloff = 1.0 - 0.35 * vSide * vSide;
    acc = vec4(uColor, min(0.42, fresh * 0.28 * lateralFalloff * mix(0.65, 1.0, daylight)));

    // 2. Cool-ice rarefaction trough (−ΔP) trailing 5..14 px behind the compression crest!
    float rare = gauss((leadPx - 9.0) / 4.2) * swept * uLive * 0.26 * lateralFalloff;
    acc = over(vec4(uIce * 1.15, rare), acc);

    // 3. Faint trailing tail shock (recompression back to ambient) ~19 px behind bow!
    float tailShock = gauss((leadPx - 19.5) / 1.4) * swept * uLive * 0.22 * lateralFalloff;
    acc = over(vec4(mix(uBone, uColor, 0.45), tailShock), acc);

    // ── Graduated Isochrones: crisp 30s major arcs + whisper-quiet 10s arcs that fade gracefully with age!
    float ageFade = mix(0.24, 1.0, exp(-max(lead, 0.0) / 140.0));
    float iso10Coord = vAlong * 0.1;
    float iso10Line = pxLine(abs(fract(iso10Coord + 0.5) - 0.5), max(fwidth(iso10Coord), 1e-5), w);
    float iso30Coord = vAlong / 30.0;
    float iso30Line = pxLine(abs(fract(iso30Coord + 0.5) - 0.5), max(fwidth(iso30Coord), 1e-5), w * 1.15);
    float maskIso = swept * step(abs(vSide), 0.985) * smoothstep(4.0, 14.0, abs(lead) / fwA);
    acc = over(vec4(uBone, iso10Line * maskIso * 0.085 * ageFade), acc);
    acc = over(vec4(uBone, iso30Line * maskIso * 0.20 * (0.45 + 0.55 * ageFade)), acc);

    // ── Lateral cutoff rails + delicate centerline
    float edgeOn = uKind == 1 ? edge * dash : edge;
    vec3 edgeCol = mix(uBone, uColor, swept);
    acc = over(vec4(edgeCol, edgeOn * mix(0.14, 0.62, swept)), acc);
    acc = over(vec4(uColor, track * 0.20 * swept * (uKind == 1 ? 1.0 : dash)), acc);

    // ── HDR Bow Shock Compression Crest (+ΔP, blooms gently through AgX!)
    float core = pxLine(lead, fwA, w * 1.65);
    float halo = leadPx > 0.0 ? exp(-leadPx / 7.5) : exp(leadPx / 1.6);
    float frontA = max(core, halo * 0.40 * uLive) * mix(0.22, 1.0, uLive);
    vec3 frontCol = mix(uColor * 1.25, uColor * 2.1 + vec3(0.45, 0.25, 0.08), core);
    acc = over(vec4(frontCol, min(1.0, frontA)), acc);
  }

  float a = acc.a * ends * uOpacity;
  if (a < 0.003) discard;
  fragColor = vec4(acc.rgb, a);
}
`

// ───────────────────────────── 2. Schlieren Fresnel Mach Shock Cone ─────────────────────────────

export const CONE_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aV;
layout(location = 3) in float aS;
uniform mat4 uViewProj;
out vec3 vPos;
out vec3 vNormal;
out float vV;
out float vS;
void main() {
  vPos = aPos;
  vNormal = aNormal;
  vV = aV;
  vS = aS;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`

export const CONE_FRAG = `#version 300 es
precision highp float;
${GLSL_COMMON}

uniform vec3 uCamPos;
uniform vec3 uColor;
uniform vec3 uIce;
uniform vec3 uBone;
uniform float uOpacity;
uniform float uTime;

in vec3 vPos;
in vec3 vNormal;
in float vV;
in float vS;
out vec4 fragColor;

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vPos);

  // Glassy Fresnel grazing silhouette glow — makes the 3D cone visibly sculptural from every angle!
  float ndv = abs(dot(N, V));
  float fresnel = pow(sat01(1.0 - ndv), 2.1);

  // Mach-cone optical density profile: bright compression near apex + luminous ground-contact caustic!
  float apexGlow = exp(-vV * 6.5) * 0.42;
  float groundCaustic = pow(vV, 5.5) * 0.34;
  float lateralRim = smoothstep(0.76, 1.0, abs(vS)) * 0.22;

  // Delicate animated Schlieren refraction striae along the shock envelope
  float schlieren = 0.85 + 0.15 * sin(vV * 42.0 - uTime * 3.5);

  float energy = (0.025 + fresnel * 0.26 + apexGlow + groundCaustic + lateralRim) * schlieren;
  // Color temperature shift: white-hot ivory at apex -> signal orange compression -> ice-tinted mid-cone glass
  vec3 col = mix(uBone * 1.4, mix(uIce * 0.85, uColor * 1.35, 0.58 + 0.35 * vV), smoothstep(0.0, 0.28, vV));
  col += uColor * groundCaustic * 1.6;

  float a = energy * uOpacity;
  if (a < 0.001) discard;
  // Additive blending: premultiply energy cleanly
  fragColor = vec4(col * a, 1.0);
}
`

// ───────────────────────────── 3. Sculpted Aerospace Aircraft ─────────────────────────────

export const AIRCRAFT_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aPart;
uniform mat4 uModel;
uniform mat4 uViewProj;
out vec3 vPos;
out vec3 vNormal;
out float vPart;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vPos = wp.xyz;
  vNormal = normalize(mat3(uModel) * aNormal);
  vPart = aPart;
  gl_Position = uViewProj * wp;
}
`

export const AIRCRAFT_FRAG = `#version 300 es
precision highp float;
${GLSL_COMMON}

uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uBone;
uniform vec3 uSignal;
uniform float uOpacity;
in vec3 vPos;
in vec3 vNormal;
in float vPart;
out vec4 fragColor;

void main() {
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vPos);
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);

  float ndl = max(dot(N, L), 0.0);
  float spec = pow(max(dot(N, H), 0.0), 48.0);
  float rim = pow(sat01(1.0 - max(dot(N, V), 0.0)), 2.8);

  vec3 col;
  if (vPart > 0.5 && vPart < 1.5) {
    // Twin HDR afterburners -> subtle AgX bloom!
    col = uSignal * 2.4 + vec3(0.8, 0.45, 0.15);
  } else if (vPart >= 1.5) {
    // Dark smoked stealth canopy / canted fins with crisp sky reflection
    col = vec3(0.035, 0.045, 0.062) + vec3(0.35, 0.48, 0.65) * (rim * 0.45 + spec * 0.65);
  } else {
    // Brushed titanium-bone airframe with warm directional lighting + cool sky rim
    col = uBone * (0.28 + 0.72 * ndl) + vec3(0.95, 0.92, 0.88) * spec * 0.55 + vec3(0.55, 0.72, 0.92) * rim * 0.32;
  }
  fragColor = vec4(col, uOpacity);
}
`

// ───────────────────────────── 4. Instanced Screen-Space Hairlines ─────────────────────────────

export const HAIRLINE_VERT = `#version 300 es
layout(location = 0) in vec2 aQuad;
layout(location = 1) in vec3 aStart;
layout(location = 2) in vec3 aEnd;
layout(location = 3) in vec2 aAlpha;
layout(location = 4) in float aPhase;

uniform mat4 uView;
uniform mat4 uProj;
uniform vec2 uResolution;
uniform float uWidth;
uniform float uPx;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform float uNightBoost; // >0 boosts coastline legibility on the night hemisphere!

out float vAlpha;
out float vAlongPx;
out float vSide;
out float vHalf;
out float vNightFactor;

void main() {
  vec4 s = uView * vec4(aStart, 1.0);
  vec4 e = uView * vec4(aEnd, 1.0);
  float nearZ = uProj[3][2] / (uProj[2][2] - 1.0);
  if (s.z > -nearZ && e.z > -nearZ) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // Horizon cull back-facing segments on the far hemisphere
  vec3 mid = normalize((aStart + aEnd) * 0.5);
  float facing = dot(mid, normalize(uCamPos - mid));
  if (facing < -0.02) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  if (s.z > -nearZ) s = mix(s, e, (s.z + nearZ) / (s.z - e.z));
  if (e.z > -nearZ) e = mix(e, s, (e.z + nearZ) / (e.z - s.z));

  vec4 cs = uProj * s;
  vec4 ce = uProj * e;
  vec2 ss = cs.xy / cs.w * uResolution * 0.5;
  vec2 se = ce.xy / ce.w * uResolution * 0.5;
  vec2 dir = se - ss;
  float len = length(dir);
  dir = len > 1e-4 ? dir / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float hw = uWidth * uPx * 0.5 + 1.0;

  vec4 c = aQuad.x < 0.5 ? cs : ce;
  vec2 along = dir * (aQuad.x < 0.5 ? -0.5 : 0.5);
  c.xy += (nrm * aQuad.y * hw + along) / (uResolution * 0.5) * c.w;
  gl_Position = c;

  float ndl = dot(mid, normalize(uSunDir));
  vNightFactor = mix(1.0, 1.0 + uNightBoost, 1.0 - smoothstep(-0.15, 0.12, ndl));
  vAlpha = (aQuad.x < 0.5 ? aAlpha.x : aAlpha.y) * smoothstep(-0.02, 0.12, facing);
  vAlongPx = (aPhase + (aQuad.x < 0.5 ? -0.5 : len + 0.5) / uPx) * c.w;
  vSide = aQuad.y * hw;
  vHalf = uWidth * uPx * 0.5;
}
`

export const HAIRLINE_FRAG = `#version 300 es
precision highp float;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uDashLength;
uniform float uDashGap;

in float vAlpha;
in float vAlongPx;
in float vSide;
in float vHalf;
in float vNightFactor;
out vec4 fragColor;

void main() {
  float cov = 1.0 - smoothstep(vHalf - 0.5, vHalf + 0.5, abs(vSide));
  float dash = 1.0;
  if (uDashLength > 0.0 && uDashGap > 0.0) {
    float cycle = uDashLength + uDashGap;
    float dPx = vAlongPx * gl_FragCoord.w;
    float phase = abs(mod(dPx + 0.5 * uDashGap, cycle) - 0.5 * cycle);
    float edge = max(0.5 * fwidth(dPx), 0.35);
    dash = 1.0 - smoothstep(uDashLength * 0.5 - edge, uDashLength * 0.5 + edge, phase);
  }
  float a = clamp(cov * dash * vAlpha * uOpacity * vNightFactor, 0.0, 1.0);
  if (a < 0.003) discard;
  fragColor = vec4(uColor, a);
}
`
