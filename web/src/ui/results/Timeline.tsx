/**
 * Batched single-SVG timeline strip spanning the catalog window:
 *  - Real solar day/night shading computed from solar elevation (`sunElevationDeg`)
 *  - DST-safe local midnights & labels in `selectedPlace.tz`
 *  - Verdict lanes: ◆ BOOM (sonic_boom + likely_boom), ◎ QUAKE, ○ OTHER
 *  - Honest FLOOR lane: real trigger ticks for loaded day bundles + explicit unloaded-day indicator
 *  - Monthly coverage uptime band driven by Zone C `coverageByKey` (`--warn` on degraded days)
 *  - Publishes desktop height to `store.uiInsets.bottom` & `--timeline-h` so `freeRect()` & BR HUD clear it
 *
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { machLabel } from '@/data/interpretation'
import type { CatalogEventSummary, CatalogIndex } from '@/data/types'
import { clamp, MS_PER_DAY, sunElevationDeg } from '@/lib/geo'
import { isStacked } from '@/lib/layout'
import { fmtLocalClock, fmtLocalDayShort, localMidnightsInRange, zoneAbbr } from '@/lib/time'
import { filterCatalogEvents, useApp } from '@/state/store'
import { cx, Glyph, palette, VERDICT_META } from '@/ui/system'
import s from './Timeline.module.css'

const SUN_STEP_MS = 20 * 60_000

function daylightFactor(elevDeg: number): number {
  return clamp((elevDeg + 6) / 12, 0, 1)
}

function laneYFrac(v: CatalogEventSummary['verdict']): number {
  switch (v) {
    case 'sonic_boom':
    case 'likely_boom':
      return 0.2
    case 'earthquake':
      return 0.5
    case 'unresolved':
    case 'not_a_boom':
      return 0.7
  }
}

/** Prefer exact owner-day boundaries. Older catalogs carry only inclusive UTC labels. */
export function catalogWindow(catalog: CatalogIndex | null) {
  if (catalog) {
    const first = catalog.days[0], last = catalog.days.at(-1)
    const start = first?.day === catalog.window_start_day ? first.day_start_utc : undefined
    const t0 = Date.parse(start ?? `${catalog.window_start_day}T00:00:00Z`)
    const end = last?.day === catalog.window_end_day ? last.day_end_utc : undefined
    const t1 = end ? Date.parse(end) : Date.parse(`${catalog.window_end_day}T00:00:00Z`) + MS_PER_DAY
    if (Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0) return { t0, t1 }
  }
  const t1 = Date.now()
  return { t0: t1 - 7 * MS_PER_DAY, t1 }
}

export function regionIncludes(selected: string, region: string) {
  return !selected || selected === 'all' || selected === region
}

export function coverageStatus(frac: number | null) {
  if (frac == null) return 'unknown'
  return frac >= 0.85 ? 'healthy' : 'degraded'
}

export function Timeline() {
  const catalog = useApp((st) => st.catalog)
  const survey = useApp((st) => st.snapshot?.week.days[0]?.survey)
  const bundles = useApp((st) => st.bundlesByRelPath)
  const coverageByKey = useApp((st) => st.coverageByKey)
  const selectedPlace = useApp((st) => st.selectedPlace)
  const orbital = !!survey && selectedPlace.id==='all'
  const verdictFilter = useApp((st) => st.verdictFilter)
  const searchText = useApp((st) => st.searchText)
  const selectedEventId = useApp((st) => st.selectedEventId)
  const openEvent = useApp((st) => st.openEvent)

  const dockRef = useRef<HTMLElement>(null)
  const plotRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hover, setHover] = useState<{ ev: CatalogEventSummary; x: number } | null>(null)

  // Publish desktop bottom inset & --timeline-h CSS var so camera framing & BR HUD clear the dock
  useEffect(() => {
    const el = dockRef.current
    if (!el) return
    const update = () => {
      if (isStacked(window.innerWidth, window.innerHeight)) {
        document.documentElement.style.removeProperty('--timeline-h')
        return
      }
      const rect = el.getBoundingClientRect()
      if (rect.height > 0) {
        useApp.getState().setUiInsets({ bottom: rect.height + 16 })
        document.documentElement.style.setProperty('--timeline-h', `${Math.round(rect.height)}px`)
      }
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener('resize', update)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', update)
      document.documentElement.style.removeProperty('--timeline-h')
      if (!isStacked(window.innerWidth, window.innerHeight)) {
        useApp.getState().setUiInsets({ bottom: 0 })
      }
    }
  }, [])

  useLayoutEffect(() => {
    const el = plotRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const r = entries[entries.length - 1].contentRect
      setSize((cur) => (Math.abs(cur.w - r.width) < 0.5 && Math.abs(cur.h - r.height) < 0.5 ? cur : { w: r.width, h: r.height }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const events = useMemo(
    () => (catalog ? filterCatalogEvents(catalog.events, selectedPlace, verdictFilter, searchText) : []),
    [catalog, selectedPlace, verdictFilter, searchText],
  )

  const windowRange = useMemo(() => survey
    ? {t0: Date.parse(survey.first), t1: Date.parse(survey.through)}
    : catalogWindow(catalog), [catalog, survey])

  const span = Math.max(1, windowRange.t1 - windowRange.t0)
  const tz = selectedPlace.tz
  const tzShort = zoneAbbr(windowRange.t1, tz)

  // Real local solar day/night bands + DST-safe midnight ticks + coverage strip + honest floor + glyphs
  const svgData = useMemo(() => {
    if (!size.w || !size.h) return null
    const { w, h } = size
    const { t0, t1 } = windowRange
    const X = (ms: number) => ((ms - t0) / span) * w
    const f = (n: number) => n.toFixed(1)

    // 1. Batched daylight bands
    const sunBuckets = new Map<number, string[]>()
    const steps = Math.min(800, Math.max(24, Math.ceil(span / SUN_STEP_MS)))
    const dt = span / steps
    for (let i = 0; !orbital && i < steps; i++) {
      const tm = t0 + (i + 0.5) * dt
      const elev = sunElevationDeg(selectedPlace.lat, selectedPlace.lon, tm)
      const d = daylightFactor(elev)
      const q = Math.round(d * 8)
      if (q <= 0) continue
      const x0 = X(t0 + i * dt)
      const x1 = X(t0 + (i + 1) * dt)
      const seg = `M${f(x0)} 0H${f(x1 + 0.4)}V${f(h)}H${f(x0)}Z`
      const arr = sunBuckets.get(q)
      if (arr) arr.push(seg)
      else sunBuckets.set(q, [seg])
    }

    // 2. DST-safe local midnight day boundaries
    const midnights = survey ? [] : localMidnightsInRange(t0, t1, tz)
    const dayLines: string[] = []
    const dayLabels: Array<{ x: number; label: string; key: string }> = []
    if (survey) {
      const minutes = span / 60000
      const step = [1, 5, 10, 15, 30, 60, 120].find(n=>minutes/n<=Math.max(2,w/82)) ?? 180
      const clock = new Intl.DateTimeFormat('en-GB',{timeZone:tz,hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
      for(let t=Math.ceil(t0/(step*60000))*step*60000;t<t1;t+=step*60000){
        const x=X(t)
        dayLines.push(`M${f(x)} 0V${f(h)}`)
        if(x<w-48) dayLabels.push({x,key:String(t),label:clock.format(t)})
      }
    }
    const stepDays = midnights.length > 20 ? Math.ceil(midnights.length / 10) : 1
    for (let i = 0; i < midnights.length; i++) {
      const m = midnights[i]
      const x = X(m.ms)
      dayLines.push(`M${f(x)} 0V${f(h)}`)
      if (i % stepDays === 0 && x < w - 55) {
        dayLabels.push({
          x,
          key: String(m.ms),
          label: m.label,
        })
      }
    }

    // 3. Honest FLOOR lane: trigger ticks for loaded bundles + explicit unloaded-day indicator
    const loadedDays = new Set<string>()
    const triggerTicks: string[] = []
    const floorTop = h * 0.81
    const floorBot = h * 0.91
    for (const [path, bundle] of Object.entries(bundles)) {
      loadedDays.add(path)
      const dayStart = Date.parse(bundle.day_start_utc)
      if (!Number.isFinite(dayStart)) continue
      for (let i = 0; i < bundle.trigger_times_rel_s.length; i++) {
        const ms = dayStart + bundle.trigger_times_rel_s[i] * 1000
        if (ms < t0 || ms >= t1) continue
        const x = X(ms)
        triggerTicks.push(`M${f(x)} ${f(floorTop)}V${f(floorBot)}`)
      }
    }

    // Keep partition labels separate from the UTC times of the actual bundle.
    const unloadedFloor: string[] = []
    const floorMidY = (floorTop + floorBot) * 0.5
    const catalogDays = catalog?.days ?? []
    const dayStarts = new Map<string, number>()
    for (const d of catalogDays) {
      const start = Date.parse(d.day_start_utc ?? bundles[d.bundle_rel_path]?.day_start_utc ?? `${d.day}T00:00:00Z`)
      dayStarts.set(`${d.region}:${d.day}`, start)
      if (survey || loadedDays.has(d.bundle_rel_path)) continue
      const ds0 = Math.max(t0, start)
      const ds1 = Math.min(t1, d.day_end_utc ? Date.parse(d.day_end_utc) : start + MS_PER_DAY)
      if (ds1 <= ds0) continue
      unloadedFloor.push(`M${f(X(ds0))} ${f(floorMidY)}H${f(X(ds1))}`)
    }

    // 4. Coverage uptime strip (P2 #17) from Zone C coverageByKey
    const covUnknown: string[] = []
    const covHealthy: string[] = []
    const covDegraded: string[] = []
    const covTop = h * 0.94
    const covBot = h * 0.99
    if (survey) {
      const midnight = Date.parse(survey.first.slice(0,10)+'T00:00:00Z')
      for(const [a,b] of survey.windows) {
        const left = f(X(Math.max(t0,midnight+a*60000)))
        const right = f(X(Math.min(t1,midnight+b*60000)))
        covHealthy.push(`M${left} ${f(floorMidY-2)}H${right}V${f(floorMidY+2)}H${left}Z`)
      }
    }
    const uptimeByDay = new Map<number, { sum: number; n: number }>()
    for (const cov of Object.values(coverageByKey)) {
      if (!regionIncludes(selectedPlace.region, cov.region)) continue
      for (const cd of cov.days) {
        const start = dayStarts.get(`${cov.region}:${cd.day}`) ?? Date.parse(`${cd.day}T00:00:00Z`)
        const acc = uptimeByDay.get(start) ?? { sum: 0, n: 0 }
        if (cd.median_uptime_frac != null) {
          acc.sum += cd.median_uptime_frac
          acc.n += 1
        }
        uptimeByDay.set(start, acc)
      }
    }
    for (const [start, acc] of uptimeByDay) {
      const ds0 = Math.max(t0, start)
      const ds1 = Math.min(t1, start + MS_PER_DAY)
      if (ds1 <= ds0) continue
      const rect = `M${f(X(ds0))} ${f(covTop)}H${f(X(ds1))}V${f(covBot)}H${f(X(ds0))}Z`
      const status = coverageStatus(acc.n ? acc.sum / acc.n : null)
      if (status === 'unknown') covUnknown.push(rect)
      else if (status === 'healthy') covHealthy.push(rect)
      else covDegraded.push(rect)
    }

    // 5. Batched event marks & stems
    const boomStems: string[] = []
    const boomFilled: string[] = []
    const boomOutline: string[] = []
    const quakeRings: string[] = []
    const quakeDots: string[] = []
    const otherCircles: string[] = []

    const positioned: Array<{ ev: CatalogEventSummary; x: number; y: number }> = []
    for (const ev of events) {
      const ms = Date.parse(ev.t_utc)
      if (!Number.isFinite(ms) || ms < t0 || ms >= t1) continue
      const x = X(ms)
      const y = h * laneYFrac(ev.verdict)
      positioned.push({ ev, x, y })
      if (ev.verdict === 'sonic_boom') {
        boomStems.push(`M${f(x)} ${f(y + 5)}V${f(h * 0.4)}`)
        boomFilled.push(`M${f(x)} ${f(y - 5.2)}L${f(x + 5.2)} ${f(y)}L${f(x)} ${f(y + 5.2)}L${f(x - 5.2)} ${f(y)}Z`)
      } else if (ev.verdict === 'likely_boom') {
        boomStems.push(`M${f(x)} ${f(y + 5)}V${f(h * 0.4)}`)
        boomOutline.push(`M${f(x)} ${f(y - 5)}L${f(x + 5)} ${f(y)}L${f(x)} ${f(y + 5)}L${f(x - 5)} ${f(y)}Z`)
      } else if (ev.verdict === 'earthquake') {
        quakeRings.push(`M${f(x - 4.5)} ${f(y)}a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0`)
        quakeDots.push(`M${f(x - 1.4)} ${f(y)}a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0`)
      } else {
        otherCircles.push(`M${f(x - 4)} ${f(y)}a4 4 0 1 0 8 0a4 4 0 1 0 -8 0`)
      }
    }

    return {
      sunBuckets: [...sunBuckets.entries()],
      dayLines: dayLines.join(''),
      dayLabels,
      triggerTicks: triggerTicks.join(''),
      unloadedFloor: unloadedFloor.join(''),
      loadedDaysCount: loadedDays.size,
      totalDaysCount: catalogDays.length,
      covUnknown: covUnknown.join(''),
      covHealthy: covHealthy.join(''),
      covDegraded: covDegraded.join(''),
      boomStems: boomStems.join(''),
      boomFilled: boomFilled.join(''),
      boomOutline: boomOutline.join(''),
      quakeRings: quakeRings.join(''),
      quakeDots: quakeDots.join(''),
      otherCircles: otherCircles.join(''),
      positioned,
      seps: `M0 ${f(h * 0.4)}H${f(w)}M0 ${f(h * 0.6)}H${f(w)}M0 ${f(h * 0.79)}H${f(w)}`,
    }
  }, [size, survey, orbital, windowRange, span, selectedPlace.lat, selectedPlace.lon, selectedPlace.region, tz, bundles, catalog, coverageByKey, events])

  const counts = useMemo(() => {
    let boom = 0
    let quake = 0
    let other = 0
    for (const e of events) {
      if (e.verdict === 'sonic_boom' || e.verdict === 'likely_boom') boom++
      else if (e.verdict === 'earthquake') quake++
      else other++
    }
    return { boom, quake, other }
  }, [events])

  const selectedX = useMemo(() => {
    if (!selectedEventId || !size.w) return null
    const ev = events.find(e => e.id === selectedEventId || e.relatedFits?.includes(selectedEventId))
    if (!ev) return null
    const ms = Date.parse(ev.t_utc)
    if (!Number.isFinite(ms)) return null
    return ((ms - windowRange.t0) / span) * size.w
  }, [selectedEventId, events, size.w, windowRange.t0, span])

  const findNearest = (clientX: number, clientY: number) => {
    const el = plotRef.current
    if (!el || !svgData) return null
    const rect = el.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    let best: { ev: CatalogEventSummary; x: number; d: number } | null = null
    for (const item of svgData.positioned) {
      const d = Math.hypot((item.x - x) * 0.85, (item.y - y) * 0.6)
      if (d < 26 && (!best || d < best.d)) {
        best = { ev: item.ev, x: item.x, d }
      }
    }
    return best ? { ev: best.ev, x: best.x } : null
  }

  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    setHover(findNearest(e.clientX, e.clientY))
  }

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const hit = findNearest(e.clientX, e.clientY)
    if (hit) void openEvent(hit.ev.id)
  }

  return (
    <section ref={dockRef} className={s.dock} aria-label="Event timeline">
      <div className={s.head}>
        <div className={s.headLeft}>
          {verdictFilter === 'all' ? <span className={s.idx}>00</span> :
            <span className={s.filtered} role="status">FILTER · {verdictFilter.toUpperCase()}</span>}
          <span>/</span>
          <span>
            TIMELINE · {tz.toUpperCase()}{tzShort===tz?'':' ('+tzShort+')'}
          </span>
        </div>
        <div className={s.legend}>
          {!orbital && <span className={s.legendItem}>
            <span className={s.daySwatch} /> DAYLIGHT
          </span>}
          <span className={s.legendItem}>
            <span className={s.covSwatch} /> {survey?"SAMPLED":"UPTIME"}
          </span>
          <span className={s.legendItem}>
            <Glyph name="sonic_boom" size={10} color="var(--signal)" /> BOOM
          </span>
          <span className={s.legendItem}>
            <Glyph name="earthquake" size={10} color="var(--ice)" /> QUAKE
          </span>
        </div>
      </div>

      <div className={s.body}>
        <div className={s.lanes} aria-hidden="true">
          <div className={cx(s.laneLabel, s.laneBoom)}>
            <Glyph name="sonic_boom" size={10} color="var(--signal)" />
            <span className={s.laneWord}>BOOM</span>
            <span className={s.laneCount}>{counts.boom}</span>
          </div>
          <div className={cx(s.laneLabel, s.laneQuake)}>
            <Glyph name="earthquake" size={10} color="var(--ice)" />
            <span className={s.laneWord}>SEISMIC</span>
            <span className={s.laneCount}>{counts.quake}</span>
          </div>
          <div className={cx(s.laneLabel, s.laneOther)}>
            <Glyph name="not_a_boom" size={10} color="var(--bone-3)" />
            <span className={s.laneWord}>OTHER</span>
            <span className={s.laneCount}>{counts.other}</span>
          </div>
          <div
            className={cx(s.laneLabel, s.laneFloor)}
            title={survey?"Recorded intervals across the network. Coverage varies by site.":"Regional sensor uptime. Coverage varies by site."}
          >
            <Glyph name="station" size={10} color="var(--bone-3)" />
            <span className={s.laneWord}>{survey?"SAMPLED":"UPTIME"}</span>
          </div>
        </div>

        <div className={s.plotWrap}>
          <div
            ref={plotRef}
            className={s.plot}
            onMouseMove={onMove}
            onMouseLeave={() => setHover(null)}
            onClick={onClick}
          >
            {svgData ? (
              <svg className={s.svg} viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none">
                {svgData.sunBuckets.map(([q, segs]) => (
                  <path key={q} d={segs.join('')} fill={`rgba(236,232,224,${((q / 8) * 0.08).toFixed(4)})`} />
                ))}
                <path d={svgData.seps} stroke="rgba(236,232,224,0.08)" strokeWidth="1" shapeRendering="crispEdges" />
                <path d={svgData.dayLines} stroke="rgba(236,232,224,0.16)" strokeWidth="1" shapeRendering="crispEdges" />
                {svgData.unloadedFloor ? (
                  <path
                    d={svgData.unloadedFloor}
                    stroke="rgba(236,232,224,0.16)"
                    strokeWidth="1"
                    strokeDasharray="2 4"
                    shapeRendering="crispEdges"
                  />
                ) : null}
                {svgData.triggerTicks ? (
                  <path d={svgData.triggerTicks} stroke="rgba(236,232,224,0.24)" strokeWidth="1" shapeRendering="crispEdges" />
                ) : null}
                {svgData.covUnknown ? <path d={svgData.covUnknown} fill="rgba(236,232,224,0.12)"><title>Uptime unknown</title></path> : null}
                {svgData.covHealthy ? <path d={svgData.covHealthy} fill="rgba(169,199,211,0.34)" /> : null}
                {svgData.covDegraded ? <path d={svgData.covDegraded} fill="rgba(232,197,71,0.72)" /> : null}
                {svgData.boomStems ? (
                  <path d={svgData.boomStems} stroke="rgba(255,106,26,0.45)" strokeWidth="1" shapeRendering="crispEdges" />
                ) : null}
                {svgData.boomFilled ? <path d={svgData.boomFilled} fill={palette.signal} /> : null}
                {svgData.boomOutline ? (
                  <path d={svgData.boomOutline} fill="none" stroke={palette.signal} strokeWidth="1.2" />
                ) : null}
                {svgData.quakeRings ? (
                  <path d={svgData.quakeRings} fill="none" stroke={palette.ice} strokeWidth="1.1" />
                ) : null}
                {svgData.quakeDots ? <path d={svgData.quakeDots} fill={palette.ice} /> : null}
                {svgData.otherCircles ? (
                  <path d={svgData.otherCircles} fill="none" stroke="rgba(236,232,224,0.68)" strokeWidth="1.1" />
                ) : null}
              </svg>
            ) : null}

            {selectedX !== null ? (
              <div className={s.selLine} style={{ transform: `translateX(${selectedX.toFixed(1)}px)` }} />
            ) : null}

            {hover ? (
              <>
                <div className={s.hoverLine} style={{ transform: `translateX(${hover.x.toFixed(1)}px)` }} />
                <div
                  className={s.tip}
                  style={{
                    left: `${clamp(hover.x, 96, Math.max(96, size.w - 110)).toFixed(1)}px`,
                    transform: 'translateX(-50%)',
                  }}
                >
                  <div className={s.tipHead}>
                    <Glyph
                      name={VERDICT_META[hover.ev.verdict].glyph}
                      size={12}
                      color={VERDICT_META[hover.ev.verdict].colorVar}
                    />
                    <span>{VERDICT_META[hover.ev.verdict].title}</span>
                  </div>
                  <span>
                    {fmtLocalDayShort(hover.ev.t_utc, tz)} · {fmtLocalClock(hover.ev.t_utc, tz, true)}
                  </span>
                  <span>
                    {hover.ev.verdict === 'sonic_boom' || hover.ev.verdict === 'likely_boom'
                      ? `MACH ${machLabel(hover.ev)} · ${hover.ev.n_picks} PICKS · LLR ${hover.ev.llr.toFixed(1)}`
                      : `${VERDICT_META[hover.ev.verdict].shortLabel} · ${hover.ev.n_picks} PICKS`}
                  </span>
                </div>
              </>
            ) : null}
          </div>

          <div className={s.axis} aria-hidden="true">
            {svgData?.dayLabels.map((d) => (
              <span key={d.key} className={s.dayMark} style={{ left: `${d.x.toFixed(1)}px` }}>
                {d.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
