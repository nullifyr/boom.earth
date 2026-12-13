import { isCandidate } from '@/data/interpretation'
import type { PublishedEvent } from '@/data/types'
import { replayClock } from '@/state/replayClock'
import { BoomSequenceController, buildSequenceConfig, type BoomSequenceSample } from '../boomSequence'

export function playback() {
  let sequence: BoomSequenceController | null = null
  let previous: PublishedEvent | null = null
  let trigger = -1
  return (event: PublishedEvent | null, restart: number, reduced: boolean, dt: number): BoomSequenceSample => {
    // A reduced-motion visitor may still explicitly play or scrub a signal.
    if (event && event !== previous && reduced && !isCandidate(event) && replayClock.state.playing)
      replayClock.drive(replayClock.state.relS, 0, false)
    if (event !== previous || trigger !== restart || (sequence && sequence.cfg.reducedMotion !== reduced)) {
      previous = event
      trigger = restart
      sequence = event && isCandidate(event) ? new BoomSequenceController(buildSequenceConfig(event, reduced)) : null
    }
    replayClock.stepManual(dt)
    const c = replayClock.state
    if (!sequence) return {
      phase: event ? 'manual' : 'idle', relS: c.relS, playing: c.playing, effectiveRate: c.effectiveRate,
      carpetOpacity: 0, coneOpacity: 0, fanOpacity: 0, liveGlow: 0, sweepBlend: 1, cameraActive: false,
    }
    if (c.manualOverride && !sequence.isManual()) sequence.enterManual(c.relS)
    const sample = sequence.step(dt, c.relS, c.playing, c.speed)
    if (!sequence.isManual() && (c.relS !== sample.relS || c.playing !== sample.playing || c.effectiveRate !== sample.effectiveRate))
      replayClock.drive(sample.relS, sample.effectiveRate, sample.playing)
    return sample
  }
}
