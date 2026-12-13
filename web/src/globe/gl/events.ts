/** Raw WebGL2 rendering for one signed published event replay. */
import { isCandidate } from '@/data/interpretation'
import type { PublishedEvent } from '@/data/types'
import type { BoomSequenceSample } from '../boomSequence'
import {
  CONE_FOOT_LIFT,
  createAircraftScratch,
  createWavefrontPool,
  extractWavefrontIsochroneInto,
  interpolateTrackAtInto,
  type InterpolatedAircraft,
  type GeometryVec3,
  type WavefrontPoint,
} from '../carpetMesh'
import { RIBBON_FRAG, RIBBON_VERT, CONE_FRAG, CONE_VERT, AIRCRAFT_FRAG, AIRCRAFT_VERT } from '../shaders/boom'
import { createProgram, type Program } from './context'
import {
  createCarpetVAO,
  createSculptedAircraftVAO,
  DynamicShockCone,
  InstancedHairlines,
  type MeshVAO,
} from './geometry'
import {
  cross,
  EARTH_RADIUS_KM,
  latLonToWorld,
  mat4Basis,
  normalize,
  type Vec3,
} from './math'
import type { RenderFrame } from './frame'

const SIGNAL: Vec3 = [1.0, 0.29, 0.045]
const ICE: Vec3 = [0.56, 0.76, 0.84]
const BONE: Vec3 = [0.92, 0.9, 0.84]

type FanPoint = [number, number]

interface EventResources {
  event: PublishedEvent
  carpet: MeshVAO | null
  fan68: InstancedHairlines
  fan95: InstancedHairlines
  track: InstancedHairlines
  contrail: InstancedHairlines
  needles: InstancedHairlines
  cone: DynamicShockCone
  wavefront: WavefrontPoint[]
  dispose(): void
}

function isUnresolved(event: PublishedEvent): boolean {
  return event.verdict === 'unresolved'
}

function world(lat: number, lon: number, radius: number): Vec3 {
  return latLonToWorld(lat, lon, radius, [0, 0, 0])
}

function tuple(v: GeometryVec3): Vec3 {
  return [v[0], v[1], v[2]]
}

function lineData(points: readonly FanPoint[], lift: number, opacity = 1): { data: Float32Array; count: number } {
  const count = Math.max(0, points.length - 1)
  const data = new Float32Array(count * 9)
  for (let i = 0; i < count; i++) {
    const a = world(points[i][0], points[i][1], lift)
    const b = world(points[i + 1][0], points[i + 1][1], lift)
    const o = i * 9
    data[o] = a[0]; data[o + 1] = a[1]; data[o + 2] = a[2]
    data[o + 3] = b[0]; data[o + 4] = b[1]; data[o + 5] = b[2]
    data[o + 6] = opacity; data[o + 7] = opacity; data[o + 8] = 0
  }
  return { data, count }
}

function trackData(event: PublishedEvent): { data: Float32Array; count: number } {
  const points = event.track_pts
  const count = Math.max(0, points.length - 1)
  const data = new Float32Array(count * 9)
  for (let i = 0; i < count; i++) {
    const p = points[i], q = points[i + 1]
    const a = world(p.lat, p.lon, 1 + Math.max(0.2, p.alt_km) / EARTH_RADIUS_KM)
    const b = world(q.lat, q.lon, 1 + Math.max(0.2, q.alt_km) / EARTH_RADIUS_KM)
    const o = i * 9
    data[o] = a[0]; data[o + 1] = a[1]; data[o + 2] = a[2]
    data[o + 3] = b[0]; data[o + 4] = b[1]; data[o + 5] = b[2]
    data[o + 6] = 0.82; data[o + 7] = 0.82; data[o + 8] = 0
  }
  return { data, count }
}

function fanCapacity(fan: PublishedEvent['uncertainty_fan']): number {
  return Math.max(
    1,
    fan.left_68.length + fan.right_68.length + fan.left_95.length + fan.right_95.length - 4,
  )
}

function makeFanPoints(edge: readonly FanPoint[]): FanPoint[] {
  return edge.filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]))
}

function makeResources(gl: WebGL2RenderingContext, event: PublishedEvent): EventResources {
  const fan = event.uncertainty_fan
  const fan68L = makeFanPoints(fan.left_68)
  const fan68R = makeFanPoints(fan.right_68)
  const fan95L = makeFanPoints(fan.left_95)
  const fan95R = makeFanPoints(fan.right_95)
  const fanCap = fanCapacity(fan)
  const fan68 = new InstancedHairlines(gl, fanCap, false)
  const fan95 = new InstancedHairlines(gl, fanCap, false)
  const track = new InstancedHairlines(gl, Math.max(1, event.track_pts.length - 1), false)
  const contrail = new InstancedHairlines(gl, 48, true)
  const needles = new InstancedHairlines(gl, Math.max(1, event.picks.length), true)
  const cone = new DynamicShockCone(gl, Math.max(2, event.carpet_grid.y_km.length))
  const wavefront = createWavefrontPool(event.carpet_grid.y_km.length)

  const segments = (left: readonly FanPoint[], right: readonly FanPoint[]): { data: Float32Array; count: number } => {
    const leftData = lineData(left, 1.00058, 0.62)
    const rightData = lineData(right, 1.00058, 0.62)
    const data = new Float32Array((leftData.count + rightData.count) * 9)
    data.set(leftData.data)
    data.set(rightData.data, leftData.data.length)
    return { data, count: leftData.count + rightData.count }
  }
  const d68 = segments(fan68L, fan68R)
  const d95 = segments(fan95L, fan95R)
  fan68.upload(d68.data, d68.count)
  fan95.upload(d95.data, d95.count)
  const dTrack = trackData(event)
  track.upload(dTrack.data, dTrack.count)

  const carpet = isCandidate(event) ? createCarpetVAO(gl, event.carpet_grid) : null
  return {
    event,
    carpet,
    fan68,
    fan95,
    track,
    contrail,
    needles,
    cone,
    wavefront,
    dispose: () => {
      carpet?.dispose(); fan68.dispose(); fan95.dispose(); track.dispose(); contrail.dispose(); needles.dispose(); cone.dispose()
    },
  }
}

/** Owns GPU resources and draws the signed event replay visuals in raw WebGL2. */
export class ReplayLayer {
  private readonly gl: WebGL2RenderingContext
  private readonly ribbon: Program
  private readonly coneProgram: Program
  private readonly aircraft: Program
  private readonly craftMesh: MeshVAO
  private resources: EventResources | null = null
  private readonly craftModel = new Float32Array(16)
  private readonly craft: InterpolatedAircraft = createAircraftScratch()
  private readonly contrailScratch: InterpolatedAircraft = createAircraftScratch()
  private readonly contrailData = new Float32Array(48 * 9)
  private readonly needleData = new Float32Array(128 * 9)

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.ribbon = createProgram(gl, RIBBON_VERT, RIBBON_FRAG)
    this.coneProgram = createProgram(gl, CONE_VERT, CONE_FRAG)
    this.aircraft = createProgram(gl, AIRCRAFT_VERT, AIRCRAFT_FRAG)
    this.craftMesh = createSculptedAircraftVAO(gl)
  }

  draw(event: PublishedEvent | null, sample: BoomSequenceSample, frame: RenderFrame): { world: Vec3; altKm: number } | null {
    if (!event || (!isCandidate(event) && !isUnresolved(event))) {
      this.releaseResources()
      return null
    }
    if (!this.resources || this.resources.event !== event) {
      this.releaseResources()
      this.resources = makeResources(this.gl, event)
    }
    const resources = this.resources
    if (isUnresolved(event)) {
      if (resources.track.instanceCount > 0) frame.drawLines(resources.track, BONE, 1.15, 0.8, 8, 7, 0.4)
      return null
    }
    if (!resources.carpet) return null

    this.drawCarpet(resources.carpet, event, sample, frame)
    if (sample.fanOpacity > 0.003) {
      frame.drawLines(resources.fan68, SIGNAL, 1, sample.fanOpacity * 0.52, 7, 6)
      frame.drawLines(resources.fan95, BONE, 1, sample.fanOpacity * 0.24, 7, 6)
    }

    // Pressure needles are tied to measured pressure picks and remain useful even
    // when a signed track has ended or has too few points for an aircraft pose.
    this.drawNeedles(resources.needles, event, sample.relS, frame)
    if (sample.coneOpacity <= .003) return null
    const ok = interpolateTrackAtInto(event.track_pts, sample.relS, this.craft)
    if (!ok || !this.craft.inRange) return null
    // A manual pause owns a frozen frame. Natural settle is deliberately not a
    // manual freeze, so its parked cone can bow out without retaining a contrail.
    if ((sample.playing || sample.phase === 'manual') && sample.coneOpacity > 0.003)
      this.drawContrail(resources.contrail, event, sample.relS, frame)
    this.drawCone(resources.cone, resources.wavefront, event, sample, frame)
    this.drawAircraft(frame)
    return { world: tuple(this.craft.world), altKm: this.craft.altKm }
  }

  private drawCarpet(mesh: MeshVAO, event: PublishedEvent, sample: BoomSequenceSample, frame: RenderFrame): void {
    const gl = this.gl
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(false)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    this.ribbon.use()
    gl.uniformMatrix4fv(this.ribbon.u.uViewProj, false, frame.vp)
    gl.uniform1f(this.ribbon.u.uNow, sample.relS)
    gl.uniform1f(this.ribbon.u.uPx, frame.dpr)
    gl.uniform1i(this.ribbon.u.uKind, event.verdict === 'likely_boom' ? 1 : 0)
    gl.uniform3fv(this.ribbon.u.uColor, SIGNAL)
    gl.uniform3fv(this.ribbon.u.uIce, ICE)
    gl.uniform3fv(this.ribbon.u.uBone, BONE)
    gl.uniform1f(this.ribbon.u.uOpacity, sample.carpetOpacity)
    gl.uniform1f(this.ribbon.u.uLive, frame.reduced ? 0.2 : sample.liveGlow)
    gl.uniform3fv(this.ribbon.u.uSunDir, frame.sun)
    gl.bindVertexArray(mesh.vao)
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0)
    gl.bindVertexArray(null)
  }

  private drawContrail(lines: InstancedHairlines, event: PublishedEvent, relS: number, frame: RenderFrame): void {
    const n = 44
    let count = 0
    const previous: Vec3 = [0, 0, 0]
    const current: Vec3 = [0, 0, 0]
    const tmp = this.contrailScratch
    const trailStart = Math.max(event.track_pts[0].t_rel_s - 5, relS - 38)
    for (let i = 0; i <= n; i++) {
      const f = i / n
      if (!interpolateTrackAtInto(event.track_pts, trailStart + f * (relS - trailStart), tmp)) continue
      current[0] = tmp.world[0]; current[1] = tmp.world[1]; current[2] = tmp.world[2]
      if (i > 0 && count < 48) {
        const o = count * 9
        this.contrailData[o] = previous[0]; this.contrailData[o + 1] = previous[1]; this.contrailData[o + 2] = previous[2]
        this.contrailData[o + 3] = current[0]; this.contrailData[o + 4] = current[1]; this.contrailData[o + 5] = current[2]
        this.contrailData[o + 6] = Math.pow((i - 1) / n, 1.7); this.contrailData[o + 7] = Math.pow(f, 1.7); this.contrailData[o + 8] = 0
        count++
      }
      previous[0] = current[0]; previous[1] = current[1]; previous[2] = current[2]
    }
    lines.upload(this.contrailData, count)
    if (count > 0) frame.drawLines(lines, BONE, 1.2, 0.58, 0, 0)
  }

  private drawCone(cone: DynamicShockCone, wavefront: WavefrontPoint[], event: PublishedEvent, sample: BoomSequenceSample, frame: RenderFrame): void {
    if (sample.coneOpacity <= 0.003) return
    const count = extractWavefrontIsochroneInto(event.carpet_grid, sample.relS, wavefront, CONE_FOOT_LIFT)
    cone.update(tuple(this.craft.world), wavefront, count)
    if (cone.indexCount <= 0) return
    const gl = this.gl
    gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(false)
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)
    this.coneProgram.use()
    gl.uniformMatrix4fv(this.coneProgram.u.uViewProj, false, frame.vp)
    gl.uniform3fv(this.coneProgram.u.uCamPos, frame.eye)
    gl.uniform3fv(this.coneProgram.u.uColor, SIGNAL)
    gl.uniform3fv(this.coneProgram.u.uIce, ICE)
    gl.uniform3fv(this.coneProgram.u.uBone, BONE)
    gl.uniform1f(this.coneProgram.u.uOpacity, sample.coneOpacity)
    gl.uniform1f(this.coneProgram.u.uTime, frame.reduced ? 0 : frame.now * 0.001)
    gl.bindVertexArray(cone.vao)
    gl.drawElements(gl.TRIANGLES, cone.indexCount, gl.UNSIGNED_SHORT, 0)
    gl.bindVertexArray(null)
  }

  private drawAircraft(frame: RenderFrame): void {
    const gl = this.gl
    const right: Vec3 = [0, 0, 0]
    const up = tuple(this.craft.up), forward = tuple(this.craft.forward), pos = tuple(this.craft.world)
    cross(up, forward, right)
    normalize(right)
    const dist = Math.hypot(pos[0] - frame.eye[0], pos[1] - frame.eye[1], pos[2] - frame.eye[2])
    const worldPerPhysicalPx = (2 * dist * Math.tan((frame.fov * Math.PI) / 360)) / Math.max(1, frame.height)
    mat4Basis(right, up, forward, pos, 26 * frame.dpr * worldPerPhysicalPx, this.craftModel)
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND)
    this.aircraft.use()
    gl.uniformMatrix4fv(this.aircraft.u.uModel, false, this.craftModel)
    gl.uniformMatrix4fv(this.aircraft.u.uViewProj, false, frame.vp)
    gl.uniform3fv(this.aircraft.u.uCamPos, frame.eye)
    gl.uniform3fv(this.aircraft.u.uSunDir, frame.sun)
    gl.uniform3fv(this.aircraft.u.uBone, BONE)
    gl.uniform3fv(this.aircraft.u.uSignal, SIGNAL)
    gl.uniform1f(this.aircraft.u.uOpacity, 1)
    gl.bindVertexArray(this.craftMesh.vao)
    gl.drawArrays(gl.TRIANGLES, 0, this.craftMesh.count)
    gl.bindVertexArray(null)
  }

  private drawNeedles(lines: InstancedHairlines, event: PublishedEvent, relS: number, frame: RenderFrame): void {
    let count = 0
    for (const pick of event.picks) {
      if (pick.kind !== 'pressure' || !Number.isFinite(pick.peak_phys) || count >= 128) continue
      const age = relS - pick.t_rel_s
      if (age < -0.5) continue
      const rise = frame.reduced ? 1 : Math.min(1, Math.max(0, (age + 0.5) / 3))
      const settle = 1 - 0.58 * Math.min(1, Math.max(0, (age - 8) / 27))
      const ampKm = Math.min(34, Math.max(6, Math.log1p(Math.abs(pick.peak_phys) * 2.5) * 14))
      const base = world(pick.lat, pick.lon, 1.0006)
      const tip = world(pick.lat, pick.lon, 1.0006 + (ampKm * rise * settle) / EARTH_RADIUS_KM)
      const o = count * 9
      this.needleData[o] = base[0]; this.needleData[o + 1] = base[1]; this.needleData[o + 2] = base[2]
      this.needleData[o + 3] = tip[0]; this.needleData[o + 4] = tip[1]; this.needleData[o + 5] = tip[2]
      this.needleData[o + 6] = 0.25; this.needleData[o + 7] = 1; this.needleData[o + 8] = 0
      count++
    }
    lines.upload(this.needleData, count)
    if (count > 0) frame.drawLines(lines, SIGNAL, 1.8, 0.92)
  }

  private releaseResources(): void {
    this.resources?.dispose()
    this.resources = null
  }

  dispose(): void {
    this.releaseResources()
    this.craftMesh.dispose()
    this.ribbon.dispose(); this.coneProgram.dispose(); this.aircraft.dispose()
  }
}
