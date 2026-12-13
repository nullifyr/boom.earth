/**
 * CPU geometry and interpolation helpers shared by the raw WebGL replay layer and
 * the publish/snippet tests. This module intentionally has no renderer or Three
 * dependency. World coordinates use the globe convention from `gl/math`.
 */
import type { CarpetGrid, TrackPoint } from '@/data/types'
import { clamp, DEG, EARTH_RADIUS_KM, latLonToWorld, type Vec3 } from './gl/math'

// Older signed bundles can cross +/-180 degrees. Interpolate on the short local
// branch, retaining the continuous longitude for labels and hover readouts.
function interpolateLongitude(a: number, b: number, fraction: number): number {
  const delta = b - a
  return a + (delta - 360 * Math.round(delta / 360)) * fraction
}

export const CARPET_LIFT = 1.00045
export const CONE_FOOT_LIFT = 1.00055
export const FAN_LIFT = 1.0006

type VectorLike = readonly number[] | { readonly x: number; readonly y: number; readonly z: number }
function component(v: VectorLike, i: 0 | 1 | 2): number {
  if (!('x' in v)) return v[i] ?? 0
  return i === 0 ? v.x : i === 1 ? v.y : v.z
}

/** A tiny renderer-independent vector retaining the old x/y/z convenience API. */
export class GeometryVec3 {
  [index: number]: number
  x: number
  y: number
  z: number

  constructor(x = 0, y = 0, z = 0) {
    this.x = x; this.y = y; this.z = z
    this[0] = x; this[1] = y; this[2] = z
  }

  set(x: number, y: number, z: number): this {
    this.x = x; this.y = y; this.z = z
    this[0] = x; this[1] = y; this[2] = z
    return this
  }

  setGeographic(lat: number, lon: number, radius: number): this {
    const horizontal = Math.cos(lat * DEG) * radius
    return this.set(horizontal * Math.cos(lon * DEG), radius * Math.sin(lat * DEG), -horizontal * Math.sin(lon * DEG))
  }

  copy(v: VectorLike): this {
    return this.set(component(v, 0), component(v, 1), component(v, 2))
  }

  length(): number { return Math.hypot(this[0], this[1], this[2]) }
  lengthSq(): number { return this[0] ** 2 + this[1] ** 2 + this[2] ** 2 }
  normalize(): this {
    const n = this.length() || 1
    return this.set(this[0] / n, this[1] / n, this[2] / n)
  }
  dot(v: VectorLike): number {
    return this[0] * component(v, 0) + this[1] * component(v, 1) + this[2] * component(v, 2)
  }
  distanceTo(v: VectorLike): number {
    return Math.hypot(this[0] - component(v, 0), this[1] - component(v, 1), this[2] - component(v, 2))
  }
  addScaledVector(v: VectorLike, s: number): this {
    return this.set(this[0] + component(v, 0) * s, this[1] + component(v, 1) * s, this[2] + component(v, 2) * s)
  }
  sub(v: VectorLike): this { return this.addScaledVector(v, -1) }
  multiplyScalar(s: number): this { return this.set(this[0] * s, this[1] * s, this[2] * s) }
  clone(): GeometryVec3 { return new GeometryVec3(this[0], this[1], this[2]) }
  toArray(): Vec3 { return [this[0], this[1], this[2]] }
}

function worldPoint(lat: number, lon: number, radius: number): GeometryVec3 {
  const p: Vec3 = [0, 0, 0]
  latLonToWorld(lat, lon, radius, p)
  return new GeometryVec3(p[0], p[1], p[2])
}

/** Build the elevated world-space polyline used for an unresolved hypothetical track. */
export function buildHypotheticalTrackPoints(trackPts: readonly TrackPoint[]): GeometryVec3[] {
  return trackPts.map((point) => worldPoint(point.lat, point.lon, 1 + Math.max(0.2, point.alt_km) / EARTH_RADIUS_KM))
}

export interface CarpetMeshData {
  positions: Float32Array
  along: Float32Array
  side: Float32Array
  u: Float32Array
  index: Uint32Array
  nS: number
  nY: number
  tMin: number
  tMax: number
}

/** Convert signed Zone C carpet rows into raw WebGL vertex/index buffers. */
export function buildCarpetMeshData(grid: CarpetGrid, liftRadius = CARPET_LIFT): CarpetMeshData {
  const nS = grid.s_km.length
  const nY = grid.y_km.length
  if (nS < 2 || nY < 2) {
    return { positions: new Float32Array(), along: new Float32Array(), side: new Float32Array(), u: new Float32Array(), index: new Uint32Array(), nS: 0, nY: 0, tMin: 0, tMax: 0 }
  }
  const positions = new Float32Array(nS * nY * 3)
  const along = new Float32Array(nS * nY)
  const side = new Float32Array(nS * nY)
  const u = new Float32Array(nS * nY)
  const halfW = Math.max(1e-3, grid.half_width_km)
  let tMin = Infinity
  let tMax = -Infinity

  for (let i = 0; i < nS; i++) {
    const latRow = grid.lat[i] ?? []
    const lonRow = grid.lon[i] ?? []
    const tRow = grid.t_arrive_rel_s[i] ?? []
    const uVal = i / (nS - 1)
    for (let j = 0; j < nY; j++) {
      const idx = i * nY + j
      const p: Vec3 = [0, 0, 0]
      latLonToWorld(latRow[j] ?? 0, lonRow[j] ?? 0, liftRadius, p)
      positions[idx * 3] = p[0]; positions[idx * 3 + 1] = p[1]; positions[idx * 3 + 2] = p[2]
      const t = Number.isFinite(tRow[j]) ? tRow[j] : 0
      along[idx] = t
      side[idx] = clamp((grid.y_km[j] ?? 0) / halfW, -1, 1)
      u[idx] = uVal
      tMin = Math.min(tMin, t); tMax = Math.max(tMax, t)
    }
  }
  const index = new Uint32Array((nS - 1) * (nY - 1) * 6)
  let ptr = 0
  for (let i = 0; i < nS - 1; i++) {
    for (let j = 0; j < nY - 1; j++) {
      const a = i * nY + j, b = a + 1, c = (i + 1) * nY + j, d = c + 1
      index[ptr++] = a; index[ptr++] = c; index[ptr++] = b
      index[ptr++] = b; index[ptr++] = c; index[ptr++] = d
    }
  }
  return { positions, along, side, u, index, nS, nY, tMin, tMax }
}

export interface WavefrontPoint { lat: number; lon: number; side: number; world: GeometryVec3 }

export function createWavefrontPool(capacity: number): WavefrontPoint[] {
  return Array.from({ length: Math.max(0, capacity) }, () => ({ lat: 0, lon: 0, side: 0, world: new GeometryVec3() }))
}

/** Zero-allocation extraction of the active curved Mach front into a caller-owned pool. */
export function extractWavefrontIsochroneInto(grid: CarpetGrid, tRelS: number, pool: WavefrontPoint[], liftRadius = CONE_FOOT_LIFT): number {
  const nS = grid.s_km.length, nY = grid.y_km.length
  if (nS < 2 || nY < 2 || pool.length === 0) return 0
  const halfW = Math.max(1e-3, grid.half_width_km)
  let count = 0
  for (let j = 0; j < nY && count < pool.length; j++) {
    for (let i = 0; i < nS - 1; i++) {
      const t0 = grid.t_arrive_rel_s[i]?.[j], t1 = grid.t_arrive_rel_s[i + 1]?.[j]
      if (!Number.isFinite(t0) || !Number.isFinite(t1) || !((t0 <= tRelS && tRelS <= t1) || (t1 <= tRelS && tRelS <= t0))) continue
      const f = Math.abs(t1 - t0) < 1e-6 ? 0.5 : clamp((tRelS - t0) / (t1 - t0), 0, 1)
      const lat0 = grid.lat[i]?.[j] ?? 0, lat1 = grid.lat[i + 1]?.[j] ?? 0
      const lon0 = grid.lon[i]?.[j] ?? 0, lon1 = grid.lon[i + 1]?.[j] ?? 0
      const dst = pool[count++]
      dst.lat = lat0 + (lat1 - lat0) * f
      dst.lon = interpolateLongitude(lon0, lon1, f)
      dst.side = clamp((grid.y_km[j] ?? 0) / halfW, -1, 1)
      dst.world.setGeographic(dst.lat, dst.lon, liftRadius)
      break
    }
  }
  return count
}

export function extractWavefrontIsochrone(grid: CarpetGrid, tRelS: number, liftRadius = CONE_FOOT_LIFT): WavefrontPoint[] {
  const pool = createWavefrontPool(grid.y_km.length)
  const count = extractWavefrontIsochroneInto(grid, tRelS, pool, liftRadius)
  return pool.slice(0, count)
}

/** Build outer 95% corridor edges using the signed carpet cross-track geometry. */
export function buildSecondaryCarpetEdges(grid: CarpetGrid, liftRadius = FAN_LIFT): { left: GeometryVec3[]; right: GeometryVec3[] } {
  const nS = grid.s_km.length, nY = grid.y_km.length
  if (nS < 2 || nY < 2 || !(grid.secondary_half_width_km > grid.half_width_km + 0.5)) return { left: [], right: [] }
  const theta = grid.secondary_half_width_km / EARTH_RADIUS_KM
  const cosT = Math.cos(theta), sinT = Math.sin(theta), mid = Math.floor(nY / 2)
  const left: GeometryVec3[] = [], right: GeometryVec3[] = []
  for (let i = 0; i < nS; i++) {
    const center = worldPoint(grid.lat[i][mid], grid.lon[i][mid], 1)
    const edgeR = worldPoint(grid.lat[i][nY - 1], grid.lon[i][nY - 1], 1)
    const edgeL = worldPoint(grid.lat[i][0], grid.lon[i][0], 1)
    const tangent = edgeR.clone().sub(edgeL)
    tangent.addScaledVector(center, -center.dot(tangent))
    if (tangent.lengthSq() < 1e-12) continue
    tangent.normalize()
    left.push(center.clone().multiplyScalar(cosT).addScaledVector(tangent, -sinT).multiplyScalar(liftRadius))
    right.push(center.clone().multiplyScalar(cosT).addScaledVector(tangent, sinT).multiplyScalar(liftRadius))
  }
  return { left, right }
}

export interface InterpolatedAircraft {
  lat: number; lon: number; altKm: number
  world: GeometryVec3; forward: GeometryVec3; up: GeometryVec3
  inRange: boolean
}

export function createAircraftScratch(): InterpolatedAircraft {
  return { lat: 0, lon: 0, altKm: 0, world: new GeometryVec3(), forward: new GeometryVec3(0, 1, 0), up: new GeometryVec3(0, 0, 1), inRange: false }
}

/** Interpolate a signed track with short-arc longitude and physical altitude in km. */
export function interpolateTrackAtInto(trackPts: readonly TrackPoint[], tRelS: number, out: InterpolatedAircraft, altBoostKm = 0): boolean {
  if (trackPts.length < 2) return false
  const first = trackPts[0], last = trackPts[trackPts.length - 1]
  out.inRange = tRelS >= first.t_rel_s - 5 && tRelS <= last.t_rel_s + 35
  let seg = 0
  if (tRelS >= last.t_rel_s) seg = trackPts.length - 2
  else if (tRelS > first.t_rel_s) {
    for (let i = 0; i < trackPts.length - 1; i++) {
      if (tRelS >= trackPts[i].t_rel_s && tRelS <= trackPts[i + 1].t_rel_s) { seg = i; break }
    }
  }
  const p0 = trackPts[seg], p1 = trackPts[seg + 1]
  const dt = p1.t_rel_s - p0.t_rel_s
  // Keep the final segment velocity through the allowed late display window.
  const boundedTime = clamp(tRelS, first.t_rel_s - 5, last.t_rel_s + 35)
  const u = Math.abs(dt) < 1e-6 ? 0 : (boundedTime - p0.t_rel_s) / dt
  out.lat = p0.lat + (p1.lat - p0.lat) * u
  out.lon = interpolateLongitude(p0.lon, p1.lon, u)
  out.altKm = Math.max(0.2, p0.alt_km + (p1.alt_km - p0.alt_km) * u)
  const radius = 1 + (out.altKm + altBoostKm) / EARTH_RADIUS_KM
  out.world.setGeographic(out.lat, out.lon, radius)
  out.up.setGeographic(p0.lat, p0.lon, radius)
  out.forward.setGeographic(p1.lat, p1.lon, radius).sub(out.up)
  out.up.copy(out.world).normalize()
  out.forward.addScaledVector(out.up, -out.forward.dot(out.up))
  if (out.forward.lengthSq() < 1e-12) out.forward.set(0, 1, 0)
  else out.forward.normalize()
  return true
}

export function interpolateTrackAt(trackPts: readonly TrackPoint[], tRelS: number, altBoostKm = 0): InterpolatedAircraft | null {
  const out = createAircraftScratch()
  return interpolateTrackAtInto(trackPts, tRelS, out, altBoostKm) ? out : null
}
