import { create } from 'zustand'
import { useApp } from '@/state/store'
import { adaptWeek, type Week } from './week'
import { baseDigest, loadSnapshot, readBounded, verifiedAsset, type Snapshot } from './snapshot'
import { chooseSurvey, continent, parseSurvey, usesContinentalSurvey, type SurveyIndex } from './continental'
import type { NamedPlace } from './places'

export type Stage = 'first'|'more'|'best'
export interface Progress {
  flightIndex?:string
  northAmerica?:string
  state: 'waiting'|'checking'|'preliminary'|'closed'|'delayed'|'gap'|'archive'
  issued: string
  expires?: string
  nextCheck: string | null
  observationsThrough: string | null
  analyzedThrough: string | null
  from?: string
  to?: string
  windows: Partial<Record<Stage,[string,string]>>
  stages: {label:Stage;completed:string}[]
}
export interface Head {
  schema:'boom.head/1'
  kind:Week['kind']
  revision:number
  status:Progress
  snapshot:string
  index:string
}
interface Index {
  days:Record<string,string>; events:Record<string,string>
  retired:string[]; successors:Record<string,string[]>
}
interface Feed {
  survey?:SurveyIndex; surveyDigest?:string;
  head: Head|null; failed:boolean; checking:boolean; browsing:boolean; offset:number
  error:string; newer:string[]; retired:boolean
}
export const useFeed=create<Feed>(()=>({head:null,failed:false,checking:false,browsing:false,offset:0,error:'',newer:[],retired:false}))
const root='/observations'
const hash=(x:unknown)=>typeof x==='string' && /^[0-9a-f]{64}$/.test(x)
const validTime=(x:unknown)=>typeof x==='string' && x.endsWith('Z') && Number.isFinite(Date.parse(x))
const labels=['first','more','best']
export function parseHead(raw:string,kind:Week['kind']):Head {
  const h:Head=JSON.parse(raw)
  const s=h.status
  if(h.schema!=='boom.head/1'||kind!==h.kind||!Number.isSafeInteger(h.revision)||h.revision<1||
    (s.northAmerica!==undefined && !hash(s.northAmerica))||
    (s.flightIndex!==undefined && !hash(s.flightIndex))||!hash(h.snapshot)||!hash(h.index)||!validTime(s.issued)||!['waiting','checking','preliminary','closed','delayed','gap','archive'].includes(s.state)||
    ![s.expires,s.observationsThrough,s.analyzedThrough,s.from,s.to,s.nextCheck].every(v=>v==null||validTime(v))||
    (s.nextCheck && (!s.expires||Date.parse(s.nextCheck)>Date.parse(s.expires)||Date.parse(s.nextCheck)<=Date.parse(s.issued)))||
    (s.analyzedThrough && (!s.observationsThrough||Date.parse(s.analyzedThrough)>Date.parse(s.observationsThrough)))||
    !Array.isArray(s.stages)||s.stages.length>3||!s.stages.every(v=>labels.includes(v.label)&&validTime(v.completed))||
    !Object.entries(s.windows).every(([k,v])=>labels.includes(k)&&Array.isArray(v)&&v.length===2&&v.every(validTime)&&Date.parse(v[0])<=Date.parse(v[1]))) {
    throw Error('Invalid progress report')
  }
  return h
}
let indexCache: {key:string;data:Index}|null=null
async function archive(h:Head) {
  if(indexCache?.key===h.index) return indexCache.data
  const data:Index=JSON.parse(new TextDecoder().decode(await verifiedAsset(root,h.index,'json')))
  if (!Object.values(data.days).every(hash) || !Object.values(data.events).every(hash) ||
      !data.retired.every(hash)||!Object.values(data.successors).every(list=>Array.isArray(list)&&list.every(hash))) throw Error('Invalid history index')
  indexCache={key:h.index,data}
  return data
}

function install(snapshot:Snapshot) {
  if(snapshot.kind!==useApp.getState().dataSource) throw Error('Incorrect observation source')
  const {catalog,stationsByRegion,coverageByKey}=snapshot
  useApp.setState({snapshot,catalog,stationsByRegion,coverageByKey})
}

let active:Promise<void>|undefined
let generation=0
let latest: Snapshot | null=null
export function refresh() {
  if (active) return active
  const snapshot=useApp.getState().snapshot
  if (!snapshot) return Promise.resolve()
  latest ??= snapshot
  useFeed.setState({checking:true})
  active=(async()=>{
    const res=await fetch(root+'/latest.json',{cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(7500)})
    if (!res.headers.get('content-type')?.includes('application/json')) throw Error('Unavailable')
    const serverTime=Number(res.headers.get('X-Boom-Clock'))||Date.parse(res.headers.get('date')??'')
    const offset=Number.isFinite(serverTime)?serverTime-Date.now():0
    const h=parseHead(new TextDecoder().decode(await readBounded(res,32768)),snapshot.kind)
    const prev=useFeed.getState().head
    if ((prev && (prev.revision>h.revision || (prev.revision===h.revision && JSON.stringify(prev)!==JSON.stringify(h))))||
        (!prev && h.snapshot!==baseDigest && Date.parse(h.status.issued)<Date.parse(snapshot.week.issued))) throw Error('Old or inconsistent release')
    const next=h.snapshot===latest?.digest?latest:await loadSnapshot(h.snapshot,root)
    if(next.kind!==snapshot.kind) throw Error('Wrong stream')
    latest=next
    const st=useApp.getState()
    if(st.view!=='event'&&!useFeed.getState().browsing && st.snapshot?.digest!==next.digest) install(next)
    useFeed.setState({head:h,offset,failed:false})
    const id=st.selectedEventId
    if(id && st.snapshot?.week.region!=='na' && st.snapshot?.digest!==next.digest && prev?.index===h.index) await lineage(id,h)
  })().catch(()=>{useFeed.setState({failed:true})}).finally(()=>{
    active=undefined
    useFeed.setState({checking:false})
  })
  return active
}

export async function lineage(id:string,h:Head) {
  const i=await archive(h)
  if(useApp.getState().selectedEventId===id && useFeed.getState().head?.index===h.index)
    useFeed.setState({newer:i.successors[id]??[],retired:i.retired.includes(id)})
}
function dayAt(t:number) {
  return new Date(t-7*3600000).toISOString().slice(0,10)
}
export async function search(place:NamedPlace) {
  if (usesContinentalSurvey(place) && useApp.getState().dataSource==='public') return browseContinent(place)
  if (place.id==='all' && place.when==null && archiveInfo) return browseArchive()
  const token=++generation
  useFeed.setState({error:'',browsing:true})
  try {
    const base=latest??useApp.getState().snapshot
    if (!base) throw Error('Observations unavailable.')
    let next=base
    const t=place.when
    if(t!=null && (t<Date.parse(base.week.days[0].start)+1800000 || t>=Date.parse(base.week.days.at(-1)!.end)-1800000)) {
      if (!useFeed.getState().head) await refresh()
      const h=useFeed.getState().head
      if(t<Date.parse(base.week.days[0].start) && !h) throw Error('History is unavailable. Try again later.')
      if(h && t<Date.parse(base.week.days.at(-1)!.end)+1800000) {
        const i=await archive(h)
        if(!i.days[dayAt(t)] && t<Date.parse(base.week.days[0].start)) throw Error('No archived coverage for this date.')
        const keys=[...new Set([-1800000,0,1800000].map(delta=>i.days[dayAt(t+delta)]).filter(Boolean))]
        const packets=await Promise.all(keys.map(k=>k===base.digest?base:loadSnapshot(k,root)))
        if(packets.length===1) next=packets[0]
        if(packets.length>1) {
          const sites=new Map(packets.flatMap(p=>p.week.sites.map(site=>[site[0],site] as const)))
          const days=packets.flatMap(p=>p.week.days).filter(d=>Math.abs(Date.parse(d.start)+43200000-t)<45000000)
          if (!days.length || packets.some(p=>p.kind!==base.kind)) throw Error('Inconsistent history.')
          const merged=adaptWeek({...base.week,sites:[...sites.values()],days})
          for(const p of packets) for(const id of p.entries.keys()) merged.refs.set(id,p.digest)
          next=merged
        }
      }
    }
    if(token!==generation) return
    if(next===base && latest) next=latest
    install(next)
    useApp.getState().selectPlace(place)
    useFeed.setState({browsing:next.digest!==(latest??base).digest})
  } catch(e) {
    if(token===generation) useFeed.setState({browsing:false,error:(e as Error).message})
  }
}

export async function openOriginal(digest:string,id:string) {
  if(!hash(digest)||!hash(id)) return
  const token=++generation
  latest ??= useApp.getState().snapshot
  useFeed.setState({browsing:true})
  try {
    const source=useApp.getState().snapshot
    const packet=digest===source?.digest?source:await loadSnapshot(digest,root)
    if(!packet.entries.has(id)) throw Error('Unknown event')
    if(token!==generation) return
    install(packet)
    if(packet.week.region==='na') useApp.getState().selectPlace(continent)
    await useApp.getState().openEvent(id)
  } catch {
    if(token===generation) useFeed.setState({browsing:false,error:'This original interpretation is unavailable.'})
  }
}
export function releaseSelection() {
  generation++
  useFeed.setState({browsing:false,newer:[],retired:false,error:''})
  if(latest) install(latest)
}
export async function openSuccessor(id:string) {
  const h=useFeed.getState().head
  if(!h) return
  const i=await archive(h)
  if(i.events[id]) await openOriginal(i.events[id],id)
}
export function shareLink(id:string) {
  const s=useApp.getState().snapshot
  const u=new URL('/',typeof location==='undefined'?'https://boom.earth':location.origin)
  u.searchParams.set('v',s?.refs.get(id)??s?.digest??baseDigest??'')
  u.searchParams.set('e',id)
  return u.href
}

/** The verified static archive also remains usable if the rolling service is down. */
interface ArchiveInfo {
  weeks:string[]; days:number; events:number; first:string; last:string
  recent:string; count:number; start:string; end:string
}
export const archiveInfo:ArchiveInfo|null = JSON.parse(import.meta.env.VITE_ARCHIVE_INFO || 'null')
export function combine(packets:Snapshot[]) {
  if(!packets.length || packets.some(p=>p.kind!==packets[0].kind)) throw Error('Inconsistent archive.')
  const days=packets.flatMap(p=>p.week.days).sort((a,b)=>a.day.localeCompare(b.day))
  if (new Set(days.map(d=>d.day)).size!==days.length) throw Error('Overlapping archive dates.')
  const sites=new Map(packets.flatMap(p=>p.week.sites.map(site=>[site[0],site] as const)))
  const merged=adaptWeek({...packets.at(-1)!.week,sites:[...sites.values()],days})
  for(const p of packets) for(const id of p.entries.keys()) merged.refs.set(id,p.digest)
  return merged
}

export async function browseArchive(recent=false) {
  const token=++generation
  const base=latest??useApp.getState().snapshot
  if(!base) return
  latest ??= base
  useFeed.setState({browsing:true,error:''})
  try {
    let packets: Snapshot[]
    if(archiveInfo && base.kind==='public') {
      const keys = recent ? [archiveInfo.recent] : archiveInfo.weeks
      packets=await Promise.all(keys.map(key=>loadSnapshot(key,root)))
      if(!recent){
        const h=useFeed.getState().head
        if(h){
          try {
            const i=await archive(h)
            const rolling=[...new Set(Object.values(i.days))].filter(k=>!keys.includes(k))
            // Load additional weeks only if they contain qualifying events.
            const nonempty=new Set(Object.values(i.events))
            packets.push(...await Promise.all(rolling.filter(k=>nonempty.has(k)).map(k=>k===base.digest?base:loadSnapshot(k,root))))
          } catch {
            if(token===generation) useFeed.setState({failed:true,error:'Showing the stored archive. Newer weeks are unavailable.'})
          }
        }else if(base.catalog.events.length) packets.push(base)
      }
    } else {
      if (!useFeed.getState().head) await refresh()
      const h=useFeed.getState().head
      if(!h) throw Error('The history index is unavailable.')
      const i=await archive(h)
      const nonempty=new Set(Object.values(i.events))
      const keys=[...new Set(Object.keys(i.days).sort().map(d=>i.days[d]))].filter(k=>nonempty.has(k))
      if(!keys.length) throw Error('No earlier published events in this archive.')
      packets=await Promise.all((recent?keys.slice(-1):keys).map(k=>loadSnapshot(k,root)))
    }
    if(token!==generation) return
    install(packets.length===1?packets[0]:combine(packets))
    useApp.getState().selectPlace({id:'all',name:'All events',lat:32.2226,lon:-110.9747,tz:'America/Phoenix',region:'all',radiusKm:0})
  } catch(e) {
    if(token===generation) useFeed.setState({browsing:false,error:(e as Error).message})
  }
}

let surveyCache:{key:string;value:SurveyIndex}|undefined

export async function browseContinent(place=continent,day?:string) {
  const token=++generation
  const base=latest??useApp.getState().snapshot
  if(!base) return
  latest??=base
  useFeed.setState({error:'',browsing:true})
  try {
    if(!useFeed.getState().head) await refresh()
    const key=useFeed.getState().head?.status.northAmerica
    if(!key) throw Error('North American observations are not available yet.')
    if(surveyCache?.key!==key) {
      const bytes=await verifiedAsset(root,key,'json')
      surveyCache={key,value:parseSurvey(new TextDecoder().decode(bytes))}
    }
    const survey=surveyCache.value
    const chosen=chooseSurvey(survey,place.when,day)
    const found=await loadSnapshot(survey.days[chosen].key,root)
    if(found.kind!==base.kind||found.week.region!=='na'||found.week.days.length!==1||found.week.days[0].day!==chosen.slice(0,10)||
      !found.week.days[0].survey) throw Error('Invalid regional survey')
    if(token!==generation) return
    const sample=found.week.days[0].survey
    const entry=survey.days[chosen]
    if(sample.first!==entry.first||sample.through!==entry.through||sample.reporting!==entry.reporting||
       sample.pressure!==entry.pressure||found.catalog.events.length!==entry.events) throw Error('Survey summary differs from observations.')
    useFeed.setState({survey,surveyDigest:key,newer:[],retired:false})
    install(found)
    useApp.getState().selectPlace({...place,region:'na'})
  } catch(e) {
    if(token===generation) useFeed.setState({browsing:false,error:(e as Error).message})
  }
}
