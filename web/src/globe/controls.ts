/**
 * Damped direct-manipulation globe controls with dynamic texture-resolution zoom floor (`minRange`).
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { Vector3 } from 'three'
import { clamp, DEG } from '@/lib/geo'
import { orthonormalize, rotateAbout, type Pose } from './cameraMath'
import { ABS_MIN_RANGE, MAX_RANGE } from './framing'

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

export function attachControls(el: HTMLElement, input: ControlInput): () => void {
  const pointers = new Map<number, { x: number; y: number }>()
  let mode: 'pan' | 'turn' | null = null
  let pinchDist = 0

  const mark = () => {
    input.lastInputAt = performance.now()
  }

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return
    el.setPointerCapture?.(e.pointerId)
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    mode = e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey ? 'turn' : 'pan'
    if (pointers.size === 2) {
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
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    p.x = e.clientX
    p.y = e.clientY
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      if (pinchDist > 0 && d > 0) input.zoom += Math.log(pinchDist / d)
      pinchDist = d
      input.panX += dx / 2
      input.panY += dy / 2
    } else if (mode === 'turn') {
      input.turnX += dx
      input.turnY += dy
    } else {
      input.panX += dx
      input.panY += dy
    }
    mark()
  }

  const onUp = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return
    if (pointers.size < 2) pinchDist = 0
    if (pointers.size === 0) {
      input.dragging = false
      mode = null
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

export interface ControlState {
  spin: Vector3
  zoomTarget: number | null
}

export function createControlState(): ControlState {
  return { spin: new Vector3(), zoomTarget: null }
}

const _right = new Vector3()
const _t = new Vector3()
const _axis = new Vector3()

export function radiansPerPixel(pose: Pose, fovDeg: number, heightPx: number): number {
  return (2 * pose.range * Math.tan((fovDeg * DEG) / 2)) / Math.max(1, heightPx) / Math.max(0.5, pose.r)
}

export function applyControls(
  pose: Pose,
  input: ControlInput,
  state: ControlState,
  dt: number,
  fovDeg: number,
  heightPx: number,
  northUp: boolean,
  minRange = ABS_MIN_RANGE,
): boolean {
  const floor = clamp(minRange, ABS_MIN_RANGE, MAX_RANGE)
  let moved = false
  const k = radiansPerPixel(pose, fovDeg, heightPx)

  if (input.panX !== 0 || input.panY !== 0) {
    _right.crossVectors(pose.fwd, pose.d)
    _t.copy(_right).multiplyScalar(-input.panX * k).addScaledVector(pose.fwd, input.panY * k)
    const angle = _t.length()
    if (angle > 0) {
      _axis.crossVectors(pose.d, _t).normalize()
      rotateAbout(pose.d, _axis, angle, pose.d)
      rotateAbout(pose.fwd, _axis, angle, pose.fwd)
      const w = Math.min(1, dt > 0 ? dt / 0.05 : 1)
      state.spin.multiplyScalar(1 - w).addScaledVector(_axis, (angle / Math.max(dt, 1 / 240)) * w)
      moved = true
    }
    input.panX = 0
    input.panY = 0
  } else if (!input.dragging && state.spin.lengthSq() > 1e-10) {
    const speed = state.spin.length()
    _axis.copy(state.spin).divideScalar(speed)
    const angle = speed * dt
    rotateAbout(pose.d, _axis, angle, pose.d)
    rotateAbout(pose.fwd, _axis, angle, pose.fwd)
    state.spin.multiplyScalar(Math.exp(-dt / 0.32))
    moved = true
  } else if (input.dragging) {
    state.spin.multiplyScalar(Math.exp(-dt / 0.05))
  }

  if (input.turnX !== 0 || input.turnY !== 0) {
    rotateAbout(pose.fwd, pose.d, -input.turnX * 0.35 * DEG, pose.fwd)
    pose.tilt = clamp(pose.tilt - input.turnY * 0.3 * DEG, 0, 68 * DEG)
    input.turnX = 0
    input.turnY = 0
    moved = true
  }

  if (input.zoom !== 0) {
    const base = state.zoomTarget ?? Math.log(pose.range)
    state.zoomTarget = clamp(base + input.zoom, Math.log(floor), Math.log(MAX_RANGE))
    input.zoom = 0
  }
  if (state.zoomTarget !== null) {
    const cur = Math.log(pose.range)
    const next = cur + (state.zoomTarget - cur) * (1 - Math.exp(-dt / 0.12))
    pose.range = Math.exp(next)
    if (Math.abs(state.zoomTarget - next) < 1e-4) state.zoomTarget = null
    moved = true
  } else if (pose.range < floor * 0.999) {
    pose.range += (floor - pose.range) * (1 - Math.exp(-dt / 0.35))
  }

  if (northUp) {
    const maxY = Math.sin(80 * DEG)
    if (Math.abs(pose.d.y) > maxY) {
      const s = Math.sign(pose.d.y)
      const h = Math.sqrt(1 - maxY * maxY) / Math.max(1e-9, Math.hypot(pose.d.x, pose.d.z))
      pose.d.set(pose.d.x * h, s * maxY, pose.d.z * h)
      state.spin.set(0, state.spin.y, 0)
    }
  }
  orthonormalize(pose)
  return moved
}
