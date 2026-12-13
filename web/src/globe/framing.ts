/**
 * Camera framing: viewport & UI-inset free-rect math, texture-resolution zoom floor
 * (`<= 2.5 px/texel`), limb-vs-HUD clearance, North America orbital pose, West US place pose,
 * and boom choreography Chase / Sweep / Settle poses.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { isStacked } from '@/lib/layout'
import type { UiInsets } from '@/state/store'
import { clamp, computeOrbitCamera, DEG, EARTH_RADIUS_KM, projectWorld, RAD, type Vec3, worldToLatLon } from './gl/math'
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

export type TextureLevel = '1k' | '2k' | '4k' | '8k'

export interface Viewport {
  width: number
  height: number
}

export type Insets = UiInsets
export const NO_INSETS: Readonly<Insets> = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 })

export const isPhone = (vp: Viewport): boolean => isStacked(vp.width, vp.height)

// ───────────────────────────── free rect ─────────────────────────────

export interface FreeRect {
  x0: number
  y0: number
  x1: number
  y1: number
}

export function freeRect(vp: Viewport, insets: Insets = NO_INSETS, out?: FreeRect): FreeRect {
  const W = Math.max(1, vp.width)
  const H = Math.max(1, vp.height)
  let x0 = clamp(insets.left, 0, W)
  let x1 = clamp(W - insets.right, 0, W)
  let y0 = clamp(insets.top, 0, H)
  let y1 = clamp(H - insets.bottom, 0, H)
  if (x1 - x0 < 1) {
    const m = clamp((x0 + x1) / 2, 0.5, W - 0.5)
    x0 = m - 0.5
    x1 = m + 0.5
  }
  if (y1 - y0 < 1) {
    const m = clamp((y0 + y1) / 2, 0.5, H - 0.5)
    y0 = m - 0.5
    y1 = m + 0.5
  }
  if (!out) return { x0, y0, x1, y1 }
  out.x0 = x0
  out.y0 = y0
  out.x1 = x1
  out.y1 = y1
  return out
}

export function freeShift(vp: Viewport, insets: Insets = NO_INSETS): { shiftX: number; shiftY: number } {
  const f = freeRect(vp, insets)
  return {
    shiftX: (f.x0 + f.x1) / Math.max(1, vp.width) - 1,
    shiftY: 1 - (f.y0 + f.y1) / Math.max(1, vp.height),
  }
}

// ───────────────────────────── lens & texture-resolution floor ─────────────────────────────

export function fovFor(vp: Viewport): number {
  const aspect = vp.width / Math.max(1, vp.height)
  const minH = 22 * DEG
  const v = 2 * Math.atan(Math.tan(minH / 2) / aspect)
  return Math.max(30 * DEG, v) * RAD
}

const pxPerTan = (vp: Viewport): number => vp.height / 2 / Math.tan((fovFor(vp) * DEG) / 2)

export function rangeForGroundKm(vp: Viewport, f: FreeRect, km: number): number {
  const spanPx = Math.max(24, Math.min(f.x1 - f.x0, 1.25 * (f.y1 - f.y0)))
  return (km / EARTH_RADIUS_KM) * (pxPerTan(vp) / spanPx)
}

export const TEXTURE_WIDTH: Record<TextureLevel, number> = {
  '1k': 1024,
  '2k': 2048,
  '4k': 4096,
  '8k': 8192,
}

export const kmPerTexel = (level: TextureLevel): number => 40075 / TEXTURE_WIDTH[level]

/** Never zoom past 2.5 CSS px per source ground texel so terrain never turns into a blurry slab. */
export const MAX_PX_PER_TEXEL = 2.5

export function activeKmPerTexel(level: TextureLevel, ctxKmPerTexel: number | null = null): number {
  const globalKm = kmPerTexel(level)
  return ctxKmPerTexel !== null && ctxKmPerTexel > 0 ? Math.min(globalKm, ctxKmPerTexel) : globalKm
}

export function minRangeFor(vp: Viewport, level: TextureLevel, ctxKmPerTexel: number | null = null): number {
  const kmPerPx = activeKmPerTexel(level, ctxKmPerTexel) / MAX_PX_PER_TEXEL
  return Math.max(ABS_MIN_RANGE, (kmPerPx / EARTH_RADIUS_KM) * pxPerTan(vp))
}

export function pxPerTexelAt(
  vp: Viewport,
  rangeR: number,
  level: TextureLevel,
  ctxKmPerTexel: number | null = null,
): number {
  const kmPerPx = (rangeR * EARTH_RADIUS_KM) / Math.max(1, pxPerTan(vp))
  return activeKmPerTexel(level, ctxKmPerTexel) / Math.max(1e-6, kmPerPx)
}

// ───────────────────────────── limb clearance ─────────────────────────────

export function trReadoutBox(vp: Viewport, margin = 0) {
  return { x0: vp.width - 320 - margin, x1: vp.width - 16 + margin, y0: 16 - margin, y1: 80 + margin }
}

const _eye: Vec3 = [0, 0, 0]
const _target: Vec3 = [0, 0, 0]
const _view = new Float32Array(16)
const _proj = new Float32Array(16)
const _vp = new Float32Array(16)
const _c: Vec3 = [0, 0, 0]
const _u: Vec3 = [0, 0, 0]
const _w: Vec3 = [0, 0, 0]
const _p: Vec3 = [0, 0, 0]

export function limbCrossesBox(
  vp: Viewport,
  spec: PoseSpec,
  box: { x0: number; x1: number; y0: number; y1: number },
  n = 180,
): boolean {
  computeOrbitCamera(
    spec.lat,
    spec.lon,
    Math.max(0.002, spec.range) * EARTH_RADIUS_KM,
    (spec.tilt ?? 0) * RAD,
    spec.headingDeg ?? 0,
    vp.width / Math.max(1, vp.height),
    fovFor(vp),
    spec.shiftX ?? 0,
    _eye,
    _target,
    _view,
    _proj,
    _vp,
  )
  const d = Math.hypot(_eye[0], _eye[1], _eye[2])
  if (d <= 1.001) return false
  _c[0] = _eye[0] / d; _c[1] = _eye[1] / d; _c[2] = _eye[2] / d
  const rad = Math.sqrt(Math.max(0, 1 - 1 / (d * d)))
  _u[0] = -_c[2]; _u[1] = 0; _u[2] = _c[0]
  if (Math.hypot(_u[0], _u[1], _u[2]) < 1e-9) { _u[0] = -_c[2]; _u[1] = _c[0]; _u[2] = 0 }
  const ul = Math.hypot(_u[0], _u[1], _u[2]) || 1
  _u[0] /= ul; _u[1] /= ul; _u[2] /= ul
  _w[0] = _c[1] * _u[2] - _c[2] * _u[1]
  _w[1] = _c[2] * _u[0] - _c[0] * _u[2]
  _w[2] = _c[0] * _u[1] - _c[1] * _u[0]
  _c[0] /= d; _c[1] /= d; _c[2] /= d
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI
    _p[0] = _c[0] + _u[0] * rad * Math.cos(a) + _w[0] * rad * Math.sin(a)
    _p[1] = _c[1] + _u[1] * rad * Math.cos(a) + _w[1] * rad * Math.sin(a)
    _p[2] = _c[2] + _u[2] * rad * Math.cos(a) + _w[2] * rad * Math.sin(a)
    projectWorld(_vp, _p, _p)
    if (_p[2] <= -1 || _p[2] >= 1) continue
    const x = ((_p[0] + 1) / 2) * vp.width
    const y = ((1 - _p[1]) / 2) * vp.height
    if (x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1) return true
  }
  return false
}

// ───────────────────────────── canonical poses ─────────────────────────────

export const NA_LANDING_LAT = 36
export const NA_LANDING_LON = -104
export const NA_LANDING_RANGE = { desktop: 2.9, stacked: 3.4 } as const
export const NA_LANDING_TILT = { desktop: 16 * DEG, stacked: 12 * DEG } as const

/**
 * Orbital North America landing pose: 36°N 104°W, 2.9 R (3.4 R stacked), 16° tilt (12° stacked)
 * north-up so the Arctic polar limb sits cleanly under the atmosphere rim (~73% from centre to top)
 * and the subject frames naturally inside `freeRect(insets)`.
 */
export function orbitalNaPose(vp: Viewport, insets: Insets, dLat = 0, dLon = 0): PoseSpec {
  const stacked = isPhone(vp)
  const shift = freeShift(vp, insets)
  return {
    lat: NA_LANDING_LAT + dLat,
    lon: NA_LANDING_LON + dLon,
    headingDeg: 0,
    range: stacked ? NA_LANDING_RANGE.stacked : NA_LANDING_RANGE.desktop,
    tilt: stacked ? NA_LANDING_TILT.stacked : NA_LANDING_TILT.desktop,
    shiftX: stacked ? 0 : shift.shiftX,
    shiftY: stacked ? shift.shiftY : shift.shiftY,
  }
}

/** West US / regional place pose: ground span 1,500–2,500 km, tilt 22° north-up, limb-safe. */
export function placePose(vp: Viewport, insets: Insets, lat: number, lon: number, minRange = 0): PoseSpec {
  const stacked = isPhone(vp)
  const f = freeRect(vp, insets)
  const spanKm = stacked ? 1600 : 1900
  const spec: PoseSpec = {
    lat,
    lon,
    headingDeg: 0,
    range: Math.max(clamp(rangeForGroundKm(vp, f, spanKm), 0.14, 1.4), minRange),
    tilt: 22 * DEG,
    ...freeShift(vp, insets),
  }
  if (!stacked) {
    const box = trReadoutBox(vp, 8)
    const r0 = spec.range
    while (spec.range < 1.8 && limbCrossesBox(vp, spec, box)) spec.range += 0.025
    if (spec.range >= 1.8) spec.range = r0
  }
  return spec
}

export const CHASE_TILT = { desktop: 52 * DEG, stacked: 46 * DEG } as const
export const SWEEP_TILT = { desktop: 40 * DEG, stacked: 36 * DEG } as const
export const SETTLE_TILT = 20 * DEG

const _s: Vec3 = [0, 0, 0]
const _m: Vec3 = [0, 0, 0]

type WorldLike = readonly number[] | { x: number; y: number; z: number }

function worldComponent(v: WorldLike, i: 0 | 1 | 2): number {
  if (typeof (v as { x?: number }).x !== 'number') return (v as readonly number[])[i] ?? 0
  const point = v as { x: number; y: number; z: number }
  return i === 0 ? point.x : i === 1 ? point.y : point.z
}

/**
 * Boom Chase pose: oblique 52° (46° phone) north-up framing the moving aircraft and first carpet row
 * at 0.6 of the free rect.
 */
export function boomChasePose(
  vp: Viewport,
  insets: Insets,
  craftWorld: WorldLike,
  carpetStart: { lat: number; lon: number },
  minRange = 0,
): PoseSpec {
  const stacked = isPhone(vp)
  const f = freeRect(vp, insets)
  const la = carpetStart.lat * DEG
  const lo = carpetStart.lon * DEG
  const c = Math.cos(la)
  _s[0] = c * Math.cos(lo); _s[1] = Math.sin(la); _s[2] = -c * Math.sin(lo)
  _m[0] = (_s[0] + worldComponent(craftWorld, 0)) * 0.5
  _m[1] = (_s[1] + worldComponent(craftWorld, 1)) * 0.5
  _m[2] = (_s[2] + worldComponent(craftWorld, 2)) * 0.5
  const dKm = Math.max(120, Math.hypot(_s[0] - worldComponent(craftWorld, 0), _s[1] - worldComponent(craftWorld, 1), _s[2] - worldComponent(craftWorld, 2)) * EARTH_RADIUS_KM)
  const range = Math.max(clamp(rangeForGroundKm(vp, f, dKm / 0.6), 0.04, 0.45), minRange)
  const r = Math.hypot(_m[0], _m[1], _m[2]) || 1
  const mid = worldToLatLon(_m)
  return {
    lat: mid.lat,
    lon: mid.lon,
    r,
    headingDeg: 0,
    range,
    tilt: stacked ? CHASE_TILT.stacked : CHASE_TILT.desktop,
    ...freeShift(vp, insets),
  }
}

/**
 * Boom Sweep pose: dollies out to array range at 40° (36° phone) north-up while the hyperbolic
 * shockfront crosses the desert array.
 */
export function boomSweepPose(
  vp: Viewport,
  insets: Insets,
  anchor: { lat: number; lon: number },
  spanKm: number,
  minRange = 0,
): PoseSpec {
  const stacked = isPhone(vp)
  const f = freeRect(vp, insets)
  const arraySpan = clamp(spanKm * 1.45, 180, 420)
  return {
    lat: anchor.lat,
    lon: anchor.lon,
    headingDeg: 0,
    range: Math.max(clamp(rangeForGroundKm(vp, f, arraySpan), 0.044, 0.35), minRange),
    tilt: stacked ? SWEEP_TILT.stacked : SWEEP_TILT.desktop,
    ...freeShift(vp, insets),
  }
}

/**
 * Boom Settle pose: calm 20° tilt north-up fitting the full carpet bbox and station picks
 * (150–400 km ground span, bounded by texture zoom floor).
 */
export function boomSettlePose(
  vp: Viewport,
  insets: Insets,
  anchor: { lat: number; lon: number },
  spanKm: number,
  minRange = 0,
): PoseSpec {
  const f = freeRect(vp, insets)
  const fittedSpan = clamp(spanKm * 1.3, 150, 400)
  return {
    lat: anchor.lat,
    lon: anchor.lon,
    headingDeg: 0,
    range: Math.max(clamp(rangeForGroundKm(vp, f, fittedSpan), 0.044, 0.35), minRange),
    tilt: SETTLE_TILT,
    ...freeShift(vp, insets),
  }
}

export const ABS_MIN_RANGE = 0.006
export const MAX_RANGE = 6.0
