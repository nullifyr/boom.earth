/**
 * Three.js Vector3 coordinate helpers matching SphereGeometry UVs.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { Vector3 } from 'three'
import { DEG, RAD, sunEcefUnit } from './geoCore'

/** Geographic (lat, lon) in degrees -> Three.js world frame (+Y north, +X lon 0, -Z lon +90E). */
export function latLonToWorld(latDeg: number, lonDeg: number, radius = 1, out = new Vector3()): Vector3 {
  const lat = latDeg * DEG
  const lon = lonDeg * DEG
  const c = Math.cos(lat)
  return out.set(radius * c * Math.cos(lon), radius * Math.sin(lat), -radius * c * Math.sin(lon))
}

export function worldToLatLon(v: Vector3): { lat: number; lon: number } {
  const r = v.length() || 1
  return { lat: Math.asin(Math.max(-1, Math.min(1, v.y / r))) * RAD, lon: Math.atan2(-v.z, v.x) * RAD }
}

/** Unit vector toward the Sun in the Earth-fixed world frame. */
export function sunDirectionWorld(ms: number, out = new Vector3()): Vector3 {
  const [ex, ey, ez] = sunEcefUnit(ms)
  return out.set(ex, ez, -ey)
}
