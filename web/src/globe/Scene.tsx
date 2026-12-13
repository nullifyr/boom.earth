/**
 * Root Three.js scene mounted inside <Canvas>:
 *  - Fixed frame priority order (`FRAME`: AdaptiveDpr -> Clock -> Camera -> Scene -> Anchors -> Post)
 *  - Boot-time `<ShaderWarmup>` pre-compiling every overlay program through `composer.inputBuffer`
 *  - `<ReadySignal>` waiting 3 rendered frames (plus mobile 2k sharp-boot wait capped at 350 ms)
 *  - `<AdaptiveDpr>` using WebGL2 `fenceSync` GPU drain (`rt.skipRender = 1`) only when quiet
 *  - `<FrameloopControl>` pausing under covering overlays / hidden tab with 280 ms grace and
 *    stepping phones to half-rate idle on landing
 *  - Regional `<Imagery>` GIBS context sharpening when focused on a place/event
 *
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { useFrame, useThree } from '@react-three/fiber'
import type { EffectComposer } from 'postprocessing'
import { useEffect, useMemo, useRef } from 'react'
import { BufferAttribute, BufferGeometry, Group, Mesh, PlaneGeometry, Points, type Material } from 'three'
import { gmst, sunDirectionWorld } from '@/lib/geo'
import { replayClock } from '@/state/replayClock'
import { useApp } from '@/state/store'
import { BoomCarpetOverlay } from './BoomCarpetOverlay'
import { CameraDirector } from './CameraDirector'
import { buildDeltaWingGeometry } from './carpetMesh'
import { Atmosphere, Clouds, Earth, EarthFallback, useSphere } from './Earth'
import { Hairline } from './hairline'
import { DetailImagery } from './DetailImagery'
import { Imagery } from './Imagery'
import {
  createAircraftMaterial,
  createCurtainMaterial,
  createFadeMaterial,
  createReticleMaterial,
  createRibbonMaterial,
  createSensorsMaterial,
  lin,
} from './materials'
import { PlaceMarker } from './PlaceMarker'
import { usePost } from './Post'
import { declineLevel, detectTier, dprLevels } from './quality'
import { FRAME, RuntimeContext, useRuntime, type GlobeRuntime } from './runtime'
import { SensorField } from './SensorField'
import { Stars } from './Stars'
import { inputBusy, trackInput, useEarthTextures } from './textures'

export const SHARP_BOOT_WAIT_MS = 350
const COVERING_OVERLAYS = new Set(['about'])
const OVERLAY_GRACE_MS = 280

const FPS_WINDOW_MS = 500
const DECLINE_WINDOWS = 4
const INCLINE_MS = 3000
const INCLINE_FPS = 58
const FLIPFLOPS = 2
const SEQ_QUIET_MS = 2500
const DPR_DRAIN_FRAMES = 2
const DPR_DRAIN_MAX_FRAMES = 40
const DPR_DRAIN_MAX_MS = 2000

function overlayCovers(): boolean {
  if (typeof document === 'undefined') return false
  return COVERING_OVERLAYS.has(document.documentElement.dataset.overlay ?? '')
}

function SceneClock() {
  const rt = useRuntime()
  const gl = useThree((s) => s.gl)

  useEffect(() => {
    trackInput()
  }, [])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1)
    rt.uniforms.uPx.value = gl.getPixelRatio()

    // Advance manual replay clock when user took control of play/scrub
    replayClock.stepManual(dt)

    // Use the event's real UTC timestamp when inspecting an event so solar lighting matches the boom
    const evMs = replayClock.state.eventEpochMs
    const simMs = evMs !== null ? evMs + replayClock.state.relS * 1000 : Date.now()
    rt.simTimeMs = simMs
    sunDirectionWorld(simMs, rt.sunDir)
    rt.gmst = gmst(simMs)

    if (!rt.reducedMotion) {
      rt.uniforms.uCloudOffset.value = (rt.uniforms.uCloudOffset.value + dt * 0.00018) % 1
    }
  }, FRAME.clock)

  // Flush screen-space DOM anchors right after all scene components project their 3D points
  useFrame(() => {
    for (const fn of rt.anchorListeners) fn()
  }, FRAME.anchors)

  return null
}

/**
 * Sets `store.globeReady` only after textures have rendered for 3 real frames (and on mobile, once
 * the 2k day+night pair finishes uploading or `SHARP_BOOT_WAIT_MS` elapses).
 */
function ReadySignal({ ready }: { ready: boolean }) {
  const rt = useRuntime()
  const frames = useRef(0)
  const done = useRef(false)
  const lightAt = useRef(-1)

  useFrame(() => {
    if (!ready || done.current) return
    if (++frames.current < 3) return
    const now = performance.now()
    if (lightAt.current < 0) lightAt.current = now
    const st = useApp.getState()
    if (rt.tier.mobile && !st.dayMapSharp && now - lightAt.current < SHARP_BOOT_WAIT_MS) return
    done.current = true
    st.setGlobeReady(true)
  }, FRAME.scene)

  return null
}

function PostAndWarmup() {
  const composer = usePost()
  return <ShaderWarmup composer={composer} />
}

/**
 * Boot-time shader program warmup: instantiates every overlay material from the same factories on
 * minimal stand-in geometry (scaled to 1e-6 so zero pixels rasterize) and compiles them through
 * `composer.inputBuffer` for 2 real frames under the boot curtain so opening an event never hitches.
 */
function ShaderWarmup({ composer }: { composer: EffectComposer }) {
  const rt = useRuntime()
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const group = useRef<Group>(null)

  const kit = useMemo(() => {
    const one = () => {
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(new Float32Array(3), 3))
      return g
    }
    const ribbonGeo = one()
    for (const a of ['aAlong', 'aSide', 'aU']) ribbonGeo.setAttribute(a, new BufferAttribute(new Float32Array(1), 1))
    const curtainGeo = one()
    for (const a of ['aV', 'aS']) curtainGeo.setAttribute(a, new BufferAttribute(new Float32Array(1), 1))
    const sensorGeo = one()
    for (const a of ['aState', 'aHover', 'aPulse']) sensorGeo.setAttribute(a, new BufferAttribute(new Float32Array(1), 1))
    const hairline = new Hairline({ capacity: 1, color: lin('#ffffff'), opacity: 0, uPx: rt.uniforms.uPx })
    const shared = {
      uPx: rt.uniforms.uPx,
      uSunDir: rt.uniforms.uSunDir,
      uCloudMap: rt.uniforms.uCloudMap,
      uCloudOffset: rt.uniforms.uCloudOffset,
    }
    const objects: (Mesh | Points)[] = [
      new Mesh(new PlaneGeometry(1, 1), createReticleMaterial(rt.uniforms.uPx, 14, 160)),
      new Mesh(ribbonGeo, createRibbonMaterial(shared, { kind: 0, color: lin('#ffffff'), fill: 0 })),
      new Mesh(hairline.geometry, hairline.material),
      new Points(sensorGeo, createSensorsMaterial(rt.uniforms.uPx)),
      new Mesh(new PlaneGeometry(2, 2), createFadeMaterial()),
      new Mesh(buildDeltaWingGeometry(), createAircraftMaterial(rt.uniforms.uSunDir)),
      new Mesh(curtainGeo, createCurtainMaterial(lin('#ffffff'))),
    ]
    for (const o of objects) {
      o.frustumCulled = false
      o.scale.setScalar(1e-6)
      const m = o.material as Material & { uniforms?: Record<string, { value: unknown }> }
      if (m.uniforms?.uOpacity) m.uniforms.uOpacity.value = 0
      if (m.uniforms?.uReveal) m.uniforms.uReveal.value = 0
    }
    return { objects }
  }, [rt])

  useEffect(
    () => () => {
      for (const o of kit.objects) {
        o.geometry.dispose()
        ;(o.material as Material).dispose()
      }
    },
    [kit],
  )

  const st = useRef({ frames: 0, compiled: false, started: false })
  useEffect(() => {
    const g = group.current
    if (!g || st.current.started) return
    st.current.started = true
    const parallel = gl.extensions.get('KHR_parallel_shader_compile') !== null
    if (!parallel) {
      st.current.compiled = true
      return
    }
    const prev = gl.getRenderTarget()
    gl.setRenderTarget(composer.inputBuffer)
    const done = gl.compileAsync(g, camera, scene)
    gl.setRenderTarget(prev)
    done.then(
      () => {
        st.current.compiled = true
      },
      () => {
        st.current.compiled = true
      },
    )
  }, [gl, camera, scene, composer])

  useFrame(() => {
    const g = group.current
    if (!g || !g.visible) return
    if (st.current.compiled && ++st.current.frames > 2) g.visible = false
  }, FRAME.scene)

  return (
    <group ref={group}>
      {kit.objects.map((o, i) => (
        <primitive key={i} object={o} />
      ))}
    </group>
  )
}

/**
 * Frame-loop policy:
 *  - Pauses ('never') under About / covering overlays or hidden tab with 280 ms grace when moving.
 *  - Steps phones idling on landing to half-rate ('demand' on alternate rAFs), waking immediately on input.
 */
function FrameloopControl() {
  const rt = useRuntime()
  const gl = useThree((s) => s.gl)
  const setFrameloop = useThree((s) => s.setFrameloop)
  const invalidate = useThree((s) => s.invalidate)
  const mode = useRef<'always' | 'never' | 'half'>('always')
  const applyRef = useRef<((m: 'always' | 'never' | 'half') => void) | null>(null)

  useEffect(() => {
    let raf = 0
    let odd = false
    const tick = () => {
      odd = !odd
      if (odd) invalidate()
      raf = requestAnimationFrame(tick)
    }
    const apply = (next: 'always' | 'never' | 'half') => {
      if (next === mode.current) return
      if (mode.current === 'never') rt.resumedAt = performance.now()
      mode.current = next
      cancelAnimationFrame(raf)
      raf = 0
      rt.throttled = next === 'half'
      if (next === 'never') {
        setFrameloop('never')
      } else if (next === 'always') {
        setFrameloop('always')
        invalidate()
      } else {
        setFrameloop('demand')
        raf = requestAnimationFrame(tick)
      }
    }

    let coveredAt = NaN
    let grace = 0
    const moving = () => {
      const now = performance.now()
      return (
        rt.camera.flying ||
        rt.sequence.cameraActive ||
        replayClock.state.playing ||
        now - rt.sequence.settledAt < 1200
      )
    }
    const sync = () => {
      window.clearTimeout(grace)
      const covered = useApp.getState().aboutOpen || overlayCovers()
      if (!covered) coveredAt = NaN
      else if (Number.isNaN(coveredAt)) coveredAt = performance.now()
      let pause = typeof document !== 'undefined' && document.hidden
      if (covered && !pause) {
        const wait = mode.current === 'never' || !moving() ? 0 : OVERLAY_GRACE_MS - (performance.now() - coveredAt)
        if (wait > 0) grace = window.setTimeout(sync, wait)
        else pause = true
      }
      apply(pause ? 'never' : mode.current === 'never' ? 'always' : mode.current)
    }

    sync()
    const unsub = useApp.subscribe((s, prev) => {
      if (s.aboutOpen !== prev.aboutOpen) sync()
      if (s.view !== prev.view) rt.viewEnteredAt = performance.now()
      if (mode.current === 'half' && (s.view !== prev.view || s.cameraIntent !== prev.cameraIntent)) {
        apply('always')
      }
    })
    const overlays = new MutationObserver(sync)
    overlays.observe(document.documentElement, { attributes: true, attributeFilter: ['data-overlay'] })
    const wake = () => {
      if (mode.current === 'half') apply('always')
    }
    document.addEventListener('visibilitychange', sync)
    gl.domElement.addEventListener('pointerdown', wake)
    gl.domElement.addEventListener('wheel', wake, { passive: true })
    applyRef.current = apply
    return () => {
      unsub()
      overlays.disconnect()
      window.clearTimeout(grace)
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', sync)
      gl.domElement.removeEventListener('pointerdown', wake)
      gl.domElement.removeEventListener('wheel', wake)
      rt.throttled = false
    }
  }, [gl, rt, setFrameloop, invalidate])

  useFrame(() => {
    if (!rt.tier.mobile || mode.current === 'never') return
    const st = useApp.getState()
    const now = performance.now()
    const idle =
      st.view === 'landing' &&
      !rt.camera.flying &&
      !replayClock.state.playing &&
      st.hoveredStationSite === null &&
      now - rt.inputAt > 1500 &&
      now - rt.viewEnteredAt > 3000 &&
      now > st.motionBusyUntil
    const want = idle ? 'half' : 'always'
    if (want !== mode.current) applyRef.current?.(want)
  }, FRAME.scene)

  return null
}

/**
 * Adaptive DPR controller with non-blocking WebGL2 `fenceSync` GPU queue drain.
 * Only reallocates drawing buffers when no flight, sequence, or pointer interaction is active.
 */
function AdaptiveDpr() {
  const rt = useRuntime()
  const gl = useThree((s) => s.gl)
  const setDpr = useThree((s) => s.setDpr)

  const ctl = useMemo(() => {
    const { levels, start } = dprLevels(rt.tier.mobile, typeof window === 'undefined' ? 1 : window.devicePixelRatio)
    return {
      levels,
      index: Math.max(0, levels.indexOf(start)),
      want: -1,
      frames: 0,
      windowStart: -1,
      low: 0,
      highSince: -1,
      refresh: 0,
      flips: 0,
      lastDir: 0,
      lowSum: 0,
      resumeSeen: rt.resumedAt,
      drain: -1,
      drainAt: 0,
      fence: null as WebGLSync | null,
      sizeW: -1,
      sizeH: -1,
    }
  }, [rt])

  useEffect(() => {
    const d0 = ctl.levels[ctl.index]
    rt.dprProp[0] = rt.dprProp[1] = d0
    setDpr(d0)
    return () => {
      if (ctl.fence) {
        ;(gl.getContext() as WebGL2RenderingContext).deleteSync(ctl.fence)
        ctl.fence = null
      }
      rt.skipRender = 0
    }
  }, [ctl, gl, setDpr, rt])

  useFrame((state) => {
    const now = performance.now()
    const c = ctl
    const g = gl.getContext() as WebGL2RenderingContext

    if (state.size.width !== c.sizeW || state.size.height !== c.sizeH) {
      c.sizeW = state.size.width
      c.sizeH = state.size.height
      if (c.drain >= 0) {
        if (c.fence) g.deleteSync(c.fence)
        c.fence = null
        c.drain = -1
        rt.skipRender = 0
      }
    }

    if (rt.throttled || rt.resumedAt !== c.resumeSeen) {
      c.resumeSeen = rt.resumedAt
      c.windowStart = -1
      c.frames = 0
      c.highSince = -1
      if (rt.throttled) return
    }

    if (c.windowStart < 0) c.windowStart = now
    c.frames++
    const span = now - c.windowStart
    if (span >= FPS_WINDOW_MS) {
      const fps = (c.frames * 1000) / span
      c.frames = 0
      c.windowStart = now
      c.refresh = Math.max(c.refresh, fps)
      const lower = c.refresh > 90 ? 50 : 40
      if (fps < lower) {
        c.low++
        c.lowSum += fps
      } else {
        c.low = 0
        c.lowSum = 0
      }
      if (fps >= INCLINE_FPS) {
        if (c.highSince < 0) c.highSince = now
      } else {
        c.highSince = -1
      }
      if (c.flips <= FLIPFLOPS) {
        if (c.low >= DECLINE_WINDOWS && c.index > 0) {
          const to = declineLevel(c.levels, c.index, c.lowSum / c.low, lower)
          c.want = c.want >= 0 ? Math.min(c.want, to) : to
          c.low = 0
          c.lowSum = 0
        } else if (c.highSince >= 0 && now - c.highSince >= INCLINE_MS && c.index < c.levels.length - 1) {
          c.want = c.index + 1
          c.highSince = -1
        }
      }
    }

    if (c.want >= 0 && c.want !== c.index) {
      const st = useApp.getState()
      const seqBusy =
        rt.sequence.phase === 'arm' ||
        rt.sequence.phase === 'chase' ||
        rt.sequence.phase === 'sweep' ||
        now - rt.sequence.settledAt < SEQ_QUIET_MS ||
        replayClock.state.playing
      const quiet =
        !seqBusy &&
        !rt.camera.flying &&
        now - rt.camera.arrivedAt > 1000 &&
        now - rt.viewEnteredAt > 2000 &&
        now > st.motionBusyUntil &&
        now - rt.inputAt > 1000 &&
        !inputBusy(now)

      const fences = typeof g.fenceSync === 'function'
      const endDrain = () => {
        if (c.fence) g.deleteSync(c.fence)
        c.fence = null
        c.drain = -1
        rt.skipRender = 0
      }
      let go = false
      if (!quiet) {
        if (c.drain >= 0) endDrain()
      } else if (c.drain < 0) {
        c.drain = 0
        c.drainAt = now
        if (fences) {
          c.fence = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0)
          g.flush()
        }
        rt.skipRender = 1
      } else {
        c.drain++
        const done = c.fence ? g.clientWaitSync(c.fence, 0, 0) !== g.TIMEOUT_EXPIRED : c.drain >= DPR_DRAIN_FRAMES
        go = done || c.drain >= DPR_DRAIN_MAX_FRAMES || now - c.drainAt > DPR_DRAIN_MAX_MS
        if (go) {
          if (c.fence) g.deleteSync(c.fence)
          c.fence = null
          rt.skipRender = 0
        } else {
          rt.skipRender = 1
        }
      }
      if (go) {
        const dir = Math.sign(c.want - c.index)
        if (c.lastDir !== 0 && dir !== c.lastDir) c.flips++
        c.lastDir = dir
        c.index = c.want
        c.want = -1
        c.drain = -1
        rt.dprProp[0] = rt.dprProp[1] = c.levels[c.index]
        setDpr(c.levels[c.index])
      }
    }
  }, FRAME.dpr)

  return null
}

function InnerScene() {
  const rt = useRuntime()
  const gl = useThree((s) => s.gl)

  useMemo(() => {
    rt.tier = detectTier(gl)
  }, [gl, rt])

  const texStatus = useEarthTextures(gl, rt)
  const sphereGeo = useSphere(rt.tier.sphereSegments)

  return (
    <>
      <AdaptiveDpr />
      <FrameloopControl />
      <SceneClock />
      <CameraDirector />
      <Stars />
      {texStatus.state === 'ready' ? (
        <>
          <Earth textures={texStatus.textures} geometry={sphereGeo} />
          <Clouds textures={texStatus.textures} geometry={sphereGeo} />
          <Imagery />
          <DetailImagery />
        </>
      ) : null}
      {texStatus.state === 'error' ? <EarthFallback /> : null}
      {texStatus.state !== 'loading' ? <Atmosphere /> : null}
      <PlaceMarker />
      <SensorField />
      <BoomCarpetOverlay />
      <ReadySignal ready={texStatus.state !== 'loading'} />
      <PostAndWarmup />
    </>
  )
}

export function GlobeScene({ runtime }: { runtime: GlobeRuntime }) {
  return (
    <RuntimeContext.Provider value={runtime}>
      <InnerScene />
    </RuntimeContext.Provider>
  )
}
