/**
 * Reduced-time multi-station N-wave waterfall decoded from `BMSN` v1 binary snippets:
 *  - Rows ordered monotonically by along-track / epicentral distance
 *  - Each station is plotted in reduced time (`±2.5 s` centered on acoustic model arrival `0.0 s`)
 *    so genuine 0.25–0.35 s N-wave double-shocks span crisp readable pixels instead of 1-pixel ticks
 *  - Semantic DOM station/phase/amplitude columns paired with a cached static waveform canvas +
 *    lightweight 60 fps playhead overlay (with `--signal` reserved strictly for the live playhead)
 *  - Honest `sample_rate_hz` metadata read directly from `BMSN` headers + 12× Web Audio playback
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DecodedSnippetPack, DecodedSnippetTrace, EventPick, PublishedEvent } from '@/data/types'
import { formatAmplitude } from '@/lib/measurements'
import { playAcceleratedNWave, type AudioPlaybackHandle } from '@/lib/audio'
import { fmtSignedSec } from '@/lib/time'
import { replayClock } from '@/state/replayClock'
import { Button, cx, Glyph, palette } from '@/ui/system'
import {
  formatSampleRateLabel,
  orderPicksByDistance,
  REDUCED_HALF_WINDOW_S,
  reducedTimeWindow,
  type ReducedWindow,
} from './waterfallMath'
import s from './NWaveWaterfall.module.css'

interface WaterfallRow {
  pick: EventPick
  trace: DecodedSnippetTrace
  peakAbs: number
  distKm: number
  win: ReducedWindow
}

const ROW_H = 34
const AXIS_H = 20

export function NWaveWaterfall({
  event,
  snippets,
}: {
  event: PublishedEvent
  snippets: DecodedSnippetPack | null
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const plotWrapRef = useRef<HTMLDivElement>(null)
  const staticCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const audioRef = useRef<AudioPlaybackHandle | null>(null)
  const [audioPlaying, setAudioPlaying] = useState(false)
  const [selectedAudioIdx, setSelectedAudioIdx] = useState(0)

  const rows = useMemo<WaterfallRow[]>(() => {
    if (!snippets || snippets.traces.length === 0) return []
    const matched: Array<{ pick: EventPick; trace: DecodedSnippetTrace; peakAbs: number; win: ReducedWindow }> = []

    for (const pick of event.picks) {
      let trace: DecodedSnippetTrace | undefined
      if (pick.snippet_index !== null && pick.snippet_index !== undefined && snippets.traces[pick.snippet_index]) {
        trace = snippets.traces[pick.snippet_index]
      } else {
        trace = snippets.traces.find((t) => t.event_id === event.event_id && t.nslc === pick.nslc)
      }
      if (!trace || trace.samples.length === 0) continue

      let peak = 1e-6
      for (let i = 0; i < trace.samples.length; i++) {
        const a = Math.abs(trace.samples[i])
        if (a > peak) peak = a
      }
      matched.push({
        pick,
        trace,
        peakAbs: peak,
        win: reducedTimeWindow(pick, REDUCED_HALF_WINDOW_S),
      })
    }

    return orderPicksByDistance(event, matched).slice(0, 10)
  }, [event, snippets])

  // Choose loudest direct pressure pick as default audible N-wave channel
  useEffect(() => {
    if (rows.length === 0) return
    let bestIdx = 0
    let bestScore = -1
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      const score = (r.pick.kind === 'pressure' ? 100 : 10) + (r.pick.phase === 'direct' ? 50 : 0) + r.pick.snr
      if (score > bestScore) {
        bestScore = score
        bestIdx = i
      }
    }
    setSelectedAudioIdx(bestIdx)
  }, [rows])

  // Cleanup audio on unmount or event switch
  useEffect(() => {
    return () => {
      audioRef.current?.stop()
      audioRef.current = null
      setAudioPlaying(false)
    }
  }, [event.id])

  const bodyH = rows.length * ROW_H
  const totalCanvasH = bodyH + AXIS_H
  const rateLabel = useMemo(() => formatSampleRateLabel(rows.map((r) => r.trace)), [rows])

  // Two-layer canvas: render static grid + waveforms once into an offscreen buffer, then blit + draw
  // ONLY the live --signal playhead on replayClock ticks (zero per-frame waveform resampling!).
  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = plotWrapRef.current
    if (!canvas || !wrap || rows.length === 0) return

    let cachedW = 0
    let cachedDpr = 0

    const rebuildStatic = (cssW: number, dpr: number) => {
      const wPx = Math.max(1, Math.round(cssW * dpr))
      const hPx = Math.max(1, Math.round(totalCanvasH * dpr))
      if (!staticCanvasRef.current) {
        staticCanvasRef.current = document.createElement('canvas')
      }
      const off = staticCanvasRef.current
      off.width = wPx
      off.height = hPx
      const ctx = off.getContext('2d')
      if (!ctx) return

      ctx.save()
      ctx.scale(dpr, dpr)
      ctx.clearRect(0, 0, cssW, totalCanvasH)

      const half = REDUCED_HALF_WINDOW_S
      const spanS = half * 2
      const xOfDelta = (dS: number) => ((dS + half) / spanS) * cssW

      // Vertical reduced-time grid (-2, -1, 0, +1, +2 s)
      ctx.lineWidth = 1
      ctx.font = '9.5px "Martian Mono Variable", ui-monospace, monospace'
      ctx.textAlign = 'center'
      for (const tick of [-2, -1, 0, 1, 2]) {
        const x = Math.round(xOfDelta(tick)) + 0.5
        ctx.strokeStyle = tick === 0 ? 'rgba(236,232,224,0.22)' : 'rgba(236,232,224,0.08)'
        if (tick === 0) ctx.setLineDash([2, 3])
        else ctx.setLineDash([])
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, bodyH)
        ctx.stroke()
        ctx.setLineDash([])

        ctx.fillStyle = tick === 0 ? 'rgba(236,232,224,0.72)' : 'rgba(236,232,224,0.44)'
        const lbl = tick === 0 ? '0s' : `${tick > 0 ? '+' : '−'}${Math.abs(tick)}s`
        ctx.fillText(lbl, x, bodyH + 13)
      }

      // Row waveforms (strictly --bone / --bone-2 / --ice; ZERO --signal on static traces!)
      const cols = Math.max(1, Math.floor(cssW))
      for (let idx = 0; idx < rows.length; idx++) {
        const row = rows[idx]
        const cy = idx * ROW_H + ROW_H * 0.5
        const isDirect = row.pick.phase === 'direct'
        const isDucted = row.pick.phase === 'strato' || row.pick.phase === 'tropo'

        // Hairline baseline
        ctx.strokeStyle = idx === selectedAudioIdx ? 'rgba(236,232,224,0.18)' : 'rgba(236,232,224,0.08)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(0, Math.round(cy) + 0.5)
        ctx.lineTo(cssW, Math.round(cy) + 0.5)
        ctx.stroke()

        // Observed pick onset tick relative to model arrival (0.0 s)
        const xOnset = xOfDelta(row.win.offsetS)
        if (xOnset >= 0 && xOnset <= cssW) {
          ctx.strokeStyle = isDirect ? 'rgba(236,232,224,0.45)' : 'rgba(169,199,211,0.45)'
          ctx.beginPath()
          ctx.moveTo(Math.round(xOnset) + 0.5, cy - ROW_H * 0.4)
          ctx.lineTo(Math.round(xOnset) + 0.5, cy + ROW_H * 0.4)
          ctx.stroke()
        }

        // Min/max envelope polyline in reduced time [tModel - 2.5 s, tModel + 2.5 s]
        const samples = row.trace.samples
        const fs = Math.max(1, row.trace.sample_rate_hz)
        const ampPx = ROW_H * 0.41
        ctx.strokeStyle =
          event.verdict === 'earthquake' || isDucted
            ? palette.ice
            : row.pick.kind === 'pressure'
              ? palette.bone
              : 'rgba(236,232,224,0.72)'
        ctx.lineWidth = 1
        ctx.beginPath()

        let started = false
        for (let px = 0; px < cols; px++) {
          const tA = row.win.tStart + (px / cols) * spanS
          const tB = row.win.tStart + ((px + 1) / cols) * spanS
          const iA = Math.floor((tA - row.trace.t_start_rel_s) * fs)
          const iB = Math.ceil((tB - row.trace.t_start_rel_s) * fs)
          if (iB < 0 || iA >= samples.length) continue
          const c0 = Math.max(0, iA)
          const c1 = Math.min(samples.length - 1, Math.max(c0, iB))
          let lo = Infinity
          let hi = -Infinity
          for (let k = c0; k <= c1; k++) {
            const v = samples[k]
            if (v < lo) lo = v
            if (v > hi) hi = v
          }
          const x = px + 0.5
          const yHi = cy - (hi / row.peakAbs) * ampPx
          const yLo = cy - (lo / row.peakAbs) * ampPx
          if (!started) {
            ctx.moveTo(x, yHi)
            started = true
          } else {
            ctx.lineTo(x, yHi)
          }
          if (Math.abs(yLo - yHi) > 0.6) {
            ctx.lineTo(x, yLo)
          }
        }
        ctx.stroke()
      }

      ctx.restore()
      cachedW = cssW
      cachedDpr = dpr
    }

    const drawPlayhead = () => {
      const cssW = wrap.clientWidth || 200
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      if (cssW !== cachedW || dpr !== cachedDpr || !staticCanvasRef.current) {
        rebuildStatic(cssW, dpr)
      }
      const wPx = Math.max(1, Math.round(cssW * dpr))
      const hPx = Math.max(1, Math.round(totalCanvasH * dpr))
      if (canvas.width !== wPx || canvas.height !== hPx) {
        canvas.width = wPx
        canvas.height = hPx
      }
      const ctx = canvas.getContext('2d')
      if (!ctx || !staticCanvasRef.current) return

      ctx.clearRect(0, 0, wPx, hPx)
      ctx.drawImage(staticCanvasRef.current, 0, 0)

      // Draw live --signal playhead bar inside any row whose ±2.5 s reduced window contains relS
      ctx.save()
      ctx.scale(dpr, dpr)
      const relS = replayClock.state.relS
      const half = REDUCED_HALF_WINDOW_S
      const spanS = half * 2
      for (let idx = 0; idx < rows.length; idx++) {
        const row = rows[idx]
        const dt = relS - row.win.tModel
        const y0 = idx * ROW_H + 2
        const y1 = (idx + 1) * ROW_H - 2
        if (dt >= -half && dt <= half) {
          const x = Math.round(((dt + half) / spanS) * cssW) + 0.5
          ctx.strokeStyle = palette.signal
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.moveTo(x, y0)
          ctx.lineTo(x, y1)
          ctx.stroke()
        }
      }
      ctx.restore()
    }

    drawPlayhead()
    const unsub = replayClock.subscribe(drawPlayhead)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(drawPlayhead) : null
    ro?.observe(wrap)
    return () => {
      unsub()
      ro?.disconnect()
    }
  }, [rows, bodyH, totalCanvasH, event.verdict, selectedAudioIdx])

  const toggleAudio = () => {
    if (audioPlaying) {
      audioRef.current?.stop()
      audioRef.current = null
      setAudioPlaying(false)
      return
    }
    const row = rows[selectedAudioIdx] ?? rows[0]
    if (!row) return
    setAudioPlaying(true)
    audioRef.current = playAcceleratedNWave(row.trace, {
      speedup: 12,
      onEnded: () => {
        audioRef.current = null
        setAudioPlaying(false)
      },
    })
  }

  const activeRow = rows[selectedAudioIdx] ?? rows[0]

  return (
    <div className={s.wrap}>
      <div className={s.header}>
        <div className={s.headerTitle}>
          <span className={s.title}>N-WAVE SIGNATURES · REDUCED TIME</span>
          <span className={s.subtitle}>
            {rows.length > 0 ? (
              <>
                {rows.length} {rows.length === 1 ? 'TRACE' : 'TRACES'} · {rateLabel} · ±{REDUCED_HALF_WINDOW_S.toFixed(1)} <span data-unit>s</span> ABOUT MODEL
              </>
            ) : (
              'EVENT WAVEFORM SNIPPETS'
            )}
          </span>
        </div>
        {activeRow ? (
          <Button
            size="sm"
            variant={audioPlaying ? 'primary' : 'secondary'}
            onClick={toggleAudio}
            aria-label={audioPlaying ? 'Stop audible N-wave playback' : `Hear ${activeRow.pick.site} N-wave at 12x speed`}
          >
            <Glyph name={audioPlaying ? 'stop' : 'audio'} size={12} />
            {audioPlaying ? 'STOP' : 'HEAR [12×]'}
          </Button>
        ) : null}
      </div>

      {rows.length > 0 ? (
        <>
          <div className={s.body}>
            {/* Semantic DOM left column: station code + phase */}
            <div className={s.leftCol} style={{ paddingBottom: `${AXIS_H}px` }}>
              {rows.map((r, idx) => {
                const isDirect = r.pick.phase === 'direct'
                const isDucted = r.pick.phase === 'strato' || r.pick.phase === 'tropo'
                const selected = idx === selectedAudioIdx
                return (
                  <button
                    key={r.pick.nslc}
                    type="button"
                    className={cx(s.metaRow, selected && s.metaSelected)}
                    style={{ height: `${ROW_H}px` }}
                    onClick={() => {
                      setSelectedAudioIdx(idx)
                      replayClock.seek(r.pick.t_rel_s)
                    }}
                    title={`Select ${r.pick.site} for 12× audio & jump to arrival (${fmtSignedSec(r.pick.t_rel_s, 1)} s)`}
                  >
                    <span className={s.site}>{r.pick.site}</span>
                    <span className={cx(s.phase, isDucted && s.phaseIce)}>
                      {isDirect ? 'DIR' : isDucted ? r.pick.phase.slice(0, 3).toUpperCase() : r.pick.kind.slice(0, 3).toUpperCase()}
                    </span>
                  </button>
                )
              })}
            </div>

            {/* Center cached reduced-time waveform canvas */}
            <div ref={plotWrapRef} className={s.plotWrap} style={{ height: `${totalCanvasH}px` }}>
              <canvas ref={canvasRef} className={s.canvas} />
            </div>

            {/* Semantic DOM right column: peak physical amplitude & residual */}
            <div className={s.rightCol} style={{ paddingBottom: `${AXIS_H}px` }}>
              {rows.map((r, idx) => {
                const amplitude = formatAmplitude(r.pick.peak_phys, r.pick.unit)
                return (
                  <button
                    key={r.pick.nslc}
                    type="button"
                    className={cx(s.ampRow, idx === selectedAudioIdx && s.metaSelected)}
                    style={{ height: `${ROW_H}px` }}
                    onClick={() => {
                      setSelectedAudioIdx(idx)
                      replayClock.seek(r.pick.t_rel_s)
                    }}
                  >
                    <span className={s.ampVal}>
                      {amplitude.value} <span data-unit>{amplitude.unit}</span>
                    </span>
                    <span className={s.residVal}>
                      {fmtSignedSec(r.pick.resid_s, 2)} <span data-unit>s</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className={s.footer}>
            <span>
              AUDIO: {activeRow?.pick.site ?? '—'} (
              {activeRow ? (
                <>
                  {Math.round(activeRow.trace.sample_rate_hz)} <span data-unit>Hz</span>
                </>
              ) : (
                '—'
              )}
              )
            </span>
            <span>FILTERED · 12× TIME-ACCELERATED</span>
          </div>
        </>
      ) : (
        <div className={s.empty}>
          {snippets === null ? 'LOADING BMSN v1 SNIPPET PACK…' : 'NO WAVEFORM SNIPPETS PUBLISHED FOR THIS EVENT'}
        </div>
      )}
    </div>
  )
}
