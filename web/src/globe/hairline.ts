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
  type Vector3,
} from 'three'
import { createHairlineMaterial } from './materials'

export class Hairline {
  readonly geometry = new InstancedBufferGeometry()
  readonly material: ShaderMaterial
  private start: InstancedBufferAttribute
  private end: InstancedBufferAttribute
  private alpha: InstancedBufferAttribute
  private capacity: number
  private baseOpacity: number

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
    this.geometry.setAttribute('aStart', this.start)
    this.geometry.setAttribute('aEnd', this.end)
    this.geometry.setAttribute('aAlpha', this.alpha)
    this.geometry.instanceCount = 0
    this.baseOpacity = opts.opacity ?? 1
    this.material = createHairlineMaterial(opts)
  }

  /** Set a connected polyline. Optionally dash segments with `dashEvery` (e.g. 2 = every other segment). */
  setPoints(points: readonly Vector3[], alphas?: ArrayLike<number>, count = points.length, dashed = false): void {
    const n = Math.min(count, this.capacity + 1)
    const s = this.start.array as Float32Array
    const e = this.end.array as Float32Array
    const a = this.alpha.array as Float32Array
    let k = 0
    for (let i = 0; i < n - 1 && k < this.capacity; i++) {
      if (dashed && i % 2 === 1) continue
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

  setResolution(w: number, h: number): void {
    ;(this.material.uniforms.uResolution.value as Vector2).set(w, h)
  }

  dispose(): void {
    this.geometry.dispose()
    this.material.dispose()
  }
}
