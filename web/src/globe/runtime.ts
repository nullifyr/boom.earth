/**
 * Per-canvas mutable runtime shared by all Three.js scene components and DOM overlays.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { createContext, useContext } from 'react'
import { Vector3, Vector4, type Texture } from 'three'
import type { QualityTier } from './quality'

export type TextureLevel = '1k' | '2k' | '4k' | '8k'

export const FRAME = {
  dpr: -40,
  clock: -30,
  camera: -20,
  scene: -10,
  anchors: -5,
} as const

export interface Anchor {
  x: number
  y: number
  visible: boolean
  title: string
  meta: string
  tone: 'bone' | 'signal' | 'ice'
}

export function createAnchor(): Anchor {
  return { x: 0, y: 0, visible: false, title: '', meta: '', tone: 'bone' }
}

export interface PaintUniforms {
  uDetailMap: { value: Texture | null }
  uDetailUv: { value: Vector4 }
  uDetailOn: { value: number }
  uPriorMap: { value: Texture | null }
  uPriorUv: { value: Vector4 }
  uPriorOn: { value: number }
  uCtxMap: { value: Texture | null }
  uCtxUv: { value: Vector4 }
  uCtxOn: { value: number }
  uCtxLod: { value: number }
  uDayLod: { value: number }
  uCloudFade: { value: number }
}

export function createPaintUniforms(): PaintUniforms {
  return {
    uDetailMap: { value: null },
    uDetailUv: { value: new Vector4(0.5,0.5,1,1) },
    uDetailOn: { value: 0 },
    uPriorMap: { value: null },
    uPriorUv: { value: new Vector4(0.5,0.5,1,1) },
    uPriorOn: { value: 0 },
    uCtxMap: { value: null },
    uCtxUv: { value: new Vector4(0.5, 0.5, 0.01, 0.01) },
    uCtxOn: { value: 0 },
    uCtxLod: { value: 6 },
    uDayLod: { value: 3 },
    uCloudFade: { value: 1 },
  }
}

export type BoomSeqPhase = 'idle' | 'arm' | 'chase' | 'sweep' | 'settle' | 'manual'

export interface BoomSeqRuntime {
  eventId: string | null
  phase: BoomSeqPhase
  /** Smooth 0..1 visibility multipliers driven by boomSequence.ts */
  carpetOpacity: number
  coneOpacity: number
  fanOpacity: number
  /** 0..1 live wavefront glow factor (0 when parked/settled) */
  liveGlow: number
  /** True while camera is scripted by Chase / Sweep / Settle */
  cameraActive: boolean
  /** 0..1 chase-to-sweep camera blend */
  sweepBlend: number
  /** Timestamp when settle began */
  settledAt: number
}

export interface GlobeRuntime {
  simTimeMs: number
  sunDir: Vector3
  gmst: number
  uniforms: {
    uSunDir: { value: Vector3 }
    uCloudOffset: { value: number }
    uPx: { value: number }
    uCloudMap: { value: Texture | null }
  }
  paint: PaintUniforms
  tier: QualityTier
  reducedMotion: boolean
  textureLevel: TextureLevel
  /** Active regional context patch resolution (km/texel), or null when only global map is active */
  ctxKmPerTexel: number | null
  /** Live screen CSS px per ground texel at look-at point while imagery loads */
  pxPerTexel: number
  camera: {
    flying: boolean
    scripted: boolean
    arrivedAt: number
    focusLat: number
    focusLon: number
    kmPerPixel: number
    altitudeKm: number
    progress: number
  }
  sequence: BoomSeqRuntime
  /** GPU pacing & DPR state */
  dprProp: [number, number]
  skipRender: number
  throttled: boolean
  resumedAt: number
  cutAt: number
  viewEnteredAt: number
  inputAt: number
  anchors: Map<string, Anchor>
  anchorListeners: Set<() => void>
}

export function createRuntime(tier: QualityTier, reducedMotion: boolean, nowMs: number): GlobeRuntime {
  const sunDir = new Vector3(1, 0, 0)
  return {
    simTimeMs: nowMs,
    sunDir,
    gmst: 0,
    uniforms: {
      uSunDir: { value: sunDir },
      uCloudOffset: { value: 0 },
      uPx: { value: 1 },
      uCloudMap: { value: null },
    },
    paint: createPaintUniforms(),
    tier,
    reducedMotion,
    textureLevel: '1k',
    ctxKmPerTexel: null,
    pxPerTexel: 1,
    camera: {
      flying: false,
      scripted: false,
      arrivedAt: -Infinity,
      focusLat: 36,
      focusLon: -104,
      kmPerPixel: 12,
      altitudeKm: 18500,
      progress: 1,
    },
    sequence: {
      eventId: null,
      phase: 'idle',
      carpetOpacity: 0,
      coneOpacity: 0,
      fanOpacity: 0,
      liveGlow: 0,
      cameraActive: false,
      sweepBlend: 0,
      settledAt: -Infinity,
    },
    dprProp: [1, 1],
    skipRender: 0,
    throttled: false,
    resumedAt: -Infinity,
    cutAt: -Infinity,
    viewEnteredAt: performance.now(),
    inputAt: -Infinity,
    anchors: new Map(),
    anchorListeners: new Set(),
  }
}

export const RuntimeContext = createContext<GlobeRuntime | null>(null)

export function useRuntime(): GlobeRuntime {
  const rt = useContext(RuntimeContext)
  if (!rt) throw new Error('useRuntime must be used inside <GlobeCanvas/>')
  return rt
}
