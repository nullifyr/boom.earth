/** Direct manipulation controls for the raw WebGL2 globe. */
import { clamp, DEG } from './gl/math'
export interface ControlInput {
  panX: number
  panY: number
  turnX: number
  turnY: number
  zoom: number
  dragging: boolean
  lastInputAt: number
  gestureId: number
}

export function createControlInput(): ControlInput {
  return { panX: 0, panY: 0, turnX: 0, turnY: 0, zoom: 0, dragging: false, lastInputAt: -Infinity, gestureId: 0 }
}

export interface ControlOptions {
  tap?: (x: number, y: number) => void
  invalidate?: () => void
}

/** Attach CSS-pixel pointer, pinch, wheel, and modifier-drag input to a canvas. */
export function attachControls(el: HTMLElement, input: ControlInput, options: ControlOptions = {}): () => void {
  const pointers = new Map<number, { x: number; y: number }>()
  let mode: 'pan' | 'turn' | null = null
  let pinchDist = 0
  let downX = 0
  let downY = 0
  let downButton = 0

  const mark = () => {
    input.lastInputAt = performance.now()
    options.invalidate?.()
  }
  const cssPoint = (e: PointerEvent): [number, number] => {
    const rect = el.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return
    const [x, y] = cssPoint(e)
    downX = x; downY = y; downButton = e.button
    el.setPointerCapture?.(e.pointerId)
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    mode = e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey ? 'turn' : 'pan'
    if (pointers.size === 2) {
      downButton = -1
      const [a, b] = [...pointers.values()]
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y)
    }
    input.dragging = true
    input.gestureId++
    mark()
  }

  const onMove = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId)
    if (!p) return
    const dx = e.clientX - p.x, dy = e.clientY - p.y
    p.x = e.clientX; p.y = e.clientY
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      if (pinchDist > 0 && d > 0) input.zoom += Math.log(pinchDist / d)
      pinchDist = d
      input.panX += dx / 2; input.panY += dy / 2
    } else if (mode === 'turn') {
      input.turnX += dx; input.turnY += dy
    } else {
      input.panX += dx; input.panY += dy
    }
    mark()
  }

  const onUp = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId)
    if (!p) return
    const [x, y] = cssPoint(e)
    const moved = Math.hypot(x - downX, y - downY)
    const wasSolo = pointers.size === 1
    pointers.delete(e.pointerId)
    if (pointers.size < 2) pinchDist = 0
    if (pointers.size === 0) {
      input.dragging = false
      mode = null
      if (e.type === 'pointerup' && wasSolo && downButton === 0 && moved < 6) options.tap?.(x, y)
    }
    mark()
  }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
    input.zoom += clamp(e.deltaY * unit, -240, 240) * 0.0016
    input.gestureId++
    mark()
  }

  const onContext = (e: Event) => e.preventDefault()
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
  el.addEventListener('wheel', onWheel, { passive: false })
  el.addEventListener('contextmenu', onContext)
  return () => {
    el.removeEventListener('pointerdown', onDown)
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerup', onUp)
    el.removeEventListener('pointercancel', onUp)
    el.removeEventListener('wheel', onWheel)
    el.removeEventListener('contextmenu', onContext)
  }
}

export interface OrbitControlPose { lat: number; lon: number; altKm: number; pitchDeg: number; yawDeg: number }
export interface OrbitControlState { spinLat: number; spinLon: number; spinYaw: number; spinPitch: number; zoomTarget: number | null }

export function createOrbitControlState(): OrbitControlState {
  return { spinLat: 0, spinLon: 0, spinYaw: 0, spinPitch: 0, zoomTarget: null }
}

/** Apply WebGL2 scalar controls. The class director owns the pose and calls this once per frame. */
export function applyOrbitControls(pose: OrbitControlPose, input: ControlInput, state: OrbitControlState, dt: number, height: number, reduced: boolean, minAltKm = 24): boolean {
  let moved = false
  const degPerPx = clamp((pose.altKm / 6371) * 2 * Math.tan(38 * DEG / 2) * 180 / Math.PI / Math.max(1, height), 0.00008, 0.28)
  if (input.panX || input.panY) {
    const yaw = pose.yawDeg * DEG
    const east = (-input.panX * Math.cos(yaw) + input.panY * Math.sin(yaw)) * degPerPx
    const north = (input.panY * Math.cos(yaw) + input.panX * Math.sin(yaw)) * degPerPx
    const lon = east / Math.max(.25, Math.cos(pose.lat * DEG))
    pose.lon += lon
    pose.lat = clamp(pose.lat + north, -80, 80)
    state.spinLon = reduced ? 0 : lon / Math.max(dt, 1 / 60)
    state.spinLat = reduced ? 0 : north / Math.max(dt, 1 / 60)
    input.panX = 0; input.panY = 0; moved = true
  } else if (!input.dragging && (Math.abs(state.spinLon) + Math.abs(state.spinLat) > 1e-5)) {
    pose.lon += state.spinLon * dt; pose.lat = clamp(pose.lat + state.spinLat * dt, -80, 80)
    const decay = Math.exp(-dt / 0.32); state.spinLon *= decay; state.spinLat *= decay; moved = true
  } else if (input.dragging) {
    const decay = Math.exp(-dt / 0.05); state.spinLon *= decay; state.spinLat *= decay
  }
  if (input.turnX || input.turnY) {
    pose.yawDeg = (pose.yawDeg + input.turnX * 0.35 + 540) % 360 - 180
    pose.pitchDeg = clamp(pose.pitchDeg - input.turnY * 0.25, 0, 72)
    input.turnX = 0; input.turnY = 0; moved = true
  }
  if (input.zoom) {
    const base = state.zoomTarget ?? Math.log(Math.max(minAltKm, pose.altKm))
    state.zoomTarget = clamp(base + input.zoom, Math.log(minAltKm), Math.log(56000)); input.zoom = 0
  }
  if (state.zoomTarget !== null) {
    const cur = Math.log(Math.max(minAltKm, pose.altKm)), next = reduced ? state.zoomTarget : cur + (state.zoomTarget - cur) * (1 - Math.exp(-dt / 0.12))
    pose.altKm = Math.exp(next); if (Math.abs(state.zoomTarget - next) < 1e-4) state.zoomTarget = null; moved = true
  }
  return moved
}
