/**
 * Sonic boom 3D visualizer:
 *  - Hyperbolic boom carpet ribbon on the Earth surface (`createRibbonMaterial` with curved
 *    `t_arrive_rel_s`, 10-sim-second hyperbolic isochrones, and zero persistent slab fill)
 *  - Outer secondary ducting corridor rendered as a restrained dashed `--ice` hairline outline
 *  - 68% and 95% uncertainty fan dashed hairline bounds (faded in during Settle)
 *  - Dynamic 3D Mach shock cone curtain descending from the moving aircraft apex down to the active
 *    curved hyperbolic wavefront on the desert floor (bows out smoothly at Settle)
 *  - Faceted delta-wing supersonic aircraft + pre-tabulated fading 1px contrail + live DOM anchor
 *  - Zero per-frame `Vector3` allocations inside `useFrame`
 */
import { isCandidate, machLabel } from '@/data/interpretation'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BufferAttribute, BufferGeometry, Matrix4, Mesh, PerspectiveCamera, Vector3 } from 'three'
import type { PublishedEvent } from '@/data/types'
import { clamp, compassLabel, DEG, EARTH_RADIUS_KM, latLonToWorld } from '@/lib/geo'
import { replayClock } from '@/state/replayClock'
import { selectSelectedEvent, useApp } from '@/state/store'
import { palette } from '@/ui/system/palette'
import { BoomSequenceController, buildSequenceConfig } from './boomSequence'
import {
  buildDeltaWingGeometry,
  buildHypotheticalTrackPoints,
  buildSecondaryCarpetEdges,
  createAircraftScratch,
  createCarpetBufferGeometry,
  createWavefrontPool,
  extractWavefrontIsochroneInto,
  FAN_LIFT,
  interpolateTrackAtInto,
} from './carpetMesh'
import { Hairline } from './hairline'
import { createAircraftMaterial, createCurtainMaterial, createRibbonMaterial, lin } from './materials'
import { createAnchor, FRAME, useRuntime } from './runtime'

export const AIRCRAFT_ANCHOR_ID = 'aircraft:active'
const MAX_CONE_COLS = 64
const TRAIL_SAMPLES = 48
const TRAIL_GRID_N = 160
const CRAFT_CSS_PX = 34

function fanToWorld(pts: readonly [number, number][], lift = FAN_LIFT): Vector3[] {
  return pts.map(([lat, lon]) => latLonToWorld(lat, lon, lift))
}

export function BoomCarpetOverlay() {
  const event = useApp(selectSelectedEvent)
  const sequenceTrigger = useApp((s) => s.sequenceTrigger)

  if (!event) return null
  if (event.verdict === 'unresolved') {
    return <HypotheticalTrackScene key={`${event.id}:${sequenceTrigger}`} event={event} />
  }
  if (!isCandidate(event) || !event.carpet_grid.s_km.length) return null
  return <ActiveBoomScene key={`${event.id}:${sequenceTrigger}`} event={event} />
}

/**
 * An unresolved supersonic fit stays available to the station timeline without implying that
 * the fitted aircraft or carpet is observed. Keep its single visual cue as a quiet dashed track.
 */
function HypotheticalTrackScene({ event }: { event: PublishedEvent }) {
  const rt = useRuntime()
  const { gl } = useThree()
  const track = useMemo(() => {
    const points = buildHypotheticalTrackPoints(event.track_pts)
    const line = new Hairline({
      capacity: Math.max(1, points.length - 1),
      color: lin(palette.bone),
      width: 0.9,
      opacity: 0.34,
      uPx: rt.uniforms.uPx,
    })
    line.setPoints(points, undefined, points.length, true)
    return line
  }, [event.track_pts, rt])

  useEffect(() => {
    rt.sequence.eventId = event.id
    rt.sequence.phase = 'manual'
    rt.sequence.carpetOpacity = 0
    rt.sequence.coneOpacity = 0
    rt.sequence.fanOpacity = 0
    rt.sequence.liveGlow = 0
    rt.sequence.sweepBlend = 0
    rt.sequence.cameraActive = false
    return () => {
      if (rt.sequence.eventId === event.id) {
        rt.sequence.eventId = null
        rt.sequence.phase = 'idle'
        rt.sequence.carpetOpacity = 0
        rt.sequence.coneOpacity = 0
        rt.sequence.fanOpacity = 0
        rt.sequence.liveGlow = 0
        rt.sequence.sweepBlend = 0
        rt.sequence.cameraActive = false
      }
    }
  }, [rt, event.id])

  useEffect(() => () => track.dispose(), [track])

  useFrame((state) => {
    track.setResolution(gl.domElement.width, gl.domElement.height, state.camera)
    track.setFade(1)
  }, FRAME.scene)

  return <mesh geometry={track.geometry} material={track.material} renderOrder={3} frustumCulled={false} />
}

function ActiveBoomScene({ event }: { event: PublishedEvent }) {
  const rt = useRuntime()
  const { gl } = useThree()
  const isBoom = event.classification === 'supersonic'
  const isLikely = event.verdict === 'likely_boom'
  const verdictColor = useMemo(
    () =>
      lin(
        event.verdict === 'sonic_boom' || event.verdict === 'likely_boom'
          ? palette.signal
          : event.verdict === 'earthquake'
            ? palette.ice
            : palette.bone,
      ),
    [event.verdict],
  )

  // Choreography controller: Arm -> Chase -> Sweep -> Settle (or straight to Settle for non-booms / reduced motion)
  const seq = useMemo(
    () => new BoomSequenceController(buildSequenceConfig(event, rt.reducedMotion || !isBoom)),
    [event, rt.reducedMotion, isBoom],
  )

  // Keep runtime sequence metadata initialized on mount and reset on unmount
  useEffect(() => {
    rt.sequence.eventId = event.id
    rt.sequence.phase = seq.phase
    rt.sequence.settledAt = seq.phase === 'settle' ? performance.now() : -Infinity
    return () => {
      if (rt.sequence.eventId === event.id) {
        rt.sequence.eventId = null
        rt.sequence.phase = 'idle'
        rt.sequence.carpetOpacity = 0
        rt.sequence.coneOpacity = 0
        rt.sequence.fanOpacity = 0
        rt.sequence.liveGlow = 0
        rt.sequence.sweepBlend = 0
        rt.sequence.cameraActive = false
      }
    }
  }, [rt, event.id, seq])

  // ── 1. Hyperbolic boom carpet surface ribbon (exact watched.earth restrained tuning)
  const carpet = useMemo(() => createCarpetBufferGeometry(event.carpet_grid), [event.carpet_grid])
  const ribbonMat = useMemo(
    () =>
      createRibbonMaterial(
        {
          uPx: rt.uniforms.uPx,
          uSunDir: rt.uniforms.uSunDir,
          uCloudMap: rt.uniforms.uCloudMap,
          uCloudOffset: rt.uniforms.uCloudOffset,
        },
        {
          kind: !isBoom ? 2 : isLikely ? 1 : 0,
          color: verdictColor,
          fill: isLikely ? 0.08 : 0.12,
          noTrack: false,
        },
      ),
    [rt, isBoom, isLikely, verdictColor],
  )

  // ── 2. Secondary ducting corridor (dashed --ice outline)
  const secondaryLines = useMemo(() => {
    if (!isBoom) return []
    const { left, right } = buildSecondaryCarpetEdges(event.carpet_grid, FAN_LIFT)
    if (left.length < 2 || right.length < 2) return []
    const cap = Math.max(left.length, right.length)
    const ice = lin(palette.ice)
    const hL = new Hairline({ capacity: cap, color: ice, width: 1, opacity: 0.36, uPx: rt.uniforms.uPx })
    const hR = new Hairline({ capacity: cap, color: ice, width: 1, opacity: 0.36, uPx: rt.uniforms.uPx })
    hL.setPoints(left, undefined, left.length, true)
    hR.setPoints(right, undefined, right.length, true)
    hL.setFade(0)
    hR.setFade(0)
    return [hL, hR]
  }, [event.carpet_grid, isBoom, rt])

  // ── 3. Uncertainty fans (68% verdict dashed + 95% bone dashed; fade in cleanly at Settle)
  const fans = useMemo(() => {
    const u68L = fanToWorld(event.uncertainty_fan.left_68)
    const u68R = fanToWorld(event.uncertainty_fan.right_68)
    const u95L = fanToWorld(event.uncertainty_fan.left_95)
    const u95R = fanToWorld(event.uncertainty_fan.right_95)
    const cap = Math.max(4, u68L.length, u95L.length)

    const h68L = new Hairline({ capacity: cap, color: verdictColor, width: 1, opacity: 0.5, uPx: rt.uniforms.uPx })
    const h68R = new Hairline({ capacity: cap, color: verdictColor, width: 1, opacity: 0.5, uPx: rt.uniforms.uPx })
    const h95L = new Hairline({ capacity: cap, color: lin(palette.bone), width: 1, opacity: 0.24, uPx: rt.uniforms.uPx })
    const h95R = new Hairline({ capacity: cap, color: lin(palette.bone), width: 1, opacity: 0.24, uPx: rt.uniforms.uPx })

    if (u68L.length >= 2) h68L.setPoints(u68L, undefined, u68L.length, true)
    if (u68R.length >= 2) h68R.setPoints(u68R, undefined, u68R.length, true)
    if (u95L.length >= 2) h95L.setPoints(u95L, undefined, u95L.length, true)
    if (u95R.length >= 2) h95R.setPoints(u95R, undefined, u95R.length, true)
    for (const h of [h68L, h68R, h95L, h95R]) h.setFade(0)
    return [h68L, h68R, h95L, h95R]
  }, [event.uncertainty_fan, verdictColor, rt])

  // ── 4. Dynamic 3D Mach shock cone curtain (apex at aircraft -> curved hyperbolic ground wavefront)
  const cone = useMemo(() => {
    const maxVerts = MAX_CONE_COLS * 2
    const positions = new Float32Array(maxVerts * 3)
    const aV = new Float32Array(maxVerts)
    const aS = new Float32Array(maxVerts)
    const indices: number[] = []
    for (let i = 0; i < MAX_CONE_COLS - 1; i++) {
      const t0 = i * 2
      const b0 = t0 + 1
      const t1 = (i + 1) * 2
      const b1 = t1 + 1
      indices.push(t0, b0, b1, t0, b1, t1)
    }
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(positions, 3))
    geo.setAttribute('aV', new BufferAttribute(aV, 1))
    geo.setAttribute('aS', new BufferAttribute(aS, 1))
    geo.setIndex(indices)
    geo.setDrawRange(0, 0)
    const mat = createCurtainMaterial(verdictColor)
    const edges = new Hairline({ capacity: 2, color: verdictColor, width: 1.0, opacity: 0.45, uPx: rt.uniforms.uPx })
    edges.setFade(0)
    return { geo, mat, edges }
  }, [verdictColor, rt])

  // ── 5. Faceted delta-wing aircraft + pre-tabulated contrail (zero per-frame allocations)
  const craftGeo = useMemo(() => buildDeltaWingGeometry(), [])
  const craftMat = useMemo(() => createAircraftMaterial(rt.uniforms.uSunDir), [rt])
  const craftMesh = useRef<Mesh>(null)

  const trailTable = useMemo(() => {
    const pts = event.track_pts
    if (pts.length < 2) return null
    const tStart = pts[0].t_rel_s - 5
    const tEnd = pts[pts.length - 1].t_rel_s + 35
    const coords = new Float32Array(TRAIL_GRID_N * 3)
    const scratch = createAircraftScratch()
    for (let i = 0; i < TRAIL_GRID_N; i++) {
      const t = tStart + ((tEnd - tStart) * i) / (TRAIL_GRID_N - 1)
      interpolateTrackAtInto(pts, t, scratch)
      coords[i * 3] = scratch.world.x
      coords[i * 3 + 1] = scratch.world.y
      coords[i * 3 + 2] = scratch.world.z
    }
    return { tStart, tEnd, coords }
  }, [event.track_pts])

  const contrail = useMemo(
    () => ({
      line: new Hairline({ capacity: TRAIL_SAMPLES, color: lin(palette.bone), width: 1.0, opacity: 0.55, uPx: rt.uniforms.uPx }),
      pts: Array.from({ length: TRAIL_SAMPLES + 1 }, () => new Vector3()),
      alphas: new Float32Array(TRAIL_SAMPLES + 1),
    }),
    [rt],
  )

  // Register live aircraft DOM callout anchor
  useEffect(() => {
    const a = createAnchor()
    rt.anchors.set(AIRCRAFT_ANCHOR_ID, a)
    return () => {
      if (rt.anchors.get(AIRCRAFT_ANCHOR_ID) === a) rt.anchors.delete(AIRCRAFT_ANCHOR_ID)
    }
  }, [rt])

  // Dispose GPU assets cleanly on unmount
  useEffect(() => {
    return () => {
      carpet.geometry.dispose()
      ribbonMat.dispose()
      for (const l of secondaryLines) l.dispose()
      for (const f of fans) f.dispose()
      cone.geo.dispose()
      cone.mat.dispose()
      cone.edges.dispose()
      craftGeo.dispose()
      craftMat.dispose()
      contrail.line.dispose()
    }
  }, [carpet.geometry, ribbonMat, secondaryLines, fans, cone, craftGeo, craftMat, contrail.line])

  const wfPoolCap = Math.max(MAX_CONE_COLS, event.carpet_grid.y_km.length)
  const tmp = useMemo(
    () => ({
      right: new Vector3(),
      basis: new Matrix4(),
      ndc: new Vector3(),
      v: new Vector3(),
      craft: createAircraftScratch(),
      wfPool: createWavefrontPool(wfPoolCap),
      edgePairs: [new Vector3(), new Vector3(), new Vector3(), new Vector3()],
    }),
    [wfPoolCap],
  )

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.1)
    const wPx = gl.domElement.width
    const hPx = gl.domElement.height
    const cam = state.camera as PerspectiveCamera

    // Hand off to manual scrubber/playhead immediately on user override
    if (replayClock.state.manualOverride && !seq.isManual()) {
      seq.enterManual(replayClock.state.relS)
    }

    const prevPhase = rt.sequence.phase
    const sample = seq.step(dt, replayClock.state.relS, replayClock.state.playing, replayClock.state.speed)
    if (!seq.isManual()) {
      replayClock.drive(sample.relS, sample.effectiveRate, sample.playing)
    }
    if (prevPhase !== 'settle' && sample.phase === 'settle') {
      rt.sequence.settledAt = performance.now()
    }
    rt.sequence.phase = sample.phase
    rt.sequence.carpetOpacity = sample.carpetOpacity
    rt.sequence.coneOpacity = sample.coneOpacity
    rt.sequence.fanOpacity = sample.fanOpacity
    rt.sequence.liveGlow = sample.liveGlow
    rt.sequence.sweepBlend = sample.sweepBlend
    rt.sequence.cameraActive = sample.cameraActive

    const relS = sample.relS

    // Update carpet wavefront uniforms
    ribbonMat.uniforms.uNow.value = relS
    ribbonMat.uniforms.uRate.value = sample.effectiveRate
    ribbonMat.uniforms.uLive.value = sample.liveGlow
    ribbonMat.uniforms.uOpacity.value = sample.carpetOpacity
    ribbonMat.uniforms.uHasClouds.value = rt.uniforms.uCloudMap.value ? 1 : 0

    // Keep hairline screen resolutions & choreography fades synced
    for (const l of secondaryLines) {
      l.setResolution(wPx, hPx, cam)
      l.setFade(sample.carpetOpacity)
    }
    for (const f of fans) {
      f.setResolution(wPx, hPx, cam)
      f.setFade(sample.fanOpacity)
    }
    cone.edges.setResolution(wPx, hPx)
    contrail.line.setResolution(wPx, hPx)

    const anchor = rt.anchors.get(AIRCRAFT_ANCHOR_ID)

    if (!isBoom || sample.coneOpacity <= 0.004) {
      cone.mat.uniforms.uOpacity.value = 0
      cone.geo.setDrawRange(0, 0)
      cone.edges.setFade(0)
      cone.edges.setSegments(tmp.edgePairs, 0)
      contrail.line.setFade(0)
      contrail.line.setPoints(contrail.pts, contrail.alphas, 0)
      craftMat.uniforms.uOpacity.value = 0
      if (craftMesh.current) craftMesh.current.visible = false
      if (anchor) anchor.visible = false
      return
    }

    const ok = interpolateTrackAtInto(event.track_pts, relS, tmp.craft, 0)
    if (!ok) return
    const craft = tmp.craft

    craftMat.uniforms.uOpacity.value = sample.coneOpacity
    if (craftMesh.current) {
      craftMesh.current.visible = true
      craftMesh.current.position.copy(craft.world)
      tmp.right.crossVectors(craft.up, craft.forward).normalize()
      tmp.basis.makeBasis(tmp.right, craft.up, craft.forward)
      craftMesh.current.quaternion.setFromRotationMatrix(tmp.basis)

      const dist = tmp.v.copy(craft.world).sub(cam.position).length()
      const worldPerPx = (2 * dist * Math.tan((cam.fov * DEG) / 2)) / Math.max(1, state.size.height)
      craftMesh.current.scale.setScalar(CRAFT_CSS_PX * worldPerPx)
    }

    // Update fading contrail by sampling pre-tabulated track points (zero allocations)
    contrail.line.setFade(sample.coneOpacity)
    let trailCount = 0
    if (trailTable) {
      const trailSpanS = 95
      const span = Math.max(1e-3, trailTable.tEnd - trailTable.tStart)
      const maxIdx = TRAIL_GRID_N - 1
      for (let i = 0; i <= TRAIL_SAMPLES; i++) {
        const frac = i / TRAIL_SAMPLES
        const tSample = relS - (1 - frac) * trailSpanS
        if (tSample < trailTable.tStart) continue
        const fIdx = clamp(((tSample - trailTable.tStart) / span) * maxIdx, 0, maxIdx)
        const i0 = Math.floor(fIdx)
        const i1 = Math.min(maxIdx, i0 + 1)
        const f = fIdx - i0
        const c = trailTable.coords
        contrail.pts[trailCount].set(
          c[i0 * 3] + (c[i1 * 3] - c[i0 * 3]) * f,
          c[i0 * 3 + 1] + (c[i1 * 3 + 1] - c[i0 * 3 + 1]) * f,
          c[i0 * 3 + 2] + (c[i1 * 3 + 2] - c[i0 * 3 + 2]) * f,
        )
        contrail.alphas[trailCount] = frac * frac
        trailCount++
      }
    }
    contrail.line.setPoints(contrail.pts, contrail.alphas, trailCount)

    // Update 3D Mach shock cone curtain connecting aircraft apex down to curved ground hyperbola
    const wfCount = extractWavefrontIsochroneInto(event.carpet_grid, relS, tmp.wfPool)
    cone.mat.uniforms.uOpacity.value = sample.coneOpacity
    cone.edges.setFade(sample.coneOpacity)
    if (wfCount >= 2) {
      const cols = Math.min(wfCount, MAX_CONE_COLS)
      const posArr = (cone.geo.getAttribute('position') as BufferAttribute).array as Float32Array
      const vArr = (cone.geo.getAttribute('aV') as BufferAttribute).array as Float32Array
      const sArr = (cone.geo.getAttribute('aS') as BufferAttribute).array as Float32Array

      for (let i = 0; i < cols; i++) {
        const sampleIdx = cols === wfCount ? i : Math.round((i / (cols - 1)) * (wfCount - 1))
        const foot = tmp.wfPool[sampleIdx]
        const topIdx = i * 2
        const botIdx = topIdx + 1

        posArr[topIdx * 3] = craft.world.x
        posArr[topIdx * 3 + 1] = craft.world.y
        posArr[topIdx * 3 + 2] = craft.world.z
        vArr[topIdx] = 0
        sArr[topIdx] = foot.side

        posArr[botIdx * 3] = foot.world.x
        posArr[botIdx * 3 + 1] = foot.world.y
        posArr[botIdx * 3 + 2] = foot.world.z
        vArr[botIdx] = 1
        sArr[botIdx] = foot.side
      }
      ;(cone.geo.getAttribute('position') as BufferAttribute).needsUpdate = true
      ;(cone.geo.getAttribute('aV') as BufferAttribute).needsUpdate = true
      ;(cone.geo.getAttribute('aS') as BufferAttribute).needsUpdate = true
      cone.geo.setDrawRange(0, (cols - 1) * 6)
      tmp.edgePairs[0].copy(craft.world)
      tmp.edgePairs[1].copy(tmp.wfPool[0].world)
      tmp.edgePairs[2].copy(craft.world)
      tmp.edgePairs[3].copy(tmp.wfPool[wfCount - 1].world)
      cone.edges.setSegments(tmp.edgePairs, 2)
    } else {
      cone.geo.setDrawRange(0, 0)
      cone.edges.setSegments(tmp.edgePairs, 0)
    }

    // Update screen-space DOM callout anchor pinned to aircraft while cone/craft are active
    if (anchor) {
      const facing = tmp.v.copy(cam.position).sub(craft.world).normalize().dot(craft.up)
      anchor.visible = sample.coneOpacity > 0.25 && facing > 0.08
      if (anchor.visible) {
        tmp.ndc.copy(craft.world).project(cam)
        anchor.x = (tmp.ndc.x * 0.5 + 0.5) * state.size.width
        anchor.y = (-tmp.ndc.y * 0.5 + 0.5) * state.size.height
        const heading = Math.round(event.heading_deg)
        anchor.title = `MACH ${machLabel(event)} · HDG ${heading}° ${compassLabel(event.heading_deg)}`
        anchor.meta = `${event.alt_km.toFixed(1)} km ALT · T${relS >= 0 ? '+' : '−'}${Math.abs(relS).toFixed(1)} s`
        anchor.tone = 'signal'
      }
    }
  }, FRAME.scene)

  return (
    <group>
      {carpet.data.nS >= 2 ? (
        <mesh geometry={carpet.geometry} material={ribbonMat} renderOrder={2} frustumCulled={false} />
      ) : null}
      {secondaryLines.map((l, idx) => (
        <mesh key={`sec-${idx}`} geometry={l.geometry} material={l.material} renderOrder={3} frustumCulled={false} />
      ))}
      {fans.map((f, idx) => (
        <mesh key={`fan-${idx}`} geometry={f.geometry} material={f.material} renderOrder={3} frustumCulled={false} />
      ))}
      <mesh geometry={cone.geo} material={cone.mat} renderOrder={6} frustumCulled={false} />
      <mesh geometry={cone.edges.geometry} material={cone.edges.material} renderOrder={7} frustumCulled={false} />
      <mesh geometry={contrail.line.geometry} material={contrail.line.material} renderOrder={7} frustumCulled={false} />
      <mesh ref={craftMesh} geometry={craftGeo} material={craftMat} renderOrder={8} frustumCulled={false} />
    </group>
  )
}

export { EARTH_RADIUS_KM }
