/**
 * Zero-re-render screen-space DOM callouts pinned to 3D globe anchors (`runtime.anchors`):
 *  - Place coordinate plate (`32.223°N 110.975°W · TUCSON`)
 *  - Live supersonic aircraft callout (`MACH 1.42 · HDG 192° SSW · 11.4 km ALT`)
 *  - Hovered station callout (`TUC · DIRECT · +0.29 s RESID · 1.82 Pa`)
 *
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { useEffect, useRef } from 'react'
import { useApp } from '@/state/store'
import { AIRCRAFT_ANCHOR_ID } from './BoomCarpetOverlay'
import { PLACE_ANCHOR_ID } from './PlaceMarker'
import { STATION_HOVER_ANCHOR_ID } from './SensorField'
import type { Anchor, GlobeRuntime } from './runtime'
import s from './GlobeCanvas.module.css'

function hideCallout(root: HTMLDivElement | null, titleEl: HTMLSpanElement | null, metaEl: HTMLSpanElement | null) {
  if (!root || root.style.opacity === '0') return
  root.style.opacity = '0'
  root.removeAttribute('data-flip')
  root.removeAttribute('data-compact')
  root.removeAttribute('data-below')
  root.removeAttribute('data-tone')
  root.style.removeProperty('--label-center')
  if (titleEl) titleEl.textContent = ''
  if (metaEl) metaEl.textContent = ''
}

function applyCallout(
  root: HTMLDivElement | null,
  titleEl: HTMLSpanElement | null,
  metaEl: HTMLSpanElement | null,
  anchor: Anchor | undefined,
  vpW: number,
  vpH: number,
  rightInset: number,
  topInset: number,
) {
  if (!root || !titleEl || !metaEl) return
  if (!anchor || !anchor.visible) {
    hideCallout(root, titleEl, metaEl)
    return
  }
  const margin = 24
  const maxX = Math.max(margin + 40, vpW - rightInset - margin)
  const inBounds = anchor.x >= margin && anchor.x <= maxX && anchor.y >= topInset && anchor.y <= vpH - 28
  if (!inBounds) {
    hideCallout(root, titleEl, metaEl)
    return
  }

  root.style.transform = `translate3d(${anchor.x.toFixed(1)}px, ${anchor.y.toFixed(1)}px, 0)`
  root.style.opacity = '1'
  root.dataset.flip = anchor.x > maxX - 240 ? '1' : '0'
  const narrow = vpW - rightInset < 510
  root.dataset.compact = narrow ? '1' : '0'
  if (narrow) {
    const center = Math.min(maxX - 104, Math.max(margin + 104, anchor.x))
    root.style.setProperty('--label-center', (center - anchor.x).toFixed(1) + 'px')
  } else {
    root.style.removeProperty('--label-center')
  }
  root.dataset.below = anchor.y < topInset + 96 ? '1' : '0'
  root.dataset.tone = anchor.tone

  if (titleEl.textContent !== anchor.title) titleEl.textContent = anchor.title
  if (metaEl.textContent !== anchor.meta) metaEl.textContent = anchor.meta
}

export function GlobeOverlay({ runtime }: { runtime: GlobeRuntime }) {
  const containerRef = useRef<HTMLDivElement>(null)

  const placeRef = useRef<HTMLDivElement>(null)
  const placeTitle = useRef<HTMLSpanElement>(null)
  const placeMeta = useRef<HTMLSpanElement>(null)

  const craftRef = useRef<HTMLDivElement>(null)
  const craftTitle = useRef<HTMLSpanElement>(null)
  const craftMeta = useRef<HTMLSpanElement>(null)

  const staRef = useRef<HTMLDivElement>(null)
  const staTitle = useRef<HTMLSpanElement>(null)
  const staMeta = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const update = () => {
      const box = containerRef.current
      if (!box) return
      const w = box.clientWidth
      const h = box.clientHeight
      const st = useApp.getState()
      const rightInset = st.view === 'landing' ? 0 : st.uiInsets.right || 0
      const topInset = st.uiInsets.top || 64

      // Place reticle label
      const pAnchor = runtime.anchors.get(PLACE_ANCHOR_ID)
      const aircraft = runtime.anchors.get(AIRCRAFT_ANCHOR_ID)
      const crowded = aircraft?.visible && pAnchor && Math.abs(aircraft.y - pAnchor.y) < 90 &&
        Math.abs(aircraft.x - pAnchor.x) < 260
      const pEl = placeRef.current
      if (pEl && placeTitle.current && placeMeta.current) {
        if (crowded || !pAnchor || !pAnchor.visible || pAnchor.x > w - rightInset - 24 || pAnchor.x < 24 || pAnchor.y < topInset || pAnchor.y > h - 30) {
          hideCallout(pEl, placeTitle.current, placeMeta.current)
        } else {
          pEl.style.transform = `translate3d(${pAnchor.x.toFixed(1)}px, ${pAnchor.y.toFixed(1)}px, 0)`
          pEl.style.opacity = '1'
          pEl.dataset.flip = pAnchor.x > (w - rightInset) / 2 ? '1' : '0'
          const narrow = w - rightInset < 510
          pEl.dataset.compact = narrow ? '1' : '0'
          if (narrow) {
            pEl.style.setProperty('--label-center', (Math.min(w-rightInset-120,Math.max(120,pAnchor.x))-pAnchor.x).toFixed(1)+'px')
          } else {
            pEl.style.removeProperty('--label-center')
          }
          if (placeTitle.current.textContent !== pAnchor.title) placeTitle.current.textContent = pAnchor.title
          if (placeMeta.current.textContent !== pAnchor.meta) placeMeta.current.textContent = pAnchor.meta
        }
      }

      applyCallout(
        craftRef.current,
        craftTitle.current,
        craftMeta.current,
        runtime.anchors.get(AIRCRAFT_ANCHOR_ID),
        w,
        h,
        rightInset,
        topInset,
      )
      applyCallout(
        staRef.current,
        staTitle.current,
        staMeta.current,
        runtime.anchors.get(STATION_HOVER_ANCHOR_ID),
        w,
        h,
        rightInset,
        topInset,
      )
    }

    runtime.anchorListeners.add(update)
    return () => {
      runtime.anchorListeners.delete(update)
    }
  }, [runtime])

  return (
    <div ref={containerRef} className={s.overlay} aria-hidden="true">
      {/* Place reticle coordinate plate */}
      <div ref={placeRef} className={s.anchor} style={{ opacity: 0 }}>
        <div className={s.coord}>
          <span ref={placeTitle} className={s.coordTitle} />
          <span ref={placeMeta} className={s.coordMeta} />
        </div>
      </div>

      {/* Live supersonic aircraft callout */}
      <div ref={craftRef} className={`${s.anchor} ${s.callout}`} style={{ opacity: 0 }}>
        <svg className={s.calloutLeader} width="44" height="24" viewBox="0 0 44 24">
          <path d="M0 0 L18 -24 L44 -24" fill="none" stroke="currentColor" strokeWidth="1" />
        </svg>
        <div className={s.calloutBox}>
          <span ref={craftTitle} className={s.calloutName} />
          <span ref={craftMeta} className={s.calloutMeta} />
        </div>
      </div>

      {/* Station hover callout */}
      <div ref={staRef} className={`${s.anchor} ${s.callout}`} style={{ opacity: 0 }}>
        <svg className={s.calloutLeader} width="44" height="24" viewBox="0 0 44 24">
          <path d="M0 0 L18 -24 L44 -24" fill="none" stroke="currentColor" strokeWidth="1" />
        </svg>
        <div className={s.calloutBox}>
          <span ref={staTitle} className={s.calloutName} />
          <span ref={staMeta} className={s.calloutMeta} />
        </div>
      </div>
    </div>
  )
}
