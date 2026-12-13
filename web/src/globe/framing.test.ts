import { describe, expect, it } from 'vitest'
import { DEG } from '@/lib/geo'
import {
  boomSettlePose,
  freeRect,
  freeShift,
  limbCrossesBox,
  MAX_PX_PER_TEXEL,
  minRangeFor,
  NA_LANDING_LAT,
  NA_LANDING_LON,
  NA_LANDING_RANGE,
  NA_LANDING_TILT,
  NO_INSETS,
  orbitalNaPose,
  pxPerTexelAt,
  trReadoutBox,
} from './framing'

describe('Camera framing, texture resolution zoom floor & North America landing pose', () => {
  const desktop = { width: 1440, height: 900 }
  const stacked = { width: 390, height: 844 }

  it('computes freeRect and normalized lens shift accurately for desktop and stacked insets', () => {
    const f = freeRect(desktop, { top: 0, right: 432, bottom: 138, left: 0 })
    expect(f.x0).toBe(0)
    expect(f.x1).toBe(1008)
    expect(f.y0).toBe(0)
    expect(f.y1).toBe(762)

    // Right panel shifts free center to the left (shiftX < 0); bottom timeline shifts center up (shiftY > 0)
    const shift = freeShift(desktop, { top: 0, right: 432, bottom: 138, left: 0 })
    expect(shift.shiftX).toBeLessThan(-0.2)
    expect(shift.shiftY).toBeGreaterThan(0.1)
  })

  it('enforces pxPerTexelAt <= 2.5 across all Earth map levels and upgrades cleanly with regional GIBS patch', () => {
    for (const level of ['1k', '2k', '4k', '8k'] as const) {
      const rMin = minRangeFor(desktop, level, null)
      const ppt = pxPerTexelAt(desktop, rMin, level, null)
      expect(ppt).toBeLessThanOrEqual(MAX_PX_PER_TEXEL + 1e-4)
    }

    // Adding a 500 m (0.47 km/texel) regional GIBS context patch allows dramatically closer zoom while staying <= 2.5 px/texel
    const floorGlobal8k = minRangeFor(desktop, '8k', null)
    const floorWithCtx = minRangeFor(desktop, '8k', 0.47)
    expect(floorWithCtx).toBeLessThan(floorGlobal8k * 0.25)
    expect(pxPerTexelAt(desktop, floorWithCtx, '8k', 0.47)).toBeLessThanOrEqual(MAX_PX_PER_TEXEL + 1e-4)
  })

  it('frames orbital North America cleanly on desktop and stacked viewports without crossing TR HUD', () => {
    const deskPose = orbitalNaPose(desktop, { top: 0, right: 0, bottom: 0, left: 480 })
    expect(deskPose.lat).toBe(NA_LANDING_LAT)
    expect(deskPose.lon).toBe(NA_LANDING_LON)
    expect(deskPose.headingDeg).toBe(0)
    expect(deskPose.range).toBe(NA_LANDING_RANGE.desktop)
    expect(deskPose.tilt).toBeCloseTo(NA_LANDING_TILT.desktop, 5)
    expect(deskPose.shiftX).toBeGreaterThan(0.2) // shifted right of left landing column

    const phonePose = orbitalNaPose(stacked, NO_INSETS)
    expect(phonePose.range).toBe(NA_LANDING_RANGE.stacked)
    expect(phonePose.tilt).toBeCloseTo(NA_LANDING_TILT.stacked, 5)

    // Verify polar limb clears the top-right UTC clock readout box
    expect(limbCrossesBox(desktop, deskPose, trReadoutBox(desktop, 4))).toBe(false)
  })

  it('respects dynamic texture floor in boomSettlePose', () => {
    const floor4k = minRangeFor(desktop, '4k', null)
    const pose = boomSettlePose(desktop, { top: 0, right: 432, bottom: 138, left: 0 }, { lat: 32.17, lon: -110.56 }, 180, floor4k)
    expect(pose.range).toBeGreaterThanOrEqual(floor4k)
    expect(pose.tilt).toBeCloseTo(20 * DEG, 5)
    expect(pose.headingDeg).toBe(0)
  })
})
