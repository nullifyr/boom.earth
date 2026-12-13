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
import { AIRCRAFT_ANCHOR_ID } from './runtime'
import { PLACE_ANCHOR_ID, STATION_HOVER_ANCHOR_ID } from './gl/sensors'
import type { Anchor, GlobeRuntime } from './runtime'
import s from './GlobeCanvas.module.css'

function hideCallout(root: HTMLDivElement | null, titleEl: HTMLSpanElement | null, metaEl: HTMLSpanElement | null) {
  if (!root || (root.style.opacity === '0' && !titleEl?.textContent && !metaEl?.textContent)) return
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
  const narrow = vpW - rightInset < 510
  const margin = narrow ? 8 : 24
  const maxX = Math.max(margin + 40, vpW - rightInset - margin)
  const edgeSlack = narrow ? 32 : 0
  const inBounds = anchor.x >= margin - edgeSlack && anchor.x <= maxX + edgeSlack &&
    anchor.y >= topInset - edgeSlack && anchor.y <= vpH - 28 + edgeSlack
  if (!inBounds) {
    hideCallout(root, titleEl, metaEl)
    return
  }

  const x = narrow ? Math.min(maxX, Math.max(margin, anchor.x)) : anchor.x
  const y = narrow ? Math.min(vpH - 12, Math.max(topInset + 8, anchor.y)) : anchor.y
  root.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
  const edge = Math.min(anchor.x - margin, maxX - anchor.x, anchor.y - topInset, vpH - 28 - anchor.y)
  root.style.opacity = narrow && edge < 0 ? String(1 + edge / edgeSlack) : '1'
  root.dataset.flip = anchor.x > maxX - 240 ? '1' : '0'
  root.dataset.compact = narrow ? '1' : '0'
  if (narrow) {
    const centerMin = Math.min(maxX, margin + 104)
    const centerMax = Math.max(centerMin, maxX - 104)
    const center = Math.min(centerMax, Math.max(centerMin, anchor.x))
    root.style.setProperty('--label-center', (center - x).toFixed(1) + 'px')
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
        const narrow = w - rightInset < 510
        const margin = narrow ? 8 : 24
        const maxX = Math.max(margin + 40, w - rightInset - margin)
        const edgeSlack = narrow ? 32 : 0
        const pInBounds = pAnchor && pAnchor.x >= margin - edgeSlack && pAnchor.x <= maxX + edgeSlack &&
          pAnchor.y >= topInset - edgeSlack && pAnchor.y <= h - 30 + edgeSlack
        if (crowded || !pAnchor || !pAnchor.visible || !pInBounds) {
          hideCallout(pEl, placeTitle.current, placeMeta.current)
        } else {
          const x = narrow ? Math.min(maxX, Math.max(margin, pAnchor.x)) : pAnchor.x
          const y = narrow ? Math.min(h - 12, Math.max(topInset + 8, pAnchor.y)) : pAnchor.y
          pEl.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
          pEl.style.opacity = '1'
          pEl.dataset.flip = pAnchor.x > (w - rightInset) / 2 ? '1' : '0'
          pEl.dataset.compact = narrow ? '1' : '0'
          if (narrow) {
            const centerMin = Math.min(maxX, margin + 104)
            const centerMax = Math.max(centerMin, maxX - 104)
            const center = Math.min(centerMax, Math.max(centerMin, pAnchor.x))
            pEl.style.setProperty('--label-center', (center - pAnchor.x).toFixed(1) + 'px')
          } else {
            pEl.style.removeProperty('--label-center')
          }
          if (placeTitle.current.textContent !== pAnchor.title) placeTitle.current.textContent = pAnchor.title
          if (placeMeta.current.textContent !== pAnchor.meta) placeMeta.current.textContent = pAnchor.meta
        }
      }

      // On a phone the wavefront, aircraft and replay clock share the
      // top of the map. Keep the compact label across from SUN / ALT.
      const compact = w - rightInset < 510
      const mapBottom = h - st.uiInsets.bottom
      const craftLabel = compact && aircraft
        ? { ...aircraft, x: 118, y: mapBottom - 16,
            visible: aircraft.visible && aircraft.x > 0 && aircraft.x < w &&
              aircraft.y > topInset && aircraft.y < mapBottom && mapBottom > topInset + 90 }
        : aircraft
      applyCallout(
        craftRef.current,
        craftTitle.current,
        craftMeta.current,
        craftLabel,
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
      <div ref={craftRef} className={`${s.anchor} ${s.callout} ${s.craft}`} style={{ opacity: 0 }}>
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
