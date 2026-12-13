import { describe, expect, it } from 'vitest'
import { getDemoStore } from '@/data/demoFixture'
import { BoomSequenceController, buildSequenceConfig, SEQ_TIMING } from './boomSequence'

describe('BoomSequenceController choreography (Arm -> Chase -> Sweep -> Settle)', () => {
  const demo = getDemoStore()
  const flagship = demo.bundlesByRelPath['v1/days/region=tucson/2026-11-05-g000001.json'].events[0]

  it('progresses deterministically through Arm -> Chase -> Sweep -> Settle and parks without looping', () => {
    const cfg = buildSequenceConfig(flagship, false)
    expect(cfg.baseRate).toBeGreaterThanOrEqual(SEQ_TIMING.minRate)
    expect(cfg.baseRate).toBeLessThanOrEqual(SEQ_TIMING.maxRate)
    expect(cfg.accentTimesS.length).toBeGreaterThan(0)
    expect(cfg.accentTimesS.length).toBeLessThanOrEqual(4)

    const ctrl = new BoomSequenceController(cfg)
    const seen = new Set<string>()
    let sawAccentSlowdown = false
    let sweepWallS = 0
    let lastSample = ctrl.step(0.016)
    seen.add(lastSample.phase)

    // Arm phase: carpet fades in, zero cone & zero fans
    expect(lastSample.phase).toBe('arm')
    expect(lastSample.coneOpacity).toBe(0)
    expect(lastSample.fanOpacity).toBe(0)

    const dt = 0.05
    for (let step = 0; step < 600; step++) {
      lastSample = ctrl.step(dt)
      seen.add(lastSample.phase)
      if (lastSample.phase === 'sweep') {
        sweepWallS += dt
        if (lastSample.effectiveRate < cfg.baseRate * 0.5) {
          sawAccentSlowdown = true
        }
      }
    }

    expect(seen.has('arm')).toBe(true)
    expect(seen.has('chase')).toBe(true)
    expect(seen.has('sweep')).toBe(true)
    expect(seen.has('settle')).toBe(true)
    expect(sawAccentSlowdown).toBe(true)

    // Total sweep duration stays crisp (~6–11 s including capped <= 2.5 s accent)
    expect(sweepWallS).toBeGreaterThan(5.5)
    expect(sweepWallS).toBeLessThan(11.5)

    // Once settled: parked cleanly at carpetEnd (no loop), cone bowed out to 0, fans at 1, liveGlow at 0
    expect(lastSample.phase).toBe('settle')
    expect(lastSample.playing).toBe(false)
    expect(lastSample.relS).toBeCloseTo(cfg.carpetEndS, 4)
    expect(lastSample.coneOpacity).toBe(0)
    expect(lastSample.fanOpacity).toBe(1)
    expect(lastSample.liveGlow).toBe(0)
    expect(lastSample.cameraActive).toBe(false)
  })

  it('cuts straight to Settle under prefers-reduced-motion', () => {
    const cfg = buildSequenceConfig(flagship, true)
    const ctrl = new BoomSequenceController(cfg)
    const sample = ctrl.step(0.016)
    expect(sample.phase).toBe('settle')
    expect(sample.playing).toBe(false)
    expect(sample.carpetOpacity).toBe(1)
    expect(sample.coneOpacity).toBe(0)
    expect(sample.fanOpacity).toBe(1)
    expect(sample.liveGlow).toBe(0)
    expect(sample.cameraActive).toBe(false)
  })

  it('hands over immediately to manual mode and preserves a valid paused freeze-frame', () => {
    const cfg = buildSequenceConfig(flagship, false)
    const ctrl = new BoomSequenceController(cfg)
    ctrl.enterManual(12.5)
    expect(ctrl.isManual()).toBe(true)

    const paused = ctrl.step(0.016, 12.5, false, 5)
    expect(paused.phase).toBe('manual')
    expect(paused.coneOpacity).toBe(1)
    expect(paused.liveGlow).toBe(1)
    expect(paused.fanOpacity).toBe(0.35)

    const playing = ctrl.step(0.016, 12.5, true, 5)
    expect(playing.coneOpacity).toBe(1)
    expect(playing.liveGlow).toBe(1)
    expect(playing.effectiveRate).toBe(5)
  })
})
