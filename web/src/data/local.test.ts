import { describe, expect, it } from 'vitest'
import { localInstants, locationPointAsync } from './local'
import { phase } from '@/ui/results/Progress'
import { parseHead, type Progress } from './feed'

describe('place and civil time',()=>{
  it('uses the selected point rather than the computer time zone',async()=>{
    expect((await locationPointAsync(32.22,-110.97)).tz).toBe('America/Phoenix')
    await expect(locationPointAsync(32.62,-115.45).then(p=>p.tz)).resolves.toBe('America/Tijuana')
    await expect(locationPointAsync(21.31,-157.86).then(p=>p.tz)).resolves.toBe('Pacific/Honolulu')
    expect(localInstants('2026-11-29T00:01','America/Phoenix')).toEqual([Date.parse('2026-11-29T07:01:00Z')])
  })
  it('resolves ambiguous and nonexistent local times explicitly',()=>{
    expect(localInstants('2026-11-01T01:30','America/Los_Angeles')).toHaveLength(2)
    expect(localInstants('2026-03-08T02:30','America/Los_Angeles')).toEqual([])
    expect(localInstants('2026-02-31T02:30','America/Phoenix')).toEqual([])
  })
})
describe('progress belongs to an interval, not a verdict',()=>{
  const t=Date.parse('2026-12-13T07:00:00Z')
  const iso=(n:number)=>new Date(t+n*60000).toISOString()
  const p:Progress={state:'waiting',issued:iso(0),expires:iso(30),nextCheck:iso(15),windows:{},stages:[],
    observationsThrough:iso(-10),analyzedThrough:iso(-20)}
  it('does not turn missed checks, gaps or no answer into a detection',()=>{
    expect(phase(p,t,t,false,false)).toBe('waiting')
    expect(phase(p,t,t+900000,false,false)).toBe('delayed')
    expect(phase(p,t,t,true,false)).toBe('delayed')
    expect(phase({...p,state:'gap'},t,t,false,false)).toBe('gap')
    expect(phase({...p,observationsThrough:iso(0)},t,t,false,false)).toBe('checking')
    expect(phase({...p,state:'closed'},t,t,false,false)).toBe('none')
    const q={...p,observationsThrough:iso(0),analyzedThrough:iso(0)}
    expect(phase(q,t,t,false,false)).toBe('pending')
    for(const label of ['first','more','best'] as const) {
      expect(phase({...q,stages:[{label,completed:iso(0)}]},t,t,false,true)).toBe(label)
    }
  })
  it('rejects dates after expiry and streams from another audience',()=>{
    const raw=(status:Progress)=>JSON.stringify({schema:'boom.head/1',kind:'public',snapshot:'1'.repeat(64),
      index:'a'.repeat(64),revision:1,status})
    expect(parseHead(raw(p),'public').revision).toBe(1)
    expect(()=>parseHead(raw(p),'synthetic')).toThrow()
    expect(()=>parseHead(raw({...p,nextCheck:iso(31)}),'public')).toThrow()
  })
})
