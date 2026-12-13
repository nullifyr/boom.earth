/** A camera-centered, adaptive mosaic on a fixed latitude/longitude grid.
 * The WMS only sees aligned tile bounds. All levels align at the date line. */
export const MIN_TILE_SPAN = 0.0625
export const MAX_DETAIL_SCALE = 0.46
export const MAX_DETAIL_TILES = 12
export interface TilePlan {
  key: string
  lat: number
  lon: number
  span: number
  px: number
  columns: number
  rows: number
}

const WMS_MAX_CONCURRENT = 4
const waiting: Array<() => void> = []
let activeFetches = 0

// A slot covers the whole response body. An aborted request waiting for
// a slot never reaches the network.
async function limitedTask<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  if (activeFetches < WMS_MAX_CONCURRENT) activeFetches++
  else await new Promise<void>(resolve => waiting.push(resolve))
  try {
    signal?.throwIfAborted()
    return await run()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else activeFetches--
  }
}

/** Shared limiter for imagery and DEM downloads. The slot covers fetch and blob decoding. */
export function limitedBlob(
  url: string,
  init: RequestInit | undefined,
  validate?: (response: Response) => void,
  maxBytes = Number.POSITIVE_INFINITY,
): Promise<Blob> {
  const signal = init?.signal ?? undefined
  return limitedTask(async () => {
    const response = await fetch(url, { ...init, signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(12000)]) })
    if (!response.ok) throw Error(`HTTP ${response.status}`)
    validate?.(response)
    const blob = await response.blob()
    if (blob.size > maxBytes) throw Error('Oversized image')
    return blob
  }, signal)
}

function wrapLon(lon: number): number {
  return ((lon + 180) % 360 + 360) % 360 - 180
}

/** Continuous plan bounds. east may exceed 180 for a date-line crossing mosaic. */
export function planBounds(plan: TilePlan): [number, number, number, number] {
  const width = plan.columns * plan.span
  const height = plan.rows * plan.span
  return [plan.lon - width * 0.5, plan.lat - height * 0.5, plan.lon + width * 0.5, plan.lat + height * 0.5]
}

/** A WMS tile's south, west, north, east bounds in EPSG:4326 axis order. */
export function tileBounds(plan: TilePlan, col: number, row: number): [number, number, number, number] {
  if (!Number.isInteger(col) || col < 0 || col >= plan.columns || !Number.isInteger(row) || row < 0 || row >= plan.rows)
    throw new RangeError('Detail tile outside plan')
  const [west] = planBounds(plan)
  const s = plan.lat + (plan.rows * 0.5 - 1 - row) * plan.span
  const w = wrapLon(west + col * plan.span)
  const rawEast = w + plan.span
  const e = rawEast <= 180 ? rawEast : wrapLon(rawEast)
  return [s, w, s + plan.span, e]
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
  const step = 2 ** Math.floor(Math.log2((kmPerPixel * px * 1.15) / 111.32))
  const span = Math.min(2, Math.max(MIN_TILE_SPAN, step))
  const centeredLon = wrapLon(lon)
  // Expand on the exposed side near a tile boundary. All atlas boundaries
  // stay on the source grid so adjacent views reuse their shared tiles.
  const west = Math.floor(centeredLon / span - 0.86)
  const east = Math.ceil(centeredLon / span + 0.86)
  const south = Math.max(Math.floor(lat / span - 0.86), Math.ceil(-60 / span))
  const north = Math.min(Math.ceil(lat / span + 0.86), Math.floor(83 / span))
  const columns = east - west
  const rows = north - south
  if (north <= south || columns < 1 || rows < 1 || columns * rows > MAX_DETAIL_TILES) return null
  return {
    key: [west, east, south, north, span, px].join('/'),
    lat: ((south + north) * span) / 2,
    lon: ((west + east) * span) / 2,
    span,
    px,
    columns,
    rows,
  }
}

export function tileUrl(plan: TilePlan, col: number, row: number) {
  const [s, w, n, e] = tileBounds(plan, col, row)
  const url = new URL('https://titiler.terrascope.be/wms')
  url.search = new URLSearchParams({
    SERVICE: 'WMS',
    REQUEST: 'GetMap',
    VERSION: '1.3.0',
    LAYERS: 'esa-worldcover-s2rgbnir-10m-2021-v2_tcc',
    STYLES: '',
    FORMAT: 'image/jpeg',
    CRS: 'EPSG:4326',
    BBOX: [s, w, n, e].join(','),
    WIDTH: String(plan.px),
    HEIGHT: String(plan.px),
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
      blob = await limitedBlob(
        url,
        { signal, referrerPolicy: 'no-referrer', credentials: 'omit' },
        (response) => {
          if (!response.headers.get('content-type')?.startsWith('image/jpeg')) throw Error('No imagery')
        },
        2 * 1024 * 1024,
      )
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
  if (plan.columns < 1 || plan.rows < 1 || plan.columns * plan.rows > MAX_DETAIL_TILES)
    throw Error('Detail mosaic is too large')
  const canvas = document.createElement('canvas')
  canvas.width = plan.columns * px
  canvas.height = plan.rows * px
  const context = canvas.getContext('2d')
  if (!context) throw Error('No canvas')
  let next = 0
  const jobs = Array.from({ length: Math.min(4, plan.columns * plan.rows) }, async () => {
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
