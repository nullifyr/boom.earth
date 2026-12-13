/**
 * Scalar spherical & solar geometry (no Three.js dependency).
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
export const EARTH_RADIUS_KM = 6371.0
export const DEG = Math.PI / 180
export const RAD = 180 / Math.PI
export const MS_PER_DAY = 86_400_000

export const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x))
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/** Julian date from epoch milliseconds. */
export function julianDate(ms: number): number {
  return ms / MS_PER_DAY + 2440587.5
}

/** Greenwich Mean Sidereal Time in radians (IAU 1982). */
export function gmst(ms: number): number {
  const jd = julianDate(ms)
  const t = (jd - 2451545.0) / 36525
  let g = -6.2e-6 * t * t * t + 0.093104 * t * t + (876600 * 3600 + 8640184.812866) * t + 67310.54841
  g = ((g * DEG) / 240) % (2 * Math.PI)
  return g < 0 ? g + 2 * Math.PI : g
}

/** Rotate an ECI vector into ECEF by GMST. */
export function eciToEcef(x: number, y: number, z: number, ms: number): [number, number, number] {
  const g = gmst(ms)
  const c = Math.cos(g)
  const s = Math.sin(g)
  return [c * x + s * y, -s * x + c * y, z]
}

/** Unit vector from Earth centre to the Sun in ECI (~0.01 deg precision). */
export function sunEci(ms: number): [number, number, number] {
  const n = julianDate(ms) - 2451545.0
  const L = (280.46 + 0.9856474 * n) % 360
  const g = ((357.528 + 0.9856003 * n) % 360) * DEG
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG
  const eps = (23.439 - 0.0000004 * n) * DEG
  return [Math.cos(lambda), Math.cos(eps) * Math.sin(lambda), Math.sin(eps) * Math.sin(lambda)]
}

/** Unit vector from Earth centre to the Sun in ECEF. */
export function sunEcefUnit(ms: number): [number, number, number] {
  const [x, y, z] = sunEci(ms)
  const [ex, ey, ez] = eciToEcef(x, y, z, ms)
  const r = Math.hypot(ex, ey, ez) || 1
  return [ex / r, ey / r, ez / r]
}

/** Sub-solar geographic latitude and longitude in degrees. */
export function subsolarPoint(ms: number): { lat: number; lon: number } {
  const [ex, ey, ez] = sunEcefUnit(ms)
  return { lat: Math.asin(clamp(ez, -1, 1)) * RAD, lon: Math.atan2(ey, ex) * RAD }
}

/** Solar elevation angle (degrees) at a geographic point; positive = above horizon. */
export function sunElevationDeg(lat: number, lon: number, ms: number): number {
  const [ex, ey, ez] = sunEcefUnit(ms)
  const c = Math.cos(lat * DEG)
  const dot = c * Math.cos(lon * DEG) * ex + c * Math.sin(lon * DEG) * ey + Math.sin(lat * DEG) * ez
  return Math.asin(clamp(dot, -1, 1)) * RAD
}

/** Great-circle distance in km (haversine). */
export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = (b.lat - a.lat) * DEG
  const dLon = (b.lon - a.lon) * DEG
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(s)))
}

/** Initial compass bearing from a to b in degrees clockwise from north. */
export function bearingDeg(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const phi1 = a.lat * DEG
  const phi2 = b.lat * DEG
  const dLon = (b.lon - a.lon) * DEG
  const y = Math.sin(dLon) * Math.cos(phi2)
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon)
  return (Math.atan2(y, x) * RAD + 360) % 360
}

/** Destination lat/lon moving distanceKm along bearingDeg clockwise from north. */
export function destinationLatLon(
  latDeg: number,
  lonDeg: number,
  bearingDegVal: number,
  distanceKm: number,
): { lat: number; lon: number } {
  const phi1 = latDeg * DEG
  const lam1 = lonDeg * DEG
  const brng = bearingDegVal * DEG
  const delta = distanceKm / EARTH_RADIUS_KM
  const sinPhi1 = Math.sin(phi1)
  const cosPhi1 = Math.cos(phi1)
  const sinD = Math.sin(delta)
  const cosD = Math.cos(delta)
  const sinPhi2 = clamp(sinPhi1 * cosD + cosPhi1 * sinD * Math.cos(brng), -1, 1)
  const phi2 = Math.asin(sinPhi2)
  const lam2 = lam1 + Math.atan2(Math.sin(brng) * sinD * cosPhi1, cosD - sinPhi1 * sinPhi2)
  return { lat: phi2 * RAD, lon: ((lam2 * RAD + 540) % 360) - 180 }
}

/** Compass octant label ("N", "NNE", "S", "SSW", etc.) for a heading in degrees. */
export function compassLabel(headingDeg: number): string {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']
  const idx = Math.round((((headingDeg % 360) + 360) % 360) / 22.5) % 16
  return dirs[idx]
}

/** Plain-English compass direction ("south", "southwest", etc.). */
export function compassProse(headingDeg: number): string {
  const dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
  const idx = Math.round((((headingDeg % 360) + 360) % 360) / 45) % 8
  return dirs[idx]
}

/** Square geographic bounding box of half-size `halfKm` around (lat, lon): [minLon, minLat, maxLon, maxLat]. */
export function bboxAround(lat: number, lon: number, halfKm: number): [number, number, number, number] {
  const dLat = (halfKm / EARTH_RADIUS_KM) * RAD
  const dLon = dLat / Math.max(0.01, Math.cos(lat * DEG))
  return [lon - dLon, lat - dLat, lon + dLon, lat + dLat]
}
