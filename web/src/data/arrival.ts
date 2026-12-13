/** Direct arrivals in the original fit frame, relative to the public event epoch.
 * Distances in km, angles in degrees, speed in km/s, receiver elevations in m.
 * Regional atmosphere at 500 m knots, each [sound speed, east wind, north wind].
 */
export type Point3 = [number, number, number]
export interface ArrivalModel {
  origin: Point3
  heading: number
  offset: number
  altitude: number
  speed: number
  t0: number
  levels: Point3[]
}

const rad = Math.PI / 180
const nodes = Array.from({ length: 16 }, (_, i) => [
  0.5 * (1 - Math.cos((i + 0.5) * Math.PI / 16)),
  0.5 * (Math.cos(i * Math.PI / 16) - Math.cos((i + 1) * Math.PI / 16)),
])

function ecef([lat, lon, h]: Point3): Point3 {
  const s = Math.sin(lat * rad)
  const e2 = 6.6943799901413165e-3
  const n = 6378.137 / Math.sqrt(1 - e2 * s * s)
  const r = (n + h / 1000) * Math.cos(lat * rad)
  return [r * Math.cos(lon * rad), r * Math.sin(lon * rad), (n * (1 - e2) + h / 1000) * s]
}

export function trackXY(m: ArrivalModel, point: Point3): [number, number] {
  const [ox, oy, oz] = ecef(m.origin)
  const [x, y, z] = ecef(point)
  const lat = m.origin[0] * rad, lon = m.origin[1] * rad
  const east = -(x - ox) * Math.sin(lon) + (y - oy) * Math.cos(lon)
  const north = (z - oz) * Math.cos(lat) - Math.sin(lat) * ((x - ox) * Math.cos(lon) + (y - oy) * Math.sin(lon))
  const s = Math.sin(m.heading * rad), c = Math.cos(m.heading * rad)
  return [east * s + north * c, east * c - north * s - m.offset]
}

/** The delay is separable in along-track distance. Prepare once per receiver height. */
export function wavefront(m: ArrivalModel, elevation: number) {
  if (!Number.isFinite(elevation) || !Number.isFinite(m.speed) || m.speed <= 0 ||
      !Number.isFinite(m.altitude) || m.altitude <= 0 || m.altitude > 80 ||
      m.levels.length <= Math.ceil(2 * m.altitude)) return null
  const bottom = Math.max(-0.5, Math.min(elevation / 1000, m.altitude - 0.5))
  const dz = m.altitude - bottom, px = 1 / m.speed
  const sin = Math.sin(m.heading * rad), cos = Math.cos(m.heading * rad)
  function layer(z: number): Point3 {
    const f = Math.max(0, z * 2), i = Math.min(Math.floor(f), m.levels.length - 2)
    const a = m.levels[i], b = m.levels[i + 1]
    const c = a[0] + (b[0] - a[0]) * (f - i)
    const u = a[1] + (b[1] - a[1]) * (f - i)
    const v = a[2] + (b[2] - a[2]) * (f - i)
    return [c, 1 - px * (u * sin + v * cos), u * cos - v * sin]
  }

  // Intersect the admissible slowness intervals at both ends of each layer.
  let low = -Infinity, high = Infinity
  const ends = [bottom, m.altitude]
  for (let i = 0; i < 2 * m.altitude; i++) if (i / 2 > bottom) ends.push(i / 2)
  for (const z of ends) {
    const [c, s, w] = layer(z)
    const a = c * c - w * w, d = s * s - a * px * px
    if (!(s > 1e-6 && a > 1e-6 && d > 1e-12)) return null
    const r = c * Math.sqrt(d)
    low = Math.max(low, (-s * w - r) / a)
    high = Math.min(high, (-s * w + r) / a)
    if (!(low + 1e-6 < high)) return null
  }
  const quad = nodes.map(([z, weight]) => {
    const [c, s, w] = layer(bottom + dz * z)
    return { inv: 1 / (c * c), s, w, width: weight * dz }
  })
  function ray(py: number) {
    let y = 0, integral = 0
    for (const { inv, s, w, width } of quad) {
      const effective = s - w * py
      const q = effective * effective * inv - px * px - py * py
      if (!(effective > 1e-6 && q > 1e-12)) return null
      const pz = Math.sqrt(q)
      y += width * (py + w * effective * inv) / pz
      integral += width * pz
    }
    return { y, integral }
  }
  const left = ray(low), right = ray(high)
  const min = left?.y ?? -Infinity, max = right?.y ?? Infinity
  function delay(y: number, fringeKm = 0): number | null {
    if (!Number.isFinite(y) || !(fringeKm >= 0 && fringeKm <= 5) || y < min - fringeKm || y > max + fringeKm) return null
    if (left && y <= min) return left.integral + low * y
    if (right && y >= max) return right.integral + high * y
    let a = low, b = high
    for (let i = 0; i < 64; i++) {
      const py = (a + b) / 2
      const result = ray(py)
      if (!result) return null
      if (Math.abs(y - result.y) < 1e-7) return result.integral + py * y
      if (result.y < y) a = py
      else b = py
    }
    return null
  }
  return { min, max, delay }
}

export function directArrival(m: ArrivalModel, point: Point3, fringeKm = 0): number | null {
  const [x, y] = trackXY(m, point)
  const delay = wavefront(m, point[2])?.delay(y, fringeKm)
  return delay == null ? null : m.t0 + x / m.speed + delay
}

/** Intersection of an ENU vertical with a constant ellipsoidal height.
 * Iteratively remove tangent-plane height error without changing east or north. */
export function trackPoint(m: ArrivalModel, x: number, y: number, elev: number): [number, number] {
  const a = m.heading * rad
  const east = x * Math.sin(a) + (y + m.offset) * Math.cos(a)
  const north = x * Math.cos(a) - (y + m.offset) * Math.sin(a)
  const [ox, oy, oz] = ecef(m.origin)
  const sl = Math.sin(m.origin[0] * rad), cl = Math.cos(m.origin[0] * rad)
  const so = Math.sin(m.origin[1] * rad), co = Math.cos(m.origin[1] * rad)
  let up = 0, lat = 0, lon = 0
  for (let j = 0; j < 5; j++) {
    const u = up * cl - north * sl
    const X = ox + u * co - east * so, Y = oy + u * so + east * co, Z = oz + north * cl + up * sl
    const r = Math.hypot(X, Y), e2 = 6.6943799901413165e-3
    lat = Math.atan2(Z, r * (1 - e2))
    lon = Math.atan2(Y, X)
    for (let i = 0; i < 5; i++) lat = Math.atan2(Z + e2 * 6378.137 * Math.sin(lat) / Math.sqrt(1 - e2 * Math.sin(lat) ** 2), r)
    const h = r / Math.cos(lat) - 6378.137 / Math.sqrt(1 - e2 * Math.sin(lat) ** 2)
    up += elev / 1000 - h
  }
  return [lat / rad, lon / rad]
}
