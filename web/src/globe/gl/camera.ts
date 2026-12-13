/**
 * WebGL2 camera director. It owns only the scalar pose and input listeners.
 * Projection and map picking stay with the renderer, which keeps this module
 * independent of Three.js and makes its output deterministic in tests.
 */
import { interpolateTrackAt } from '../carpetMesh'
import { isCandidate } from '@/data/interpretation'
import type { PublishedEvent } from '@/data/types'
import type { AppState } from '@/state/store'
import type { BoomSequenceSample } from '../boomSequence'
import {
  boomChasePose,
  boomSettlePose,
  boomSweepPose,
  freeShift,
  freeRect,
  isPhone,
  orbitalNaPose,
  type Viewport,
} from '../framing'
import {
  applyOrbitControls,
  attachControls,
  createControlInput,
  createOrbitControlState,
  type ControlInput,
  type OrbitControlPose,
  type OrbitControlState,
} from '../controls'
import { clamp, EARTH_RADIUS_KM, RAD } from './math'

export interface CameraPose extends OrbitControlPose {
  shiftX: number
  shiftY: number
}

export interface CameraUpdate {
  lat: number
  lon: number
  altKm: number
  pitchDeg: number
  yawDeg: number
  shiftX: number
  shiftY: number
  moving: boolean
  manual?: boolean
}

interface Flight {
  from: CameraPose
  to: CameraPose
  elapsed: number
  duration: number
}

const INITIAL: CameraPose = {
  lat: 36,
  lon: -104,
  altKm: 15_800,
  pitchDeg: 6,
  yawDeg: 0,
  shiftX: 0.24,
  shiftY: 0,
}

const copyPose = (p: CameraPose): CameraPose => ({ ...p })

function shortestLon(a: number, b: number): number {
  return a + ((((b - a) + 540) % 360) - 180)
}

function interpolateCamera(a: CameraPose, b: CameraPose, t: number, out: CameraPose): CameraPose {
  out.lat = a.lat + (b.lat - a.lat) * t
  out.lon = shortestLon(a.lon, b.lon) * t + a.lon * (1 - t)
  out.altKm = Math.exp(Math.log(Math.max(1, a.altKm)) * (1 - t) + Math.log(Math.max(1, b.altKm)) * t)
  out.pitchDeg = a.pitchDeg + (b.pitchDeg - a.pitchDeg) * t
  out.yawDeg = shortestLon(a.yawDeg, b.yawDeg) * t + a.yawDeg * (1 - t)
  out.shiftX = a.shiftX + (b.shiftX - a.shiftX) * t
  out.shiftY = a.shiftY + (b.shiftY - a.shiftY) * t
  return out
}

function cameraDistance(a: CameraPose, b: CameraPose): number {
  const dLat = a.lat - b.lat
  const dLon = shortestLon(a.lon, b.lon) - a.lon
  return Math.hypot(dLat, dLon, Math.log(Math.max(1, a.altKm) / Math.max(1, b.altKm)) * 12, a.pitchDeg - b.pitchDeg, shortestLon(a.yawDeg, b.yawDeg) - a.yawDeg) / 10
}

function ease(t: number): number {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}

function specToCamera(spec: { lat: number; lon: number; range: number; tilt?: number; headingDeg?: number; shiftX?: number; shiftY?: number }, overview = false): CameraPose {
  return {
    lat: spec.lat,
    lon: spec.lon,
    altKm: overview ? 15_800 : Math.max(45, spec.range * EARTH_RADIUS_KM),
    pitchDeg: overview ? 6 : (spec.tilt ?? 0) * RAD,
    yawDeg: spec.headingDeg ?? 0,
    shiftX: spec.shiftX ?? 0,
    shiftY: spec.shiftY ?? 0,
  }
}

function phaseIsScripted(sample: BoomSequenceSample, event: PublishedEvent | null, reduced: boolean): boolean {
  return !reduced && !!event && isCandidate(event) &&
    (sample.phase === 'arm' || sample.phase === 'chase' || sample.phase === 'sweep' || sample.cameraActive)
}

function phaseCanChase(sample: BoomSequenceSample, event: PublishedEvent | null, reduced: boolean): boolean {
  return !reduced && !!event && isCandidate(event) &&
    (sample.phase === 'arm' || sample.phase === 'chase' || sample.phase === 'sweep')
}

export class CameraDirector {
  private readonly invalidateFrame: () => void
  private readonly tapHandler: (x: number, y: number) => void
  private readonly input: ControlInput
  private readonly controls: OrbitControlState
  private readonly detach: () => void
  private pose: CameraPose = copyPose(INITIAL)
  private flight: Flight | null = null
  private lastKey = ''
  private lastIntentKey = ''
  private lastViewportKey = ''
  private lastGesture = 0
  private interrupted = false
  private initialized = false
  private disposed = false

  constructor(canvas: HTMLCanvasElement, invalidate: () => void, tap: (x: number, y: number) => void) {
    this.invalidateFrame = invalidate
    this.tapHandler = tap
    this.input = createControlInput()
    this.controls = createOrbitControlState()
    this.detach = attachControls(canvas, this.input, { tap: (x, y) => this.tapHandler(x, y), invalidate })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.detach()
  }

  update(st: AppState, sample: BoomSequenceSample, event: PublishedEvent | null, dt: number, reduced: boolean, width: number, height: number): CameraUpdate {
    if (this.disposed) return this.result(false)
    const vp: Viewport = { width: Math.max(1, width), height: Math.max(1, height) }
    const gesture = this.input.gestureId !== this.lastGesture
    if (gesture) {
      this.lastGesture = this.input.gestureId
      this.interrupted = true
      this.flight = null
      this.invalidateFrame()
    }

    const key = this.intentKey(st, sample, reduced, vp)
    const intentKey = this.intentIdentity(st, reduced, vp)
    const viewportKey = `${vp.width}x${vp.height}|${st.uiInsets.top},${st.uiInsets.right},${st.uiInsets.bottom},${st.uiInsets.left}`
    if (intentKey !== this.lastIntentKey) Object.assign(this.controls, createOrbitControlState())
    const target = this.resolveTarget(st, sample, event, reduced, vp)
    if (!this.initialized) {
      this.initialized = true
      this.lastKey = key
      this.lastIntentKey = intentKey
      this.lastViewportKey = viewportKey
      this.interrupted = false
      this.pose = copyPose(target)
      this.flight = null
    } else if (viewportKey !== this.lastViewportKey) {
      this.lastViewportKey = viewportKey
      this.lastKey = key
      this.lastIntentKey = intentKey
      this.interrupted = false
      this.pose = copyPose(target)
      this.flight = null
    } else if (key !== this.lastKey) {
      this.lastKey = key
      const intentChanged = intentKey !== this.lastIntentKey
      this.lastIntentKey = intentKey
      if (intentChanged) {
        this.interrupted = false
        this.beginFlight(target, reduced, sample.phase === 'settle')
      } else if (!this.interrupted) {
        this.beginFlight(target, reduced, sample.phase === 'settle')
      }
    }

    const safeDt = clamp(dt, 0, 0.1)
    let moving = false
    if (this.flight && !this.interrupted) {
      this.flight.elapsed += safeDt
      const u = ease(this.flight.elapsed / this.flight.duration)
      interpolateCamera(this.flight.from, this.flight.to, u, this.pose)
      moving = true
      if (u >= 1) this.flight = null
    }

    const scripted = !this.interrupted && phaseIsScripted(sample, event, reduced)
    if (!this.flight && scripted) {
      const differs = cameraDistance(this.pose, target) > 0.02
      const k = 1 - Math.exp(-safeDt / 0.28)
      interpolateCamera(this.pose, target, k, this.pose)
      moving = moving || sample.cameraActive || differs
    } else if (!this.flight && !this.interrupted && !reduced && st.cameraIntent.kind === 'event' && sample.phase === 'settle') {
      const differs = cameraDistance(this.pose, target) > 0.02
      const k = 1 - Math.exp(-safeDt / 0.32)
      interpolateCamera(this.pose, target, k, this.pose)
      moving = moving || differs
    }

    if (this.interrupted || (!this.flight && !scripted)) {
      const changed = applyOrbitControls(this.pose, this.input, this.controls, safeDt, vp.height, reduced)
      moving = moving || changed || this.input.dragging || Math.abs(this.controls.spinLat) + Math.abs(this.controls.spinLon) > 1e-5
    }
    if (this.input.dragging) moving = true
    if (reduced) moving = false
    return this.result(moving)
  }

  private result(moving: boolean): CameraUpdate {
    return { lat: this.pose.lat, lon: this.pose.lon, altKm: this.pose.altKm, pitchDeg: this.pose.pitchDeg, yawDeg: this.pose.yawDeg, shiftX: this.pose.shiftX, shiftY: this.pose.shiftY, moving, manual: this.interrupted }
  }

  private beginFlight(target: CameraPose, reduced: boolean, settle: boolean): void {
    if (reduced) {
      this.pose = copyPose(target)
      this.flight = null
      return
    }
    this.flight = { from: copyPose(this.pose), to: copyPose(target), elapsed: 0, duration: settle ? 1.2 : 2.4 }
  }

  private intentKey(st: AppState, sample: BoomSequenceSample, reduced: boolean, vp: Viewport): string {
    return `${this.intentIdentity(st, reduced, vp)}|${sample.phase}`
  }

  private intentIdentity(st: AppState, reduced: boolean, vp: Viewport): string {
    const i = st.cameraIntent
    const size = isPhone(vp) ? 's' : 'w'
    if (i.kind === 'overview') return `overview|${size}|${reduced ? 'r' : 'm'}`
    if (i.kind === 'place') return `place:${i.lat.toFixed(3)},${i.lon.toFixed(3)}|${size}|${reduced ? 'r' : 'm'}`
    return `event:${i.eventId}:${st.sequenceTrigger}|${size}|${reduced ? 'r' : 'm'}`
  }

  private resolveTarget(st: AppState, sample: BoomSequenceSample, event: PublishedEvent | null, reduced: boolean, vp: Viewport): CameraPose {
    const intent = st.cameraIntent
    if (intent.kind === 'overview') {
      const p = orbitalNaPose(vp, st.uiInsets)
      const shift = freeShift(vp, st.uiInsets)
      const mobile = isPhone(vp)
      const out = specToCamera({ ...p, shiftX: mobile ? 0 : clamp(shift.shiftX, -0.30, 0.30), shiftY: 0.10 }, true)
      if (!mobile) {
        const available = Math.max(320, vp.width - st.uiInsets.left - st.uiInsets.right - 85)
        const diameter = Math.min(vp.height * .88, available)
        out.altKm = EARTH_RADIUS_KM * (Math.hypot(1, vp.height / (diameter * Math.tan(19 * Math.PI / 180))) - 1)
        if (st.view !== 'landing') out.shiftY = shift.shiftY + .08
      }
      if (mobile) {
        out.altKm = clamp(45_000 + (844 - vp.height) * 18, 36_000, 52_000)
        out.shiftY = clamp(0.54 + (844 - vp.height) * 0.001, 0.38, 0.68)
      }
      return out
    }
    if (intent.kind === 'place') {
      const rect = freeRect(vp, st.uiInsets)
      const span = Math.max(220, intent.radiusKm * 2.15)
      let { lat, lon } = intent
      // All Southwest events span both the Imperial Valley and Tucson.
      // Centre on the catalog extent, keeping named searches on their pin.
      const rows = st.catalog?.events
      if (st.selectedPlace.id === 'all' && rows?.length) {
        const xs = rows.map(row => row.anchor_lon), ys = rows.map(row => row.anchor_lat)
        const west = Math.min(...xs), east = Math.max(...xs)
        if (east - west < 12) {
          lon = (west + east) / 2
          lat = (Math.min(...ys) + Math.max(...ys)) / 2
        }
      }
      const pixels = Math.max(240, Math.min(rect.x1 - rect.x0, (rect.y1 - rect.y0) * 1.3))
      const altKm = clamp(span * vp.height / (2 * Math.tan(19 * Math.PI / 180) * pixels), 420, 1850)
      return { lat, lon, altKm, pitchDeg: 21, yawDeg: 0, ...freeShift(vp, st.uiInsets) }
    }

    const canChase = phaseCanChase(sample, event, reduced) && !this.interrupted && !!event
    if (canChase && event) {
      const craft = interpolateTrackAt(event.track_pts, sample.relS)
      const midJ = Math.floor(event.carpet_grid.y_km.length / 2)
      const startLat = event.carpet_grid.lat[0]?.[midJ] ?? intent.lat
      const startLon = event.carpet_grid.lon[0]?.[midJ] ?? intent.lon
      if (craft) {
        if (sample.phase === 'arm' || sample.phase === 'chase') {
          const p = boomChasePose(vp, st.uiInsets, craft.world, { lat: startLat, lon: startLon })
          p.headingDeg = intent.headingDeg - 16
          return specToCamera(p)
        }
        const chase = boomChasePose(vp, st.uiInsets, craft.world, { lat: startLat, lon: startLon })
        const sweep = boomSweepPose(vp, st.uiInsets, { lat: intent.lat, lon: intent.lon }, intent.spanKm)
        const b = clamp(sample.sweepBlend, 0, 1)
        const blend = { ...sweep, lat: chase.lat + (sweep.lat - chase.lat) * b, lon: shortestLon(chase.lon, sweep.lon) * b + chase.lon * (1 - b), range: chase.range + (sweep.range - chase.range) * b, tilt: (chase.tilt ?? 0) + ((sweep.tilt ?? 0) - (chase.tilt ?? 0)) * b, headingDeg: intent.headingDeg - 16 }
        return specToCamera(blend)
      }
    }
    const settle = boomSettlePose(vp, st.uiInsets, { lat: intent.lat, lon: intent.lon }, intent.spanKm)
    const still = specToCamera(settle)
    if (event?.verdict === 'unresolved') {
      still.altKm *= isPhone(vp) ? .85 : .69
      still.pitchDeg = 39
      still.yawDeg = 24
    }
    return still
  }
}
