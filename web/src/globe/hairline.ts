import { projectWorld, type Mat4, type Vec3 } from './gl/math'

/** Accumulate the visible projected length along a polyline, in CSS pixels.
 * Disjoint edges start a fresh period. The shader handles subpixel coverage.
 */
export function projectDashes(data: Float32Array, vp: Mat4, width: number, height: number, cycle: number) {
  let phase = 0
  const start: Vec3 = [0, 0, 0], end: Vec3 = [0, 0, 0]
  for (let i = 0; i < data.length; i += 9) {
    if (i && (data[i] !== data[i-6] || data[i+1] !== data[i-5] || data[i+2] !== data[i-4])) phase = 0
    data[i + 8] = phase
    if (cycle <= 0) continue
    start[0] = data[i]; start[1] = data[i+1]; start[2] = data[i+2]
    end[0] = data[i+3]; end[1] = data[i+4]; end[2] = data[i+5]
    if (projectWorld(vp, start, start) <= 0 || projectWorld(vp, end, end) <= 0) {
      phase = 0
      continue
    }
    phase = (phase + Math.hypot((end[0]-start[0])*width/2, (end[1]-start[1])*height/2)) % cycle
  }
}
