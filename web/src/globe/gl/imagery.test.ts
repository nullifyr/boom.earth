import { expect, it, vi } from 'vitest'
import { detailPlan } from '../detailTiles'
import { RegionalTerrainLoader } from './imagery'
import type { GLDevice } from './context'

vi.mock('./context', () => ({
  createPlaceholderTexture: () => ({}),
  uploadBitmapTexture: () => ({}),
}))
vi.mock('../detailTiles', async importOriginal => ({
  ...await importOriginal<typeof import('../detailTiles')>(),
  mosaic: vi.fn(async () => ({})),
}))

it('keeps the last loaded patch through rapid plan changes and failed replacement', async () => {
  const { mosaic } = await import('../detailTiles')
  const dev = { gl: { deleteTexture: vi.fn() } } as unknown as GLDevice
  const loader = new RegionalTerrainLoader(dev, () => {})
  const a = detailPlan(32, -111, .1, false)!
  const b = detailPlan(33, -111, .1, false)!
  const c = detailPlan(34, -111, .1, false)!
  const d = detailPlan(35, -111, .1, false)!
  // No DOM canvas means DEM is offline. Color remains usable independently.
  loader.request(a)
  await vi.waitFor(() => expect(loader.request(a).hasColor).toBe(true))
  const original = loader.request(a)
  vi.mocked(mosaic).mockRejectedValueOnce(Error('offline'))
  expect(loader.request(b)).toBe(original)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(loader.request(b)).toBe(original)
  expect(loader.request(c)).toBe(original)
  expect(loader.request(d)).toBe(original)
  await vi.waitFor(() => expect(loader.request(d).key).toBe(d.key))
  expect(loader.request(null).hasColor).toBe(false)
  loader.dispose()
})
