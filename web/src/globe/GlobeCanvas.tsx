import { useEffect, useRef, useState } from 'react'
import { useApp } from '@/state/store'
import { GlobeOverlay } from './GlobeOverlay'
import type { GlobeRuntime } from './runtime'
import { mountScene } from './gl/scene'
import s from './GlobeCanvas.module.css'

export function GlobeCanvas() {
  const [runtime] = useState<GlobeRuntime>(() => ({ anchors: new Map(), anchorListeners: new Set() }))
  const canvas = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    let dispose: (() => void) | undefined
    let pending = 0
    const fail = (error: unknown) => {
      console.warn('Globe unavailable', error)
      setFailed(true)
      useApp.getState().setGlobeReady(true)
    }
    const start = () => {
      try {
        dispose = mountScene(el, runtime, fail)
      } catch (error) {
        fail(error)
      }
    }
    const stop = () => {
      cancelAnimationFrame(pending)
      dispose?.()
      dispose = undefined
      runtime.anchors.clear()
      runtime.anchorListeners.forEach(update => update())
    }
    const lost = (e: Event) => {
      e.preventDefault()
      stop()
    }
    el.addEventListener('webglcontextlost', lost)
    el.addEventListener('webglcontextrestored', start)
    pending = requestAnimationFrame(start)
    return () => {
      el.removeEventListener('webglcontextlost', lost)
      el.removeEventListener('webglcontextrestored', start)
      stop()
    }
  }, [runtime, failed])
  return (
    <div className={s.root}>
      {failed ? <GlobeFallback /> : <>
        <canvas ref={canvas} aria-hidden="true" />
        <GlobeOverlay runtime={runtime} />
      </>}
    </div>
  )
}

function GlobeFallback() {
  const meridians = [30, 60]
  const parallels = [-60, -30, 0, 30, 60]
  return (
    <div className={s.fallback}>
      <svg className={s.fallbackFigure} viewBox="-101 -101 202 202" aria-hidden="true">
        <g fill="none" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke">
          <circle r="100" />
          <line x1="0" x2="0" y1="-100" y2="100" />
          {meridians.map((m) => (
            <ellipse key={`m${m}`} rx={Math.abs(Math.sin((m * Math.PI) / 180)) * 100} ry="100" />
          ))}
          {parallels.map((p) => {
            const y = -Math.sin((p * Math.PI) / 180) * 100
            const w = Math.cos((p * Math.PI) / 180) * 100
            return <line key={`p${p}`} x1={-w} x2={w} y1={y} y2={y} />
          })}
        </g>
      </svg>
      <p className={`t-label ${s.fallbackNote}`}>WEBGL 2 UNAVAILABLE · INSTRUMENT READOUTS REMAIN ACTIVE</p>
    </div>
  )
}
