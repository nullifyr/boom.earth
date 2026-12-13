/**
 * Spherical camera pose model, north-up parallel-transport great-circle flights, velocity-carry
 * retargeting (`easeCarry` / `carrySpeed`), and off-axis perspective lens shift.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { Vector3, type PerspectiveCamera } from 'three'
import { clamp, DEG, lerp, RAD } from '@/lib/geo'

export interface Pose {
  d: Vector3
  fwd: Vector3
  r: number
  range: number
  tilt: number
  shiftX: number
  shiftY: number
}

const Y = new Vector3(0, 1, 0)
const X = new Vector3(1, 0, 0)

export function createPose(): Pose {
  return { d: new Vector3(1, 0, 0), fwd: new Vector3(0, 1, 0), r: 1, range: 2.9, tilt: 0, shiftX: 0, shiftY: 0 }
}

export function copyPose(src: Pose, out: Pose): Pose {
  out.d.copy(src.d)
  out.fwd.copy(src.fwd)
  out.r = src.r
  out.range = src.range
  out.tilt = src.tilt
  out.shiftX = src.shiftX
  out.shiftY = src.shiftY
  return out
}

export function eastNorth(d: Vector3, east: Vector3, north: Vector3): void {
  east.set(d.z, 0, -d.x)
  const l = east.length()
  if (l < 1e-9) east.set(0, 0, -1)
  else east.multiplyScalar(1 / l)
  north.crossVectors(d, east)
}

const _e = new Vector3()
const _n = new Vector3()

export function fwdFromHeading(d: Vector3, headingRad: number, out: Vector3): Vector3 {
  eastNorth(d, _e, _n)
  return out.copy(_n).multiplyScalar(Math.cos(headingRad)).addScaledVector(_e, Math.sin(headingRad))
}

export function latLonOfDir(d: Vector3): { lat: number; lon: number } {
  return { lat: Math.asin(clamp(d.y, -1, 1)) * RAD, lon: Math.atan2(-d.z, d.x) * RAD }
}

export function dirFromLatLon(lat: number, lon: number, out = new Vector3()): Vector3 {
  const la = lat * DEG
  const lo = lon * DEG
  const c = Math.cos(la)
  return out.set(c * Math.cos(lo), Math.sin(la), -c * Math.sin(lo))
}

export interface PoseSpec {
  lat: number
  lon: number
  headingDeg?: number
  range: number
  tilt?: number
  r?: number
  shiftX?: number
  shiftY?: number
}

export function makePose(s: PoseSpec, out = createPose()): Pose {
  dirFromLatLon(s.lat, s.lon, out.d)
  fwdFromHeading(out.d, (s.headingDeg ?? 0) * DEG, out.fwd)
  out.r = s.r ?? 1
  out.range = s.range
  out.tilt = s.tilt ?? 0
  out.shiftX = s.shiftX ?? 0
  out.shiftY = s.shiftY ?? 0
  return out
}

export function poseToCamera(p: Pose, outPos: Vector3, outUp: Vector3, outTarget: Vector3): void {
  outTarget.copy(p.d).multiplyScalar(p.r)
  const ct = Math.cos(p.tilt)
  const st = Math.sin(p.tilt)
  outPos.copy(outTarget).addScaledVector(p.d, p.range * ct).addScaledVector(p.fwd, -p.range * st)
  outUp.copy(p.fwd).multiplyScalar(ct).addScaledVector(p.d, st).normalize()
}

export function rotateAbout(v: Vector3, k: Vector3, a: number, out: Vector3): Vector3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const kv = k.dot(v)
  const cx = k.y * v.z - k.z * v.y
  const cy = k.z * v.x - k.x * v.z
  const cz = k.x * v.y - k.y * v.x
  return out.set(
    v.x * c + cx * s + k.x * kv * (1 - c),
    v.y * c + cy * s + k.y * kv * (1 - c),
    v.z * c + cz * s + k.z * kv * (1 - c),
  )
}

export function signedAngle(from: Vector3, to: Vector3, axis: Vector3): number {
  const cx = from.y * to.z - from.z * to.y
  const cy = from.z * to.x - from.x * to.z
  const cz = from.x * to.y - from.y * to.x
  return Math.atan2(cx * axis.x + cy * axis.y + cz * axis.z, from.dot(to))
}

export const wrapPi = (a: number): number => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI))

export function orthonormalize(p: Pose): void {
  p.d.normalize()
  p.fwd.addScaledVector(p.d, -p.fwd.dot(p.d))
  if (p.fwd.lengthSq() < 1e-12) fwdFromHeading(p.d, 0, p.fwd)
  else p.fwd.normalize()
}

export interface FlightPlan {
  duration: number
  bump: number
}

export const FLIGHT_MIN_S = 2.4
export const FLIGHT_MAX_S = 3.6

export function planFlight(a: Pose, b: Pose): FlightPlan {
  const theta = Math.acos(clamp(a.d.dot(b.d), -1, 1))
  const dl = Math.abs(Math.log(Math.max(1e-4, b.range) / Math.max(1e-4, a.range)))
  const duration = FLIGHT_MIN_S + (FLIGHT_MAX_S - FLIGHT_MIN_S) * clamp(theta / 2 + dl / 3, 0, 1)
  const peak = Math.min(3.2, theta * 1.3)
  const hi = Math.max(a.range, b.range)
  const bump = peak > hi ? Math.log(peak / hi) : 0
  return { duration, bump }
}

const _n1 = new Vector3()
const _ta = new Vector3()
const _tb = new Vector3()
const _tt = new Vector3()
const _d = new Vector3()

export function interpolatePose(a: Pose, b: Pose, t: number, bump: number, out: Pose, tiltT = t): Pose {
  const dot = clamp(a.d.dot(b.d), -1, 1)
  const theta = Math.acos(dot)
  if (theta < 1e-7) {
    out.d.copy(a.d).lerp(b.d, t).normalize()
    const phi = signedAngle(a.fwd, b.fwd, out.d)
    rotateAbout(a.fwd, out.d, phi * t, out.fwd)
  } else {
    _n1.crossVectors(a.d, b.d)
    if (_n1.lengthSq() < 1e-14) _n1.crossVectors(a.d, Math.abs(a.d.y) < 0.9 ? Y : X)
    _n1.normalize()
    rotateAbout(a.d, _n1, theta * t, _d)
    out.d.copy(_d)
    _ta.crossVectors(_n1, a.d)
    _tb.crossVectors(_n1, b.d)
    _tt.crossVectors(_n1, out.d)
    const relA = signedAngle(_ta, a.fwd, a.d)
    const relB = signedAngle(_tb, b.fwd, b.d)
    const rel = relA + wrapPi(relB - relA) * t
    rotateAbout(_tt, out.d, rel, out.fwd)
  }
  if (t >= 1) {
    out.d.copy(b.d)
    out.fwd.copy(b.fwd)
  }
  orthonormalize(out)
  const s = Math.sin(Math.PI * clamp(t, 0, 1))
  out.range = Math.exp(lerp(Math.log(a.range), Math.log(b.range), t) + bump * s)
  const relax = clamp(bump / 0.6, 0, 1) * 0.85
  out.tilt = lerp(a.tilt, b.tilt, tiltT) * (1 - relax * s)
  out.r = lerp(a.r, b.r, t)
  out.shiftX = lerp(a.shiftX, b.shiftX, t)
  out.shiftY = lerp(a.shiftY, b.shiftY, t)
  return out
}

export function tiltProgress(t: number, fromTilt: number, toTilt: number): number {
  const u = toTilt > fromTilt + 1e-4 ? clamp((t - 0.5) / 0.5, 0, 1) : toTilt < fromTilt - 1e-4 ? clamp(t / 0.5, 0, 1) : t
  return u * u * (3 - 2 * u)
}

export function flightLength(a: Pose, b: Pose, tanHalf: number): number {
  const theta = Math.acos(clamp(a.d.dot(b.d), -1, 1))
  const rMean = Math.sqrt(Math.max(1e-6, a.range * b.range))
  const pan = theta / (rMean * tanHalf)
  const zoom = Math.log(Math.max(1e-4, b.range) / Math.max(1e-4, a.range))
  return Math.hypot(pan, zoom)
}

const _along = new Vector3()

/** Initial normalized speed for velocity-carry retargeting (`easeCarry`). */
export function carrySpeed(
  from: Pose,
  to: Pose,
  vel: { pan: number; dir: Vector3; zoom: number },
  tanHalf: number,
  durationS: number,
): number {
  const L = flightLength(from, to, tanHalf)
  if (L < 1e-6 || durationS <= 0) return 0
  _along.copy(to.d).addScaledVector(from.d, -to.d.dot(from.d))
  const along = _along.lengthSq() > 1e-12 ? vel.dir.dot(_along.normalize()) : 0
  const theta = Math.acos(clamp(from.d.dot(to.d), -1, 1))
  const rMean = Math.sqrt(Math.max(1e-6, from.range * to.range))
  const ux = theta / (rMean * tanHalf) / L
  const uz = Math.log(Math.max(1e-4, to.range) / Math.max(1e-4, from.range)) / L
  const v = Math.max(0, ((vel.pan * along) / (from.range * tanHalf)) * ux + vel.zoom * uz)
  return v / (L / durationS)
}

/** Cubic Hermite ease-out carrying current visual velocity across mid-flight retargets. */
export function easeCarry(v0: number): (t: number) => number {
  const v = clamp(v0, 0, 2.8)
  return (t: number) => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    const t2 = t * t
    const t3 = t2 * t
    return 3 * t2 - 2 * t3 + v * (t3 - 2 * t2 + t)
  }
}

export function applyPoseToCamera(
  p: Pose,
  camera: PerspectiveCamera,
  vp: { width: number; height: number },
  fovDeg: number,
  tmp = { pos: new Vector3(), up: new Vector3(), target: new Vector3() },
): number {
  poseToCamera(p, tmp.pos, tmp.up, tmp.target)
  camera.position.copy(tmp.pos)
  camera.up.copy(tmp.up)
  camera.lookAt(tmp.target)
  const alt = Math.max(0.0005, tmp.pos.length() - 1)
  camera.fov = fovDeg
  camera.aspect = vp.width / Math.max(1, vp.height)
  camera.near = clamp(alt * 0.15, 0.0002, 0.5)
  camera.far = 400
  camera.updateProjectionMatrix()
  camera.projectionMatrix.elements[8] = -p.shiftX
  camera.projectionMatrix.elements[9] = -p.shiftY
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  camera.updateMatrixWorld()
  return alt
}

export const damp = (dt: number, tau: number): number => 1 - Math.exp(-dt / Math.max(tau, 1e-4))
