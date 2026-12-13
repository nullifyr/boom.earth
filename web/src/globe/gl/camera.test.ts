import { expect, it } from 'vitest'
import type { AppState } from '@/state/store'
import type { BoomSequenceSample } from '../boomSequence'
import { CameraDirector } from './camera'

function setup() {
  const el = new EventTarget() as HTMLCanvasElement
  const camera = new CameraDirector(el, () => {}, () => {})
  const st = {
    cameraIntent: { kind: 'overview' }, selectedPlace: { id: 'tucson' }, view: 'landing',
    uiInsets: { left: 480, bottom: 0, right: 0, top: 60 },
  } as AppState
  const step = (reduced = false) => camera.update(st, { phase: 'idle' } as BoomSequenceSample, null,
    .1, reduced, 1440, 900)
  return { camera, st, el, step }
}

it('flies to a new place when a sheet opens and preserves a manual zoom across inset changes', () => {
  const { camera, st, el, step } = setup()
  const initial = step()
  st.view = 'explore'
  st.cameraIntent = { kind: 'place', lat: 32.22, lon: -110.97, radiusKm: 130 }
  st.uiInsets = { left: 0, top: 60, bottom: 160, right: 440 }
  const entering = step()
  expect(entering.flying).toBe(true)
  expect(entering.altKm).toBeLessThan(initial.altKm)
  expect(entering.altKm).toBeGreaterThan(initial.altKm * .9)
  st.uiInsets.right += 12
  expect(step().flying).toBe(true)
  for (let i = 0; i < 30; i++) step()
  const landed = step()
  expect(landed.flying).toBe(false)
  el.dispatchEvent(Object.assign(new Event('wheel'), { deltaY: -225, deltaMode: 0 }))
  for (let i = 0; i < 30; i++) step()
  const zoomed = step()
  expect(zoomed.altKm).toBeLessThan(landed.altKm)
  st.uiInsets.bottom += 100
  expect(step()).toMatchObject({ manual: true, altKm: zoomed.altKm, lat: zoomed.lat, lon: zoomed.lon })
  camera.dispose()
})

it('fits the full survey globe above the timeline and respects reduced motion', () => {
  const { camera, st, step } = setup()
  step()
  st.view = 'explore'
  st.uiInsets = { left: 0, right: 440, top: 60, bottom: 160 }
  const pose = step(true)
  expect(pose.flying).toBe(false)
  const radius = 450 / Math.tan(19 * Math.PI / 180) / Math.sqrt((1 + pose.altKm / 6371) ** 2 - 1)
  const cy = (1 - pose.shiftY) * 450
  expect(cy - radius * 1.035).toBeGreaterThan(60)
  expect(cy + radius * 1.035).toBeLessThan(740)
  camera.dispose()
})
