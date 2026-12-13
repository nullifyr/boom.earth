import { chooseDemZoom } from './gl/imagery'
import { expect, it, vi } from 'vitest'
import { detailPlan, tileCache, tileUrl, type TilePlan } from './detailTiles'
import { boomSettlePose, minRangeFor, NO_INSETS } from './framing'

function bounds(p: TilePlan, x: number, y: number) {
  return new URL(tileUrl(p, x, y)).searchParams.get('BBOX')!.split(',').map(Number)
}

it('keeps orbital views local and frames a direct replay before texture upgrades', () => {
  expect(detailPlan(35, -104, 12, false)).toBeNull()
  const vp = { width: 1440, height: 1000 }
  const range = boomSettlePose(vp, NO_INSETS, { lat: 32, lon: -111 }, 240, minRangeFor(vp, '1k', 0.0272)).range
  expect(range).toBeLessThan(0.18)
  expect(detailPlan(32, -111, 0.32, false)!.span).toBe(2)
  expect(detailPlan(32, -111, 0.024, false)!.span).toBe(0.125)
})

it('seams share their exact edges with north first, even when wrapping longitude', () => {
  for (const [lat, lon] of [
    [32.2226, -110.9747],
    [31.39, -113.6],
    [-57, 179.99],
    [72, -179.99],
  ]) {
    const plan = detailPlan(lat, lon, 0.023, false)!
    expect(plan.columns * plan.rows).toBeLessThanOrEqual(9)
    const a = bounds(plan, 0, 0),
      b = bounds(plan, 1, 0),
      c = bounds(plan, 0, 1)
    expect(Math.abs(a[3] - b[1]) % 360).toBe(0)
    expect(a[0]).toBe(c[2])
    expect(a[2]).toBeGreaterThan(a[0])
    expect(a[1]).toBeGreaterThanOrEqual(-180)
    expect(b[3]).toBeLessThanOrEqual(180)
    expect(tileUrl(plan, 0, 0)).not.toContain(String(lat.toFixed(4)))
  }
})

it('reuses successful tiles and never caches an error response', async () => {
  const read = tileCache(2)
  const fake = vi
    .fn()
    .mockResolvedValueOnce(new Response('offline', { status: 503 }))
    .mockResolvedValueOnce(new Response('data', { headers: { 'Content-Type': 'image/jpeg' } }))
  vi.stubGlobal('fetch', fake)
  try {
    const signal = new AbortController().signal
    await expect(read('x', signal)).rejects.toThrow()
    expect(await read('x', signal)).toBe(await read('x', signal))
    expect(fake).toHaveBeenCalledTimes(2)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('limits complete response bodies across simultaneous mosaics to four', async () => {
  const read = tileCache(12)
  let active = 0, peak = 0
  vi.stubGlobal('fetch', async () => {
    peak = Math.max(peak, ++active)
    return {
      ok: true, headers: new Headers({ 'Content-Type': 'image/jpeg' }),
      async blob() {
        await new Promise(resolve => setTimeout(resolve, 5))
        active--
        return new Blob()
      },
    }
  })
  try {
    const signal = new AbortController().signal
    await Promise.all(Array.from({ length: 12 }, (_, i) => read(String(i), signal)))
    expect(peak).toBe(4)
    expect(active).toBe(0)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('reaches the roughly 30 m Terrarium level on close Arizona zooms', () => {
  const plan = detailPlan(32.22, -110.97, .018, false)!
  expect(plan.span).toBe(.0625)
  expect(chooseDemZoom(plan)).toBe(12)
})
