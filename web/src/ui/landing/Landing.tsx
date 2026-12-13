import { archiveInfo, browseArchive, browseContinent, search, useFeed } from '@/data/feed'
import { continent } from '@/data/continental'
import { isCandidate, machLabel } from '@/data/interpretation'
import { addressMatches, browserPosition, localInstants } from '@/data/local'
import type { NamedPlace } from '@/data/places'
import { DataCredit } from '@/ui/system/DataCredit'
/**
 * Landing console: "Something shook *you* this week."
 * Instant place/region filter chips, baseline-hairline search box, direct jump to latest sonic boom,
 * and ResizeObserver-measured insets so the orbital North America globe frames cleanly beside the column.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { matchPlaceQuery, PRESET_PLACES, timeZoneForRegion } from '@/data/places'
import { compassLabel } from '@/lib/geo'
import { isStacked } from '@/lib/layout'
import { fmtLocalClock, fmtLocalDayShort } from '@/lib/time'
import { useApp } from '@/state/store'
import { Glyph, Label } from '@/ui/system'
import s from './Landing.module.css'

export function Landing() {
  const bootError = useApp((st) => st.bootError)
  const catalog = useApp((st) => st.catalog)
  const seismicOnly = useApp(st => st.snapshot?.kind === 'public' && st.snapshot.week.days.at(-1)?.coverage?.n_pressure_live === 0)
  const na=useFeed(st=>st.head?.status.northAmerica)
  const feedError = useFeed(st=>st.error)
  const openEvent = useApp((st) => st.openEvent)
  const setSearchText = useApp((st) => st.setSearchText)

  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const columnRef = useRef<HTMLDivElement>(null)

  // Publish covered left (desktop) or bottom (stacked) inset so freeRect() centers orbital North America cleanly
  useEffect(() => {
    const el = columnRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      if (isStacked(window.innerWidth, window.innerHeight)) {
        document.documentElement.style.setProperty('--panel-height', rect.height+'px')
        useApp.getState().setUiInsets({ left: 0, bottom: rect.height })
      } else {
        useApp.getState().setUiInsets({ left: rect.right, bottom: 0 })
      }
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener('resize', update)
    return () => {
      ro.disconnect()
      document.documentElement.style.removeProperty('--panel-height')
      window.removeEventListener('resize', update)
      useApp.getState().setUiInsets({ left: 0, bottom: 0 })
    }
  }, [])

  const latestBoom = catalog?.events.filter(e => !e.groupedUnder && isCandidate(e)).sort((a,b) => Date.parse(b.t_utc)-Date.parse(a.t_utc))[0] ?? null
  const latestTz = latestBoom ? timeZoneForRegion(latestBoom.region) : 'America/Phoenix'

  const [when,setWhen]=useState('')
  const timeInput = useRef<HTMLInputElement>(null)
  // A continent has no single civil time. Prefer a recognized place, otherwise name the browser zone.
  const surveyZone = matchPlaceQuery(query)?.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const [message,setMessage]=useState('')
  const [options,setOptions]=useState<NamedPlace[]>([])
  const [ambiguous,setAmbiguous]=useState<{place:NamedPlace;times:number[]}|null>(null)
  const attempt=useRef<AbortController|null>(null)
  useEffect(()=>()=>attempt.current?.abort(),[])
  function reset() {
    attempt.current?.abort()
    setOptions([]); setMessage(''); setAmbiguous(null)
    useFeed.setState({error:''})
  }
  function choose(place:NamedPlace, fixed?:number) {
    reset()
    if (timeInput.current && !timeInput.current.validity.valid)
      return setMessage('Enter a valid local date and time or clear the time field.')
    const times=when?localInstants(when,place.tz):[Date.now()]
    if (times.length===0) return setMessage('That time does not exist in '+place.tz+'. Choose another time.')
    if (times.length>1 && fixed==null) return setAmbiguous({place,times})
    setSearchText('')
    const requested = place.id === 'all' && !when ? undefined : fixed ?? times[0]
    if (place.region === 'na' && place.id === 'all')
      void browseContinent({...continent, tz: place.tz, when:requested})
    else void search({...place,when:requested})
  }
  async function lookup(gps:boolean) {
    reset()
    const controller=new AbortController()
    attempt.current=controller
    try {
      setMessage(gps?'Waiting for location permission…':'Looking up the address…')
      if(gps) {
        const place=await browserPosition()
        if(!controller.signal.aborted) choose(place)
      } else {
        const matches=await addressMatches(query.trim(),AbortSignal.any([controller.signal,AbortSignal.timeout(6500)]))
        if(!controller.signal.aborted) {
          setOptions(matches)
          setMessage(matches.length?'Check the location before selecting it.':'No match found. Try coordinates or drop a pin.')
        }
      }
    } catch {
      if(!controller.signal.aborted) setMessage(gps?'Location unavailable. Enter a place or drop a pin.':'Address search unavailable. Try coordinates or drop a pin.')
    }
  }
  const onSubmit = (ev: FormEvent) => {
    ev.preventDefault()
    if (!query.trim()) return setMessage('Enter a place or use your location.')
    const matched = matchPlaceQuery(query)
    if (matched) choose(matched)
    else void lookup(false)
  }

  return (
    <section className={s.landing} aria-label="Sonic boom search">
      <div ref={columnRef} className={s.column}>
        <div className={s.content}>
          <div className={s.kicker}>
            <span className={s.kickerRule} />
            <span>
              {catalog && archiveInfo ? `ARCHIVE · ${archiveInfo.first} → ${archiveInfo.last}` : catalog ? `${catalog.window_start_day} → ${catalog.window_end_day} MST` : 'INFRASOUND & SEISMIC ARRAY'}
            </span>
          </div>

          <h1 className={s.headline}>
            <span>What was</span>
            <span>that <em className={s.accent}>boom?</em></span>
          </h1>

          <p className={s.sub}>
            {bootError ? 'Observations are unavailable. Reload to try again.' :
              seismicOnly ? 'The Southwest feed has seismic readings only. A local boom may go undetected.' :
              'Find recent detections by location. Explore the estimated path and what nearby stations recorded.'}
          </p>

          <form className={s.searchForm} onSubmit={onSubmit}>
            <Glyph name="search" size={14} color="var(--bone-3)" />
            <input
              ref={inputRef}
              id="boom-search-input"
              className={s.searchInput}
              type="text"
              value={query}
              onChange={(e) => {reset();setQuery(e.target.value)}}
              placeholder="City, street address or coordinates"
              aria-label="Search place, address or coordinates"
            />
            <button type="submit" className={s.searchGo} aria-label="Search">
              <Glyph name="arrow-right" size={14} />
            </button>
          </form>

          <div className={s.when}>
            <label>WHEN <input ref={timeInput} type="datetime-local" aria-label="Local date and time" value={when}
              onChange={e=>{reset();setWhen(e.target.value)}} /></label>
            <button type="button" onClick={()=>{reset();setWhen('')}}>{when?'Reset to now':'Just now'}</button>
            <button type="button" onClick={()=>void lookup(true)}>Use my location</button>
          </div>
          <div className={s.note}>
            Enter local time at the place. {na && when && <>North America uses {surveyZone}. </>}You can also tap the globe. Unmatched text goes to Photon on submit.
            {' '}<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
          </div>
          {(message||feedError) && <p className={s.feedback} role="status">{message||feedError}</p>}
          {options.length>0 && <div className={s.options}>{options.map((p,i)=>
            <button key={i} type="button" onClick={()=>choose(p)}>{p.name} · {p.tz}</button>)}</div>}
          {ambiguous && <div className={s.options}>That hour occurs twice. Choose a time.
            {ambiguous.times.map(t=><button key={t} onClick={()=>choose(ambiguous.place,t)}>{new Date(t).toUTCString()}</button>)}
          </div>}

          <div className={s.chipsWrap}>
            <Label>JUMP TO PLACE OR REGION</Label>
            <div className={s.chips}>
              {na && <button type="button" className={s.chip} onClick={()=>choose({...continent, tz:surveyZone})}>North America</button>}
              {PRESET_PLACES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={s.chip}
                  onClick={() => {
                    choose(p)
                  }}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          {!latestBoom && catalog && <button className={s.latestCallout} onClick={()=>void browseArchive(true)}>
            <span className={s.latestMeta}>
              <span className={s.latestTop}>{archiveInfo ? 'Explore '+archiveInfo.count+' detections' : 'Explore earlier detections'}</span>
              <span className={s.latestSub}>{archiveInfo ? archiveInfo.start+' → '+archiveInfo.end+' · Latest active week' : 'Open the most recent archive with events'}</span>
            </span>
          </button>}
          {latestBoom ? (
            <button
              type="button"
              className={s.latestCallout}
              onClick={() => void openEvent(latestBoom.id)}
              aria-label={`Inspect latest boom candidate, Mach ${machLabel(latestBoom)} on ${fmtLocalDayShort(latestBoom.t_utc, latestTz)}`}
            >
              <div className={s.latestMeta}>
                <span className={s.latestTop}>
                  <Glyph name="sonic_boom" size={12} color="var(--signal)" />
                  LATEST BOOM CANDIDATE · MACH {machLabel(latestBoom)}
                </span>
                <span className={s.latestSub}>
                  {fmtLocalDayShort(latestBoom.t_utc, latestTz)} {fmtLocalClock(latestBoom.t_utc, latestTz, false)} ·
                  HDG {Math.round(latestBoom.heading_deg)}
                  <span data-unit>°</span> {compassLabel(latestBoom.heading_deg)} · {latestBoom.n_picks} PICKS
                </span>
              </div>
              <Glyph name="arrow-right" size={14} color="var(--bone-2)" />
            </button>
          ) : null}
          {archiveInfo && catalog && <button type="button" className={s.archiveLink} onClick={()=>void browseArchive()}>
            Browse {archiveInfo.events} Southwest events · {archiveInfo.days} days <Glyph name="arrow-right" size={14} />
          </button>}
          <DataCredit />
        </div>
      </div>
    </section>
  )
}
