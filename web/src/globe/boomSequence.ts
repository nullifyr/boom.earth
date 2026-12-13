/**
 * Signature sonic-boom replay choreography (`Arm -> Chase -> Sweep -> Settle`).
 * Pure, deterministic state machine (unit-tested in `boomSequence.test.ts`).
 *
 *   Phase     Real time   Replay rate                                    Visuals
 *   ──────────────────────────────────────────────────────────────────────────────────────────
 *   Arm       0.5 s       parked at carpetStart                          carpet outline fades in; no cone, no fans
 *   Chase     3.0 s       eased so aircraft meets first carpet row       aircraft + contrail + cone fade in; camera tilt 52°
 *   Sweep     6–9 s       carpetDur/7.5 (1–30×), ×0.35 around 3+1 picks  front sweeps; 10 s isochrones; station 900 ms rings
 *   Settle    1.2 s+      parked cleanly at carpetEnd (no loop)          cone bows out over 900 ms; 68/95% fans fade in
 *
 * Reduced motion cuts straight to Settle (`carpetOpacity = 1`, `coneOpacity = 0`, `fanOpacity = 1`).
 */
import type { PublishedEvent } from '@/data/types'
import { clamp } from '@/lib/geo'
import type { BoomSeqPhase } from './runtime'

export const SEQ_TIMING = {
  armS: 0.5,
  chaseS: 3.0,
  targetSweepS: 7.5,
  minRate: 1,
  maxRate: 120,
  accentMult: 0.35,
  accentHalfWallS: 0.4,
  accentMaxBudgetS: 2.5,
  coneBowOutS: 0.9,
  fadeInS: 0.5,
  settleCameraS: 1.2,
} as const

export interface BoomSequenceConfig {
  eventId: string
  carpetStartS: number
  carpetEndS: number
  chaseStartS: number
  baseRate: number
  accentTimesS: number[]
  reducedMotion: boolean
}

export interface BoomSequenceSample {
  phase: BoomSeqPhase
  relS: number
  effectiveRate: number
  playing: boolean
  carpetOpacity: number
  coneOpacity: number
  fanOpacity: number
  liveGlow: number
  /** 0 in Chase -> 1 by mid/end Sweep for smooth camera dolly to array view */
  sweepBlend: number
  cameraActive: boolean
}

export function buildSequenceConfig(ev: PublishedEvent, reducedMotion: boolean): BoomSequenceConfig {
  let cMin = Infinity
  let cMax = -Infinity
  for (const row of ev.carpet_grid.t_arrive_rel_s) {
    for (const t of row) {
      if (t < cMin) cMin = t
      if (t > cMax) cMax = t
    }
  }
  if (!Number.isFinite(cMin) || !Number.isFinite(cMax) || cMax <= cMin) {
    cMin = -60
    cMax = 120
  }
  const carpetDur = Math.max(10, cMax - cMin)
  const baseRate = clamp(carpetDur / SEQ_TIMING.targetSweepS, SEQ_TIMING.minRate, SEQ_TIMING.maxRate)

  // First 3 chronological picks + loudest SNR pick (deduplicated) get the brief 0.35x arrival accent
  const sorted = [...ev.picks].sort((a, b) => a.t_rel_s - b.t_rel_s)
  const picksSet = new Set<number>()
  for (let i = 0; i < Math.min(3, sorted.length); i++) picksSet.add(sorted[i].t_rel_s)
  let loudest = sorted[0]
  for (const p of sorted) {
    if (p.snr > (loudest?.snr ?? -Infinity)) loudest = p
  }
  if (loudest) picksSet.add(loudest.t_rel_s)

  const chaseLeadSimS = Math.min(28, baseRate * 1.4)

  return {
    eventId: ev.id,
    carpetStartS: cMin,
    carpetEndS: cMax,
    chaseStartS: cMin - chaseLeadSimS,
    baseRate,
    accentTimesS: [...picksSet].sort((a, b) => a - b),
    reducedMotion,
  }
}

export class BoomSequenceController {
  readonly cfg: BoomSequenceConfig
  phase: BoomSeqPhase
  private phaseElapsedS = 0
  private relS: number
  private accentUsedS = 0
  private manual = false

  constructor(cfg: BoomSequenceConfig) {
    this.cfg = cfg
    if (cfg.reducedMotion) {
      this.phase = 'settle'
      this.phaseElapsedS = SEQ_TIMING.settleCameraS + SEQ_TIMING.coneBowOutS
      this.relS = cfg.carpetEndS
    } else {
      this.phase = 'arm'
      this.phaseElapsedS = 0
      this.relS = cfg.chaseStartS
    }
  }

  /** Hand over immediately to manual scrubbing/playback. */
  enterManual(currentRelS: number): void {
    this.manual = true
    this.phase = 'manual'
    this.relS = currentRelS
  }

  isManual(): boolean {
    return this.manual
  }

  /** Advance choreography by wall delta seconds and return smooth visual/clock outputs. */
  step(dtWallS: number, manualRelS?: number, manualPlaying?: boolean, manualRate?: number): BoomSequenceSample {
    const dt = clamp(dtWallS, 0, 0.1)

    if (this.manual) {
      const r = manualRelS ?? this.relS
      this.relS = r
      const playing = !!manualPlaying
      const inCarpet = r >= this.cfg.chaseStartS - 5 && r <= this.cfg.carpetEndS + 5
      return {
        phase: 'manual',
        relS: r,
        effectiveRate: playing ? (manualRate ?? 5) : 0,
        playing,
        carpetOpacity: 1,
        // Manual pause is a freeze-frame, not a transition to the parked state.
        // Keep the replay geometry alive while the clock is in its valid carpet range.
        coneOpacity: inCarpet ? 1 : 0,
        fanOpacity: inCarpet ? 0.35 : 1,
        liveGlow: inCarpet ? 1 : 0,
        sweepBlend: 1,
        cameraActive: false,
      }
    }

    this.phaseElapsedS += dt

    if (this.phase === 'arm') {
      const u = clamp(this.phaseElapsedS / SEQ_TIMING.armS, 0, 1)
      if (this.phaseElapsedS >= SEQ_TIMING.armS) {
        this.phase = 'chase'
        this.phaseElapsedS = 0
      }
      return {
        phase: 'arm',
        relS: this.cfg.chaseStartS,
        effectiveRate: 0,
        playing: true,
        carpetOpacity: u,
        coneOpacity: 0,
        fanOpacity: 0,
        liveGlow: 0,
        sweepBlend: 0,
        cameraActive: true,
      }
    }

    if (this.phase === 'chase') {
      const u = clamp(this.phaseElapsedS / SEQ_TIMING.chaseS, 0, 1)
      // Smooth ease-in-out so the aircraft meets the first carpet row right as Chase ends
      const ease = u * u * (3 - 2 * u)
      const prevRel = this.relS
      this.relS = this.cfg.chaseStartS + (this.cfg.carpetStartS - this.cfg.chaseStartS) * ease
      const rate = dt > 1e-4 ? Math.max(0, (this.relS - prevRel) / dt) : this.cfg.baseRate
      const coneIn = clamp(this.phaseElapsedS / SEQ_TIMING.fadeInS, 0, 1)
      if (this.phaseElapsedS >= SEQ_TIMING.chaseS) {
        this.phase = 'sweep'
        this.phaseElapsedS = 0
        this.relS = this.cfg.carpetStartS
      }
      return {
        phase: 'chase',
        relS: this.relS,
        effectiveRate: rate,
        playing: true,
        carpetOpacity: 1,
        coneOpacity: coneIn,
        fanOpacity: 0,
        liveGlow: coneIn,
        sweepBlend: 0,
        cameraActive: true,
      }
    }

    if (this.phase === 'sweep') {
      // Check brief 0.35x slow-motion accent near first 3 + loudest pick (capped at 2.5 s total wall time)
      const halfWindowSim = SEQ_TIMING.accentHalfWallS * this.cfg.baseRate
      let nearAccent = false
      if (this.accentUsedS < SEQ_TIMING.accentMaxBudgetS) {
        for (let i = 0; i < this.cfg.accentTimesS.length; i++) {
          if (Math.abs(this.relS - this.cfg.accentTimesS[i]) <= halfWindowSim) {
            nearAccent = true
            break
          }
        }
      }
      const rate = nearAccent ? this.cfg.baseRate * SEQ_TIMING.accentMult : this.cfg.baseRate
      if (nearAccent) this.accentUsedS += dt

      this.relS += dt * rate
      const frac = clamp(
        (this.relS - this.cfg.carpetStartS) / Math.max(1e-3, this.cfg.carpetEndS - this.cfg.carpetStartS),
        0,
        1,
      )
      if (this.relS >= this.cfg.carpetEndS) {
        this.relS = this.cfg.carpetEndS
        this.phase = 'settle'
        this.phaseElapsedS = 0
      }
      return {
        phase: 'sweep',
        relS: this.relS,
        effectiveRate: rate,
        playing: true,
        carpetOpacity: 1,
        coneOpacity: 1,
        fanOpacity: 0,
        liveGlow: 1,
        sweepBlend: clamp(frac * 1.4, 0, 1),
        cameraActive: true,
      }
    }

    // Settle phase: parked cleanly (no loop!), cone bows out over 900 ms, 68%/95% fans fade in over 500 ms
    const coneOut = 1 - clamp(this.phaseElapsedS / SEQ_TIMING.coneBowOutS, 0, 1)
    const fanIn = clamp(this.phaseElapsedS / SEQ_TIMING.fadeInS, 0, 1)
    const liveOut = 1 - clamp(this.phaseElapsedS / 0.4, 0, 1)
    const cameraStillSettling = !this.cfg.reducedMotion && this.phaseElapsedS < SEQ_TIMING.settleCameraS

    return {
      phase: 'settle',
      relS: this.cfg.carpetEndS,
      effectiveRate: 0,
      playing: false,
      carpetOpacity: 1,
      coneOpacity: coneOut,
      fanOpacity: fanIn,
      liveGlow: liveOut,
      sweepBlend: 1,
      cameraActive: cameraStillSettling,
    }
  }
}
