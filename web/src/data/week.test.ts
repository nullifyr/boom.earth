import { describe, expect, it, vi } from 'vitest'
import { parseWeek, adaptWeek, type Week } from './week'
import { trackPoint, trackXY, type ArrivalModel } from './arrival'
import { loadSnapshot, readBounded } from './snapshot'

const empty: Week = {schema:'boom.week/1',kind:'synthetic',region:'tucson',engine:'test',revision:1,
  issued:'2026-11-30T09:00:00Z',sites:[],days:[{day:'2026-11-29',start:'2026-11-29T07:00:00Z',
    end:'2026-11-30T07:00:00Z',status:'refined',reporting:0,coverage:null,events:[]}]}

describe('regional snapshot',()=>{
  it('keeps an empty day distinct from an absent week and missing coverage',()=>{
    const view = adaptWeek(parseWeek(JSON.stringify(empty)))
    expect(view.catalog.total_days).toBe(1)
    expect(view.coverageByKey).toEqual({})
    expect(view.catalog.events).toEqual([])
    for (const changes of [{days:[]}, {revision:-1}, {days:[...empty.days,...empty.days]}, {schema:'other'}]) {
      expect(()=>parseWeek(JSON.stringify({...empty,...changes}))).toThrow()
    }
  })
  it('rejects HTML, corrupt hashes and oversized decoded bodies',async()=>{
    const mock=vi.spyOn(globalThis,'fetch')
    try {
      mock.mockResolvedValueOnce(new Response('<html/>'))
      await expect(loadSnapshot('a'.repeat(64))).rejects.toThrow('type')
      mock.mockResolvedValueOnce(Response.json(empty))
      await expect(loadSnapshot('a'.repeat(64))).rejects.toThrow('Digest')
      await expect(readBounded(new Response('1234'),3)).rejects.toThrow('size')
    } finally {mock.mockRestore()}
  })
  it('round trips the original tangent frame at distant stations',()=>{
    const m:ArrivalModel={origin:[32.2217,-110.9265,730],heading:125,offset:114,t0:2,speed:.5,altitude:10,levels:[]}
    for(const x of [-560,0,400]) for(const y of [-100,0,110]) {
      const [lat,lon]=trackPoint(m,x,y,800)
      const [a,b]=trackXY(m,[lat,lon,800])
      expect(a).toBeCloseTo(x,6)
      expect(b).toBeCloseTo(y,6)
    }
  })
})
