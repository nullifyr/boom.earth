/**
 * Root application shell connecting the full-bleed 3D WebGL globe, instrument HUD,
 * Landing console, Timeline strip, right-docked EventList / BoomDetail Sheet, and About overlay.
 */
import { useEffect } from 'react'
import { FeedController } from '@/app/FeedController'
import { exitBootCurtain } from '@/app/bootCurtain'
import { GlobeCanvas } from '@/globe/GlobeCanvas'
import { useApp } from '@/state/store'
import { Hud } from '@/ui/hud/Hud'
import { Landing } from '@/ui/landing/Landing'
import { AboutOverlay } from '@/ui/pages/AboutOverlay'
import { BoomDetail } from '@/ui/results/BoomDetail'
import { EventList } from '@/ui/results/EventList'
import { Timeline } from '@/ui/results/Timeline'
import { Sheet } from '@/ui/system'

export function App() {
  const view = useApp((st) => st.view)
  const globeReady = useApp((st) => st.globeReady)
  const boot = useApp((st) => st.boot)

  // Load the pinned same-origin overview.
  useEffect(() => {
    void boot()
  }, [boot])

  // Glide centered boot wordmark onto the HUD wordmark after the first globe frame
  useEffect(() => {
    if (globeReady) {
      const raf = requestAnimationFrame(() => exitBootCurtain())
      return () => cancelAnimationFrame(raf)
    }
    const ceiling = window.setTimeout(exitBootCurtain, 3500)
    return () => window.clearTimeout(ceiling)
  }, [globeReady])

  // Global keyboard shortcuts (DESIGN.md §9)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable
      const st = useApp.getState()

      if (e.key === 'Escape') {
        if (st.aboutOpen) {
          st.setAboutOpen(false)
        } else if (st.view === 'event') {
          st.backToExplore()
        } else if (st.view === 'explore') {
          st.backToLanding()
        }
        return
      }

      if (typing || st.aboutOpen) return

      if (e.key === '/') {
        e.preventDefault()
        if (st.view !== 'landing') st.backToLanding()
        window.setTimeout(() => {
          document.getElementById('boom-search-input')?.focus()
        }, 40)
      } else if (e.key === ' ' && st.view === 'event') {
        e.preventDefault()
        st.toggleReplay()
      } else if (e.key === 'ArrowLeft' && st.view === 'event') {
        e.preventDefault()
        void st.stepEvent(-1)
      } else if (e.key === 'ArrowRight' && st.view === 'event') {
        e.preventDefault()
        void st.stepEvent(1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      <FeedController />
      <GlobeCanvas />
      <Hud />

      {view === 'landing' ? <Landing /> : null}

      {view !== 'landing' ? (
        <>
          <Timeline />
          <Sheet>{view === 'event' ? <BoomDetail /> : <EventList />}</Sheet>
        </>
      ) : null}

      <AboutOverlay />
    </>
  )
}
