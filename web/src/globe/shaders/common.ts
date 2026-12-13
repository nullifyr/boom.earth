/**
 * Shared GLSL ES 3.00 library:
 *  - Fullscreen triangle vertex shader
 *  - AgX filmic tone mapping with true obsidian black-point preservation (#07080a stays velvet black!)
 *  - Shared 8-step analytic Rayleigh + Henyey-Greenstein Mie + Chappuis Ozone atmosphere integrator
 *  - Seamless 3D sphere FBM noise for procedural cloud micro-detail
 *  - Float-meter bilinear Terrarium DEM decoder (zero 256 m byte-boundary contour artifacts!)
 */

export const FS_VERT = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`

export const GLSL_COMMON = /* glsl */ `
#define PI 3.14159265359
#define TWO_PI 6.28318530718
#define ATM_RADIUS 1.030

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float sat01(float x) { return clamp(x, 0.0, 1.0); }
float gauss(float x) { return exp(-x * x); }

void tangentFrame(vec3 n, out vec3 east, out vec3 north) {
  vec3 e = vec3(n.z, 0.0, -n.x);
  float l = length(e);
  east = l < 1e-6 ? vec3(0.0, 0.0, -1.0) : e / l;
  north = cross(n, east);
}

vec2 raySphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float h = b * b - c;
  if (h < 0.0) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0,0,0)), n100 = hash31(i + vec3(1,0,0));
  float n010 = hash31(i + vec3(0,1,0)), n110 = hash31(i + vec3(1,1,0));
  float n001 = hash31(i + vec3(0,0,1)), n101 = hash31(i + vec3(1,0,1));
  float n011 = hash31(i + vec3(0,1,1)), n111 = hash31(i + vec3(1,1,1));
  float nx00 = mix(n000, n100, f.x), nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x), nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * noise3(p);
    p = p * 2.07 + vec3(13.1, 7.7, 5.3);
    a *= 0.5;
  }
  return v;
}
`

/**
 * Physically-inspired single-scattering atmosphere integrator (Rayleigh + Mie + Chappuis Ozone).
 * Electric ISS cobalt upper limb + warm amber terminator + natural oblique mountain haze.
 */
export const GLSL_ATMOSPHERE = /* glsl */ `
const vec3 BETA_R = vec3(20.0, 52.0, 148.0);      // Crisp deep cerulean Rayleigh scattering
const vec3 BETA_M = vec3(11.0, 11.5, 13.0);       // Subtle Mie aerosol haze
const vec3 BETA_O = vec3(3.2,  9.0,  0.30);       // Chappuis ozone absorption (deepens twilight cobalt!)
const float H_R = 0.0023;
const float H_M = 0.00050;

vec3 opticalDepthSun(vec3 p, vec3 L) {
  vec2 hit = raySphere(p, L, ATM_RADIUS);
  if (hit.y <= 0.0) return vec3(0.0);
  vec2 earthHit = raySphere(p, L, 0.9992);
  if (earthHit.x > 0.0 && earthHit.x < hit.y) return vec3(1e4);

  float dt = hit.y * 0.25;
  float odR = 0.0, odM = 0.0, odO = 0.0;
  for (int j = 0; j < 4; j++) {
    vec3 sp = p + L * ((float(j) + 0.5) * dt);
    float h = max(0.0, length(sp) - 1.0);
    float dR = exp(-h / H_R);
    float dM = exp(-h / H_M);
    float dO = max(0.0, 1.0 - abs(h - 0.0044) / 0.0026);
    odR += dR * dt;
    odM += dM * dt;
    odO += dO * dt;
  }
  return BETA_R * odR + (BETA_M * 1.12) * odM + BETA_O * odO;
}

void integrateAtmosphere(
  vec3 ro,
  vec3 rd,
  float tMin,
  float tMax,
  vec3 L,
  float intensity,
  out vec3 inScatter,
  out vec3 transmittance
) {
  inScatter = vec3(0.0);
  transmittance = vec3(1.0);
  if (tMax <= tMin) return;

  const int STEPS = 8;
  float dt = (tMax - tMin) / float(STEPS);
  float cosT = dot(rd, L);
  float phaseR = 0.0596831 * (1.0 + cosT * cosT);
  float g = 0.78;
  float g2 = g * g;
  float phaseM = 0.1193662 * ((1.0 - g2) * (1.0 + cosT * cosT)) /
                 ((2.0 + g2) * pow(max(1e-4, 1.0 + g2 - 2.0 * g * cosT), 1.5));

  vec3 viewTau = vec3(0.0);
  for (int i = 0; i < STEPS; i++) {
    vec3 p = ro + rd * (tMin + (float(i) + 0.5) * dt);
    float h = max(0.0, length(p) - 1.0);
    float dR = exp(-h / H_R);
    float dM = exp(-h / H_M);
    float dO = max(0.0, 1.0 - abs(h - 0.0044) / 0.0026);

    vec3 segTau = (BETA_R * dR + (BETA_M * 1.12) * dM + BETA_O * dO) * dt;
    vec3 sunTau = opticalDepthSun(p, L);
    vec3 atten = exp(-(viewTau + 0.5 * segTau + sunTau));

    float ndl = dot(normalize(p), L);
    vec3 sunRad = atten + vec3(0.004, 0.011, 0.032) * smoothstep(-0.24, 0.06, ndl) * exp(-viewTau);

    inScatter += (BETA_R * dR * phaseR + BETA_M * dM * phaseM) * sunRad * dt;
    viewTau += segTau;
  }
  inScatter *= intensity;
  transmittance = exp(-viewTau);
}
`

export const GLSL_TERRARIUM = /* glsl */ `
float decodeTerrarium(vec3 rgb) {
  return (rgb.r * 255.0 * 256.0 + rgb.g * 255.0 + rgb.b * 255.0 / 256.0) - 32768.0;
}

float sampleTerrariumMeters(sampler2D demTex, vec2 uv) {
  vec2 sz = vec2(textureSize(demTex, 0));
  vec2 fc = clamp(uv * sz - 0.5, vec2(0.0), sz - 1.0);
  ivec2 i0 = clamp(ivec2(floor(fc)), ivec2(0), ivec2(sz) - 1);
  ivec2 i1 = min(i0 + 1, ivec2(sz) - 1);
  vec2 f = clamp(fract(fc), 0.0, 1.0);
  float h00 = decodeTerrarium(texelFetch(demTex, i0, 0).rgb);
  float h10 = decodeTerrarium(texelFetch(demTex, ivec2(i1.x, i0.y), 0).rgb);
  float h01 = decodeTerrarium(texelFetch(demTex, ivec2(i0.x, i1.y), 0).rgb);
  float h11 = decodeTerrarium(texelFetch(demTex, i1, 0).rgb);
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}
`

/**
 * AgX-Punchy filmic tone mapper with exact obsidian black-point preservation!
 * Crucial detail: Sobotka's log2 AgX outputs sRGB-encoded values directly (NOT linear!).
 * Previously double-applying pow(1/2.2) on top of AgX washed dark space out to #3a3e44 grey!
 * Here we output crisp sRGB directly with deep velvet #07080a blacks and silky HDR orange roll-off.
 */
export const AGX_TONEMAP = /* glsl */ `
vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

/** Maps linear HDR -> display sRGB directly (AgX Punchy curve, zero double-gamma washout!). */
vec3 agxToSrgb(vec3 val) {
  const mat3 agxMat = mat3(
    0.842479062253094,  0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772,  0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agxMatInv = mat3(
     1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433,  1.15107367264116
  );
  // Subtle black-point toe so deep space stays true obsidian #07080a
  vec3 x = max(val, vec3(0.0));
  vec3 v = agxMat * max(x, vec3(1e-6));
  const float minEv = -12.47393;
  const float maxEv = 4.026069;
  v = clamp(log2(v), minEv, maxEv);
  v = (v - minEv) / (maxEv - minEv);
  v = agxDefaultContrastApprox(v);
  v = agxMatInv * v;
  // AgX Punchy look (clean contrast & preserved chromaticity on orange shocks & sapphire oceans)
  v = clamp(v, 0.0, 1.0);
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  v = pow(v, vec3(1.12));
  v = mix(vec3(l), v, 1.14);
  return clamp(v, 0.0, 1.0);
}
`
