import { describe, expect, it } from 'vitest'
import { directArrival, trackXY, wavefront, type ArrivalModel, type Point3 } from './arrival'

const still: ArrivalModel = {
  origin: [32, -110, 800], heading: 0, offset: 0, altitude: 10, speed: 0.6, t0: 4,
  levels: Array.from({ length: 21 }, (): Point3 => [0.3, 0, 0]),
}

describe('direct acoustic predictions', () => {
  it('agrees with the homogeneous closed form at multiple offsets and heights', () => {
    for (const z of [0, 800, 1650]) {
      const f = wavefront(still, z)!
      for (const y of [-80, -3, 0, 14, 55]) {
        expect(f.delay(y)).toBeCloseTo(Math.hypot(10 - z / 1000, y) * Math.sqrt(3) / 0.6, 6)
      }
    }
    expect(trackXY(still, still.origin)).toEqual([0, 0])
    expect(directArrival(still, still.origin)).toBeCloseTo(4 + 9.2 * Math.sqrt(3) / 0.6, 6)
  })
  it('distinguishes crosswind, rejects invalid profiles, and preserves acoustic cutoff', () => {
    const wind = wavefront({ ...still, levels: still.levels.map(() => [0.3, 0.02, 0]) }, 0)!
    expect(wind.delay(10)!).toBeLessThan(wind.delay(-10)!)
    expect(wavefront({ ...still, speed: 0.27 }, 0)).toBeNull()
    expect(wavefront({ ...still, levels: [] }, 0)).toBeNull()
    expect(wavefront(still, Number.NaN)).toBeNull()
  })
})
