import { machLabel } from '@/data/interpretation'
import { atAnchor, coordinates } from '@/data/continental'
import { ContinentalPanel } from './ContinentalPanel'
import { archiveInfo, browseArchive, browseContinent, search, useFeed } from '@/data/feed'
import { ProgressPanel } from './Progress'
import { arrivalLabel } from '@/data/local'
import { DataCredit } from '@/ui/system/DataCredit'
/**
 * Place/Region event catalog list inside the right-docked Sheet.
 */
import { useMemo } from 'react'
import { PRESET_PLACES } from '@/data/places'
import { compassLabel, haversineKm } from '@/lib/geo'
import { fmtLocalClock, fmtLocalDayShort, fmtUtcTime } from '@/lib/time'
import { filterCatalogEvents, useApp, type VerdictFilter } from '@/state/store'
import { Button, cx, Glyph, Readout, Rule, Tag, VERDICT_META } from '@/ui/system'
import s from './EventList.module.css'

const surveyPlaces = [...PRESET_PLACES].sort((a,b) => Number(b.id === 'all') - Number(a.id === 'all'))

const FILTERS: Array<{ id: VerdictFilter; label: string }> = [
  { id: 'all', label: 'ALL' },
  { id: 'booms', label: 'BOOMS' },
  { id: 'quakes', label: 'QUAKES' },
  { id: 'other', label: 'OTHER' },
]

export function EventList() {
  const catalog = useApp((st) => st.catalog)
  const selectedPlace = useApp((st) => st.selectedPlace)
  const verdictFilter = useApp((st) => st.verdictFilter)
  const searchText = useApp((st) => st.searchText)
  const setVerdictFilter = useApp((st) => st.setVerdictFilter)
  const openEvent = useApp((st) => st.openEvent)
  const backToLanding = useApp((st) => st.backToLanding)

  const placeEvents = useMemo(
    () => (catalog ? filterCatalogEvents(catalog.events, selectedPlace, 'all', searchText) : []),
    [catalog, selectedPlace, searchText],
  )

  const filtered = useMemo(() => {
    const base = catalog ? filterCatalogEvents(catalog.events, selectedPlace, verdictFilter, searchText) : []
    return base
  }, [catalog, selectedPlace, verdictFilter, searchText])

  const counts = useMemo(() => {
    let sonic = 0
    let likely = 0
    let quake = 0
    let other = 0
    let unresolved = 0
    for (const e of placeEvents) {
      if (e.verdict === 'sonic_boom') sonic++
      else if (e.verdict === 'likely_boom') likely++
      else if (e.verdict === 'earthquake') quake++
      else if (e.verdict === 'unresolved') unresolved++
      else other++
    }
    return { sonic, likely, quake, other, unresolved, totalBooms: sonic + likely }
  }, [placeEvents])

  const na=useFeed(s=>s.head?.status.northAmerica)
  const surveying=catalog?.regions[0]==='na'
  const archiveError=useFeed(s=>s.error)
  const daysLabel = catalog ? `${catalog.total_days} days` : '7 days'

  return (
    <div className={cx(s.panel, surveying && s.survey)}>
      <div className={s.topBar}>
        <Button variant="ghost" size="sm" onClick={backToLanding}>
          <Glyph name="arrow-left" size={12} /> OVERVIEW
        </Button>
        <span className={s.windowLine}>
          {surveying ? 'PRELIMINARY · UTC' : catalog ? `${catalog.window_start_day} → ${catalog.window_end_day}` : '—'}
        </span>
      </div>

      <div className={s.placeChips} role="group" aria-label="Filter by place">
        {na && <button type="button" className={cx(s.placeChip,surveying&&s.placeChipActive)} onClick={()=>void browseContinent()}>North America</button>}
        {(surveying ? surveyPlaces : PRESET_PLACES).map((p) => (
          <button
            key={p.id}
            type="button"
            className={cx(s.placeChip, !surveying && selectedPlace.id === p.id && s.placeChipActive)}
            onClick={() => {
              if (p.id==='all' && archiveInfo) void browseArchive()
              else if (selectedPlace.when==null && catalog && catalog.total_days>7) useApp.getState().selectPlace(p)
              else void search({...p,when:selectedPlace.when})
            }}
          >
            {surveying && p.id==='all' ? 'Southwest archive' : p.name}
          </button>
        ))}
      </div>

      {surveying ? <ContinentalPanel /> : <ProgressPanel events={placeEvents} />}
      {!surveying && archiveInfo && catalog && catalog.total_days<archiveInfo.days && <Button variant="ghost" size="sm" onClick={()=>void browseArchive()}>
        BROWSE ALL {archiveInfo.events} ARCHIVED EVENTS · {archiveInfo.days} DAYS
      </Button>}
      {archiveError && <p role="status">{archiveError}</p>}
      {surveying ? (
        <div className={s.sampleSummary}>
          <h2>{counts.totalBooms} boom {counts.totalBooms === 1 ? 'candidate' : 'candidates'}</h2>
          <span>{counts.unresolved} unresolved · {counts.quake} seismic · {counts.other} point acoustic</span>
        </div>
      ) : <>
      <Rule index="01">IN THIS ARCHIVE</Rule>

      <h2 className={s.headline}>
        {catalog ? <>
          {counts.totalBooms} boom {counts.totalBooms === 1 ? 'candidate' : 'candidates'}{' '}
          {selectedPlace.id === 'all' ? 'across the array' : 'near ' + selectedPlace.name}{' '}
          in <em className={s.accent}>{daysLabel}</em> of observations.
        </> : 'Observations unavailable.'}
      </h2>

      <div className={s.grid2}>
        <div className={s.cell}>
          <Readout
            label="SONIC BOOMS"
            value={counts.sonic}
            size="lg"
            valueClassName={counts.sonic > 0 ? 't-signal' : undefined}
          />
        </div>
        <div className={s.cell}>
          <Readout label="LIKELY BOOMS" value={counts.likely} size="lg" />
        </div>
        <div className={s.cell}>
          <Readout
            label="SEISMIC"
            value={counts.quake}
            size="lg"
            valueClassName={counts.quake > 0 ? 't-ice' : undefined}
          />
        </div>
        <div className={s.cell}>
          <Readout label="OTHER" value={counts.other + counts.unresolved} size="lg" />
        </div>
      </div>

      <DataCredit />
      </>}
      {!surveying && <Rule index="02">EVENTS ({filtered.length})</Rule>}

      <div className={s.filters} role="tablist" aria-label="Filter by verdict">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={verdictFilter === f.id}
            className={cx(s.filterBtn, verdictFilter === f.id && s.filterActive)}
            onClick={() => setVerdictFilter(f.id)}
          >
            {f.label}{surveying && f.id === 'all' ? ` (${placeEvents.length})` : ''}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <p className={s.empty}>
          {surveying ? 'No listed events here. Choose another time window or view all North America.' : 'No listed results in this filter. Try “All Events” or switch verdict lane.'}
        </p>
      ) : (
        <div className={s.list}>
          {filtered.map((ev) => {
            const meta = VERDICT_META[ev.verdict]
            const isBoom = ev.verdict === 'sonic_boom' || ev.verdict === 'likely_boom'
            const distKm = Math.round(
              haversineKm(
                { lat: selectedPlace.lat, lon: selectedPlace.lon },
                { lat: ev.anchor_lat, lon: ev.anchor_lon },
              ),
            )
            const tz = atAnchor(ev,selectedPlace)
            const aria = `${meta.title}${ev.relatedFits ? ", "+ev.relatedFits.length+" related fits" : ""}, ${fmtLocalDayShort(ev.t_utc, tz)} ${fmtLocalClock(ev.t_utc, tz, false)}, ${ev.n_picks} picks${isBoom ? `, Mach ${machLabel(ev)}` : ''}`

            return (
              <button
                key={ev.id}
                type="button"
                className={s.row}
                aria-label={aria}
                onClick={() => void openEvent(ev.id)}
              >
                <div className={s.rowMain}>
                  <div className={s.rowTop}>
                    <Glyph name={meta.glyph} size={13} color={meta.colorVar} />
                    <span className={s.rowVerdict}>{meta.title}</span>
                    {ev.relatedFits && <Tag tone="default">{ev.relatedFits.length} FITS</Tag>}
                    {ev.corroboration_status === 'corroborated' ? <Tag tone="default">ADS-B</Tag> : null}
                  </div>
                  {surveying && <div className={s.rowTime}>{coordinates(ev)}</div>}
                  {selectedPlace.id !== 'all' && <div className={s.rowTime}>{arrivalLabel(ev,selectedPlace)}</div>}
                  <div className={s.rowTime}>
                    {fmtLocalDayShort(ev.t_utc, tz)} · {fmtLocalClock(ev.t_utc, tz, true)}{' '}
                    <span className="t-faint">({fmtUtcTime(Date.parse(ev.t_utc))} UTC)</span>
                  </div>
                  <div className={s.rowSpecs}>
                    {isBoom ? (
                      <>
                        MACH {machLabel(ev)} · HDG {Math.round(ev.heading_deg)}
                        <span data-unit>°</span> {compassLabel(ev.heading_deg)}{(!surveying || selectedPlace.id!=='all') && <> · {distKm} km</>} · {ev.n_picks} PICKS
                      </>
                    ) : (
                      <>
                        {ev.verdict==='unresolved' ? 'Experimental fit' : meta.title}{(!surveying || selectedPlace.id!=='all') && <> · {distKm} km</>} · {ev.n_picks} PICKS
                      </>
                    )}
                  </div>
                </div>
                <Glyph name="arrow-right" size={14} className={s.rowArrow} />
              </button>
            )
          })}
        </div>
      )}
      {surveying && <DataCredit />}
    </div>
  )
}
