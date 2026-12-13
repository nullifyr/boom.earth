/**
 * Device capability tiers and adaptive DPR stepping.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import type { WebGLRenderer } from 'three'

export interface QualityTier {
  mobile: boolean
  allow4k: boolean
  allow8k: boolean
  sphereSegments: number
  webgl2: boolean
  maxAnisotropy: number
}

export function msaaFor(tier: QualityTier, pixelRatio: number): number {
  return tier.webgl2 && !tier.mobile && pixelRatio < 1.5 ? 4 : 0
}

export function detectMobile(): boolean {
  if (typeof window === 'undefined') return false
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
  const small = Math.min(window.screen?.width ?? 1024, window.screen?.height ?? 1024) < 600
  return coarse || small
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
}

export function provisionalTier(mobile: boolean): QualityTier {
  return {
    mobile,
    allow4k: !mobile,
    allow8k: false,
    sphereSegments: mobile ? 160 : 288,
    webgl2: true,
    maxAnisotropy: 4,
  }
}

export function detectTier(gl: WebGLRenderer): QualityTier {
  const mobile = detectMobile()
  const maxTex = gl.capabilities.maxTextureSize
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  return {
    mobile,
    allow4k: !mobile && maxTex >= 4096,
    allow8k: !mobile && maxTex >= 8192 && (memory === undefined || memory >= 8),
    sphereSegments: mobile ? 160 : 288,
    webgl2: gl.capabilities.isWebGL2,
    maxAnisotropy: Math.min(mobile ? 4 : 8, gl.capabilities.getMaxAnisotropy()),
  }
}

export const maxDpr = (ratio: number): number => Math.min(2, Math.max(1, ratio || 1))

export function dprLevels(mobile: boolean, ratio: number): { levels: number[]; start: number } {
  const device = maxDpr(ratio)
  const steps = mobile ? [1, 1.25, Math.min(1.5, device), device] : [1, 1.25, 1.5, 1.75, device].filter((v) => v <= device)
  return { levels: [...new Set(steps)].sort((a, b) => a - b), start: mobile ? Math.min(1.5, device) : device }
}

export function declineLevel(levels: number[], index: number, fps: number, targetFps: number): number {
  if (index <= 0) return 0
  const want = levels[index] * Math.sqrt(Math.max(0, fps) / Math.max(1, targetFps))
  let i = index - 1
  while (i > 0 && levels[i] > want + 1e-6) i--
  return i
}
