import { expect, it } from 'vitest'
import { frameDelta } from './frame'
import { computeOrbitCamera, latLonToWorld, mat4Multiply, projectWorld, type Vec3 } from './math'
import { pickGlobe } from './sensors'

it('advances in seconds, caps long frames and starts fresh after pause', () => {
  expect(frameDelta(undefined, 170)).toBe(0)
  expect(frameDelta(170, 186)).toBeCloseTo(.016)
  expect(frameDelta(186, 350)).toBe(.1)
  expect(frameDelta(undefined, 350)).toBe(0)
  expect(frameDelta(350, 370)).toBeCloseTo(.020)
})


it('round-trips a map pin through a shifted, tilted camera at fractional DPR', () => {
  const view = new Float32Array(16), proj = new Float32Array(16), vp = new Float32Array(16)
  const eye: Vec3 = [0, 0, 0], projected: Vec3 = [0, 0, 0]
  computeOrbitCamera(35, -104, 15800, 6, 20, 1.6, 38, .3, eye, [0,0,0], view, proj, vp)
  proj[9] -= .15
  mat4Multiply(proj, view, vp)
  projectWorld(vp, latLonToWorld(32.22, -110.97), projected)
  const frame = { view, proj, eye, width: 2160, height: 1350, dpr: 1.5 }
  const pin = pickGlobe(frame, (1 + projected[0]) * 720, (1 - projected[1]) * 450)
  expect(pin?.lat).toBeCloseTo(32.22, 4)
  expect(pin?.lon).toBeCloseTo(-110.97, 4)
  expect(pickGlobe(frame, 0, 0)).toBeNull()
})
