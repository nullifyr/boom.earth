/**
 * Web Audio API time-accelerated audible N-wave playback.
 *
 * Sonic boom infrasound (0.5–12 Hz) sits below human hearing. Accelerating playback by 12× shifts
 * the N-wave shock energy into 6–144 Hz, turning the leading compression + trailing recompression
 * into an unmistakable audible double-thump.
 */
import type { DecodedSnippetTrace } from '@/data/types'

export interface AudioPlaybackHandle {
  stop: () => void
  durationSec: number
}

let sharedCtx: AudioContext | null = null

function getAudioContext(): AudioContext {
  if (!sharedCtx || sharedCtx.state === 'closed') {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    sharedCtx = new Ctor()
  }
  return sharedCtx
}

/**
 * Render and play a decoded infrasound/seismic snippet at `speedup`× time acceleration (default 12×).
 * Centers the audio window tightly around `t_onset_rel_s` (±10 s raw -> ~1.67 s audible at 12×)
 * so the visitor immediately hears the approaching rumble and crisp N-wave double-thump.
 */
export function playAcceleratedNWave(
  trace: DecodedSnippetTrace,
  opts: {
    speedup?: number
    windowHalfRawS?: number
    onEnded?: () => void
  } = {},
): AudioPlaybackHandle {
  const speedup = opts.speedup ?? 12
  const halfRaw = opts.windowHalfRawS ?? 10
  const ctx = getAudioContext()
  if (ctx.state === 'suspended') {
    void ctx.resume()
  }

  const fs = Math.max(1, trace.sample_rate_hz)
  const onsetIdx = Math.round((trace.t_onset_rel_s - trace.t_start_rel_s) * fs)
  const i0 = Math.max(0, onsetIdx - Math.round(halfRaw * fs))
  const i1 = Math.min(trace.samples.length, onsetIdx + Math.round(halfRaw * fs))
  const sliceLen = Math.max(2, i1 - i0)

  const rawDurationS = sliceLen / fs
  const outDurationS = Math.max(0.25, rawDurationS / speedup)
  const outRate = ctx.sampleRate
  const outLen = Math.max(64, Math.floor(outDurationS * outRate))

  // Compute mean & peak for DC removal + clean normalization
  let sum = 0
  for (let i = i0; i < i1; i++) sum += trace.samples[i]
  const mean = sum / sliceLen
  let peak = 1e-9
  for (let i = i0; i < i1; i++) {
    const a = Math.abs(trace.samples[i] - mean)
    if (a > peak) peak = a
  }

  const buffer = ctx.createBuffer(1, outLen, outRate)
  const channel = buffer.getChannelData(0)
  const fadeSamples = Math.min(Math.floor(outLen * 0.08), Math.floor(outRate * 0.04))

  for (let j = 0; j < outLen; j++) {
    const u = (j / (outLen - 1)) * (sliceLen - 1)
    const idx = Math.floor(u)
    const frac = u - idx
    const a = trace.samples[i0 + idx] - mean
    const b = trace.samples[Math.min(i1 - 1, i0 + idx + 1)] - mean
    let v = ((a + (b - a) * frac) / peak) * 0.85

    // Soft tanh limiter + click-free edge taper
    v = Math.tanh(v * 1.15) * 0.88
    if (j < fadeSamples) v *= j / fadeSamples
    else if (j > outLen - fadeSamples) v *= (outLen - j) / fadeSamples
    channel[j] = v
  }

  const src = ctx.createBufferSource()
  src.buffer = buffer
  const gain = ctx.createGain()
  gain.gain.value = 0.9
  src.connect(gain)
  gain.connect(ctx.destination)

  let stopped = false
  src.onended = () => {
    if (!stopped) {
      stopped = true
      opts.onEnded?.()
    }
  }
  src.start()

  return {
    durationSec: outDurationS,
    stop: () => {
      if (stopped) return
      stopped = true
      try {
        src.stop()
      } catch {
        // Already ended
      }
      opts.onEnded?.()
    },
  }
}
