/**
 * Boot curtain exit choreography: settles the breathing dot (240 ms), glides the centered vector
 * wordmark smoothly onto `[data-hud-wordmark] svg` (760 ms, vertical rise + scale leading
 * horizontal slide), fades `.bs-ink` (560 ms after 120 ms delay), and removes `#boot-static`.
 * Under `prefers-reduced-motion: reduce`, performs a single 200 ms linear fade with zero motion.
 *
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { prefersReducedMotion } from '@/globe/quality'

export const CURTAIN = { settle: 240, glide: 760, inkDelay: 120, ink: 560, reduced: 200 } as const
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)'
const EASE_IN_OUT = 'cubic-bezier(0.6, 0, 0.2, 1)'
const RISE = 'cubic-bezier(0.4, 0, 0.1, 1)'

let exited = false

export function dropBootCurtain(): void {
  exited = true
  delete document.documentElement.dataset.boot
  document.getElementById('boot-static')?.remove()
}

export function exitBootCurtain(): void {
  if (exited) return
  exited = true
  const root = document.getElementById('boot-static')
  const ink = root?.querySelector<HTMLElement>('.bs-ink')
  const glider = root?.querySelector<HTMLElement>('.bs-glide')
  const mark = root?.querySelector<HTMLElement>('.bs-mark')
  if (!root || !ink || !glider || !mark || typeof root.animate !== 'function') {
    dropBootCurtain()
    return
  }
  const finish = () => dropBootCurtain()

  if (prefersReducedMotion()) {
    root
      .animate([{ opacity: 1 }, { opacity: 0 }], { duration: CURTAIN.reduced, easing: 'linear', fill: 'forwards' })
      .finished.then(finish, finish)
    return
  }

  const dot = root.querySelector<HTMLElement>('.bs-dot')
  if (dot) {
    const nowOp = Number.parseFloat(getComputedStyle(dot).opacity)
    dot.style.animation = 'none'
    dot.animate([{ opacity: Number.isFinite(nowOp) ? nowOp : 1 }, { opacity: 1 }], {
      duration: CURTAIN.settle,
      easing: EASE_OUT,
      fill: 'forwards',
    })
  }

  ink.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: CURTAIN.ink,
    delay: CURTAIN.inkDelay,
    easing: EASE_IN_OUT,
    fill: 'forwards',
  })

  const target = document.querySelector<SVGElement>('[data-hud-wordmark] svg')
  const from = mark.getBoundingClientRect()
  const to = target?.getBoundingClientRect()
  let glide: Promise<unknown>
  if (to && to.width > 0 && to.height > 0 && from.width > 0 && from.height > 0) {
    const k = to.height / from.height
    const dx = to.left + to.width / 2 - (from.left + from.width / 2)
    const dy = to.top + to.height / 2 - (from.top + from.height / 2)
    const side = glider.animate([{ transform: 'translateX(0px)' }, { transform: `translateX(${dx}px)` }], {
      duration: CURTAIN.glide,
      easing: EASE_IN_OUT,
      fill: 'forwards',
    })
    const rise = mark.animate(
      [{ transform: 'translateY(0px) scale(1)' }, { transform: `translateY(${dy}px) scale(${k})` }],
      { duration: CURTAIN.glide, easing: RISE, fill: 'forwards' },
    )
    glide = Promise.all([side.finished, rise.finished])
  } else {
    delete document.documentElement.dataset.boot
    glide = mark.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: CURTAIN.ink,
      delay: CURTAIN.inkDelay,
      easing: EASE_IN_OUT,
      fill: 'forwards',
    }).finished
  }
  glide.then(finish, finish)
}
