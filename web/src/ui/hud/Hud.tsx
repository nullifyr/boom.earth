/**
 * Fixed four-corner instrument HUD over the 3D globe bezel:
 *  - TL: crisp vector serif `boom.` wordmark (`data-hud-wordmark` boot glide target) + nav links
 *  - TR: live UTC clock with 1 Hz hard-blinking signal square + active replay scene clock
 *  - BL: network & archive status (when on landing; yields to Timeline when docked)
 *  - BR: real sub-solar coordinates + live camera altitude (stays visible beside docked Sheet)
 */
import { useEffect, useRef, useState } from 'react'
import { isCandidate } from '@/data/interpretation'
import { atAnchor } from '@/data/continental'
import { archiveInfo, search, useFeed } from '@/data/feed'
import { PRESET_PLACES } from '@/data/places'
import { subsolarPoint } from '@/lib/geo'
import { fmtLocalClock, fmtRelativeAge, fmtSun, fmtUtcDate, fmtUtcTime } from '@/lib/time'
import { replayClock } from '@/state/replayClock'
import { selectSelectedSummary, useApp } from '@/state/store'
import { Bezel, CornerReadout, cx, LiveDot, Wordmark } from '@/ui/system'
import s from './Hud.module.css'

function useSecondNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

function SceneClockLine() {
  const ref = useRef<HTMLSpanElement>(null)
  const tz = useApp((st) => {
    const summary = selectSelectedSummary(st)
    return summary ? atAnchor(summary, st.selectedPlace) : st.selectedPlace.tz
  })

  useEffect(() => {
    const sync = () => {
      const el = ref.current
      if (!el) return
      const c = replayClock.state
      if (!c.eventId || c.eventEpochMs === null) {
        el.textContent = ''
        el.hidden = true
        return
      }
      const ms = c.eventEpochMs + c.relS * 1000
      const sign = c.relS >= 0 ? '+' : '−'
      el.hidden = false
      el.textContent = `REPLAY ${fmtLocalClock(ms, tz, true)} · T${sign}${Math.abs(c.relS).toFixed(1)} s`
    }
    sync()
    return replayClock.subscribe(sync)
  }, [tz])

  return <span ref={ref} className={s.sceneRow} hidden />
}

export function Hud() {
  const now = useSecondNow()
  const view = useApp((st) => st.view)
  const {head,failed,offset}=useFeed()
  const through=head?.status.observationsThrough
  const delayed=failed || head?.status.state==='delayed' || (head?.status.expires && Date.parse(head.status.expires)<=now+offset)
  const dataSource = useApp((st) => st.dataSource)
  const catalog = useApp((st) => st.catalog)
  const cameraAltitudeKm = useApp((st) => st.cameraAltitudeKm)
  const setAboutOpen = useApp((st) => st.setAboutOpen)
  const backToLanding = useApp((st) => st.backToLanding)

  const panelDocked = view !== 'landing'
  const { eventEpochMs, relS } = replayClock.state
  const sunStr = fmtSun(subsolarPoint(eventEpochMs === null ? now : eventEpochMs + relS * 1000))
  const boomCount = catalog
    ? catalog.events.filter((e) => !e.groupedUnder && isCandidate(e)).length
    : 0
  const stationCount = catalog?.days.at(-1)?.station_reporting_count ?? 0

  return (
    <>
      <Bezel />

      {/* Top-Left: Wordmark & primary nav */}
      <CornerReadout corner="tl">
        <div className={s.tlRow}>
          <button
            type="button"
            className={s.brandBtn}
            data-hud-wordmark=""
            onClick={backToLanding}
            aria-label="boom. — return to overview"
          >
            <Wordmark size={22} />
          </button>
          <span className={s.links}>
            <button type="button" className={s.linkBtn} onClick={() => setAboutOpen(true)}>
              HOW THIS WORKS
            </button>
            <span className={cx(s.sep, s.deskOnly)}>·</span>
            <button
              type="button"
              className={cx(s.linkBtn, s.deskOnly)}
              onClick={() => void search(PRESET_PLACES[PRESET_PLACES.length - 1])}
            >
              ALL EVENTS
            </button>
          </span>
        </div>
      </CornerReadout>

      {/* Top-Right: Live UTC clock + 1 Hz blinking signal square + replay clock */}
      <CornerReadout corner="tr" className={cx(panelDocked && s.panelOpen)}>
        <span className={s.clockRow}>
          <time dateTime={new Date(now).toISOString()}>
            <span className={cx(s.dim, s.deskOnly)}>{fmtUtcDate(now)} </span>
            {fmtUtcTime(now)} UTC
          </time>
          {dataSource === 'synthetic' ? <span className={s.warn}> · SIMULATED</span> : <LiveDot />}
        </span>
        <SceneClockLine />
      </CornerReadout>

      {/* Bottom-Left: Network & catalog status on landing (Timeline occupies bottom-left when docked) */}
      {!panelDocked ? (
        <CornerReadout corner="bl" className={s.blCorner}>
          <span className={s.deskOnly}>
            {stationCount > 0 ? `${stationCount} SITES REPORTING` : 'SENSORS —'}
            <span className={s.sep}> · </span>
            {catalog && archiveInfo ? `${archiveInfo.events} EVENTS / ${archiveInfo.days} ARCHIVED DAYS` : catalog ? `${boomCount} ${boomCount === 1 ? 'CANDIDATE' : 'CANDIDATES'} / ${catalog.total_days} D` : dataSource === 'unavailable' ? 'DATA UNAVAILABLE' : 'LOADING ARCHIVE'}
          </span>
          <span className={s.dim}>
            {dataSource === 'synthetic' ? <span className={s.warn}>SIMULATED DATA</span>
              : dataSource === 'unavailable' ? 'OVERVIEW UNAVAILABLE'
              : catalog ? <>SOUTHWEST<span className={s.deskOnly}> · {catalog.days.at(-1)?.day}</span></> : 'LOADING…'}
            {catalog && <> · {through ? 'OBSERVED' : 'PUBLISHED'} {fmtRelativeAge(through??catalog.generated_at_utc, now)}</>}
            {delayed && <span className={s.warn}> · UPDATES DELAYED</span>}
          </span>
        </CornerReadout>
      ) : null}

      {/* Bottom-Right: Real sub-solar coordinates + camera altitude (remains visible beside docked Sheet) */}
      <CornerReadout corner="br" className={cx(s.brCorner, panelDocked && s.panelOpen, panelDocked && s.aboveTimeline)}>
        <span>{sunStr}</span>
        <span className={s.altitude}>
          ALT {cameraAltitudeKm.toLocaleString()} <span data-unit>km</span>
        </span>
      </CornerReadout>
    </>
  )
}
