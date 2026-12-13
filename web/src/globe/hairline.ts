/**
 * Screen-space 1px hairlines built as instanced quads with per-vertex alpha fading.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import {
  Color,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  ShaderMaterial,
  type Vector2,
  Vector3,
  type Camera,
} from 'three'
import { createHairlineMaterial } from './materials'

export class Hairline {
  readonly geometry = new InstancedBufferGeometry()
  readonly material: ShaderMaterial
  private start: InstancedBufferAttribute
  private end: InstancedBufferAttribute
  private alpha: InstancedBufferAttribute
  private readonly phase: InstancedBufferAttribute
  private readonly projected = new Vector3()
  private capacity: number
  private baseOpacity: number
  private readonly dashLengthPx: number
  private readonly dashGapPx: number

  constructor(opts: {
    capacity: number
    color: Color
    width?: number
    opacity?: number
    uPx: { value: number }
    depthTest?: boolean
  }) {
    this.capacity = Math.max(1, opts.capacity)
    this.geometry.setAttribute('position', new Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3))
    this.geometry.setIndex([0, 1, 2, 0, 2, 3])
    this.start = new InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3)
    this.end = new InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3)
    this.alpha = new InstancedBufferAttribute(new Float32Array(this.capacity * 2), 2)
    this.phase = new InstancedBufferAttribute(new Float32Array(this.capacity), 1)
    this.geometry.setAttribute('aPhase', this.phase)
    this.geometry.setAttribute('aStart', this.start)
    this.geometry.setAttribute('aEnd', this.end)
    this.geometry.setAttribute('aAlpha', this.alpha)
    this.geometry.instanceCount = 0
    this.baseOpacity = opts.opacity ?? 1
    this.dashLengthPx = 8
    this.dashGapPx = 7
    this.material = createHairlineMaterial(opts)
  }

  /** Set a connected polyline. Dashed paths use projected pixel-length dashes in the shader. */
  setPoints(points: readonly Vector3[], alphas?: ArrayLike<number>, count = points.length, dashed = false): void {
    const n = Math.min(count, this.capacity + 1)
    const s = this.start.array as Float32Array
    const e = this.end.array as Float32Array
    const a = this.alpha.array as Float32Array
    this.material.uniforms.uDashLength.value = dashed ? this.dashLengthPx : 0
    this.material.uniforms.uDashGap.value = dashed ? this.dashGapPx : 0
    let k = 0
    for (let i = 0; i < n - 1 && k < this.capacity; i++) {
      const p = points[i]
      const q = points[i + 1]
      s[k * 3] = p.x
      s[k * 3 + 1] = p.y
      s[k * 3 + 2] = p.z
      e[k * 3] = q.x
      e[k * 3 + 1] = q.y
      e[k * 3 + 2] = q.z
      a[k * 2] = alphas ? alphas[i] : 1
      a[k * 2 + 1] = alphas ? alphas[i + 1] : 1
      k++
    }
    this.geometry.instanceCount = k
    this.start.needsUpdate = true
    this.end.needsUpdate = true
    this.alpha.needsUpdate = true
  }

  /** Set independent disconnected segments `[p0, q0, p1, q1, ...]`. */
  setSegments(pairs: readonly Vector3[], pairCount = Math.floor(pairs.length / 2)): void {
    this.material.uniforms.uDashLength.value = 0
    this.material.uniforms.uDashGap.value = 0
    const kMax = Math.min(pairCount, this.capacity)
    const s = this.start.array as Float32Array
    const e = this.end.array as Float32Array
    const a = this.alpha.array as Float32Array
    for (let k = 0; k < kMax; k++) {
      const p = pairs[k * 2]
      const q = pairs[k * 2 + 1]
      s[k * 3] = p.x
      s[k * 3 + 1] = p.y
      s[k * 3 + 2] = p.z
      e[k * 3] = q.x
      e[k * 3 + 1] = q.y
      e[k * 3 + 2] = q.z
      a[k * 2] = 1
      a[k * 2 + 1] = 1
    }
    this.geometry.instanceCount = kMax
    this.start.needsUpdate = true
    this.end.needsUpdate = true
    this.alpha.needsUpdate = true
  }

  setFade(f: number): void {
    this.material.uniforms.uOpacity.value = this.baseOpacity * f
  }

  setResolution(w: number, h: number, camera?: Camera): void {
    ;(this.material.uniforms.uResolution.value as Vector2).set(w, h)
    if (!camera || !this.material.uniforms.uDashLength.value) return
    // Carry projected length between adjacent segments. Restarting every 12.5 km
    // produces solid lines at low zoom and uneven gaps as the camera moves.
    const dpr = this.material.uniforms.uPx.value
    const cycle = this.dashLengthPx + this.dashGapPx
    let length = 0
    let changed = false
    for (let i = 1; i < this.geometry.instanceCount; ++i) {
      const v = this.projected.fromBufferAttribute(this.start, i - 1).project(camera)
      const x = v.x, y = v.y, z = v.z
      v.fromBufferAttribute(this.start, i).project(camera)
      length = z >= -1 && z <= 1 && v.z >= -1 && v.z <= 1
        ? (length + Math.hypot((v.x-x)*w, (v.y-y)*h) / (2*dpr)) % cycle : 0
      if (this.phase.getX(i) !== Math.fround(length)) {
        this.phase.setX(i, length)
        changed = true
      }
    }
    if (changed) this.phase.needsUpdate = true
  }

  dispose(): void {
    this.geometry.dispose()
    this.material.dispose()
  }
}
