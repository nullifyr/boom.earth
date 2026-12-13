/**
 * Device capability tiers and adaptive DPR stepping.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
export function detectMobile(): boolean {
  if (typeof window === 'undefined') return false
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
  const small = Math.min(window.screen?.width ?? 1024, window.screen?.height ?? 1024) < 600
  return coarse || small
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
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
