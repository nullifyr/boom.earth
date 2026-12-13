/** A camera-centered, adaptive mosaic on a fixed latitude/longitude grid.
 * The WMS only sees aligned tile bounds. All levels align at the date line. */
export const MIN_TILE_SPAN = 0.125
export const MAX_DETAIL_SCALE = 0.46
export interface TilePlan {
  key: string
  lat: number
  lon: number
  span: number
  px: number
  columns: number
  rows: number
}

export function detailPlan(lat: number, lon: number, kmPerPixel: number, mobile: boolean): TilePlan | null {
  if (
    ![lat, lon, kmPerPixel].every(Number.isFinite) ||
    kmPerPixel <= 0 ||
    kmPerPixel > MAX_DETAIL_SCALE ||
    lat < -60 ||
    lat > 83
  )
    return null
  const px = mobile ? 448 : 640
  const step = 2 ** Math.round(Math.log2((kmPerPixel * px * 1.15) / 111.32))
  const span = Math.min(2, Math.max(MIN_TILE_SPAN, step))
  // Expand on the exposed side near a tile boundary. All atlas boundaries
  // stay on the source grid so adjacent views reuse their shared tiles.
  const west = Math.floor(lon / span - 0.86)
  const east = Math.ceil(lon / span + 0.86)
  const south = Math.max(Math.floor(lat / span - 0.86), Math.ceil(-60 / span))
  const north = Math.min(Math.ceil(lat / span + 0.86), Math.floor(83 / span))
  if (north <= south) return null
  return {
    key: [west, east, south, north, span, px].join('/'),
    lat: ((south + north) * span) / 2,
    lon: ((west + east) * span) / 2,
    span,
    px,
    columns: east - west,
    rows: north - south,
  }
}

export function tileUrl(plan: TilePlan, col: number, row: number) {
  const { lat, lon, span, px } = plan
  const w = ((lon + (col - plan.columns / 2) * span + 540) % 360) - 180
  const s = lat + (plan.rows / 2 - 1 - row) * span
  const url = new URL('https://titiler.terrascope.be/wms')
  url.search = new URLSearchParams({
    SERVICE: 'WMS',
    REQUEST: 'GetMap',
    VERSION: '1.3.0',
    LAYERS: 'esa-worldcover-s2rgbnir-10m-2021-v2_tcc',
    STYLES: '',
    FORMAT: 'image/jpeg',
    CRS: 'EPSG:4326',
    BBOX: [s, w, s + span, w + span].join(','),
    WIDTH: String(px),
    HEIGHT: String(px),
    TIME: '2021-01-01',
  }).toString()
  return url.href
}

/** Keep compressed source blobs so canceled flights and nearby pans do not multiply GPU storage. */
export function tileCache(maxEntries: number) {
  const blobs = new Map<string, Blob>()
  return async (url: string, signal: AbortSignal) => {
    let blob = blobs.get(url)
    if (!blob) {
      const res = await fetch(url, { signal, referrerPolicy: 'no-referrer', credentials: 'omit' })
      if (!res.ok || !res.headers.get('content-type')?.startsWith('image/jpeg')) throw Error('No imagery')
      blob = await res.blob()
      if (blob.size > 2 * 1024 * 1024) throw Error('Oversized imagery')
    }
    signal.throwIfAborted()
    blobs.delete(url)
    blobs.set(url, blob)
    if (blobs.size > maxEntries) blobs.delete(blobs.keys().next().value!)
    return blob
  }
}

export async function mosaic(plan: TilePlan, read: ReturnType<typeof tileCache>, signal: AbortSignal) {
  const { px } = plan
  const canvas = document.createElement('canvas')
  canvas.width = plan.columns * px
  canvas.height = plan.rows * px
  const context = canvas.getContext('2d')
  if (!context) throw Error('No canvas')
  let next = 0
  const jobs = Array.from({ length: 4 }, async () => {
    while (next < plan.columns * plan.rows) {
      const i = next++
      const x = i % plan.columns,
        y = Math.floor(i / plan.columns)
      const blob = await read(tileUrl(plan, x, y), signal)
      const decoded = await createImageBitmap(blob)
      try {
        signal.throwIfAborted()
        if (decoded.width !== px || decoded.height !== px) throw Error('Incomplete map')
        context.drawImage(decoded, x * px, y * px)
      } finally {
        decoded.close()
      }
    }
  })
  // Swap one complete surface. A failed tile never covers the last good map.
  await Promise.all(jobs)
  return canvas
}
