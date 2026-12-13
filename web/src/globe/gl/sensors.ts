import type { PublishedEvent, CatalogEventSummary, EventPick } from '@/data/types'
import { atAnchor } from '@/data/continental'
import { locationPointAsync } from '@/data/local'
import { search } from '@/data/feed'
import { isCandidate, machLabel } from '@/data/interpretation'
import { formatAmplitude } from '@/lib/measurements'
import { latLonToWorld, worldToLatLon } from './math'
import { fmtLat, fmtLon, fmtLocalClock, fmtSignedSec } from '@/lib/time'
import { selectAllStations, useApp, type AppState } from '@/state/store'
import { replayClock } from '../../state/replayClock'
import type { BoomSequenceSample } from '../boomSequence'
import { createProgram, type Program } from './context'
import type { RenderFrame } from './frame'
import { projectWorld, type Vec3 } from './math'
import { PLACE_FRAG, PLACE_VERT, SENSORS_FRAG, SENSORS_VERT } from '../shaders/sensors'
import { createAnchor, type Anchor, type GlobeRuntime } from '../runtime'

export const PLACE_ANCHOR_ID = 'place:focus'
export const STATION_HOVER_ANCHOR_ID = 'station:hover'

const STATION_LIFT = 1.00075
const EVENT_MARK_LIFT = 1.00095
const PLACE_LIFT = 1.00045
const HIT_RADIUS_PX = 18
const PULSE_DURATION_MS = 900

// These are the prototype's linear display colors. They are intentionally
// constants so the marker programs do not depend on a Three.js Color object.
const BONE: Vec3 = [0.84, 0.81, 0.74]
const SIGNAL: Vec3 = [1.0, 0.145, 0.011]
const ICE: Vec3 = [0.40, 0.57, 0.65]
const INK: Vec3 = [0.005, 0.006, 0.008]

export const SENSOR_STATE = {
  ambient: 0,
  direct: 1,
  ducted: 2,
  quiet: 3,
  other: 4,
  sonicBoom: 5,
  likelyBoom: 6,
  earthquake: 7,
  pointAcoustic: 8,
  unresolved: 9,
} as const

export interface SensorPoint {
  key: string
  site: string
  kind: string
  lat: number
  lon: number
  world: Vec3
  normal: Vec3
  stateCode: number
  pick?: EventPick
  quietCrossKm?: number
  catalogEvent?: CatalogEventSummary
  sample?: { sites: number; pressure: number; hours: number }
}

function point(
  key: string,
  site: string,
  kind: string,
  lat: number,
  lon: number,
  radius: number,
  stateCode: number,
): SensorPoint {
  const world = latLonToWorld(lat, lon, radius)
  const normal = latLonToWorld(lat, lon, 1)
  return { key, site, kind, lat, lon, world, normal, stateCode }
}

export function eventOverviewState(ev: Pick<CatalogEventSummary, 'verdict'>): number {
  if (ev.verdict === 'sonic_boom') return SENSOR_STATE.sonicBoom
  if (ev.verdict === 'likely_boom') return SENSOR_STATE.likelyBoom
  if (ev.verdict === 'earthquake') return SENSOR_STATE.earthquake
  return SENSOR_STATE.pointAcoustic
}

/** Build the merged station/event field used by both drawing and picking. */
export function buildSensorPoints(st: AppState, event: PublishedEvent | null): SensorPoint[] {
  const bySite = new Map<string, SensorPoint>()
  for (const station of selectAllStations(st)) {
    bySite.set(
      station.site,
      point(`sta:${station.site}`, station.site, station.kind, station.lat, station.lon, STATION_LIFT, SENSOR_STATE.ambient),
    )
  }

  if (event) {
    const boom = event.classification === 'supersonic'
    const unresolved = event.verdict === 'unresolved'
    for (const quiet of event.quiet_stations) {
      const cur = bySite.get(quiet.site)
      if (cur) {
        cur.stateCode = SENSOR_STATE.quiet
        cur.quietCrossKm = quiet.cross_track_km
      } else {
        const added = point(`sta:${quiet.site}`, quiet.site, 'pressure', quiet.lat, quiet.lon, STATION_LIFT, SENSOR_STATE.quiet)
        added.quietCrossKm = quiet.cross_track_km
        bySite.set(quiet.site, added)
      }
    }
    for (const pick of event.picks) {
      const stateCode = unresolved
        ? SENSOR_STATE.unresolved
        : !boom
          ? SENSOR_STATE.other
          : pick.phase === 'direct'
            ? SENSOR_STATE.direct
            : SENSOR_STATE.ducted
      const cur = bySite.get(pick.site)
      if (cur) {
        if (!cur.pick || pick.phase === 'direct' || pick.kind === 'pressure') {
          cur.stateCode = stateCode
          cur.pick = pick
        }
      } else {
        bySite.set(
          pick.site,
          Object.assign(
            point(`sta:${pick.site}`, pick.site, pick.kind, pick.lat, pick.lon, STATION_LIFT, stateCode),
            { pick },
          ),
        )
      }
    }
    return [...bySite.values()]
  }

  const survey = st.snapshot?.week.days[0]?.survey
  const out: SensorPoint[] = survey ? [] : [...bySite.values()]
  if (survey) {
    for (const [south, west, sites, pressure, hours] of survey.cells) {
      const key = `cell-${south}-${west}`
      out.push({
        ...point(key, key, 'cell', south + 0.5, west + 0.5, STATION_LIFT, SENSOR_STATE.ambient),
        sample: { sites, pressure, hours },
      })
    }
  }
  for (const catalogEvent of st.catalog?.events ?? []) {
    if (catalogEvent.groupedUnder) continue
    out.push({
      ...point(
        `ev:${catalogEvent.id}`,
        `ev:${catalogEvent.id}`,
        'event',
        catalogEvent.anchor_lat,
        catalogEvent.anchor_lon,
        EVENT_MARK_LIFT,
        eventOverviewState(catalogEvent),
      ),
      catalogEvent,
    })
  }
  return out
}

interface PickedPoint {
  item: SensorPoint
  distance: number
}

function cssSize(frame: Pick<RenderFrame, 'width' | 'height' | 'dpr'>) {
  // Wide canvases can use an effective DPR below one to stay within the
  // renderer's physical-pixel budget.
  const dpr = frame.dpr > 0 ? frame.dpr : 1
  return { width: frame.width / dpr, height: frame.height / dpr, dpr }
}

export function pickGlobe(frame: Pick<RenderFrame, 'width' | 'height' | 'dpr' | 'eye' | 'proj' | 'view'>, x: number, y: number) {
  const { width, height } = cssSize(frame)
  const nx = 2 * x / width - 1
  const ny = 1 - 2 * y / height
  // Invert the physical projection directly so asymmetric landing frusta
  // (proj[8]/proj[9]) still pick the location under the tap.
  const vx = (nx + frame.proj[8]) / frame.proj[0]
  const vy = (ny + frame.proj[9]) / frame.proj[5]
  const vz = -1
  let dx = frame.view[0] * vx + frame.view[1] * vy + frame.view[2] * vz
  let dy = frame.view[4] * vx + frame.view[5] * vy + frame.view[6] * vz
  let dz = frame.view[8] * vx + frame.view[9] * vy + frame.view[10] * vz
  const length = Math.hypot(dx, dy, dz) || 1
  dx /= length; dy /= length; dz /= length
  const b = frame.eye[0] * dx + frame.eye[1] * dy + frame.eye[2] * dz
  const c = frame.eye[0] * frame.eye[0] + frame.eye[1] * frame.eye[1] + frame.eye[2] * frame.eye[2] - 1
  const h = b * b - c
  if (h < 0) return null
  const root = Math.sqrt(h)
  const near = -b - root
  const far = -b + root
  const t = near > 0 ? near : far
  if (t <= 0) return null
  const hit: Vec3 = [frame.eye[0] + dx * t, frame.eye[1] + dy * t, frame.eye[2] + dz * t]
  return worldToLatLon(hit)
}

export class SensorLayer {
  private readonly canvas: HTMLCanvasElement
  private readonly gl: WebGL2RenderingContext
  private readonly rt: GlobeRuntime
  private readonly invalidate: () => void
  private readonly program: Program
  private readonly vao: WebGLVertexArrayObject
  private readonly buffer: WebGLBuffer
  private readonly anchor: Anchor
  private readonly placeLayer: PlaceMarkerLayer
  private points: SensorPoint[] = []
  private currentFrame: RenderFrame | null = null
  private pointer = { x: -1, y: -1, inside: false }
  private hovered: SensorPoint | null = null
  private sourceStations: AppState['stationsByRegion'] | null = null
  private sourceCatalog: AppState['catalog'] | null = null
  private sourceSnapshot: AppState['snapshot'] | null = null
  private sourceEvent: PublishedEvent | null | undefined
  private capacityBytes = 0
  private gpuData = new Float32Array(0)
  private projected: Vec3 = [0, 0, 0]
  private pulse = {
    hitAtMs: new Float64Array(0),
    prevRelS: -Infinity,
    seekNonce: -1,
    eventId: null as string | null,
  }
  private disposed = false
  private searchToken = 0

  private readonly onMove = (event: PointerEvent) => {
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.x = event.clientX - rect.left
    this.pointer.y = event.clientY - rect.top
    this.pointer.inside = true
    this.invalidate()
  }

  private readonly onLeave = () => {
    this.pointer.inside = false
    this.hovered = null
    if (useApp.getState().hoveredStationSite !== null) useApp.getState().setHoveredStation(null)
    this.anchor.visible = false
    this.invalidate()
  }

  constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, rt: GlobeRuntime, invalidate: () => void) {
    this.canvas = canvas
    this.gl = gl
    this.rt = rt
    this.invalidate = invalidate
    this.program = createProgram(gl, SENSORS_VERT, SENSORS_FRAG)
    this.placeLayer = new PlaceMarkerLayer(canvas, gl, rt, invalidate)
    this.vao = gl.createVertexArray()!
    this.buffer = gl.createBuffer()!
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    // [x, y, z, state, pulse, pressure, hover]
    const stride = 7 * 4
    for (const [location, size, offset] of [[0, 3, 0], [1, 1, 12], [2, 1, 16], [3, 1, 20], [4, 1, 24]] as const) {
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset)
    }
    gl.bindVertexArray(null)

    this.anchor = createAnchor()
    rt.anchors.set(STATION_HOVER_ANCHOR_ID, this.anchor)
    canvas.addEventListener('pointermove', this.onMove)
    canvas.addEventListener('pointerleave', this.onLeave)
  }

  private pickAt(x: number, y: number, frame: RenderFrame): PickedPoint | null {
    const { width, height } = cssSize(frame)
    let best: PickedPoint | null = null
    let bestDistance = HIT_RADIUS_PX
    for (const item of this.points) {
      const facing = facingCosine(item.normal, frame.eye, item.world)
      if (facing <= 0) continue
      const w = projectWorld(frame.vp, item.world, this.projected)
      if (w <= 0 || this.projected[2] < -1 || this.projected[2] > 1) continue
      const sx = (this.projected[0] * 0.5 + 0.5) * width
      const sy = (-this.projected[1] * 0.5 + 0.5) * height
      const distance = Math.hypot(sx - x, sy - y)
      const bias = item.catalogEvent ? 0.55 : item.stateCode > 0 ? 0.72 : 1
      if (distance * bias < bestDistance) {
        bestDistance = distance * bias
        best = { item, distance }
      }
    }
    return best
  }

  private updateHover(st: AppState, frame: RenderFrame) {
    const storeHover = st.hoveredStationSite ? `sta:${st.hoveredStationSite}` : null
    const picked = this.pointer.inside ? this.pickAt(this.pointer.x, this.pointer.y, frame) : null
    const pickedKey = picked?.item.key ?? storeHover
    this.hovered = this.points.find((item) => item.key === pickedKey) ?? null
    const stationSite = picked && !picked.item.catalogEvent ? picked.item.site : this.pointer.inside ? null : st.hoveredStationSite
    if (stationSite !== st.hoveredStationSite) useApp.getState().setHoveredStation(stationSite)
    return picked
  }

  private updateAnchor(st: AppState, event: PublishedEvent | null, frame: RenderFrame) {
    const item = this.hovered
    if (!item) {
      this.anchor.visible = false
      return
    }
    const facing = facingCosine(item.normal, frame.eye, item.world)
    this.anchor.visible = facing > 0.05
    if (!this.anchor.visible) return
    const ndc: Vec3 = [0, 0, 0]
    const w = projectWorld(frame.vp, item.world, ndc)
    if (w <= 0) {
      this.anchor.visible = false
      return
    }
    const { dpr } = cssSize(frame)
    this.anchor.x = (ndc[0] * 0.5 + 0.5) * frame.width / dpr
    this.anchor.y = (-ndc[1] * 0.5 + 0.5) * frame.height / dpr
    if (item.catalogEvent) {
      const catalogEvent = item.catalogEvent
      const tz = atAnchor(catalogEvent, st.selectedPlace)
      this.anchor.title = isCandidate(catalogEvent)
        ? `${catalogEvent.verdict === 'sonic_boom' ? 'SONIC BOOM' : 'LIKELY BOOM'} · MACH ${machLabel(catalogEvent)}`
        : catalogEvent.verdict === 'unresolved'
          ? 'UNRESOLVED SIGNAL'
          : catalogEvent.verdict === 'earthquake' ? 'SEISMIC EVENT' : 'POINT ACOUSTIC'
      this.anchor.meta = `${fmtLocalClock(catalogEvent.t_utc, tz)} · ${catalogEvent.n_picks} PICKS`
      this.anchor.tone = isCandidate(catalogEvent) ? 'signal' : catalogEvent.verdict === 'earthquake' ? 'ice' : 'bone'
    } else if (item.sample) {
      this.anchor.title = `${item.sample.sites} REPORTING ${item.sample.sites === 1 ? 'SITE' : 'SITES'}`
      this.anchor.meta = `${item.sample.pressure} PRESSURE · ${item.sample.hours.toFixed(1)} SITE H`
      this.anchor.tone = 'ice'
    } else if (item.pick) {
      const amplitude = formatAmplitude(item.pick.peak_phys, item.pick.unit)
      this.anchor.title = `${item.pick.site} · ${item.pick.phase.toUpperCase()}`
      this.anchor.meta = `${fmtSignedSec(item.pick.resid_s)} s RESID · ${amplitude.value} ${amplitude.unit}`
      this.anchor.tone = event?.verdict === 'unresolved' ? 'bone' : item.pick.phase === 'direct' ? 'signal' : 'ice'
    } else if (item.quietCrossKm !== undefined) {
      this.anchor.title = `${item.site} · QUIET IN CARPET`
      this.anchor.meta = `${Math.abs(item.quietCrossKm).toFixed(1)} km CROSS-TRACK · NO TRIGGER`
      this.anchor.tone = 'bone'
    } else {
      this.anchor.title = `${item.site} · ${item.kind.toUpperCase()}`
      this.anchor.meta = 'ONLINE SENSOR'
      this.anchor.tone = 'bone'
    }
  }

  draw(st: AppState, event: PublishedEvent | null, sample: BoomSequenceSample, frame: RenderFrame): void {
    if (this.disposed) return
    this.currentFrame = frame
    const placeNeedsFrame = this.placeLayer.draw(st, event, sample, frame)
    let sourceChanged = false
    if (this.sourceStations !== st.stationsByRegion || this.sourceCatalog !== st.catalog ||
        this.sourceSnapshot !== st.snapshot || this.sourceEvent !== event) {
      this.points = buildSensorPoints(st, event)
      sourceChanged = true
      this.sourceStations = st.stationsByRegion
      this.sourceCatalog = st.catalog
      this.sourceSnapshot = st.snapshot
      this.sourceEvent = event
    }
    const seekNonce = replayClock.state.seekNonce
    const relS = sample.relS
    const ps = this.pulse
    if (sourceChanged || ps.hitAtMs.length !== this.points.length || ps.eventId !== (event?.id ?? null) || ps.seekNonce !== seekNonce || relS < ps.prevRelS - 0.05) {
      ps.hitAtMs = new Float64Array(this.points.length)
      ps.hitAtMs.fill(-1)
      ps.eventId = event?.id ?? null
      ps.seekNonce = seekNonce
      ps.prevRelS = relS
    }

    this.updateHover(st, frame)
    if (this.gpuData.length !== this.points.length * 7) this.gpuData = new Float32Array(this.points.length * 7)
    const data = this.gpuData
    data.fill(0)
    const activeSequence = sample.playing || sample.phase === 'arm' || sample.phase === 'chase' || sample.phase === 'sweep'
    for (let i = 0; i < this.points.length; i++) {
      const item = this.points[i]
      let state = item.stateCode
      let pulse = 0
      if (item.pick && event) {
        const arrived = relS >= item.pick.t_rel_s
        if (activeSequence && !arrived) state = SENSOR_STATE.ambient
        else if (arrived && ps.hitAtMs[i] < 0 && ps.prevRelS < item.pick.t_rel_s && !frame.reduced) ps.hitAtMs[i] = frame.now
        if (!frame.reduced && ps.hitAtMs[i] >= 0) {
          const age = (frame.now - ps.hitAtMs[i]) / PULSE_DURATION_MS
          if (age > 0 && age < 1) pulse = age
        }
      }
      const offset = i * 7
      data[offset] = item.world[0]
      data[offset + 1] = item.world[1]
      data[offset + 2] = item.world[2]
      data[offset + 3] = state
      data[offset + 4] = pulse
      data[offset + 5] = item.pick?.kind === 'pressure' ? 1 : 0
      data[offset + 6] = this.hovered?.key === item.key ? 1 : 0
    }
    ps.prevRelS = relS
    this.updateAnchor(st, event, frame)

    let pulseNeedsFrame = false
    for (let i = 0; i < ps.hitAtMs.length; i++) {
      if (ps.hitAtMs[i] >= 0 && frame.now - ps.hitAtMs[i] < PULSE_DURATION_MS) {
        pulseNeedsFrame = true
        break
      }
    }
    if (placeNeedsFrame || pulseNeedsFrame) this.invalidate()

    if (data.length === 0) return
    const gl = this.gl
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    if (data.byteLength > this.capacityBytes) {
      this.capacityBytes = data.byteLength
      gl.bufferData(gl.ARRAY_BUFFER, this.capacityBytes, gl.DYNAMIC_DRAW)
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    this.program.use()
    gl.uniformMatrix4fv(this.program.u.uViewProj, false, frame.vp)
    gl.uniform3fv(this.program.u.uCamPos, frame.eye)
    gl.uniform1f(this.program.u.uPx, frame.dpr)
    gl.uniform3fv(this.program.u.uBone, BONE)
    gl.uniform3fv(this.program.u.uSignal, SIGNAL)
    gl.uniform3fv(this.program.u.uIce, ICE)
    gl.uniform3fv(this.program.u.uInk, INK)
    gl.drawArrays(gl.POINTS, 0, this.points.length)
    gl.bindVertexArray(null)
    gl.depthMask(true)
  }

  /** Handle a canvas-local CSS-pixel tap from the camera worker. */
  tap(x: number, y: number): void {
    const frame = this.currentFrame
    if (!frame || this.disposed) return
    const st = useApp.getState()
    const picked = this.pickAt(x, y, frame)
    if (picked?.item.catalogEvent) {
      void st.openEvent(picked.item.catalogEvent.id)
      return
    }
    if (st.view === 'event') return
    const hit = pickGlobe(frame, x, y)
    if (!hit) return
    const { lat, lon } = hit
    const token = ++this.searchToken
    const when = st.selectedPlace.when ?? Date.now()
    const originView = st.view
    const originPlace = st.selectedPlace
    void locationPointAsync(lat, lon).then((place) => {
      const current = useApp.getState()
      if (this.disposed || token !== this.searchToken || current.view !== originView || current.selectedPlace !== originPlace) return
      return search({ ...place, when })
    }).catch(() => {
      // A delayed timezone lookup or a superseded lookup must not surface as an
      // unhandled rejection from a canvas gesture.
    })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.searchToken++
    this.canvas.removeEventListener('pointermove', this.onMove)
    this.canvas.removeEventListener('pointerleave', this.onLeave)
    if (this.rt.anchors.get(STATION_HOVER_ANCHOR_ID) === this.anchor) this.rt.anchors.delete(STATION_HOVER_ANCHOR_ID)
    this.gl.deleteBuffer(this.buffer)
    this.gl.deleteVertexArray(this.vao)
    this.program.dispose()
    this.placeLayer.dispose()
  }
}

export function facingCosine(normal: Vec3, eye: Vec3, point: Vec3) {
  const dx = eye[0] - point[0], dy = eye[1] - point[1], dz = eye[2] - point[2]
  return (normal[0] * dx + normal[1] * dy + normal[2] * dz) / (Math.hypot(dx, dy, dz) || 1)
}

class PlaceMarkerLayer {
  private readonly gl: WebGL2RenderingContext
  private readonly rt: GlobeRuntime
  private readonly program: Program
  private readonly vao: WebGLVertexArrayObject
  private readonly buffer: WebGLBuffer
  private readonly anchor: Anchor
  private opacity = 0
  private lastNow: number | undefined
  private disposed = false
  private readonly place: Vec3 = [0, 0, 0]
  private readonly surface: Vec3 = [0, 0, 0]
  private readonly position = new Float32Array(3)
  private lat = NaN
  private lon = NaN

  constructor(_canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, rt: GlobeRuntime, _invalidate: () => void) {
    this.gl = gl
    this.rt = rt
    this.program = createProgram(gl, PLACE_VERT, PLACE_FRAG)
    this.vao = gl.createVertexArray()!
    this.buffer = gl.createBuffer()!
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.enableVertexAttribArray(0)
    gl.bufferData(gl.ARRAY_BUFFER, this.position.byteLength, gl.DYNAMIC_DRAW)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0)
    gl.bindVertexArray(null)
    this.anchor = createAnchor()
    rt.anchors.set(PLACE_ANCHOR_ID, this.anchor)
  }

  draw(st: AppState, _event: PublishedEvent | null, sample: BoomSequenceSample, frame: RenderFrame): boolean {
    if (this.disposed) return false
    const place = st.selectedPlace
    const flying = frame.cameraFlying || sample.cameraActive
    const show = st.view !== 'landing' && place.id !== 'all'
    if (show && (place.lat !== this.lat || place.lon !== this.lon)) {
      this.lat = place.lat
      this.lon = place.lon
      latLonToWorld(place.lat, place.lon, 1, this.surface)
      latLonToWorld(place.lat, place.lon, PLACE_LIFT, this.place)
      this.position.set(this.place)
      const gl = this.gl
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.position)
    }
    const facing = facingCosine(this.surface, frame.eye, this.place)
    const visible = show && facing > 0.14 && !flying
    const dt = this.lastNow === undefined ? 0 : Math.min(0.1, Math.max(0, (frame.now - this.lastNow) / 1000))
    this.lastNow = frame.now
    const target = visible ? 0.92 : 0
    this.opacity = frame.reduced ? target : this.opacity + (target - this.opacity) * Math.min(1, dt / 0.18)
    this.anchor.visible = visible && this.opacity > 0.01
    if (this.anchor.visible) {
      const ndc: Vec3 = [0, 0, 0]
      const w = projectWorld(frame.vp, this.place, ndc)
      if (w <= 0) this.anchor.visible = false
      else {
        const { dpr } = cssSize(frame)
        this.anchor.x = (ndc[0] * 0.5 + 0.5) * frame.width / dpr
        this.anchor.y = (-ndc[1] * 0.5 + 0.5) * frame.height / dpr
        this.anchor.title = place.name.toUpperCase()
        this.anchor.meta = `${fmtLat(place.lat, 3)} ${fmtLon(place.lon, 3)}`
        this.anchor.tone = 'bone'
      }
    }
    const needsFrame = Math.abs(this.opacity - target) > 0.001
    if (!show || this.opacity <= 0.003) return needsFrame

    const gl = this.gl
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    this.program.use()
    gl.uniformMatrix4fv(this.program.u.uViewProj, false, frame.vp)
    gl.uniform3fv(this.program.u.uCamPos, frame.eye)
    gl.uniform1f(this.program.u.uSizePx, 160)
    gl.uniform1f(this.program.u.uDpr, frame.dpr)
    const lock = this.opacity / .92
    gl.uniform1f(this.program.u.uRing, 14 * (2 - lock))
    gl.uniform1f(this.program.u.uLock, lock)
    gl.uniform1f(this.program.u.uOpacity, this.opacity)
    gl.uniform3fv(this.program.u.uColor, BONE)
    gl.uniform3fv(this.program.u.uInk, INK)
    gl.drawArrays(gl.POINTS, 0, 1)
    gl.bindVertexArray(null)
    gl.depthMask(true)
    return needsFrame
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.rt.anchors.get(PLACE_ANCHOR_ID) === this.anchor) this.rt.anchors.delete(PLACE_ANCHOR_ID)
    this.gl.deleteBuffer(this.buffer)
    this.gl.deleteVertexArray(this.vao)
    this.program.dispose()
  }
}
