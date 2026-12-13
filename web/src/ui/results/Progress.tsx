import { useEffect, useState } from 'react'
import { refresh, useFeed, type Progress, type Stage } from '@/data/feed'
import { estimate } from '@/data/local'
import { useApp } from '@/state/store'
import type { CatalogEventSummary } from '@/data/types'
import { fmtLocalClock, fmtLocalDayShort } from '@/lib/time'
import s from './Progress.module.css'

const stages: [Stage,string][]=[['first','First check'],['more','More stations'],['best','Best estimate']]
const epoch=(v?:string|null)=>v?Date.parse(v):NaN

export function phase(p:Progress|null, requested:number, now:number, failed:boolean, match:boolean) {
  if(!p || p.state==='archive') return 'archive'
  if(p.from && epoch(p.from)>requested || p.to && epoch(p.to)<=requested) return 'archive'
  if(p.state==='gap') return 'gap'
  if(p.state==='closed') return match?'best':'none'
  if(failed || p.state==='delayed'||!p.expires||epoch(p.expires)<=now||
      (p.nextCheck && epoch(p.nextCheck)<=now)) return 'delayed'
  if(epoch(p.analyzedThrough)>=requested && match) return p.stages.at(-1)?.label ?? 'first'
  if(epoch(p.analyzedThrough)>=requested) return 'pending'
  if(epoch(p.observationsThrough)>=requested || p.state==='checking') return 'checking'
  return 'waiting'
}

export function ProgressPanel({events}:{events:CatalogEventSummary[]}) {
  const place=useApp(x=>x.selectedPlace)
  const catalog=useApp(x=>x.catalog)
  const coverage=useApp(x=>x.snapshot?.week.days)
  const {head,checking,failed,offset}=useFeed()
  const [tick,setTick]=useState(Date.now)
  useEffect(()=>{
    const interval=setInterval(()=>setTick(Date.now()),1000)
    return ()=>clearInterval(interval)
  },[])
  const now=tick+offset, t=place.when, p=head?.status??null
  if(t==null || !catalog || place.id==='all') return null
  const at=(ms:number)=>fmtLocalClock(ms,place.tz,false)
  const near=events.find(e=>{const a=estimate(e,place);return (a.local||!e.model)&&Math.max(a.start-t,t-a.end,0)<=15*60000})
  const title=near?.verdict==='sonic_boom'?'Sonic boom':near?.verdict==='likely_boom'?'Likely sonic boom':
    near?.verdict==='unresolved'?'Unresolved signal':near?.verdict==='earthquake'?'Seismic event':'Point acoustic event'
  const d=catalog.days.find(day=>t>=epoch(day.day_start_utc)&&t<epoch(day.day_end_utc))
  const seismicOnly=coverage?.find(day=>day.day===d?.day)?.coverage?.n_pressure_live===0
  const historic=!!d && (d.status==='refined'||d.status==='sealed')
  const st=d?.status==='gap'?'gap':historic?'archive':phase(p,t,now,failed,!!near)
  const actual=near && d && st!=='gap' ? near : null
  const showTimer=p?.nextCheck && !['archive','gap','delayed','none','best'].includes(st)
  const left=showTimer?Math.ceil((epoch(p?.nextCheck)-now)/1000):0
  const location=place.name+' · '+fmtLocalDayShort(t,place.tz)+' '+at(t)
  const key=actual ? title :
    ({waiting:'Just heard a boom?',checking:'Checking recordings',pending:'No match yet',gap:'Too few recordings',
      delayed:'Updates are delayed',none:'No matching event detected',archive:d?'No nearby match listed':'Outside this archive'} as Record<string,string>)[st]
  const msg=st==='archive'? (d?'This is a historical search. A local sound may not reach the network.':'We don’t have observations for this time. Showing the latest available archive below.') :
    st==='delayed'? 'We haven’t received a new report. Showing the last available observations.' :
    st==='gap'? 'Too few stations reported at this time to identify what happened.' :
    st==='waiting'? 'We’re still waiting for recordings from around '+at(t)+'.' :
    st==='pending'? 'The first check found no match. More recordings may arrive.' :
    st==='checking'? 'We’re comparing recordings from nearby stations.' :
    st==='none'? 'A local sound may not reach enough stations to identify.' :
    st==='best'?'Best available estimate.':'This is a preliminary interpretation. It can change as more data arrives.'
  return <section className={s.panel}>
    <div className={s.label}>{location}</div>
    <div role="status" aria-atomic="true"><h2>{key}</h2><p>{msg}</p></div>
    {seismicOnly && <p>No pressure recordings for this day yet. Seismic stations can miss a local boom.</p>}
    {actual && <button className={s.inspect} onClick={()=>void useApp.getState().openEvent(actual.id)}>Inspect this match</button>}
    {showTimer && left>0 && <div className={s.next}>Next check in <time role="timer" aria-live="off">
      {String(Math.floor(left/60)).padStart(2,'0')}:{String(left%60).padStart(2,'0')}</time></div>}
    {checking && !showTimer && st==='delayed' && <p>Checking for an update…</p>}
    {p && st!=='archive' && st!=='gap' && stages.map(([k,name])=>{
      const done=p.stages.find(v=>v.label===k)
      const w=p.windows[k]
      const fmt=(v:string)=>dayString(v,place.tz,now)
      return <div key={k} className={s.row}><span>{name}</span><span>{done?'Updated '+fmt(done.completed):
        w && st!=='delayed' && epoch(w[1])>now ? fmt(w[0])+' – '+fmt(w[1]) : st==='none'?'Complete':'Timing pending'}</span></div>
    })}
    {st!=='archive' && <details><summary>Why does it take time?</summary>
      <p>Stations report at different times. A check can refine a match, find no match or leave us waiting for more evidence.</p>
      {p?.observationsThrough && <p>Regional observations through {dayString(p.observationsThrough,place.tz,now)}.</p>}
    </details>}
    {failed && <button className={s.inspect} onClick={()=>void refresh()}>Retry update</button>}
  </section>
}
function dayString(iso:string,tz:string,now:number) {
  const at=epoch(iso), day=fmtLocalDayShort(at,tz)
  return (day===fmtLocalDayShort(now,tz)?'':day+' ')+fmtLocalClock(at,tz,false)
}
