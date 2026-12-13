/**
 * Zero-dependency 3D math, camera, and spherical geodesy for raw WebGL2.
 * Frame convention: +Y north pole, +X prime meridian (0°E), -Z 90°E.
 */
import { clamp, DEG, EARTH_RADIUS_KM, lerp, RAD, sunEcefUnit } from '@/lib/geoCore'
export { clamp, DEG, EARTH_RADIUS_KM, gmst, lerp, RAD } from '@/lib/geoCore'

export type Vec3 = [number, number, number]
export type Mat4 = Float32Array

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

export function latLonToWorld(latDeg: number, lonDeg: number, radius = 1, out: Vec3 = [0, 0, 0]): Vec3 {
  const lat = latDeg * DEG
  const lon = lonDeg * DEG
  const c = Math.cos(lat)
  out[0] = radius * c * Math.cos(lon)
  out[1] = radius * Math.sin(lat)
  out[2] = -radius * c * Math.sin(lon)
  return out
}

export function worldToLatLon(v: readonly number[]): { lat: number; lon: number } {
  const r = Math.hypot(v[0], v[1], v[2]) || 1
  return {
    lat: Math.asin(clamp(v[1] / r, -1, 1)) * RAD,
    lon: Math.atan2(-v[2], v[0]) * RAD,
  }
}

export function sunDirectionWorld(ms: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const [x, y, z] = sunEcefUnit(ms)
  out[0] = x
  out[1] = z
  out[2] = -y
  return out
}

export function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  v[0] /= l; v[1] /= l; v[2] /= l
  return v
}

export function dot(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function cross(a: readonly number[], b: readonly number[], out: Vec3 = [0, 0, 0]): Vec3 {
  const ax = a[0], ay = a[1], az = a[2]
  const bx = b[0], by = b[1], bz = b[2]
  out[0] = ay * bz - az * by
  out[1] = az * bx - ax * bz
  out[2] = ax * by - ay * bx
  return out
}

export function mat4Identity(out: Mat4 = new Float32Array(16)): Mat4 {
  out.fill(0)
  out[0] = out[5] = out[10] = out[15] = 1
  return out
}

export function mat4Perspective(fovRad: number, aspect: number, near: number, far: number, out: Mat4): Mat4 {
  const f = 1 / Math.tan(fovRad * 0.5)
  const nf = 1 / (near - far)
  out.fill(0)
  out[0] = f / aspect
  out[5] = f
  out[10] = (far + near) * nf
  out[11] = -1
  out[14] = 2 * far * near * nf
  return out
}

export function mat4LookAt(eye: readonly number[], target: readonly number[], up: readonly number[], out: Mat4): Mat4 {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2]
  let zl = Math.hypot(zx, zy, zz) || 1
  zx /= zl; zy /= zl; zz /= zl

  let xx = up[1] * zz - up[2] * zy
  let xy = up[2] * zx - up[0] * zz
  let xz = up[0] * zy - up[1] * zx
  let xl = Math.hypot(xx, xy, xz)
  if (xl < 1e-6) {
    xx = 1; xy = 0; xz = 0
  } else {
    xx /= xl; xy /= xl; xz /= xl
  }

  const yx = zy * xz - zz * xy
  const yy = zz * xx - zx * xz
  const yz = zx * xy - zy * xx

  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2])
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2])
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2])
  out[15] = 1
  return out
}

export function mat4Multiply(a: Mat4, b: Mat4, out: Mat4): Mat4 {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3]
    out[c * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3
  }
  return out
}

export function mat4RotY(rad: number, out: Mat4): Mat4 {
  mat4Identity(out)
  const c = Math.cos(rad), s = Math.sin(rad)
  out[0] = c; out[2] = -s
  out[8] = s; out[10] = c
  return out
}

/** Build column-major model matrix from right/up/forward basis, uniform scale, and translation. */
export function mat4Basis(
  right: readonly number[],
  up: readonly number[],
  forward: readonly number[],
  pos: readonly number[],
  scale: number,
  out: Mat4,
): Mat4 {
  out[0] = right[0] * scale;   out[1] = right[1] * scale;   out[2] = right[2] * scale;   out[3] = 0
  out[4] = up[0] * scale;      out[5] = up[1] * scale;      out[6] = up[2] * scale;      out[7] = 0
  out[8] = forward[0] * scale; out[9] = forward[1] * scale; out[10] = forward[2] * scale; out[11] = 0
  out[12] = pos[0];            out[13] = pos[1];            out[14] = pos[2];            out[15] = 1
  return out
}

/** Project world point into NDC [-1, 1] via column-major ViewProj matrix. Returns w. */
export function projectWorld(vp: Mat4, p: readonly number[], out: Vec3): number {
  const x = p[0], y = p[1], z = p[2]
  const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12]
  const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13]
  const cz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14]
  const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15]
  const inv = Math.abs(cw) > 1e-8 ? 1 / cw : 0
  out[0] = cx * inv; out[1] = cy * inv; out[2] = cz * inv
  return cw
}

/**
 * Orbital + tilted surface camera parameterized by:
 *  - focus (lat, lon) on unit sphere
 *  - altitudeKm above unit sphere surface
 *  - pitchDeg (0 = nadir straight down, 65 = dramatic low oblique over mountains!)
 *  - yawDeg (azimuth clockwise from north looking along ground)
 */
export function computeOrbitCamera(
  latDeg: number,
  lonDeg: number,
  altitudeKm: number,
  pitchDeg: number,
  yawDeg: number,
  aspect: number,
  fovDeg: number,
  screenShiftX = 0, // shift globe center in NDC (-1..1, e.g. +0.26 on Landing!)
  eyeOut: Vec3 = [0, 0, 0],
  targetOut: Vec3 = [0, 0, 0],
  viewOut: Mat4 = new Float32Array(16),
  projOut: Mat4 = new Float32Array(16),
  vpOut: Mat4 = new Float32Array(16),
): { near: number; far: number } {
  const surf = latLonToWorld(latDeg, lonDeg, 1, [0, 0, 0])
  // Local ENU tangent basis at focus
  const up: Vec3 = [surf[0], surf[1], surf[2]]
  let east: Vec3 = [surf[2], 0, -surf[0]]
  if (Math.hypot(east[0], east[1], east[2]) < 1e-5) east = [0, 0, -1]
  normalize(east)
  const north = normalize(cross(up, east, [0, 0, 0]))

  const altR = Math.max(0.002, altitudeKm / EARTH_RADIUS_KM)
  const pitch = clamp(pitchDeg, 0, 78) * DEG
  const yaw = yawDeg * DEG

  // Direction along ground behind the camera (looking toward yaw)
  const fwdX = Math.sin(yaw) * east[0] + Math.cos(yaw) * north[0]
  const fwdY = Math.sin(yaw) * east[1] + Math.cos(yaw) * north[1]
  const fwdZ = Math.sin(yaw) * east[2] + Math.cos(yaw) * north[2]

  // Place camera at distance altR along tilted vector from focus point
  const sinP = Math.sin(pitch), cosP = Math.cos(pitch)
  eyeOut[0] = surf[0] + altR * (cosP * up[0] - sinP * fwdX)
  eyeOut[1] = surf[1] + altR * (cosP * up[1] - sinP * fwdY)
  eyeOut[2] = surf[2] + altR * (cosP * up[2] - sinP * fwdZ)

  // Keep camera strictly outside the planet shell
  const eyeLen = Math.hypot(eyeOut[0], eyeOut[1], eyeOut[2])
  const minR = 1.0018
  if (eyeLen < minR) {
    const s = minR / eyeLen
    eyeOut[0] *= s; eyeOut[1] *= s; eyeOut[2] *= s
  }

  targetOut[0] = surf[0]
  targetOut[1] = surf[1]
  targetOut[2] = surf[2]

  // Blend camera up between world north (orbital) and look-forward (when pitched nadir)
  const orbBlend = smoothstep(0.08, 0.45, altR)
  const camUp: Vec3 = [
    lerp(fwdX, 0, orbBlend) + up[0] * (1 - orbBlend) * 0.05,
    lerp(fwdY, 1, orbBlend) + up[1] * (1 - orbBlend) * 0.05,
    lerp(fwdZ, 0, orbBlend) + up[2] * (1 - orbBlend) * 0.05,
  ]
  normalize(camUp)

  const near = clamp(altR * 0.03, 0.0004, 0.15)
  const far = Math.max(120, altR * 8 + 10)

  mat4LookAt(eyeOut, targetOut, camUp, viewOut)
  mat4Perspective(fovDeg * DEG, aspect, near, far, projOut)
  // Asymmetric frustum offset so the globe sits cleanly off-center beside landing/sheet!
  projOut[8] -= screenShiftX
  mat4Multiply(projOut, viewOut, vpOut)
  return { near, far }
}
