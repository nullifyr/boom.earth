// Deterministic fabricated measurements for local development and the private preview.
import { createHash } from 'node:crypto'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { directArrival } from '../src/data/arrival.ts'
import { encodeSnippetPack } from '../src/data/snippets.ts'
import { parseWeek } from '../src/data/week.ts'

const digest = json => createHash('sha256').update(JSON.stringify(json)).digest('hex')
const folder = process.argv[2]
const today = Date.parse('2026-11-29T07:00:00Z')
const iso = t => new Date(t).toISOString()
const sites = [[32.22,-110.97],[32.07,-110.85],[31.98,-110.3],[32.17,-111.1],[32.26,-110.84],[32.28,-111.3]]
  .map(([lat,lon],i)=>['XX.S'+i, i % 2 ? 'pressure' : 'seismic',lat,lon,800])
const model = {origin:[32.22,-110.97,800],heading:125,offset:0,altitude:11,t0:0,speed:0.48,
  levels: Array.from({length:23},()=>[0.32,0,0])}
function sample(time,verdict) {
  const sonic = ['sonic_boom','likely_boom'].includes(verdict)
  const event = {
    classification:sonic?'supersonic':verdict==='earthquake'?'seismic':'point_acoustic',
    verdict,t_utc:iso(time),atm_source:'synthetic',heading_deg:125,mach:1.5,alt_km:11,offset_km:0,
    heading_sigma_deg:1.5,mach_sigma:.04,offset_sigma_km:2,alt_sigma_km:1.6,
    v_gnd_kms:.48,llr:verdict==='sonic_boom'?31:17,chi2:2,delta_bic_best:16,loo_max_resid_s:null,
    anchor:model.origin.slice(0,2),quiet:[],...(sonic?{model}:{}),
    picks:sites.slice(0,5).map(([site,kind,lat,lon,z],i)=>{
      const dt=sonic?directArrival(model,[lat,lon,z]):Math.hypot((lat-32.22)*111,(lon+110.97)*94)/(verdict==='earthquake'?5.8:.32)
      return [site+'..'+(kind==='pressure'?'HDF':'BHZ'),site,kind,'direct',lat,lon,dt,0,
        kind==='pressure'?0.43:0.000002,kind==='pressure'?'Pa':'m/s',8+i,.3,null]
    }),
  }
  if(sonic) event.quiet.push([sites[5][0],...sites[5].slice(2,4),20])
  const id=digest(event)
  const clips={}
  if (sonic) for (const [nslc,,kind,,,,t,,,unit] of event.picks.slice(0,3)) {
    const samples=Float32Array.from({length:2000},(_,i)=>{
      const x=(i-1000)/40
      return Math.exp(-18*x*x)*Math.sin(32*x)*(kind==='pressure' ? .43 : .000002)
    })
    const raw=new Uint8Array(encodeSnippetPack([{nslc,kind,unit,event_id:0,sample_rate_hz:40,t_start_rel_s:t-25,t_onset_rel_s:t,samples}]))
    const key=createHash('sha256').update(raw).digest('hex')
    writeFileSync(join(folder,key+'.bin'),raw)
    clips[nslc]=key
  }
  return {...event,id,clips}
}

mkdirSync(folder,{recursive:true})
const index={},eventsIndex={};let latest
for (let start=0;start<90;start+=7) {
  const days = []
  for (let i=Math.min(89,start+6); i>=start; i--) {
    const t=today-i*86400000, day=iso(t).slice(0,10)
    const events=i%7===0 ? ['sonic_boom','likely_boom','earthquake','not_a_boom'].map((v,j)=>sample(t+(9*60+15-j*83)*60000,v)) : []
    days.push({day,start:iso(t),end:iso(t+86400000),status:'refined',reporting:6,
      coverage:{day,n_channels_live:6,n_pressure_live:3,n_seismic_live:3,median_uptime_frac:.98}, events})
  }
  const week={schema:'boom.week/1',kind:'synthetic',revision:1,region:'tucson',engine:'sample',
    issued:'2026-11-30T08:00:00Z',sites,days}
  const key=digest(week)
  parseWeek(JSON.stringify(week))
  writeFileSync(join(folder,key+'.json'),JSON.stringify(week))
  for (const d of days) index[d.day]=key
  for (const d of days) for (const e of d.events) eventsIndex[e.id]=key
  if(start===0) latest=key
  if(start===0) console.log(join(folder,key+'.json'))
}
const archive={days:index,events:eventsIndex,successors:{},retired:[]}
writeFileSync(join(folder,digest(archive)+'.json'),JSON.stringify(archive))
const status={state:'archive',issued:'2026-11-30T08:00:00Z',nextCheck:null,observationsThrough:null,analyzedThrough:null,windows:{},stages:[]}
writeFileSync(join(folder,'latest.json'),JSON.stringify({schema:'boom.head/1',kind:'synthetic',snapshot:latest,index:digest(archive),revision:1,status}))
