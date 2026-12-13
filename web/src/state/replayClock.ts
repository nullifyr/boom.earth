/**
 * High-frequency mutable replay clock shared between the 3D globe (boom choreography, Mach cone,
 * hyperbolic carpet, station impact rings) and 2D DOM/Canvas overlays (reduced-time N-wave
 * waterfall & accessible timeline slider). Never loops automatically — parks cleanly at `maxS`.
 */

export type ReplaySpeed = 1 | 5 | 15

export interface ReplayClockState {
  eventId: string | null
  eventEpochMs: number | null
  /** Current replay position in seconds relative to event `t0_s` */
  relS: number
  minS: number
  maxS: number
  playing: boolean
  /** User-selected manual playback speed (1x / 5x / 15x) */
  speed: ReplaySpeed
  /** Actual instantaneous simulation rate (sim s per real s); 0 when parked */
  effectiveRate: number
  /** Monotonic version bumped on explicit seeks or sequence restarts */
  seekNonce: number
  /** True while manual play/scrub owns the clock instead of the automatic boom sequence */
  manualOverride: boolean
}

type Listener = (c: ReplayClockState) => void

class ReplayClock {
  state: ReplayClockState = {
    eventId: null,
    eventEpochMs: null,
    relS: 0,
    minS: -120,
    maxS: 200,
    playing: false,
    speed: 5,
    effectiveRate: 0,
    seekNonce: 0,
    manualOverride: false,
  }

  private listeners = new Set<Listener>()
  private onParkCallbacks = new Set<() => void>()

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  onPark(fn: () => void): () => void {
    this.onParkCallbacks.add(fn)
    return () => this.onParkCallbacks.delete(fn)
  }

  emit(): void {
    for (const fn of this.listeners) fn(this.state)
  }

  configure(opts: {
    eventId: string | null
    eventEpochMs: number | null
    minS: number
    maxS: number
    startRelS: number
    playing: boolean
    manualOverride?: boolean
  }): void {
    this.state.eventId = opts.eventId
    this.state.eventEpochMs = opts.eventEpochMs
    this.state.minS = opts.minS
    this.state.maxS = opts.maxS
    this.state.relS = opts.startRelS
    this.state.playing = opts.playing
    this.state.effectiveRate = opts.playing ? this.state.speed : 0
    this.state.manualOverride = opts.manualOverride ?? false
    this.state.seekNonce++
    this.emit()
  }

  setPlaying(playing: boolean, manual = true): void {
    if (manual) this.state.manualOverride = true
    if (playing && this.state.relS >= this.state.maxS - 0.5) {
      this.state.relS = this.state.minS
      this.state.seekNonce++
    }
    this.state.playing = playing
    this.state.effectiveRate = playing ? this.state.speed : 0
    this.emit()
  }

  setSpeed(speed: ReplaySpeed): void {
    this.state.speed = speed
    this.state.manualOverride = true
    if (this.state.playing) this.state.effectiveRate = speed
    this.emit()
  }

  seek(relS: number, manual = true): void {
    if (manual) this.state.manualOverride = true
    this.state.relS = Math.max(this.state.minS, Math.min(this.state.maxS, relS))
    this.state.seekNonce++
    this.emit()
  }

  /** Set time directly from the choreography engine (`boomSequence.ts`). */
  drive(relS: number, effectiveRate: number, playing: boolean): void {
    this.state.relS = Math.max(this.state.minS, Math.min(this.state.maxS, relS))
    this.state.effectiveRate = effectiveRate
    const wasPlaying = this.state.playing
    this.state.playing = playing
    this.emit()
    if (wasPlaying && !playing) {
      for (const cb of this.onParkCallbacks) cb()
    }
  }

  /** Advance manual playback by wall delta seconds — parks cleanly at `maxS` (no loop). */
  stepManual(dtWallS: number): void {
    if (!this.state.playing || !this.state.eventId || !this.state.manualOverride) return
    const clampedDt = Math.min(dtWallS, 0.1)
    const next = this.state.relS + clampedDt * this.state.speed
    if (next >= this.state.maxS) {
      this.state.relS = this.state.maxS
      this.state.playing = false
      this.state.effectiveRate = 0
      this.emit()
      for (const cb of this.onParkCallbacks) cb()
      return
    }
    this.state.relS = next
    this.state.effectiveRate = this.state.speed
    this.emit()
  }
}

export const replayClock = new ReplayClock()
