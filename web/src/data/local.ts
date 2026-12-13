import { directArrival, trackXY } from './arrival'
import { timezoneForCoordinates } from './timezone'
import type { NamedPlace } from './places'
import type { CatalogEventSummary } from './types'
import { haversineKm } from '@/lib/geo'

/** Build a map pin after its coordinate timezone has been resolved. */
export async function locationPointAsync(lat: number, lon: number, name = 'Map pin', accuracyM?: number): Promise<NamedPlace> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180) throw Error('Invalid coordinates')
  const tz = await timezoneForCoordinates(lat, lon)
  return { id:'point',name,lat,lon,accuracyM,tz,radiusKm:160,region:'tucson' }
}

/** Invert wall-clock time over the actual offsets either side of a DST transition. */
export function localInstants(value: string, tz: string): number[] {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return []
  const wanted=Date.parse(value+':00Z')
  if (!Number.isFinite(wanted) || new Date(wanted).toISOString().slice(0,16)!==value) return []
  const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  const wall=(t:number)=>{
    const p=Object.fromEntries(formatter.formatToParts(t).map(i=>[i.type,i.value]))
    return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute)
  }
  const offsets=[wanted-86400000,wanted,wanted+86400000].map(t=>wall(t)-t)
  return [...new Set(offsets.map(off=>wanted-off))].filter(t=>wall(t)===wanted).sort((a,b)=>a-b)
}

export function browserPosition(): Promise<NamedPlace> {
  return new Promise((resolve,reject)=>{
    if (!navigator.geolocation) return reject(Error('Location unavailable. Enter a place or drop a pin.'))
    navigator.geolocation.getCurrentPosition(p=>{
      const {latitude,longitude,accuracy}=p.coords
      void locationPointAsync(latitude,longitude,'Your location',accuracy).then(resolve,reject)
    },()=>reject(Error('Location unavailable. Enter a place or drop a pin.')),
    {enableHighAccuracy:true,maximumAge:60000,timeout:10000})
  })
}

// No remote autocomplete. Only the text of an explicit submitted lookup leaves the browser.
export async function addressMatches(query: string, signal: AbortSignal): Promise<NamedPlace[]> {
  const url=new URL('https://photon.komoot.io/api/')
  url.searchParams.set('q',query)
  url.searchParams.set('limit','5')
  const result=await fetch(url,{signal,referrerPolicy:'no-referrer',credentials:'omit'})
  if (!result.ok) throw Error('Address search unavailable. Enter coordinates or drop a pin.')
  const data=await result.json()
  if (!Array.isArray(data.features)) throw Error('Address search unavailable.')
  return Promise.all(data.features.slice(0,5).map(async (f:{geometry:{coordinates:number[]};properties:Record<string,string>})=>{
    const [lon,lat]=f.geometry.coordinates, p=f.properties
    const label=[p.housenumber,p.street,p.name,p.city,p.state,p.country].filter(Boolean).join(' ').slice(0,145)
    if (!label) throw Error('Unrecognized address')
    const place=await locationPointAsync(lat,lon,label)
    return p.housenumber ? place : {...place,id:'area',name:label+' (area)'}
  }))
}

export type Estimate = { time:number; start:number; end:number; local:boolean; edge:boolean }
const predictions=new WeakMap<NamedPlace,WeakMap<CatalogEventSummary,Estimate>>()
export function estimate(e: CatalogEventSummary, place: NamedPlace): Estimate {
  const seen=predictions.get(place) ?? new WeakMap<CatalogEventSummary,Estimate>()
  predictions.set(place,seen)
  const cached=seen.get(e)
  if(cached) return cached
  const t=Date.parse(e.t_utc), m=e.model
  const fallback={time:t,start:t,end:t,local:false,edge:false}
  if(!m || place.id==='all') return fallback
  const h=place.elevationM ?? m.origin[2]
  const radius=place.id==='point' ? (place.accuracyM ?? 0)/1000 : 8
  if(haversineKm(place,{lat:e.anchor_lat,lon:e.anchor_lon})>240+radius) return fallback
  const values:number[]=[]
  const sample=(lat:number,lon:number)=>{
    const [x]=trackXY(m,[lat,lon,h])
    if(Math.abs(x+m.speed*m.t0)>150) return null
    const dt=directArrival(m,[lat,lon,h])
    return dt===null ? null : t+dt*1000
  }
  const center=sample(place.lat,place.lon)
  if(center!==null) values.push(center)
  if(radius>0) for(let i=0;i<8;i++) {
    const angle=i*Math.PI/4
    const time=sample(place.lat+radius*Math.cos(angle)/111.2,place.lon+radius*Math.sin(angle)/(111.2*Math.cos(place.lat*Math.PI/180)))
    if(time!==null) values.push(time)
  }
  const result=values.length ? {time:center??values[0],start:Math.min(...values),end:Math.max(...values),
    local:true,edge:values.length<(radius>0?9:1)} : fallback
  seen.set(e,result)
  return result
}

export function arrivalLabel(e:CatalogEventSummary, place:NamedPlace) {
  if (e.verdict === 'unresolved') return 'Source unresolved · no reliable local arrival'
  const a=estimate(e,place)
  if (!a.local) return e.model ? 'Nearby track · no modeled arrival here' : 'Regional observation'
  const format=new Intl.DateTimeFormat('en-US',{timeZone:place.tz,hour:'numeric',minute:'2-digit',timeZoneName:'short'})
  const left=format.format(Math.floor(a.start/60000)*60000), right=format.format(Math.ceil(a.end/60000)*60000)
  const label=a.end-a.start<30000 ? 'Around '+format.format(Math.round(a.time/60000)*60000) : left+' – '+right
  return label+(a.edge?' · partial area':'')+(place.elevationM==null?' · approximate terrain':'')
}

export function rank(e:CatalogEventSummary,place:NamedPlace) {
  const p=estimate(e,place)
  const err=place.when==null ? 0 : Math.max(0,p.start-place.when,place.when-p.end)
  return err + (p.local ? 0 : 20*60000)
}
