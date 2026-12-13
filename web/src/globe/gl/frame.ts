import type { InstancedHairlines } from './geometry'
import type { Mat4, Vec3 } from './math'

export interface RenderFrame {
  gl: WebGL2RenderingContext
  vp: Mat4
  view: Mat4
  proj: Mat4
  eye: Vec3
  sun: Vec3
  width: number
  height: number
  dpr: number
  fov: number
  now: number
  reduced: boolean
  cameraFlying: boolean
  drawLines: (lines: InstancedHairlines, color: Vec3, width: number, opacity: number,
    dashLen?: number, dashGap?: number, nightBoost?: number) => void
}

// Treat a resume as a fresh frame. A background tab must never skip the replay.
export function frameDelta(previous: number | undefined, now: number) {
  return previous === undefined ? 0 : Math.max(0, Math.min(.1, (now - previous) / 1000))
}
