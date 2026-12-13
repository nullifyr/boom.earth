import { expect, it } from 'vitest'
import { mat4Identity } from './gl/math'
import { projectDashes } from './hairline'

it('keeps all segments and continues projected dash phase across joints at any DPR', () => {
  const data = new Float32Array([0,0,0, 1,0,0, 1,1,0, 1,0,0, 2,0,0, 1,1,0, 4,0,0, 5,0,0, 1,1,0])
  for (const dpr of [1, 2]) {
    projectDashes(data, mat4Identity(), (44 * dpr) / dpr, (10 * dpr) / dpr, 15)
    expect(data.length / 9).toBe(3)
    expect(data[17]).toBeCloseTo(7)
    expect(data[26]).toBe(0)
  }
  projectDashes(data, mat4Identity(), 44, 10, 0)
  expect(data[17]).toBe(0)
})
