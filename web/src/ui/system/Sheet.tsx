/**
 * Right-docked 420px instrument panel on desktop; toggleable height bottom sheet on mobile.
 * Publishes its covered right width into `store.uiInsets` so the 3D globe CameraDirector shifts
 * the planet smoothly into the open canvas space!
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { isStacked } from '@/lib/layout'
import { useApp } from '@/state/store'
import { cx } from './primitives'
import s from './Sheet.module.css'

export function Sheet({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const eventId = useApp(st => st.selectedEventId)
  const place = useApp(st => st.selectedPlace)
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [eventId, place])
  const [snap, setSnap] = useState<'mid' | 'expanded' | 'collapsed'>('mid')

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const stacked = isStacked(window.innerWidth, window.innerHeight)
      const rect = el.getBoundingClientRect()
      if (stacked) {
        document.documentElement.style.setProperty('--panel-height', rect.height + 'px')
        useApp.getState().setUiInsets({ right: 0, bottom: rect.height })
      } else {
        document.documentElement.style.removeProperty('--panel-height')
        useApp.getState().setUiInsets({ right: rect.width })
      }
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener('resize', update)
    return () => {
      ro.disconnect()
      document.documentElement.style.removeProperty('--panel-height')
      window.removeEventListener('resize', update)
      if (isStacked(window.innerWidth, window.innerHeight)) {
        useApp.getState().setUiInsets({ right: 0, bottom: 0 })
      } else {
        useApp.getState().setUiInsets({ right: 0 })
      }
    }
  }, [snap])

  const cycleSnap = () => {
    setSnap((cur) => (cur === 'mid' ? 'expanded' : cur === 'expanded' ? 'collapsed' : 'mid'))
  }

  return (
    <aside
      ref={ref}
      className={cx(s.sheet, className)}
      data-expanded={snap === 'expanded' ? 'true' : undefined}
      data-collapsed={snap === 'collapsed' ? 'true' : undefined}
    >
      <button type="button" className={s.handle} onClick={cycleSnap} aria-label="Resize panel height">
        <span className={s.handleBar} />
        <span>{snap === 'expanded' ? 'HALF' : snap === 'collapsed' ? 'OPEN' : 'EXPAND'}</span>
        <span className={s.handleBar} />
      </button>
      <div ref={scroll} className={s.scroll}>{children}</div>
    </aside>
  )
}
