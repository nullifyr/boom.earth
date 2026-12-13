/** Build the existing globe view models from an immutable, bounded regional packet. */
import { trackPoint, wavefront, type ArrivalModel } from './arrival.ts'
import { atFitLimit, groupFits, isCandidate, screen } from './interpretation.ts'
import type {
  CatalogEventSummary, CatalogIndex, CoverageDay, EventPick, MonthlyCoverage,
  PublishedEvent, StationKind, StationsDirectory, UncertaintyFan,
} from './types'

type PickRow = [string, string, StationKind, string, number, number, number, number, number, string, number, number, number | null]
export type EventRow = Pick<PublishedEvent, 'classification' | 'verdict' | 't_utc' | 'id' | 'atm_source' | 'mccc_pairs' |
  'heading_deg' | 'mach' | 'offset_km' | 'alt_km' | 'v_gnd_kms' | 'llr' | 'chi2' | 'delta_bic_best' |
  'offset_sigma_km' | 'alt_sigma_km' | 'mach_sigma' | 'heading_sigma_deg' | 'loo_max_resid_s'> & {
    anchor: [number, number]
    model?: ArrivalModel
    picks: PickRow[]
    clips?: Record<string, string>
    quiet: [string, number, number, number][]
  }
export interface Survey {
  reporting:number
  pressure:number
  first:string
  through:string
  hours:number
  windows:[number,number][]
  cells:[number,number,number,number,number][]
}
interface Day {
  survey?:Survey
  day: string; start: string; end: string; reporting: number; status: string
  coverage: CoverageDay | null; events: EventRow[]
}
export interface Week {
  schema: 'boom.week/1'
  kind: 'synthetic' | 'research' | 'public'
  region: string
  revision: number
  engine: string
  issued: string
  sites: [string, StationKind, number, number, number][]
  days: Day[]
}

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid regional snapshot')
}
const text = (x: unknown) => typeof x === 'string' && x.length > 0 && x.length <= 120
const count = (x: number) => Number.isSafeInteger(x) && x >= 0
const coord = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180
const time = (t: string) => text(t) && t.endsWith('Z') && Number.isFinite(Date.parse(t))
const kinds = ['seismic', 'pressure', 'other']
const status = ['preliminary', 'refined', 'sealed', 'gap']

export function parseWeek(body: string): Week {
  check(body.length <= 1048576)
  const w: Week = JSON.parse(body)
  check(w.schema === 'boom.week/1' && ['synthetic','research','public'].includes(w.kind))
  check(text(w.region) && text(w.engine) && count(w.revision) && time(w.issued))
  check(Array.isArray(w.sites) && w.sites.length <= 10000 && Array.isArray(w.days) && w.days.length && w.days.length <= 7)
  const sites = new Set<string>(), ids = new Set<string>()
  for (const [site,kind,lat,lon,h] of w.sites) {
    check(text(site) && !sites.has(site) && kinds.includes(kind) && coord(lat,lon) && Number.isFinite(h))
    sites.add(site)
  }
  let last = 0
  for (const d of w.days) {
    check(/^\d{4}-\d\d-\d\d$/.test(d.day) && time(d.start) && time(d.end) && status.includes(d.status) && count(d.reporting))
    check(Date.parse(d.end) - Date.parse(d.start) === 86400000 && (!last || Date.parse(d.start) === last))
    check(d.start.startsWith(d.day) && Array.isArray(d.events) && (d.status !== 'gap' || d.events.length === 0))
    last = Date.parse(d.end)
    if (d.survey) {
      const s=d.survey
      check(w.region==='na' && time(s.first) && time(s.through) && s.reporting===d.reporting && count(s.pressure) && s.pressure<=s.reporting)
      check(Number.isFinite(s.hours)&&s.hours>=0 && s.hours<=s.reporting*24+1)
      check(Array.isArray(s.windows) && s.windows.every(([a,b])=>count(a)&&count(b)&&a<b&&b<=1440))
      check(Array.isArray(s.cells) && s.cells.length<=10000 && s.cells.every(([y,x,n,p,h])=>coord(y,x)&&count(n)&&count(p)&&n>=p&&Number.isFinite(h)&&h>=0))
      check(s.cells.reduce((sum,c)=>sum+c[2],0)===s.reporting)
    }
    if (d.coverage !== null) {
      const c = d.coverage, f = c.median_uptime_frac
      check(c.day === d.day && [c.n_channels_live,c.n_pressure_live,c.n_seismic_live].every(count))
      check(f === null || (Number.isFinite(f) && f >= 0 && f <= 1))
    }
    for (const e of d.events) {
      check(ids.size < 2000 && typeof e.id === 'string' && /^[a-f0-9]{64}$/.test(e.id) && !ids.has(e.id))
      ids.add(e.id)
      check(time(e.t_utc) && Date.parse(e.t_utc) >= Date.parse(d.start) && Date.parse(e.t_utc) < last)
      check(coord(...e.anchor) && text(e.atm_source) && [e.heading_deg,e.mach,e.offset_km,e.alt_km,e.v_gnd_kms,e.llr,e.chi2,e.delta_bic_best].every(Number.isFinite))
      check([e.offset_sigma_km,e.alt_sigma_km,e.mach_sigma,e.heading_sigma_deg,e.loo_max_resid_s].every(v => v == null || Number.isFinite(v)))
      check(Array.isArray(e.picks) && Array.isArray(e.quiet) && e.picks.length <= 2000 && e.quiet.length <= 10000)
      for (const [n,site,k,phase,lat,lon,t,r,peak,unit,snr,dur,nu] of e.picks) {
        check(text(n) && sites.has(site) && kinds.includes(k) && text(phase) && coord(lat,lon) && text(unit))
        check([t,r,peak,snr,dur].every(Number.isFinite) && Math.abs(t) <= 86400 && (nu === null || Number.isFinite(nu)))
      }
      for (const [site,lat,lon,y] of e.quiet) check(sites.has(site) && coord(lat,lon) && Number.isFinite(y))
      if (e.clips != null) {
        check(typeof e.clips === 'object' && !Array.isArray(e.clips) && Object.keys(e.clips).length <= 3)
        for (const [name,key] of Object.entries(e.clips)) {
          check(e.picks.some(([n])=>n===name) && typeof key === 'string' && /^[0-9a-f]{64}$/.test(key))
          check(w.kind === 'synthetic' || /^(AM|CI)\./.test(name))
        }
      }
      const m = e.model
      if (e.classification === 'supersonic') {
        check(m && (e.verdict === 'sonic_boom' || e.verdict === 'likely_boom'))
        check(coord(m.origin[0],m.origin[1]) && [m.origin[2],m.heading,m.offset,m.altitude,m.speed,m.t0].every(Number.isFinite))
        check(m.speed > 0.15 && m.speed < 2 && m.altitude >= 5 && m.altitude <= 18 && Math.abs(m.offset) <= 300 && Math.abs(m.t0) <= 7200)
        check(Array.isArray(m.levels) && m.levels.length === Math.ceil(m.altitude * 2) + 1)
        for (const row of m.levels) check(row.length === 3 && row.every(Number.isFinite) && row[0] > 0.2 && row[0] < 0.5)
      } else {
        check(!m && ((e.classification === 'point_acoustic' && e.verdict === 'not_a_boom') ||
          (e.classification === 'seismic' && e.verdict === 'earthquake')))
      }
    }
  }
  return w
}

const linear = (a: number, b: number, n: number) => Array.from({ length: n }, (_, i) => a + (b-a)*i/(n-1))

// Display surface at a stated reference height. The point query always uses its own receiver height.
export function geometry(e: EventRow) {
  const m = e.model
  const z = m?.origin[2] ?? 0
  const fan: UncertaintyFan = { left_68: [], right_68: [], left_95: [], right_95: [] }
  const wf = m && wavefront(m, z)
  if (!m || !wf || wf.min >= 0 || wf.max <= 0) {
    return { track_pts: [{ lat:e.anchor[0], lon:e.anchor[1], alt_km:0, t_rel_s:0 }],
      carpet_grid: { s_km:[], y_km:[], half_width_km:0, secondary_half_width_km:0, lat:[], lon:[], t_arrive_rel_s:[] },
      uncertainty_fan:fan }
  }
  const x0 = -m.t0*m.speed
  const point = (s: number, y: number) => trackPoint(m,x0+s,y,z)
  const s_km = linear(-150,150,25)
  const left = Math.max(-150,wf.min), right = Math.min(150,wf.max)
  const y_km = [...linear(left,0,33), ...linear(0,right,33).slice(1)]
  const delays = y_km.map(y => {
    const delay = wf.delay(y)
    check(delay !== null && Number.isFinite(delay))
    return delay
  })
  const rows = s_km.map(s => y_km.map(y=>point(s,y)))
  const width = Math.max(-left,right)
  const grid = {
    s_km, y_km, half_width_km:width, secondary_half_width_km:width,
    lat:rows.map(row=>row.map(p=>p[0])), lon:rows.map(row=>row.map(p=>p[1])),
    t_arrive_rel_s:s_km.map(s=>delays.map(delay=>s/m.speed+delay)),
  }
  if (!atFitLimit(e) && e.offset_sigma_km != null && e.offset_sigma_km > 0 && e.heading_sigma_deg != null && e.heading_sigma_deg > 0) {
    for (const s of s_km) {
      const sigma = Math.min(120,Math.hypot(Math.min(e.offset_sigma_km,60), s*Math.min(e.heading_sigma_deg,30)*Math.PI/180))
      fan.left_68.push(point(s,-sigma)); fan.right_68.push(point(s,sigma))
      fan.left_95.push(point(s,-1.96*sigma)); fan.right_95.push(point(s,1.96*sigma))
    }
  }
  const track_pts = linear(-150,150,31).map(s => {
    const [lat,lon] = point(s,0)
    return {lat,lon,alt_km:m.altitude,t_rel_s:s/m.speed}
  })
  return {track_pts,carpet_grid:grid,uncertainty_fan:fan}
}

function summary(e: EventRow, d: Day, w: Week, event_id: number): CatalogEventSummary {
  const [lat,lon] = e.anchor
  const screeningReason = screen(e, w.region)
  const verdict = screeningReason ? 'unresolved' : w.region === 'na' && e.model ? 'likely_boom' : e.verdict
  return {
    id:e.id, event_id, day:d.day, region:w.region, classification:e.classification, verdict, screeningReason,
    t_utc:e.t_utc,t0_mst:new Date(Date.parse(e.t_utc)-7*3600000).toISOString().replace('Z','-07:00'),
    anchor_lat:lat,anchor_lon:lon,heading_deg:e.heading_deg,mach:e.mach,mach_sigma:atFitLimit(e) ? null : e.mach_sigma,alt_km:e.alt_km,offset_km:e.offset_km,llr:e.llr,
    n_picks:e.picks.length,n_pres:e.picks.filter(p=>p[2]==='pressure').length,n_direct:e.picks.filter(p=>p[3]==='direct').length,
    carpet_bbox:[lat-1.6,lon-1.9,lat+1.6,lon+1.9], bundle_rel_path:e.id, model:e.model,
  }
}

export function adaptWeek(w: Week, digest = '') {
  const region=w.region
  const events: CatalogEventSummary[]=[]
  const coverageByKey: Record<string, MonthlyCoverage> = {}
  const entries = new Map<string, () => PublishedEvent>()
  const days = w.days.map(d => {
    if (d.coverage) {
      const month=d.day.slice(0,7)
      const group=coverageByKey[month] ??= {schema_version:1,month,region,days:[]}
      group.days.push(d.coverage)
    }
    for (const e of d.events) {
      const header=summary(e,d,w,events.length+1)
      events.push(header)
      entries.set(e.id,()=> {
        const epoch=Date.parse(e.t_utc), t0_s=(epoch-Date.parse(d.start))/1000
        const picks=e.picks.map(([nslc,site,kind,phase,lat,lon,t_rel_s,resid_s,peak_phys,unit,snr,dur80_s,c_nu]): EventPick=>({
          nslc,site,kind,phase,lat,lon,t_rel_s,resid_s,peak_phys,unit,snr,dur80_s,c_nu,
          clip:e.clips?.[nslc], t_onset_s:t0_s+t_rel_s,t_onset_utc:new Date(epoch+t_rel_s*1000).toISOString(),
        }))
        const bounded = e.model && atFitLimit(e)
        return {...e,...header,...geometry(e),picks,t0_s,v_gnd_kms:e.v_gnd_kms,
          ...(bounded ? { mach_sigma:null, alt_sigma_km:null, offset_sigma_km:null, heading_sigma_deg:null } : {}),
          n_tropo:picks.filter(p=>p.phase==='tropo').length,n_strato:picks.filter(p=>p.phase==='strato').length,
          quiet_stations:e.quiet.map(([site,lat,lon,cross_track_km])=>({site,lat,lon,cross_track_km})),
        }
      })
    }
    return {region,day:d.day,day_start_utc:d.start,day_end_utc:d.end,status:d.status,event_count:0,
      supersonic_count:0,station_reporting_count:d.reporting,bundle_rel_path:d.day}
  })
  groupFits(w.days.flatMap(day => day.events), events)
  const byDay = new Map(days.map(d => [d.day,d]))
  for (const event of events) {
    if (event.groupedUnder) continue
    const day = byDay.get(event.day)!
    day.event_count++
    if (isCandidate(event)) day.supersonic_count++
  }
  const stations: StationsDirectory = {schema_version:1,region,stations:w.sites.map(([site,kind,lat,lon,elev_m])=>{
    const [net,sta]=site.split('.')
    return {site,kind,lat,lon,elev_m,net,sta}
  })}
  const catalog: CatalogIndex={schema_version:1, generation:w.revision, generated_at_utc:w.issued,
    active_engine_version:w.engine,regions:[region],window_start_day:days[0].day,window_end_day:days.at(-1)!.day,
    total_days:days.length,total_stations:w.sites.length,events,days}
  return {catalog,coverageByKey,stationsByRegion:{[region]:stations},entries,kind:w.kind,week:w,digest,refs:new Map<string,string>()}
}
