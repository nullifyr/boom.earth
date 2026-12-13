import { useEffect, useRef } from 'react'
import { browseContinent, lineage, openOriginal, refresh, releaseSelection, useFeed } from '@/data/feed'
import { useApp } from '@/state/store'

export function FeedController() {
  const ready=useApp(s=>s.globeReady && !!s.snapshot)
  const event=useApp(s=>s.selectedEventId)
  const view=useApp(s=>s.view)
  const head=useFeed(s=>s.head)
  const deadline=head?.status.nextCheck
  const offset=useFeed(s=>s.offset)
  const previous=useRef(view)
  useEffect(()=>{
    if(view==='landing' && previous.current!=='landing') {
      releaseSelection()
      if (['e','region'].some(k=>new URL(location.href).searchParams.has(k))) history.replaceState({},'',location.pathname)
    }
    previous.current=view
  },[view])
  useEffect(()=>{
    if(!ready) return
    const u=new URL(location.href)
    const id=u.searchParams.get('e'), key=u.searchParams.get('v')
    if(id && key) void openOriginal(key,id)
    else if(u.searchParams.get('region')==='na') void browseContinent(undefined, u.searchParams.get('window')??undefined)
    const check=()=>{ if (!document.hidden && navigator.onLine) void refresh() }
    const offline=()=>useFeed.setState({failed:true})
    // Wait for the boot curtain and a painted overview before touching the live feed.
    const after=setTimeout(check,1200)
    const interval=setInterval(check,60000)
    document.addEventListener('visibilitychange',check)
    window.addEventListener('online',check)
    window.addEventListener('offline',offline)
    return ()=>{
      clearTimeout(after); clearInterval(interval)
      document.removeEventListener('visibilitychange',check)
      window.removeEventListener('online',check)
      window.removeEventListener('offline',offline)
    }
  },[ready])
  useEffect(()=>{
    if(!deadline) return
    const left=Date.parse(deadline)-Date.now()-offset
    if(left<=0 || left>86400000) return
    const timer=setTimeout(()=>{if(!document.hidden) void refresh()},left+100)
    return ()=>clearTimeout(timer)
  },[deadline,offset])
  useEffect(()=>{
    useFeed.setState({newer:[],retired:false})
    if(event && head && useApp.getState().snapshot?.week.region!=='na' && useApp.getState().snapshot?.digest!==head.snapshot)
      void lineage(event,head).catch(()=>useFeed.setState({failed:true}))
  },[event,head?.index])
  return null
}
