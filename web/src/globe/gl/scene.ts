import { isCandidate, machLabel } from '@/data/interpretation'
import { compassLabel } from '@/lib/geo'
import { replayClock } from '@/state/replayClock'
import { selectSelectedEvent, useApp } from '@/state/store'
import { playback } from './playback'
import { detectMobile, dprLevels, declineLevel } from '../quality'
import { AIRCRAFT_ANCHOR_ID, createAnchor, type GlobeRuntime } from '../runtime'
import { HDRPipeline } from './bloom'
import { CameraDirector } from './camera'
import { createDevice } from './context'
import { ReplayLayer } from './events'
import { frameDelta, type RenderFrame } from './frame'
import { computeOrbitCamera, dot, EARTH_RADIUS_KM, mat4Multiply, projectWorld, sunDirectionWorld, type Vec3 } from './math'
import { createPlanet } from './planet'
import { SensorLayer } from './sensors'

export function mountScene(canvas: HTMLCanvasElement, rt: GlobeRuntime, fail: (error: unknown) => void) {
  const dev = createDevice(canvas)
  const { gl } = dev
  const mobile = detectMobile() || canvas.clientWidth < 600
  if (mobile) dev.maxSamples = 0
  const { levels, start } = dprLevels(mobile, window.devicePixelRatio)
  let level = levels.indexOf(start)
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let pending = 0
  let disposed = false
  let previous: number | undefined
  let count = 0, elapsed = 0
  const invalidate = () => {
    if (!pending && !disposed && !document.hidden && !useApp.getState().aboutOpen) pending = requestAnimationFrame(render)
  }
  const hdr = new HDRPipeline(dev)
  const planet = createPlanet(dev, invalidate)
  const replay = new ReplayLayer(gl)
  const sensors = new SensorLayer(canvas, gl, rt, invalidate)
  const director = new CameraDirector(canvas, invalidate, (x, y) => sensors.tap(x, y))
  const advance = playback()
  const craft = createAnchor()
  rt.anchors.set(AIRCRAFT_ANCHOR_ID, craft)
  const target: Vec3 = [0, 0, 0], ndc: Vec3 = [0, 0, 0]
  const frame: RenderFrame = {
    gl, vp: new Float32Array(16), proj: new Float32Array(16), view: new Float32Array(16),
    eye: [0, 0, 0], sun: [0, 0, 0], fov: 38, width: 0, height: 0, now: 0, dpr: 1,
    reduced: motion.matches, cameraFlying: false, drawLines: () => {},
  }

  function render(now: number) {
    pending = 0
    if (disposed || document.hidden || gl.isContextLost() || useApp.getState().aboutOpen) {
      previous = undefined
      return
    }
    try {
      const w = canvas.clientWidth, h = canvas.clientHeight
      if (!w || !h) return
      const dt = frameDelta(previous, now)
      previous = now
      const st = useApp.getState()
      const event = selectSelectedEvent(st)
      const sample = advance(event, st.sequenceTrigger, motion.matches, dt)
      const cam = director.update(st, sample, event, dt, motion.matches, w, h)
      const { eye, view, proj, vp, fov } = frame
      const dpr = Math.min(levels[level], Math.sqrt((mobile ? 1200000 : 3200000) / (w * h)))
      frame.width = Math.round(w * dpr)
      frame.height = Math.round(h * dpr)
      frame.dpr = dpr
      frame.now = now
      frame.reduced = motion.matches
      frame.cameraFlying = cam.flying
      if (canvas.width !== frame.width || canvas.height !== frame.height) {
        canvas.width = frame.width
        canvas.height = frame.height
      }
      hdr.resize(frame.width, frame.height)
      computeOrbitCamera(cam.lat, cam.lon, cam.altKm, cam.pitchDeg, cam.yawDeg, w / h, fov, cam.shiftX,
        eye, target, view, proj, vp)
      if (cam.shiftY) {
        proj[9] -= cam.shiftY
        mat4Multiply(proj, view, vp)
      }
      const altitude = Math.round((Math.hypot(...eye) - 1) * EARTH_RADIUS_KM)
      if (altitude !== st.cameraAltitudeKm) st.setCameraAltitudeKm(altitude)
      const epoch = replayClock.state.eventEpochMs
      const simMs = event && epoch != null ? epoch + sample.relS * 1000 : Date.now()
      sunDirectionWorld(simMs, frame.sun)
      hdr.beginScene()
      const ready = planet.draw(frame, cam, simMs, mobile, st.cameraIntent)
      const aircraft = replay.draw(event, sample, frame)
      sensors.draw(st, event, sample, frame)
      hdr.endAndComposite(frame.reduced ? 0 : now / 1000, .42, 1.15)
      craft.visible = false
      if (aircraft && event && isCandidate(event) && sample.coneOpacity > .25 &&
          dot(eye, aircraft.world) > 1 && projectWorld(vp, aircraft.world, ndc) > 0) {
        craft.x = (ndc[0] + 1) * w / 2
        craft.y = (1 - ndc[1]) * h / 2
        craft.title = `MACH ${machLabel(event)} · HDG ${Math.round(event.heading_deg)}° ${compassLabel(event.heading_deg)}`
        craft.meta = `${aircraft.altKm.toFixed(1)} km ALT · T${sample.relS >= 0 ? '+' : '−'}${Math.abs(sample.relS).toFixed(1)} s`
        craft.visible = true
        craft.tone = 'signal'
      }
      rt.anchorListeners.forEach(update => update())
      if (ready && !st.globeReady) st.setGlobeReady(true)
      if (cam.moving || sample.playing || sample.cameraActive) {
        if (dt > 0) { elapsed += dt; count++ }
        if (elapsed > 1.5) {
          if (count / elapsed < 40) level = declineLevel(levels, level, count / elapsed, 50)
          elapsed = count = 0
        }
        invalidate()
      } else {
        previous = undefined
        elapsed = count = 0
      }
    } catch (error) {
      fail(error)
    }
  }

  const resize = new ResizeObserver(invalidate)
  resize.observe(canvas)
  const visibility = () => {
    previous = undefined
    invalidate()
  }
  document.addEventListener('visibilitychange', visibility)
  motion.addEventListener('change', invalidate)
  const unsubscribe = useApp.subscribe((next, prev) => {
    if (next.aboutOpen !== prev.aboutOpen) previous = undefined
    invalidate()
  })
  const unclock = replayClock.subscribe(invalidate)
  // A stalled map fetch must not stall signed-feed refresh or deep links.
  const bootDeadline = window.setTimeout(() => {
    if (!useApp.getState().globeReady) useApp.getState().setGlobeReady(true)
  }, 3200)
  const refresh = window.setInterval(() => {
    const st = useApp.getState()
    if (!st.aboutOpen && !selectSelectedEvent(st)) invalidate()
  }, 60000)
  invalidate()
  return () => {
    disposed = true
    clearInterval(refresh)
    clearTimeout(bootDeadline)
    cancelAnimationFrame(pending)
    document.removeEventListener('visibilitychange', visibility)
    motion.removeEventListener('change', invalidate)
    resize.disconnect()
    unsubscribe()
    unclock()
    director.dispose()
    sensors.dispose()
    replay.dispose()
    planet.dispose()
    hdr.dispose()
  }
}
