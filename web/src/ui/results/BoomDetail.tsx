import { atAnchor, coordinates } from '@/data/continental'
import { FlightCheck } from './FlightCheck'
import { openSuccessor, shareLink, useFeed } from '@/data/feed'
import { formatAmplitude } from '@/lib/measurements'
import { machLabel, uncertainty } from '@/data/interpretation'
import { arrivalLabel } from '@/data/local'
import { DataCredit } from '@/ui/system/DataCredit'
/**
 * Single event inspection panel inside Sheet:
 *  - Plain-English lead summary sentence in the selected place's IANA time zone
 *  - Single merged accessible replay control bar (PLAY/PAUSE, REPLAY sequence, 1×/5×/15×,
 *    accessible `role="slider"` scrubber with live `aria-valuenow` & keyboard support)
 *  - Reduced-time `NWaveWaterfall` + 12× audible Web Audio playback
 *  - Honest readouts (`—` for altitude on earthquakes/point sources, all units in `[data-unit]`,
 *    strict `--signal` discipline)
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { PublishedEvent } from '@/data/types'
import { bearingDeg, clamp, compassLabel, compassProse, haversineKm } from '@/lib/geo'
import { fmtLocalClock, fmtLocalDayShort, fmtLocalWeekday, fmtSignedSec, fmtUtcStamp } from '@/lib/time'
import { replayClock, type ReplaySpeed } from '@/state/replayClock'
import { selectSelectedEvent, selectSelectedSnippets, selectSelectedSummary, useApp } from '@/state/store'
import { Button, cx, Glyph, Readout, Rule, Tag, VERDICT_META } from '@/ui/system'
import { recording } from '@/data/recordings'
import type { DecodedSnippetPack, EventPick } from '@/data/types'
import { NWaveWaterfall } from './NWaveWaterfall'
import s from './BoomDetail.module.css'

const SPEEDS: ReplaySpeed[] = [1, 5, 15]

function buildSummarySentence(
  ev: PublishedEvent,
  placeName: string,
  placeLat: number,
  placeLon: number,
  tz: string,
  referenceM?: number,
  screeningReason?: string,
): string {
  const clock = fmtLocalClock(ev.t_utc, tz, false)
  const day = fmtLocalWeekday(ev.t_utc, tz)
  const distKm = Math.round(haversineKm({ lat: placeLat, lon: placeLon }, { lat: ev.anchor_lat, lon: ev.anchor_lon }))
  const relDir = compassProse(bearingDeg({ lat: placeLat, lon: placeLon }, { lat: ev.anchor_lat, lon: ev.anchor_lon }))
  const locPhrase = !placeName ? `near ${coordinates(ev)}` : distKm < 8 ? `over ${placeName}` : `${distKm} km ${relDir} of ${placeName}`

  const n = new Set(ev.picks.map(p => p.site)).size
  const surface = referenceM == null ? '' : ` The map uses a reference elevation of ${Math.round(referenceM).toLocaleString()} m.`
  if (ev.verdict === 'unresolved') {
    return `${n} sites recorded signals ${locPhrase}. ${screeningReason ?? 'The cause is uncertain.'} The dashed line shows a possible track. Replay follows the measured arrivals.`
  }
  if (ev.verdict === 'sonic_boom' || ev.verdict === 'likely_boom') {
    const dir = compassProse(ev.heading_deg)
    return `At ${clock} on ${day}, the estimated track passed ${locPhrase} heading ${dir}. Signals at ${n} sites fit a shock wave at Mach ${machLabel(ev)}.${surface}`
  }
  if (ev.verdict === 'earthquake') return `Signals at ${n} sites fit a seismic event. An earthquake catalog match would help identify its source.`
  return `Signals at ${n} sites fit a localized acoustic source. The recordings alone do not identify what made the sound.`
}

function withUnit(sigma: number | null | undefined, digits: number, unit: string) {
  const label = uncertainty(sigma, digits)
  return label && <>{label}{unit !== '°' && ' '}<span data-unit>{unit}</span></>
}

function atmosphere(source: string) {
  if (source === 'aws_gfs_0p50_interp') return { value: 'GFS 0.5°', sub: 'Interpolated' }
  if (source === 'aws_gfs_0p50') return { value: 'GFS 0.5°', sub: 'NOAA analysis' }
  return { value: source.replaceAll('_', ' ') || '—' }
}

function ReplayBar({ unresolved }: { unresolved: boolean }) {
  const playing = useApp((st) => st.replayPlaying)
  const speed = useApp((st) => st.replaySpeed)
  const [minS, maxS] = useApp((st) => st.replayRange)
  const toggleReplay = useApp((st) => st.toggleReplay)
  const setReplaySpeed = useApp((st) => st.setReplaySpeed)
  const replayEventSequence = useApp((st) => st.replayEventSequence)

  const fillRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const timeRef = useRef<HTMLSpanElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)

  useEffect(() => {
    const sync = () => {
      const c = replayClock.state
      const span = Math.max(1, c.maxS - c.minS)
      const pct = clamp((c.relS - c.minS) / span, 0, 1) * 100
      const label = `T${c.relS >= 0 ? '+' : '−'}${Math.abs(c.relS).toFixed(1)} s`
      if (fillRef.current) fillRef.current.style.width = `${pct.toFixed(2)}%`
      if (thumbRef.current) thumbRef.current.style.left = `${pct.toFixed(2)}%`
      if (timeRef.current) {
        timeRef.current.textContent = label
      }
      if (trackRef.current) {
        trackRef.current.setAttribute('aria-valuenow', c.relS.toFixed(1))
        trackRef.current.setAttribute('aria-valuetext', label)
      }
    }
    sync()
    return replayClock.subscribe(sync)
  }, [minS, maxS])

  const seekFromClientX = (clientX: number) => {
    const el = trackRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const u = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1)
    const { minS: lo, maxS: hi } = replayClock.state
    replayClock.seek(lo + u * (hi - lo))
  }

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true
    e.currentTarget.setPointerCapture?.(e.pointerId)
    seekFromClientX(e.clientX)
  }

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) seekFromClientX(e.clientX)
  }

  const onUp = () => {
    draggingRef.current = false
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const c = replayClock.state
    const step = e.shiftKey ? 10 : 2
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      e.stopPropagation()
      replayClock.seek(c.relS - step)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      e.stopPropagation()
      replayClock.seek(c.relS + step)
    } else if (e.key === 'Home') {
      e.preventDefault()
      e.stopPropagation()
      replayClock.seek(c.minS)
    } else if (e.key === 'End') {
      e.preventDefault()
      e.stopPropagation()
      replayClock.seek(c.maxS)
    } else if (e.key === ' ') {
      e.preventDefault()
      e.stopPropagation()
      toggleReplay()
    }
  }

  return (
    <div className={cx(s.replayBox, unresolved && s.stationReplay)}>
      <div className={s.replayTop}>
        <div className={s.playCluster}>
          <Button size="sm" variant={playing || unresolved ? 'secondary' : 'primary'} onClick={toggleReplay}>
            <Glyph name={playing ? 'pause' : 'play'} size={11} />
            {playing ? 'PAUSE' : 'PLAY'}
          </Button>
          <Button size="sm" variant="ghost" onClick={replayEventSequence} title={unresolved ? 'Replay recorded arrivals from the start' : 'Replay 3D Mach cone pass from start'}>
            {unresolved ? 'REPLAY PICKS' : 'REPLAY PASS'}
          </Button>
        </div>

        <div className={s.speedGroup} role="group" aria-label="Replay speed">
          {SPEEDS.map((sp) => (
            <button
              key={sp}
              type="button"
              className={cx(s.speedBtn, speed === sp && s.speedActive)}
              aria-pressed={speed === sp}
              onClick={() => setReplaySpeed(sp)}
            >
              {sp}×
            </button>
          ))}
        </div>
      </div>

      <div className={s.scrubRow}>
        <div
          ref={trackRef}
          className={s.scrubTrack}
          role="slider"
          aria-label="Replay timeline position in seconds relative to event origin"
          aria-valuemin={Math.round(minS)}
          aria-valuemax={Math.round(maxS)}
          aria-valuenow={Math.round(replayClock.state.relS)}
          tabIndex={0}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onKeyDown={onKeyDown}
        >
          <div className={s.scrubRail} />
          <div ref={fillRef} className={s.scrubFill} />
          <div ref={thumbRef} className={s.scrubThumb} />
        </div>
        <span ref={timeRef} className={s.scrubTime}>
          T+0.0 s
        </span>
      </div>
    </div>
  )
}

export function BoomDetail() {
  const {newer,retired}=useFeed()
  const summary = useApp(selectSelectedSummary)
  const event = useApp(selectSelectedEvent)
  const legacy = useApp(selectSelectedSnippets)
  const [audio, setAudio] = useState<{
    id: string; selection: string; pack?: DecodedSnippetPack; note?: string
  } | null>(null)
  const request = useRef(0)
  const recordings = useRef<HTMLDivElement>(null)
  const current = audio?.id === event?.id ? audio : null
  const snippets = current?.pack ?? legacy
  const clips = event?.picks.filter(p => p.clip) ?? []
  const comparing = current?.selection === 'all'
  const catalog = useApp(st => st.catalog)
  const openEvent = useApp(st => st.openEvent)
  useEffect(() => {
    setAudio(null)
    return () => { request.current++ }
  }, [event?.id])
  useEffect(() => {
    if (!current || !recordings.current) return
    recordings.current.focus({ preventScroll: true })
    recordings.current.scrollIntoView({ block: 'nearest' })
  }, [current])
  function collapse() {
    request.current++
    setAudio(null)
  }
  async function inspect(picks: EventPick[], selection: string) {
    if (!event || !picks.length) return
    const token = ++request.current
    const id = event.id
    setAudio({id, selection, note:'Loading recordings…'})
    const loaded = await Promise.allSettled(picks.map(p => recording(p,event.event_id)))
    if (token !== request.current) return
    const traces = loaded.flatMap(r => r.status === 'fulfilled' ? [r.value] : [])
    setAudio({id, selection, pack:traces.length ? {version:1,traces} : undefined,
      note: traces.length === picks.length ? undefined : 'Some recordings are unavailable.'})
  }
  const selectedPlace = useApp((st) => st.selectedPlace)
  const backToExplore = useApp((st) => st.backToExplore)
  const stepEvent = useApp((st) => st.stepEvent)
  const setHoveredStation = useApp((st) => st.setHoveredStation)

  if (!summary) return null

  const meta = VERDICT_META[summary.verdict]
  const hasTrack = summary.classification === 'supersonic'
  const unresolved = summary.verdict === 'unresolved'
  const related = summary.relatedFits?.flatMap(id => catalog?.events.filter(e => e.id === id) ?? [])
  const placeName = selectedPlace.id === 'all' ? (summary.region==='na'?'':'Tucson') : selectedPlace.name
  const tz = atAnchor(summary,selectedPlace)

  return (
    <div className={s.panel}>
      <div className={s.navBar}>
        <Button variant="ghost" size="sm" onClick={backToExplore}>
          <Glyph name="arrow-left" size={12} /> ALL EVENTS <span className={s.shortcut}>[ESC]</span>
        </Button>
        <div className={s.stepBtns}>
          <Button size="sm" onClick={() => void stepEvent(-1)} aria-label="Previous event">
            ‹
          </Button>
          <Button size="sm" onClick={() => void stepEvent(1)} aria-label="Next event">
            ›
          </Button>
        </div>
      </div>

      <div className={s.header}>
        <div className={s.titleRow}>
          <div className={s.titleLeft}>
            <Glyph name={meta.glyph} size={18} color={meta.colorVar} />
            <h2 className={s.title}>{meta.title}</h2>
          </div>
          {summary.corroboration_status === 'corroborated' ? <Tag tone="default">ADS-B MATCH</Tag> : null}
        </div>
        <div className={s.timeBlock}>
          <span className={s.timePrimary}>
            {fmtLocalDayShort(summary.t_utc, tz)} · {fmtLocalClock(summary.t_utc, tz, true)}
          </span>
          <span className={s.timeSecondary}>{fmtUtcStamp(summary.t_utc)}</span>
        </div>
      </div>

      {selectedPlace.id !== 'all' && <p className={s.prose}>{arrivalLabel(summary,selectedPlace)}</p>}
      <a className="t-ice" href={shareLink(summary.id)}>Link to this interpretation</a>
      {related && related.length > 1 && <div className={s.related} role="group" aria-label="Related fits">
        <p className={s.footnote}>These fits may describe the same pass. The list counts them once.</p>
        {related.map((fit, i) => <button type="button" key={fit.id} aria-pressed={fit.id === summary.id}
          onClick={() => void openEvent(fit.id)}>
          Fit {i + 1} · <time dateTime={fit.t_utc} title={fit.t_utc}>
            {fmtLocalDayShort(fit.t_utc,tz) !== fmtLocalDayShort(summary.t_utc,tz) && fmtLocalDayShort(fit.t_utc,tz) + ' '}
            {fmtLocalClock(fit.t_utc, tz, true, true)}
          </time> · Mach {machLabel(fit)}
        </button>)}
      </div>}
      {retired && <p role="status">This interpretation is no longer in the current catalog.</p>}
      {newer.map((id,i)=><button className="t-signal" key={id} onClick={()=>void openSuccessor(id)}>
        View updated interpretation {newer.length>1 ? i+1 : ''}
      </button>)}
      {!event ? (
        <div className={s.loadingNote}>REPLAY UNAVAILABLE</div>
      ) : (
        <>
          <p className={s.prose}>{buildSummarySentence(event, placeName, selectedPlace.lat, selectedPlace.lon, tz, summary.model?.origin[2], summary.screeningReason)}</p>

          {hasTrack ? <ReplayBar unresolved={unresolved} /> : null}

          {summary.region==='na' && <p className={s.footnote}>
            Experimental North America sample · {coordinates(event)}. Station rows jump to measured arrivals.
            The source networks host the recordings.
          </p>}
          {clips.length > 0 && <div className={s.clipActions}>
            <p>Select a marked station below to inspect its filtered 50-second recording.</p>
            {clips.length > 1 && <Button size="sm" aria-expanded={comparing} aria-controls="recordings"
              onClick={() => comparing ? collapse() : void inspect(clips, 'all')}>
              {comparing ? 'HIDE COMPARISON' : 'COMPARE RECORDINGS'}
            </Button>}
            {current && !comparing && <Button size="sm" onClick={collapse}>HIDE RECORDING</Button>}
          </div>}
          <div id="recordings" ref={recordings} tabIndex={-1} className={s.recordings}
            hidden={!current && !snippets} role="region" aria-label="Station recordings">
            {current?.note && <p role="status">{current.note}</p>}
            {snippets && <NWaveWaterfall key={event.id + current?.selection} event={event} snippets={snippets} />}
          </div>

          {hasTrack && <>
          <Rule index="01">{summary.verdict === 'unresolved' ? 'EXPERIMENTAL TRACK' : 'THE TRACK'}</Rule>
          <div className={s.grid2}>
            <Readout label="HEADING" value={<>{Math.round(event.heading_deg)}<span data-unit>°</span> {compassLabel(event.heading_deg)}</>}
              sub={withUnit(event.heading_sigma_deg, 1, '°')} />
            <Readout label="SPEED"
              value={`Mach ${machLabel(event)}`}
              sub={uncertainty(event.mach_sigma, 2)} />
            <Readout label="ALTITUDE" value={event.alt_km.toFixed(1)} unit="km"
              sub={withUnit(event.alt_sigma_km, 1, 'km')} />
            <Readout
              label="GROUND SPEED"
              value={event.v_gnd_kms.toFixed(3)}
              unit="km/s"
              sub={
                <>
                  ≈ {Math.round(event.v_gnd_kms * 3600).toLocaleString()} <span data-unit>km/h</span>
                </>
              }
            />
            <Readout label="CLOSEST OFFSET" value={Math.abs(event.offset_km).toFixed(1)} unit="km"
              sub={withUnit(event.offset_sigma_km, 1, 'km')} />
            <Readout label="ATMOSPHERE" {...atmosphere(event.atm_source)} />
          </div>

          </>}
          {/* 02 / WHO HEARD IT */}
          <Rule index="02">{unresolved ? 'STATION READINGS' : 'WHO HEARD IT'} ({event.picks.length})</Rule>
          <div className={s.stationList}>
            {event.picks.map((p) => {
              const amplitude = formatAmplitude(p.peak_phys, p.unit)
              const glyph = unresolved ? 'not_a_boom' : p.phase === 'direct' ? 'sonic_boom' : p.phase === 'seismic' ? 'earthquake' : 'likely_boom'
              const col = unresolved ? 'var(--bone-2)' : p.phase === 'direct' ? 'var(--signal)' : 'var(--ice)'
              return (
                <button
                  key={p.nslc}
                  type="button"
                  className={s.stationRow}
                  onMouseEnter={() => setHoveredStation(p.site)}
                  onMouseLeave={() => setHoveredStation(null)}
                  onClick={() => { replayClock.seek(p.t_rel_s); if(p.clip) void inspect([p],p.nslc) }}
                  aria-controls={p.clip ? 'recordings' : undefined}
                  aria-pressed={p.clip ? current?.selection === p.nslc : undefined}
                  aria-label={p.clip ? 'Inspect recording at '+p.site : 'Jump to '+p.site+' arrival'}
                  title={`Jump replay to ${p.site} arrival (SNR ${p.snr.toFixed(1)})`}
                >
                  <Glyph name={glyph} size={11} color={col} />
                  <span className={s.staSite}>{p.site}{p.clip ? " ♪" : ""}</span>
                  <span className={s.staPhase}>{p.phase.slice(0, 6)}</span>
                  <span className={s.staTime}>
                    {fmtSignedSec(p.resid_s)} <span data-unit>s</span>
                  </span>
                  <span className={s.staAmp}>
                    {amplitude.value} <span data-unit>{amplitude.unit}</span>
                  </span>
                </button>
              )
            })}
          </div>

          {summary.region==='na' && <details className={s.footnote}>
            <summary>Inspect station sources</summary>
            {event.picks.map(p=><p key={p.nslc}>
              <a href={'https://ds.iris.edu/mda/'+p.site.split('.').join('/')+'/'} target="_blank" rel="noreferrer">{p.nslc}</a>
              {' '}· {p.lat.toFixed(3)}°, {p.lon.toFixed(3)}° · {p.t_onset_utc}
            </p>)}
          </details>}
          {event.quiet_stations.length > 0 ? (
            <>
              <div className={s.quietHeader}>{unresolved ? 'QUIET STATIONS NEAR THIS FIT' : 'QUIET INSIDE PREDICTED CARPET (NEGATIVE EVIDENCE)'}</div>
              <div className={s.stationList}>
                {event.quiet_stations.map((q) => (
                  <a
                    href={q.site.startsWith('AM.') ? 'https://dataview.raspberryshake.org/#/AM/'+encodeURIComponent(q.site.slice(3))
                      : 'https://www.fdsn.org/networks/detail/'+encodeURIComponent(q.site.split('.')[0])+'/'}
                    target="_blank" rel="noreferrer" title={q.site+' · '+q.lat+', '+q.lon+' · '+event.t_utc}
                    key={q.site}
                    className={s.stationRow}
                    onMouseEnter={() => setHoveredStation(q.site)}
                    onMouseLeave={() => setHoveredStation(null)}
                  >
                    <Glyph name="quiet" size={11} color="var(--bone-3)" />
                    <span className={s.staSite}>{q.site}</span>
                    <span className={s.staPhase}>QUIET</span>
                    <span className={s.staTime}>
                      {Math.abs(q.cross_track_km).toFixed(1)} <span data-unit>km</span>
                    </span>
                    <span className={s.staAmp}>SOURCE</span>
                    <span className={s.position}>{q.lat.toFixed(4)}°, {q.lon.toFixed(4)}° · {event.t_utc}</span>
                  </a>
                ))}
              </div>
            </>
          ) : null}

          <DataCredit picks={event.picks} />
          {/* 03 / CONFIDENCE */}
          <Rule index="03">CONFIDENCE</Rule>
          <div className={s.grid3}>
            <Readout label="LLR" value={event.llr.toFixed(1)} />
            <Readout label="ΔBIC BEST" value={fmtSignedSec(event.delta_bic_best, 1)} />
            <Readout label="CHI-SQUARED" value={event.chi2.toFixed(2)} />
            <Readout label="LOO MAX RESID" value={event.loo_max_resid_s?.toFixed(2) ?? '—'} unit="s" />
            <Readout label="DIRECT / DUCT" value={`${event.n_direct} / ${event.n_tropo + event.n_strato}`} />
            <Readout label="PRESSURE" value={`${event.n_pres} / ${event.n_picks}`} />
          </div>

          {/* 04 / CORROBORATION */}
          <Rule index="04">CORROBORATION</Rule>
          {event.corroboration ? (
            <div className={s.grid2}>
              <Readout
                label="ADS-B STATUS"
                value={event.corroboration.status.replace(/_/g, ' ').toUpperCase()}
              />
              <Readout label="AIRCRAFT CLASS" value={event.corroboration.ac_type ?? '—'} />
              <Readout
                label="EMIT PEAK MACH"
                value={
                  event.corroboration.emit_peak_mach_true
                    ? `Mach ${event.corroboration.emit_peak_mach_true.toFixed(2)}`
                    : '—'
                }
              />
              <Readout
                label="TRACK MISS"
                value={
                  event.corroboration.miss_km !== null && event.corroboration.miss_km !== undefined
                    ? event.corroboration.miss_km.toFixed(1)
                    : '—'
                }
                unit={event.corroboration.miss_km !== null && event.corroboration.miss_km !== undefined ? 'km' : undefined}
              />
              <Readout
                label="EMIT RMS RESID"
                value={
                  event.corroboration.rms_emit_s !== null && event.corroboration.rms_emit_s !== undefined
                    ? event.corroboration.rms_emit_s.toFixed(2)
                    : '—'
                }
                unit={event.corroboration.rms_emit_s !== null && event.corroboration.rms_emit_s !== undefined ? 's' : undefined}
              />
              <Readout
                label="DIRECT MATCH"
                value={
                  event.corroboration.direct_match_frac !== null && event.corroboration.direct_match_frac !== undefined
                    ? `${Math.round(event.corroboration.direct_match_frac * 100)}`
                    : '—'
                }
                unit={
                  event.corroboration.direct_match_frac !== null && event.corroboration.direct_match_frac !== undefined
                    ? '%'
                    : undefined
                }
              />
            </div>
          ) : (
            <FlightCheck id={event.id} utc={event.t_utc} />
          )}

          {/* 05 / WHAT WE CAN'T SEE */}
          <Rule index="05">WHAT WE CAN&apos;T SEE</Rule>
          <ul className={s.caveatList}>
            <li>
              The inverse solver fits a straight, steady-altitude Mach track. Sharp supersonic turns or dives widen the
              carpet and residuals.
            </li>
            <li>
              Stratospheric wind jets bend secondary booms beyond the primary carpet. Local acoustic shadows can leave nearby stations quiet.
            </li>
            <li>
              A nearby flight can be a coincidence. A match requires agreement with the measured station
              arrivals. A gap in the flight archive leaves the source unresolved.
            </li>
          </ul>
        </>
      )}
    </div>
  )
}
