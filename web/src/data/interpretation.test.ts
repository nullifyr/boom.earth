import { describe, expect, it } from 'vitest'
import { type EventRow, type Week, adaptWeek, geometry, parseWeek } from './week'
import { atFitLimit, machLabel, screen, uncertainty } from './interpretation'
import { continent, chooseSurvey } from './continental'
import { estimate } from './local'
import { formatAmplitude } from '@/lib/measurements'
import { computeCarpetBounds, filterCatalogEvents } from '@/state/store'
import { fmtLocalClock } from '@/lib/time'
import { catalogWindow, regionIncludes } from '@/ui/results/Timeline'

function fit(id = 1, seconds = 0, networks = ['AK', 'AK', 'GS', 'GS', 'NM']): EventRow {
  const t = Date.parse('2026-11-05T14:10:00Z') + 1000 * seconds
  return {
    id: String(id).padStart(64, '0'), t_utc: new Date(t).toISOString(), anchor: [32, -111],
    classification: 'supersonic', verdict: 'sonic_boom', llr: 28, chi2: 1, delta_bic_best: 30,
    heading_deg: 2, heading_sigma_deg: 1, offset_km: 0, offset_sigma_km: 1,
    mach: 1.8, mach_sigma: .012, alt_km: 10, alt_sigma_km: .4, v_gnd_kms: .6,
    loo_max_resid_s: .5, atm_source: 'synthetic', quiet: [],
    model: { origin: [32, -111, 0], heading: 2, t0: 0, offset: 0, speed: .6, altitude: 10,
      levels: Array.from({ length: 21 }, () => [.335, 0, 0]) },
    picks: networks.map((n,i) => [n+'.S'+i+'..HDF', n+'.S'+i, 'pressure', 'direct',
      32 + i * .1, -111, i, 0, 1, 'Pa', 20, 1, null]),
  }
}
function view(events: EventRow[], region = 'na') {
  const packet: Week = {
    schema: 'boom.week/1', kind: 'synthetic', region, revision: 1, engine: 'test',
    issued: '2026-11-06T01:00:00Z',
    sites: [...new Map(events.flatMap(e => e.picks.map(p => [p[1],p] as const))).values()]
      .map(p => [p[1],p[2],p[4],p[5],0]),
    days: [{ day:'2026-11-05', start:'2026-11-05T00:00:00Z', end:'2026-11-06T00:00:00Z',
      status:'preliminary', reporting:5, coverage:null, events }],
  }
  return adaptWeek(parseWeek(JSON.stringify(packet)))
}

describe('continental evidence and precision', () => {
  it('keeps the raw fit and replay, removes it from boom counts and allows independent support', () => {
    const row = fit(1,0,['AV','AV','AV','AV','IU'])
    const result = view([row])
    const { events, days } = result.catalog
    expect(result.week.days[0].events[0].verdict).toBe('sonic_boom')
    expect(events[0].verdict).toBe('unresolved')
    expect(days[0].supersonic_count).toBe(0)
    expect(filterCatalogEvents(events,continent,'booms','')).toHaveLength(0)
    expect(filterCatalogEvents(events,continent,'other','')).toHaveLength(1)
    expect(result.entries.get(row.id)!().track_pts.length).toBe(31)
    expect(view([fit(2,0,['AV','AV','AV','AK','IU'])]).catalog.events[0].verdict).toBe('likely_boom')
    expect(view([row],'tucson').catalog.events[0].verdict).toBe('sonic_boom')
  })
  it('requires a strong fit and separated direct pressure sites even with multiple channels', () => {
    const e = fit()
    expect(screen({...e,llr:24.999},'na')).toBeTruthy()
    expect(screen({...e,mach:2.61},'na')).toBeTruthy()
    expect(screen({...e,llr:25},'na')).toBeUndefined()
    e.picks.forEach(p => { p[2] = 'seismic' })
    expect(screen(e,'na')).toBeTruthy()
    e.picks[0][2] = 'pressure'
    expect(screen(e,'na')).toBeTruthy()
    e.picks[1][2] = 'pressure'
    e.picks[1][4] = e.picks[0][4] + .001
    expect(screen(e,'na')).toBeTruthy()
    e.picks[1][4] += .1
    e.picks[1][3] = 'strato'
    expect(screen(e,'na')).toBeTruthy()
  })
  it('distinguishes fine precision from real limits and hides constrained covariance', () => {
    const e = fit()
    expect(atFitLimit({...e,mach:2.499})).toBe(false)
    expect(machLabel({mach:2.499,mach_sigma:.004})).toBe('2.499')
    expect(uncertainty(.004,2)).toBe('± 0.004')
    expect(uncertainty(.02,1)).toBe('± 0.02')
    for (const val of [0, -1, null, NaN]) expect(uncertainty(val,2)).toBeUndefined()
    for (const change of [{mach:2.65}, {mach:1.06}, {alt_km:18}, {offset_km:-300}]) {
      const x = view([{...e,...change}]).entries.get(e.id)!()
      expect(x.verdict).toBe('unresolved')
      expect(x.mach_sigma).toBeNull()
      expect(x.uncertainty_fan.left_68).toEqual([])
    }
  })
  it('computes both map and local estimates at the model origin height unless a receiver height is known', () => {
    const e = fit()
    const p = { ...continent, id:'point', lat:32, lon:-111 }
    const row = view([e]).catalog.events[0]
    const atSea = estimate(row,p)
    expect(atSea.local).toBe(true)
    expect(estimate(row,{...p,elevationM:0})).toEqual(atSea)
    expect(estimate(row,{...p,elevationM:800}).time).toBeLessThan(atSea.time)
    const center = (r: EventRow) => geometry(r).carpet_grid.t_arrive_rel_s[12][32]
    expect(center(e)).toBeCloseTo((atSea.time-Date.parse(e.t_utc))/1000,4)
    e.model!.origin[2] = 2100
    expect(center(e)).toBeLessThan((atSea.time-Date.parse(e.t_utc))/1000)
  })
})

describe('related fits', () => {
  it('groups across north, retains both IDs and picks the best representative independent of input order', () => {
    const a = {...fit(), heading_deg:355, llr:20, verdict:'likely_boom' as const}
    const b = fit(2,2.8)
    for (const rows of [[a,b],[b,a]]) {
      const result = view(rows,'tucson')
      expect(result.catalog.days[0].event_count).toBe(1)
      expect(result.catalog.days[0].supersonic_count).toBe(1)
      expect(result.entries.get(a.id)!().id).toBe(a.id)
      expect(result.entries.get(b.id)!().id).toBe(b.id)
      const filtered = filterCatalogEvents(result.catalog.events,continent,'all','')
      expect(filtered.map(f => f.id)).toEqual([b.id])
      expect(filtered[0].relatedFits).toEqual([b.id,a.id])
    }
  })
  it('does not join chains, crossing headings, unrelated stations or distant fits', () => {
    const count = (rows:EventRow[]) => view(rows).catalog.days[0].event_count
    expect(count([fit(), fit(2,4), fit(3,8)])).toBe(2)
    expect(count([fit(), {...fit(2),heading_deg:160}])).toBe(2)
    expect(count([fit(), {...fit(2),anchor:[32.5,-111]}])).toBe(2)
    expect(count([fit(),fit(2,0,['IU','IU','IU','IU','NM'])])).toBe(2)
  })
})

describe('archive timeline', () => {
  it('includes all regions when browsing and keeps the last local evening', () => {
    expect(regionIncludes('all','tucson')).toBe(true)
    expect(regionIncludes('tucson','na')).toBe(false)
    const { catalog } = view([fit()],'tucson')
    Object.assign(catalog.days[0],{day_start_utc:'2026-11-05T07:00:00Z',day_end_utc:'2026-11-06T07:00:00Z'})
    expect(catalogWindow(catalog).t1).toBe(Date.parse('2026-11-06T07:00:00Z'))
    expect(fmtLocalClock('2026-11-06T15:04:59Z','UTC')).toBe('15:04:59 UTC')
    expect(() => chooseSurvey({schema:'boom.survey/1',days:{}},NaN)).toThrow('valid local')
  })
})


describe('regional evidence and station playback', () => {
  it('retains seismic-only fits for inspection without suggesting a pressure arrival', () => {
    const e = fit()
    e.picks.forEach(p => { p[2] = 'seismic' })
    const v = view([e],'tucson')
    expect(v.catalog.days[0].supersonic_count).toBe(0)
    expect(v.catalog.events[0].screeningReason).toContain('pressure')
    expect(v.week.days[0].events[0].verdict).toBe('sonic_boom')
    const replay = v.entries.get(e.id)!()
    expect(replay.verdict).toBe('unresolved')
    expect(computeCarpetBounds(replay)).toMatchObject({minS:-3, maxS:10})
    e.picks[0][2] = 'pressure'
    e.picks[0][3] = 'strato'
    expect(screen(e,'tucson')).toBeTruthy()
  })
  it('screens both signs of the offset limit including plausible intervals touching the boundary', () => {
    for (const offset_km of [-299.514,298.473,297.941,-297,297]) {
      const e={...fit(),offset_km}
      expect(atFitLimit(e)).toBe(true)
      const v=view([e],'tucson')
      expect(v.catalog.events[0].verdict).toBe('unresolved')
      expect(v.entries.get(e.id)!().offset_sigma_km).toBeNull()
    }
    expect(atFitLimit({...fit(),offset_km:296,offset_sigma_km:3})).toBe(true)
    expect(atFitLimit({...fit(),offset_km:-296,offset_sigma_km:null})).toBe(false)
  })
  it('keeps time zones, precision and scaled velocity units legible', () => {
    const instant = '2026-11-01T08:30:00.263Z'
    expect(fmtLocalClock(instant,'America/Phoenix',true,true)).toContain('1:30:00.263 AM MST')
    expect(fmtLocalClock(instant,'UTC',true,true)).toBe('08:30:00.263 UTC')
    expect(formatAmplitude(.00000319,'m/s')).toEqual({value:'3.19',unit:'µm/s'})
    expect(formatAmplitude(1.76e-7,'m/s')).toEqual({value:'176',unit:'nm/s'})
    expect(formatAmplitude(.00000319,'Pa').unit).toBe('Pa')
    expect(formatAmplitude(0,'m/s')).toEqual({value:'0',unit:'m/s'})
    expect(machLabel(view([{...fit(),mach:2.499,mach_sigma:.004}]).catalog.events[0])).toBe('2.499')
  })
})

describe('arrival overlap across moving anchors', () => {
  it('counts absolute onset matches across 07:00Z once and preserves both owner days', () => {
    const a=fit(), b=fit(2)
    a.t_utc='2026-11-05T06:59:58.000Z'
    b.t_utc='2026-11-05T07:00:07.000Z'
    b.anchor=[32.134,-111]
    b.llr=32
    b.picks[0][6]-=9
    b.picks[1][6]-=6
    const packet = view([fit()],'tucson').week
    const day=packet.days[0]
    packet.days=[
      {...day,day:'2026-11-04',start:'2026-11-04T07:00:00Z',end:'2026-11-05T07:00:00Z',events:[a]},
      {...day,start:'2026-11-05T07:00:00Z',end:'2026-11-06T07:00:00Z',events:[b]},
    ]
    const v=adaptWeek(parseWeek(JSON.stringify(packet)))
    expect(v.catalog.days.map(d=>d.event_count)).toEqual([0,1])
    expect(v.catalog.events[1].relatedFits).toEqual([b.id,a.id])
    expect(v.entries.get(a.id)!().picks[0].t_onset_utc).toBe(v.entries.get(b.id)!().picks[0].t_onset_utc)
  })
  it('links a third fit with strong support while rejecting a separate parallel pass', () => {
    const a=fit(), b=fit(2,.44), c=fit(3,6.03)
    b.picks.forEach(p=>{p[6]+=6})
    c.picks.slice(0,2).forEach(p=>{p[6]-=6})
    const v=view([c,b,a])
    expect(v.catalog.days[0].event_count).toBe(1)
    expect(v.catalog.events[0].relatedFits).toHaveLength(3)
    expect(view([a,fit(4,6.03)]).catalog.days[0].event_count).toBe(2)
  })
  it('never doubles a station or joins distant, crossing or chained fits on shared arrival times', () => {
    const a=fit(), b=fit(2,15)
    b.anchor=[32.134,-111]
    b.picks[0][6]-=15
    b.picks.push([...b.picks[0]])
    const count=(...rows:EventRow[])=>view(rows).catalog.days[0].event_count
    expect(count(a,b)).toBe(2)
    b.picks[1][6]-=15
    expect(count(a,b)).toBe(1)
    expect(count(a,{...b,heading_deg:65})).toBe(2)
    expect(count(a,{...b,anchor:[32.7,-111]})).toBe(2)
    const c=fit(3,30)
    c.anchor=[32.27,-111]
    c.picks.forEach(p=>{ p[6]-=30 })
    expect(count(a,b,c)).toBe(2)
  })
})
