import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { CanvasTexture, SRGBColorSpace } from 'three'
import { useApp } from '@/state/store'
import { detailPlan, mosaic, tileCache, type TilePlan } from './detailTiles'
import { FRAME, useRuntime, type GlobeRuntime } from './runtime'

function detailLayer(rt: GlobeRuntime) {
  const p = rt.paint
  const read = tileCache(rt.tier.mobile ? 8 : 16)
  let active = '',
    wanted = '',
    inFlight: AbortController | undefined
  let settled = 0,
    retryAt = 0
  let pending: { plan: TilePlan; canvas: HTMLCanvasElement } | undefined

  function clearPrevious() {
    p.uPriorOn.value = 0
    p.uPriorMap.value?.dispose()
    p.uPriorMap.value = null
  }
  function dispose() {
    inFlight?.abort()
    inFlight = undefined
    pending = undefined
    wanted = active = ''
    clearPrevious()
    p.uDetailMap.value?.dispose()
    p.uDetailMap.value = null
    p.uDetailOn.value = 0
  }
  async function load(plan: TilePlan) {
    const controller = new AbortController()
    inFlight = controller
    try {
      const canvas = await mosaic(plan, read, AbortSignal.any([controller.signal, AbortSignal.timeout(17500)]))
      if (!controller.signal.aborted) pending = { plan, canvas }
    } catch {
      if (!controller.signal.aborted) retryAt = performance.now() + 60000
      controller.abort()
    } finally {
      if (inFlight === controller) inFlight = undefined
    }
  }
  function frame(delta: number) {
    if (document.hidden) return
    const now = performance.now()
    const camera = rt.camera
    const intent = useApp.getState().cameraIntent
    const scripted = intent.kind === 'event' && camera.scripted
    const plan = scripted
      ? detailPlan(intent.lat, intent.lon, 0.33, rt.tier.mobile)
      : detailPlan(camera.focusLat, camera.focusLon, camera.kmPerPixel, rt.tier.mobile)
    const key = plan?.key ?? ''
    const step = rt.reducedMotion ? 1 : Math.min(delta, 0.1) * 2.6
    if (wanted !== key) {
      inFlight?.abort()
      inFlight = undefined
      pending = undefined
      wanted = key
      settled = now
      retryAt = 0
    }
    if (!plan) {
      p.uDetailOn.value = Math.max(0, p.uDetailOn.value - step)
      p.uPriorOn.value = Math.max(0, p.uPriorOn.value - step)
      if (!p.uDetailOn.value && !p.uPriorOn.value && active) dispose()
      return
    }
    if (pending && pending.plan.key === wanted) {
      clearPrevious()
      p.uPriorMap.value = p.uDetailMap.value
      p.uPriorUv.value.copy(p.uDetailUv.value)
      p.uPriorOn.value = p.uDetailOn.value
      const texture = new CanvasTexture(pending.canvas)
      texture.colorSpace = SRGBColorSpace
      texture.flipY = false
      texture.anisotropy = rt.tier.maxAnisotropy
      p.uDetailMap.value = texture
      p.uDetailUv.value.set(
        0.5 + plan.lon / 360,
        0.5 + plan.lat / 180,
        (plan.columns * plan.span) / 360,
        (plan.rows * plan.span) / 180,
      )
      p.uDetailOn.value = 0
      active = wanted
      pending = undefined
    }
    if (active) {
      p.uDetailOn.value = Math.min(1, p.uDetailOn.value + step)
      p.uPriorOn.value = Math.max(0, p.uPriorOn.value - step)
      if (p.uPriorMap.value && p.uPriorOn.value <= 0) clearPrevious()
    }
    if (
      wanted !== active &&
      !inFlight &&
      now > retryAt &&
      navigator.onLine &&
      (scripted || (!camera.flying && now - rt.inputAt > 180 && now - settled > 260))
    )
      void load(plan)
  }
  return { frame, dispose }
}

export function DetailImagery() {
  const rt = useRuntime()
  const layer = useMemo(() => detailLayer(rt), [rt])
  useEffect(() => () => layer.dispose(), [layer])
  useFrame((_, dt) => layer.frame(dt), FRAME.scene - 1)
  return null
}
