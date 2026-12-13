/**
 * Cinematic camera director:
 *  - Uses `framing.ts` (`freeRect`, texture zoom floor `minRangeFor`, North America orbital landing
 *    pose `36°N 104°W`, West US place pose, and Chase / Sweep / Settle boom choreography poses)
 *  - Bounded orbital libration (±9° lon / 140 s, ±2.5° lat / 190 s, 5 s resume + 2.5 s ramp)
 *  - Velocity-carry retargeting (`easeCarry`) when stepping between events mid-flight
 *  - Reduced-motion 300 ms ink cut fade quad (`createFadeMaterial`)
 *
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { PerspectiveCamera, PlaneGeometry, Vector3 } from 'three'
import { easeInOut } from '@/lib/ease'
import { clamp, DEG, EARTH_RADIUS_KM } from '@/lib/geo'
import { replayClock } from '@/state/replayClock'
import { selectSelectedEvent, useApp, type CameraIntent } from '@/state/store'
import {
  applyPoseToCamera,
  carrySpeed,
  copyPose,
  createPose,
  damp,
  easeCarry,
  interpolatePose,
  makePose,
  planFlight,
  tiltProgress,
  type PoseSpec,
} from './cameraMath'
import { interpolateTrackAtInto, type InterpolatedAircraft } from './carpetMesh'
import { applyControls, attachControls, createControlInput, createControlState } from './controls'
import {
  boomChasePose,
  boomSettlePose,
  boomSweepPose,
  fovFor,
  isPhone,
  minRangeFor,
  orbitalNaPose,
  placePose,
  pxPerTexelAt,
} from './framing'
import { createFadeMaterial } from './materials'
import { FRAME, useRuntime } from './runtime'

const RESUME_AFTER_MS = 5000
const RAMP_S = 2.5
const CUT_FADE_MS = 300
const RETARGET_MIN_S = 1.8

function intentKey(intent: CameraIntent, stacked: boolean, seqTrigger: number): string {
  const s = stacked ? 's' : 'w'
  switch (intent.kind) {
    case 'overview':
      return `overview|${s}`
    case 'place':
      return `place:${intent.lat.toFixed(3)},${intent.lon.toFixed(3)}|${s}`
    case 'event':
      return `event:${intent.eventId}:${seqTrigger}|${s}`
  }
}

export function CameraDirector() {
  const rt = useRuntime()
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const input = useMemo(() => createControlInput(), [])
  const ctrlState = useMemo(() => createControlState(), [])
  const tmp = useMemo(
    () => ({
      pos: new Vector3(),
      up: new Vector3(),
      target: new Vector3(),
      prevD: new Vector3(),
      velDir: new Vector3(),
      sweepPose: createPose(),
      chasePose: createPose(),
      settlePose: createPose(),
      craftOut: {
        lat: 0,
        lon: 0,
        altKm: 11,
        world: new Vector3(),
        forward: new Vector3(),
        up: new Vector3(),
        inRange: false,
      } satisfies InterpolatedAircraft,
    }),
    [],
  )

  const fadeGeo = useMemo(() => new PlaneGeometry(2, 2), [])
  const fadeMat = useMemo(() => createFadeMaterial(), [])
  useEffect(
    () => () => {
      fadeGeo.dispose()
      fadeMat.dispose()
    },
    [fadeGeo, fadeMat],
  )

  const pose = useRef(
    makePose({
      lat: 36,
      lon: -104,
      headingDeg: 0,
      range: 2.9,
      tilt: 16 * DEG,
      shiftX: 0.22,
      shiftY: 0,
    }),
  )
  const fromPose = useRef(createPose())
  const toPose = useRef(createPose())
  const flight = useRef<{
    active: boolean
    startMs: number
    durationS: number
    bump: number
    ease: (t: number) => number
    soft: boolean
  }>({
    active: false,
    startMs: 0,
    durationS: 2.4,
    bump: 0,
    ease: easeInOut,
    soft: false,
  })

  const vel = useRef({ pan: 0, dir: new Vector3(), zoom: 0, prevRange: 2.9 })
  const lastKey = useRef('')
  const lastGestureId = useRef(0)
  const lastAltPush = useRef(0)
  const librationS = useRef(0)
  const librationBlend = useRef(1)
  const userInterruptedSeq = useRef(false)
  const prevSeqPhase = useRef(rt.sequence.phase)

  useEffect(() => attachControls(gl.domElement, input), [gl.domElement, input])

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.1)
    const now = performance.now()
    const st = useApp.getState()
    const vp = state.size
    const stacked = isPhone(vp)
    const fov = fovFor(vp)
    const tanHalf = Math.tan((fov * DEG) / 2)
    const floor = minRangeFor(vp, rt.textureLevel, rt.ctxKmPerTexel)

    // Track instantaneous visual velocity for smooth velocity-carry retargeting
    tmp.prevD.copy(pose.current.d)
    const prevLogRange = Math.log(Math.max(1e-4, pose.current.range))

    const key = intentKey(st.cameraIntent, stacked, st.sequenceTrigger)
    const activeEvent = selectSelectedEvent(st)

    const resolveTarget = (intent: CameraIntent, dLat = 0, dLon = 0): PoseSpec => {
      if (intent.kind === 'overview') return orbitalNaPose(vp, st.uiInsets, dLat, dLon)
      if (intent.kind === 'place') return placePose(vp, st.uiInsets, intent.lat, intent.lon, floor)
      // Event: Chase if choreography is arming/chasing, else Settle bbox view
      if (
        !rt.reducedMotion &&
        activeEvent &&
        (activeEvent.verdict === 'sonic_boom' || activeEvent.verdict === 'likely_boom') &&
        (rt.sequence.phase === 'arm' || rt.sequence.phase === 'chase')
      ) {
        const ok = interpolateTrackAtInto(activeEvent.track_pts, replayClock.state.relS, tmp.craftOut)
        const startLat = activeEvent.carpet_grid.lat[0]?.[Math.floor(activeEvent.carpet_grid.y_km.length / 2)] ?? intent.lat
        const startLon = activeEvent.carpet_grid.lon[0]?.[Math.floor(activeEvent.carpet_grid.y_km.length / 2)] ?? intent.lon
        if (ok) return boomChasePose(vp, st.uiInsets, tmp.craftOut.world, { lat: startLat, lon: startLon }, floor)
      }
      return boomSettlePose(vp, st.uiInsets, { lat: intent.lat, lon: intent.lon }, intent.spanKm, floor)
    }

    // Start flight or reduced-motion cut whenever intent changes
    if (key !== lastKey.current) {
      const wasFlying = flight.current.active
      lastKey.current = key
      userInterruptedSeq.current = false
      copyPose(pose.current, fromPose.current)
      makePose(resolveTarget(st.cameraIntent), toPose.current)
      ctrlState.spin.set(0, 0, 0)
      ctrlState.zoomTarget = null

      if (rt.reducedMotion) {
        copyPose(toPose.current, pose.current)
        flight.current.active = false
        rt.camera.flying = false
        rt.camera.arrivedAt = now
        rt.camera.progress = 1
        rt.cutAt = now
      } else {
        const plan = planFlight(fromPose.current, toPose.current)
        const duration = wasFlying ? Math.max(RETARGET_MIN_S, plan.duration * 0.8) : plan.duration
        const v0 = wasFlying ? carrySpeed(fromPose.current, toPose.current, vel.current, tanHalf, duration) : 0
        flight.current = {
          active: true,
          startMs: now,
          durationS: duration,
          bump: plan.bump,
          ease: v0 > 0.05 ? easeCarry(v0) : easeInOut,
          soft: false,
        }
        rt.camera.flying = true
        rt.camera.progress = 0
      }
    }

    // Choreography Settle transition triggers a calm 1.2 s soft flight to tilt 20° fitting the bbox
    if (
      st.cameraIntent.kind === 'event' &&
      !rt.reducedMotion &&
      !userInterruptedSeq.current &&
      prevSeqPhase.current !== 'settle' &&
      rt.sequence.phase === 'settle'
    ) {
      copyPose(pose.current, fromPose.current)
      makePose(
        boomSettlePose(vp, st.uiInsets, { lat: st.cameraIntent.lat, lon: st.cameraIntent.lon }, st.cameraIntent.spanKm, floor),
        toPose.current,
      )
      flight.current = {
        active: true,
        startMs: now,
        durationS: 1.2,
        bump: 0,
        ease: easeInOut,
        soft: true,
      }
    }
    prevSeqPhase.current = rt.sequence.phase

    // User pointer/wheel gesture interrupts active flight or scripted choreography cleanly
    if (input.gestureId !== lastGestureId.current) {
      lastGestureId.current = input.gestureId
      rt.inputAt = now
      userInterruptedSeq.current = true
      librationBlend.current = 0
      if (flight.current.active) {
        flight.current.active = false
        rt.camera.flying = false
        rt.camera.arrivedAt = now
        rt.camera.progress = 1
      }
    }

    if (flight.current.active) {
      const elapsed = (now - flight.current.startMs) / 1000
      const u = clamp(elapsed / Math.max(0.2, flight.current.durationS), 0, 1)
      const e = flight.current.ease(u)
      const tt = tiltProgress(e, fromPose.current.tilt, toPose.current.tilt)
      interpolatePose(fromPose.current, toPose.current, e, flight.current.bump, pose.current, tt)
      if (!flight.current.soft) {
        rt.camera.flying = true
        rt.camera.progress = e
      }
      if (u >= 1) {
        flight.current.active = false
        rt.camera.flying = false
        rt.camera.arrivedAt = now
        rt.camera.progress = 1
      }
    } else if (
      st.cameraIntent.kind === 'event' &&
      !rt.reducedMotion &&
      !userInterruptedSeq.current &&
      activeEvent &&
      (rt.sequence.phase === 'chase' || rt.sequence.phase === 'sweep')
    ) {
      // Scripted Chase -> Sweep dolly (52° chase -> 40° array range as shockfront sweeps)
      const ok = interpolateTrackAtInto(activeEvent.track_pts, replayClock.state.relS, tmp.craftOut)
      const startLat = activeEvent.carpet_grid.lat[0]?.[Math.floor(activeEvent.carpet_grid.y_km.length / 2)] ?? st.cameraIntent.lat
      const startLon = activeEvent.carpet_grid.lon[0]?.[Math.floor(activeEvent.carpet_grid.y_km.length / 2)] ?? st.cameraIntent.lon
      if (ok) {
        makePose(boomChasePose(vp, st.uiInsets, tmp.craftOut.world, { lat: startLat, lon: startLon }, floor), tmp.chasePose)
        makePose(
          boomSweepPose(vp, st.uiInsets, { lat: st.cameraIntent.lat, lon: st.cameraIntent.lon }, st.cameraIntent.spanKm, floor),
          tmp.sweepPose,
        )
        const b = rt.sequence.sweepBlend
        const target = b > 0 ? interpolatePose(tmp.chasePose, tmp.sweepPose, b, 0, tmp.settlePose) : tmp.chasePose
        const k = damp(dt, 0.28)
        interpolatePose(pose.current, target, k, 0, pose.current)
      }
    } else {
      // Smoothly track panel / timeline lens shift via freeRect(insets)
      const baseSpec = resolveTarget(st.cameraIntent)
      const kShift = damp(dt, 0.12)
      pose.current.shiftX += ((baseSpec.shiftX ?? 0) - pose.current.shiftX) * kShift
      pose.current.shiftY += ((baseSpec.shiftY ?? 0) - pose.current.shiftY) * kShift

      const moved = applyControls(
        pose.current,
        input,
        ctrlState,
        dt,
        fov,
        vp.height,
        st.cameraIntent.kind === 'overview',
        floor,
      )
      if (moved) {
        rt.inputAt = now
        librationBlend.current = 0
      }

      // Bounded orbital NA libration (±9° lon / 140 s, ±2.5° lat / 190 s, 5 s resume + 2.5 s ramp)
      if (st.cameraIntent.kind === 'overview' && !rt.reducedMotion && !input.dragging && now - rt.inputAt > RESUME_AFTER_MS) {
        librationBlend.current = Math.min(1, librationBlend.current + dt / RAMP_S)
        librationS.current += dt * librationBlend.current
        const dLon = 9.0 * Math.sin((2 * Math.PI * librationS.current) / 140)
        const dLat = 2.5 * Math.sin((2 * Math.PI * librationS.current) / 190)
        const libTarget = makePose(orbitalNaPose(vp, st.uiInsets, dLat, dLon), tmp.settlePose)
        interpolatePose(pose.current, libTarget, damp(dt, 0.65) * librationBlend.current, 0, pose.current)
      }
    }

    // Update instantaneous camera velocity for future retargets
    if (dt > 1e-4) {
      tmp.velDir.copy(pose.current.d).sub(tmp.prevD)
      const arc = tmp.velDir.length()
      vel.current.pan = arc / dt
      if (arc > 1e-7) vel.current.dir.copy(tmp.velDir).multiplyScalar(1 / arc)
      vel.current.zoom = (Math.log(Math.max(1e-4, pose.current.range)) - prevLogRange) / dt
    }

    const altR = applyPoseToCamera(pose.current, camera, vp, fov, tmp)
    const altKm = altR * EARTH_RADIUS_KM
    rt.camera.altitudeKm = altKm
    rt.pxPerTexel = pxPerTexelAt(vp, pose.current.range, rt.textureLevel, rt.ctxKmPerTexel)

    // Reduced-motion 300 ms cut fade from ink
    const sinceCut = now - rt.cutAt
    fadeMat.uniforms.uAlpha.value = sinceCut >= 0 && sinceCut < CUT_FADE_MS ? 1 - sinceCut / CUT_FADE_MS : 0

    if (now - lastAltPush.current > 250) {
      lastAltPush.current = now
      st.setCameraAltitudeKm(Math.round(altKm))
    }
  }, FRAME.camera)

  return <mesh geometry={fadeGeo} material={fadeMat} renderOrder={999} frustumCulled={false} />
}
