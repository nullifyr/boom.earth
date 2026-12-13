/**
 * Full-bleed WebGL2 3D globe canvas with ErrorBoundary, WebGL2 static SVG fallback, and automatic
 * context-loss stage recovery.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { Canvas } from '@react-three/fiber'
import { Component, useEffect, useRef, useState, type ReactNode } from 'react'
import { Color, WebGLRenderer } from 'three'
import { useApp } from '@/state/store'
import { palette } from '@/ui/system/palette'
import { onContextRestored } from './contextLoss'
import { GlobeOverlay } from './GlobeOverlay'
import { detectMobile, dprLevels, prefersReducedMotion, provisionalTier } from './quality'
import { createRuntime } from './runtime'
import { GlobeScene } from './Scene'
import s from './GlobeCanvas.module.css'

const CONTEXT: WebGLContextAttributes = {
  alpha: false,
  antialias: false,
  depth: false,
  stencil: false,
  premultipliedAlpha: true,
  preserveDrawingBuffer: false,
  powerPreference: 'high-performance',
}

function createRenderer({ canvas }: { canvas: unknown }): WebGLRenderer {
  const el = canvas as HTMLCanvasElement
  const context = el.getContext('webgl2', CONTEXT) ?? undefined
  return new WebGLRenderer({ canvas: el, context, ...CONTEXT })
}

function webgl2Available(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!c.getContext('webgl2')
  } catch {
    return false
  }
}

export function GlobeCanvas() {
  const [supported] = useState(webgl2Available)
  const [failed, setFailed] = useState(false)
  const [restores, setRestores] = useState(0)
  const unavailable = !supported || failed

  useEffect(() => {
    if (unavailable) useApp.getState().setGlobeReady(true)
  }, [unavailable])

  return (
    <div className={s.root}>
      {unavailable ? (
        <GlobeFallback />
      ) : (
        <SceneBoundary onError={() => setFailed(true)}>
          <GlobeStage key={restores} onRestored={() => setRestores((n) => n + 1)} />
        </SceneBoundary>
      )}
    </div>
  )
}

function GlobeStage({ onRestored }: { onRestored: () => void }) {
  const [runtime] = useState(() => {
    const mobile = detectMobile()
    const rt = createRuntime(provisionalTier(mobile), prefersReducedMotion(), Date.now())
    const { start } = dprLevels(mobile, typeof window === 'undefined' ? 1 : window.devicePixelRatio)
    rt.dprProp[0] = start
    rt.dprProp[1] = start
    return rt
  })
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
  const restoredRef = useRef(onRestored)
  restoredRef.current = onRestored

  useEffect(() => {
    const mql = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!mql) return
    const sync = () => {
      runtime.reducedMotion = mql.matches
    }
    sync()
    mql.addEventListener('change', sync)
    return () => mql.removeEventListener('change', sync)
  }, [runtime])

  useEffect(() => (canvas ? onContextRestored(canvas, () => restoredRef.current()) : undefined), [canvas])

  return (
    <>
      <Canvas
        dpr={runtime.dprProp}
        gl={createRenderer}
        camera={{ fov: 30, near: 0.005, far: 400, position: [0, 0, 4] }}
        flat
        onCreated={({ gl, camera }) => {
          ;(camera as typeof camera & { manual?: boolean }).manual = true
          gl.setClearColor(new Color(palette.ink0), 1)
          gl.debug.checkShaderErrors = import.meta.env.DEV
          setCanvas(gl.domElement)
        }}
        aria-hidden
      >
        <GlobeScene runtime={runtime} />
      </Canvas>
      <GlobeOverlay runtime={runtime} />
    </>
  )
}

class SceneBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    console.error('[globe] WebGL scene failed, rendering static fallback:', error)
    this.props.onError()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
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
