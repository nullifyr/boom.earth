import { describe, expect, it } from 'vitest'
import { getDemoStore } from '@/data/demoFixture'
import {
  formatSampleRateLabel,
  modelArrivalRelS,
  orderPicksByDistance,
  REDUCED_HALF_WINDOW_S,
  reducedTimeWindow,
} from './waterfallMath'

describe('Reduced-time N-wave waterfall math', () => {
  const demo = getDemoStore()
  const dayBundle = demo.bundlesByRelPath['v1/days/region=tucson/2026-11-05-g000001.json']
  const flagship = dayBundle.events[0]

  it('centers each trace reduced-time window (±2.5 s) on model arrival t_rel_s - resid_s', () => {
    const pick = flagship.picks[0]
    const win = reducedTimeWindow(pick)
    const tModel = modelArrivalRelS(pick)
    expect(win.tModel).toBeCloseTo(tModel, 6)
    expect(win.tStart).toBeCloseTo(tModel - REDUCED_HALF_WINDOW_S, 6)
    expect(win.tEnd).toBeCloseTo(tModel + REDUCED_HALF_WINDOW_S, 6)
    expect(win.tEnd - win.tStart).toBeCloseTo(5.0, 6)
    // Observed pick sits at exact residual offset inside the reduced window
    expect(pick.t_rel_s - win.tModel).toBeCloseTo(win.offsetS, 6)
  })

  it('orders sonic boom picks monotonically along track distance', () => {
    const shuffled = [...flagship.picks].reverse().map((pick) => ({ pick }))
    const ordered = orderPicksByDistance(flagship, shuffled)
    expect(ordered.length).toBe(flagship.picks.length)
    for (let i = 1; i < ordered.length; i++) {
      expect(ordered[i].distKm).toBeGreaterThanOrEqual(ordered[i - 1].distKm - 1e-6)
    }
  })

  it('summarizes actual BMSN sample_rate_hz without hardcoding 40 Hz', () => {
    expect(formatSampleRateLabel([])).toBe('—')
    expect(formatSampleRateLabel([{ sample_rate_hz: 100 }, { sample_rate_hz: 100 }])).toBe('100 Hz')
    expect(formatSampleRateLabel([{ sample_rate_hz: 20 }, { sample_rate_hz: 40 }, { sample_rate_hz: 100 }])).toBe(
      '20–100 Hz',
    )
    expect(formatSampleRateLabel([{ sample_rate_hz: 50.5 }])).toBe('50.5 Hz')
  })
})
