/**
 * Pure 3D geometry & physics helpers for sonic boom carpets, curved hyperbolic Mach wavefront
 * extraction, supersonic track interpolation, and faceted delta-wing aircraft geometry.
 */
import { BufferAttribute, BufferGeometry, Vector3 } from 'three'
import type { CarpetGrid, TrackPoint } from '@/data/types'
import { clamp, EARTH_RADIUS_KM, latLonToWorld } from '@/lib/geo'

// Older bundles wrap each point at ±180°. Stay on the local branch for interpolation.
function interpolateLongitude(a: number, b: number, fraction: number): number {
  const delta = b - a
  return a + (delta - 360 * Math.round(delta / 360)) * fraction
}

export const CARPET_LIFT = 1.00045
export const CONE_FOOT_LIFT = 1.00055
export const FAN_LIFT = 1.0006

/** Build the elevated world-space polyline used for an unresolved, hypothetical track. */
export function buildHypotheticalTrackPoints(trackPts: readonly TrackPoint[]): Vector3[] {
  return trackPts.map((point) =>
    latLonToWorld(point.lat, point.lon, 1 + Math.max(0.2, point.alt_km) / EARTH_RADIUS_KM),
  )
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

/**
 * Convert a Zone C `CarpetGrid` (`lat[nS][nY]`, `lon[nS][nY]`, `t_arrive_rel_s[nS][nY]`) into
 * indexed spherical surface mesh buffers compatible with `ribbonVertex` / `ribbonFragment`.
 */
export function buildCarpetMeshData(grid: CarpetGrid, liftRadius = CARPET_LIFT): CarpetMeshData {
  const nS = grid.s_km.length
  const nY = grid.y_km.length
  if (nS < 2 || nY < 2) {
    return {
      positions: new Float32Array(0),
      along: new Float32Array(0),
      side: new Float32Array(0),
      u: new Float32Array(0),
      index: new Uint32Array(0),
      nS: 0,
      nY: 0,
      tMin: 0,
      tMax: 0,
    }
  }

  const vCount = nS * nY
  const positions = new Float32Array(vCount * 3)
  const along = new Float32Array(vCount)
  const side = new Float32Array(vCount)
  const u = new Float32Array(vCount)
  const halfW = Math.max(1e-3, grid.half_width_km)
  const tmp = new Vector3()

  let tMin = Infinity
  let tMax = -Infinity

  for (let i = 0; i < nS; i++) {
    const uVal = i / (nS - 1)
    const latRow = grid.lat[i]
    const lonRow = grid.lon[i]
    const tRow = grid.t_arrive_rel_s[i]
    for (let j = 0; j < nY; j++) {
      const idx = i * nY + j
      latLonToWorld(latRow[j], lonRow[j], liftRadius, tmp)
      positions[idx * 3] = tmp.x
      positions[idx * 3 + 1] = tmp.y
      positions[idx * 3 + 2] = tmp.z

      const tVal = tRow[j]
      along[idx] = tVal
      if (tVal < tMin) tMin = tVal
      if (tVal > tMax) tMax = tVal

      side[idx] = clamp(grid.y_km[j] / halfW, -1, 1)
      u[idx] = uVal
    }
  }

  const quadCount = (nS - 1) * (nY - 1)
  const index = new Uint32Array(quadCount * 6)
  let ptr = 0
  for (let i = 0; i < nS - 1; i++) {
    for (let j = 0; j < nY - 1; j++) {
      const a = i * nY + j
      const b = a + 1
      const c = (i + 1) * nY + j
      const d = c + 1
      index[ptr++] = a
      index[ptr++] = c
      index[ptr++] = b
      index[ptr++] = b
      index[ptr++] = c
      index[ptr++] = d
    }
  }

  return {
    positions,
    along,
    side,
    u,
    index,
    nS,
    nY,
    tMin: Number.isFinite(tMin) ? tMin : 0,
    tMax: Number.isFinite(tMax) ? tMax : 0,
  }
}

export function createCarpetBufferGeometry(grid: CarpetGrid, liftRadius = CARPET_LIFT): {
  geometry: BufferGeometry
  data: CarpetMeshData
} {
  const data = buildCarpetMeshData(grid, liftRadius)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(data.positions, 3))
  geometry.setAttribute('aAlong', new BufferAttribute(data.along, 1))
  geometry.setAttribute('aSide', new BufferAttribute(data.side, 1))
  geometry.setAttribute('aU', new BufferAttribute(data.u, 1))
  geometry.setIndex(new BufferAttribute(data.index, 1))
  geometry.computeBoundingSphere()
  return { geometry, data }
}

export interface WavefrontPoint {
  lat: number
  lon: number
  side: number
  world: Vector3
}

/** Preallocate a reusable pool of `WavefrontPoint` structs for zero-allocation per-frame updates. */
export function createWavefrontPool(capacity: number): WavefrontPoint[] {
  return Array.from({ length: capacity }, () => ({ lat: 0, lon: 0, side: 0, world: new Vector3() }))
}

/**
 * Zero-allocation extraction of the curved hyperbolic ground intersection of the Mach shockfront at
 * time `tRelS`. Writes active ground-contact points into `pool[0..count-1]` and returns `count`.
 */
export function extractWavefrontIsochroneInto(
  grid: CarpetGrid,
  tRelS: number,
  pool: WavefrontPoint[],
  liftRadius = CONE_FOOT_LIFT,
): number {
  const nS = grid.s_km.length
  const nY = grid.y_km.length
  if (nS < 2 || nY < 2 || pool.length === 0) return 0

  const halfW = Math.max(1e-3, grid.half_width_km)
  let count = 0

  for (let j = 0; j < nY && count < pool.length; j++) {
    for (let i = 0; i < nS - 1; i++) {
      const t0 = grid.t_arrive_rel_s[i][j]
      const t1 = grid.t_arrive_rel_s[i + 1][j]
      if ((t0 <= tRelS && tRelS <= t1) || (t1 <= tRelS && tRelS <= t0)) {
        const denom = t1 - t0
        const frac = Math.abs(denom) < 1e-6 ? 0.5 : clamp((tRelS - t0) / denom, 0, 1)
        const lat = grid.lat[i][j] + (grid.lat[i + 1][j] - grid.lat[i][j]) * frac
        const lon = interpolateLongitude(grid.lon[i][j], grid.lon[i + 1][j], frac)
        const dst = pool[count++]
        dst.lat = lat
        dst.lon = lon
        dst.side = clamp(grid.y_km[j] / halfW, -1, 1)
        latLonToWorld(lat, lon, liftRadius, dst.world)
        break
      }
    }
  }
  return count
}

/**
 * Extract the curved hyperbolic ground intersection of the Mach shockfront at time `tRelS`
 * by interpolating along each cross-track column `j` where `t_arrive_rel_s[i][j]` crosses `tRelS`.
 */
export function extractWavefrontIsochrone(
  grid: CarpetGrid,
  tRelS: number,
  liftRadius = CONE_FOOT_LIFT,
): WavefrontPoint[] {
  const nY = grid.y_km.length
  if (grid.s_km.length < 2 || nY < 2) return []
  const pool = createWavefrontPool(nY)
  const count = extractWavefrontIsochroneInto(grid, tRelS, pool, liftRadius)
  return pool.slice(0, count)
}

/**
 * Build world-space left/right outer ducting corridor polylines at `±grid.secondary_half_width_km`
 * using great-circle cross-track expansion from the carpet centerline. Returns empty arrays if the
 * grid does not specify a wider secondary corridor.
 */
export function buildSecondaryCarpetEdges(
  grid: CarpetGrid,
  liftRadius = FAN_LIFT,
): { left: Vector3[]; right: Vector3[] } {
  const nS = grid.s_km.length
  const nY = grid.y_km.length
  if (nS < 2 || nY < 2 || !(grid.secondary_half_width_km > grid.half_width_km + 0.5)) {
    return { left: [], right: [] }
  }

  const left: Vector3[] = []
  const right: Vector3[] = []
  const theta = grid.secondary_half_width_km / EARTH_RADIUS_KM
  const cosT = Math.cos(theta)
  const sinT = Math.sin(theta)
  const midJ = Math.floor(nY / 2)

  const cWorld = new Vector3()
  const edgeR = new Vector3()
  const edgeL = new Vector3()
  const cross = new Vector3()

  for (let i = 0; i < nS; i++) {
    const latRow = grid.lat[i]
    const lonRow = grid.lon[i]
    latLonToWorld(latRow[midJ], lonRow[midJ], 1, cWorld)
    latLonToWorld(latRow[nY - 1], lonRow[nY - 1], 1, edgeR)
    latLonToWorld(latRow[0], lonRow[0], 1, edgeL)

    // Cross-track tangent unit vector pointing toward +y (starboard / right)
    cross.copy(edgeR).sub(edgeL)
    cross.addScaledVector(cWorld, -cross.dot(cWorld))
    if (cross.lengthSq() < 1e-12) continue
    cross.normalize()

    const rPt = new Vector3()
      .copy(cWorld)
      .multiplyScalar(cosT)
      .addScaledVector(cross, sinT)
      .multiplyScalar(liftRadius)
    const lPt = new Vector3()
      .copy(cWorld)
      .multiplyScalar(cosT)
      .addScaledVector(cross, -sinT)
      .multiplyScalar(liftRadius)
    left.push(lPt)
    right.push(rPt)
  }

  return { left, right }
}

export interface InterpolatedAircraft {
  lat: number
  lon: number
  altKm: number
  world: Vector3
  forward: Vector3
  up: Vector3
  inRange: boolean
}

/** Preallocate an `InterpolatedAircraft` target for zero-allocation per-frame track sampling. */
export function createAircraftScratch(): InterpolatedAircraft {
  return {
    lat: 0,
    lon: 0,
    altKm: 0,
    world: new Vector3(),
    forward: new Vector3(0, 1, 0),
    up: new Vector3(0, 0, 1),
    inRange: false,
  }
}

const _w0 = new Vector3()
const _w1 = new Vector3()

/**
 * Zero-allocation interpolation of aircraft 3D world pose along `trackPts` at replay time `tRelS`.
 * Writes into `out` and returns `true` if `trackPts` has at least 2 points.
 */
export function interpolateTrackAtInto(
  trackPts: readonly TrackPoint[],
  tRelS: number,
  out: InterpolatedAircraft,
  altBoostKm = 0,
): boolean {
  const n = trackPts.length
  if (n < 2) return false

  const tFirst = trackPts[0].t_rel_s
  const tLast = trackPts[n - 1].t_rel_s
  out.inRange = tRelS >= tFirst - 5 && tRelS <= tLast + 35

  let seg = 0
  if (tRelS <= tFirst) {
    seg = 0
  } else if (tRelS >= tLast) {
    seg = n - 2
  } else {
    for (let i = 0; i < n - 1; i++) {
      if (tRelS >= trackPts[i].t_rel_s && tRelS <= trackPts[i + 1].t_rel_s) {
        seg = i
        break
      }
    }
  }

  const p0 = trackPts[seg]
  const p1 = trackPts[seg + 1]
  const dt = p1.t_rel_s - p0.t_rel_s
  const rawU = Math.abs(dt) < 1e-6 ? 0 : (tRelS - p0.t_rel_s) / dt
  const u = clamp(rawU, -0.5, 1.8)

  out.lat = p0.lat + (p1.lat - p0.lat) * u
  out.lon = interpolateLongitude(p0.lon, p1.lon, u)
  out.altKm = Math.max(0.2, p0.alt_km + (p1.alt_km - p0.alt_km) * clamp(u, 0, 1))
  const radius = 1 + (out.altKm + altBoostKm) / EARTH_RADIUS_KM

  latLonToWorld(out.lat, out.lon, radius, out.world)
  latLonToWorld(p0.lat, p0.lon, radius, _w0)
  latLonToWorld(p1.lat, p1.lon, radius, _w1)
  out.up.copy(out.world).normalize()
  out.forward.copy(_w1).sub(_w0)
  out.forward.addScaledVector(out.up, -out.forward.dot(out.up))
  if (out.forward.lengthSq() < 1e-12) out.forward.set(0, 1, 0)
  else out.forward.normalize()

  return true
}

/**
 * Interpolate aircraft 3D world pose along `trackPts` at replay time `tRelS`.
 * Uses bounded linear extrapolation past track ends so the cone apex moves smoothly while
 * outer carpet wings complete their sweep.
 */
export function interpolateTrackAt(
  trackPts: readonly TrackPoint[],
  tRelS: number,
  altBoostKm = 0,
): InterpolatedAircraft | null {
  const out = createAircraftScratch()
  return interpolateTrackAtInto(trackPts, tRelS, out, altBoostKm) ? out : null
}

/**
 * Minimal faceted supersonic delta-wing geometry in local coordinates (+Z nose forward, +Y up, +X right).
 * Length = 1.0 unit (scaled to constant screen pixels each frame).
 */
export function buildDeltaWingGeometry(): BufferGeometry {
  const pos: number[] = []
  const part: number[] = []

  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number], pId: number) => {
    pos.push(...a, ...b, ...c)
    part.push(pId, pId, pId)
  }

  // Sharp delta wings (part 0 = bone)
  const nose: [number, number, number] = [0, 0, 0.56]
  const tailL: [number, number, number] = [-0.1, 0, -0.44]
  const tailR: [number, number, number] = [0.1, 0, -0.44]
  const wingL: [number, number, number] = [-0.46, -0.02, -0.32]
  const wingR: [number, number, number] = [0.46, -0.02, -0.32]
  const spineMid: [number, number, number] = [0, 0.08, 0.05]
  const spineTail: [number, number, number] = [0, 0.06, -0.44]
  const finTop: [number, number, number] = [0, 0.24, -0.42]

  // Port & starboard main delta planform
  pushTri(nose, wingL, tailL, 0)
  pushTri(nose, tailR, wingR, 0)

  // Fuselage dorsal facets
  pushTri(nose, tailL, spineMid, 0)
  pushTri(nose, spineMid, tailR, 0)
  pushTri(spineMid, tailL, spineTail, 0)
  pushTri(spineMid, spineTail, tailR, 0)

  // Vertical tail stabilizer
  pushTri(spineMid, spineTail, finTop, 2)

  // Signal-orange nose cone tip & afterburner exhaust accent (part 1)
  const tip: [number, number, number] = [0, 0.005, 0.68]
  const tipL: [number, number, number] = [-0.045, 0, 0.46]
  const tipR: [number, number, number] = [0.045, 0, 0.46]
  pushTri(tip, tipL, tipR, 1)

  const exhTop: [number, number, number] = [0, 0.045, -0.45]
  const exhL: [number, number, number] = [-0.05, -0.01, -0.45]
  const exhR: [number, number, number] = [0.05, -0.01, -0.45]
  pushTri(exhTop, exhL, exhR, 1)

  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('aPart', new BufferAttribute(new Float32Array(part), 1))
  g.computeVertexNormals()
  return g
}
