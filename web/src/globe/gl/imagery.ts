import { createPlaceholderTexture, uploadBitmapTexture, type GLDevice } from './context'
import { clamp, DEG } from './math'
import {
  limitedBlob,
  MAX_DETAIL_TILES,
  mosaic,
  planBounds,
  tileCache,
  type TilePlan,
} from '../detailTiles'

export interface RegionalPatch {
  key: string
  /** [uCenter, vCenter, uWidth, vHeight] in equirectangular sphere UV. */
  bounds: [number, number, number, number]
  colorTex: WebGLTexture
  demTex: WebGLTexture
  hasColor: boolean
  hasDem: boolean
  /** Centre and span of the native Web Mercator mosaic in world fractions. */
  demBounds: [number, number, number, number]
}

const MAX_PATCHES = 4
const MAX_DEM_TILES = 16
const DEM_CACHE_ENTRIES = 24
const DEM_MIN_ZOOM = 6
const DEM_MAX_ZOOM = 12
const TILE_SIZE = 256
const MAX_IMAGE_BYTES = 3 * 1024 * 1024
const MERCATOR_LIMIT = 85.05112878

type LoadJob = {
  key: string
  plan: TilePlan
  controller: AbortController
  generation: number
}

function latToMercY(latDeg: number): number {
  const lat = clamp(latDeg, -MERCATOR_LIMIT, MERCATOR_LIMIT) * DEG
  const s = Math.sin(lat)
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)
}

function normalisePlan(plan: TilePlan | null): TilePlan | null {
  if (!plan) return null
  if (
    !plan.key ||
    ![plan.lat, plan.lon, plan.span, plan.px, plan.columns, plan.rows].every(Number.isFinite) ||
    plan.span <= 0 ||
    plan.px < 1 ||
    plan.columns < 1 ||
    plan.rows < 1 ||
    !Number.isInteger(plan.px) ||
    !Number.isInteger(plan.columns) ||
    !Number.isInteger(plan.rows) ||
    plan.columns * plan.rows > MAX_DETAIL_TILES
  )
    return null
  return plan
}

function patchBounds(plan: TilePlan): [number, number, number, number] {
  return [
    0.5 + plan.lon / 360,
    0.5 - plan.lat / 180,
    (plan.columns * plan.span) / 360,
    (plan.rows * plan.span) / 180,
  ]
}

function makePatch(plan: TilePlan, fallbackColor: WebGLTexture, fallbackDem: WebGLTexture): RegionalPatch {
  return {
    key: plan.key,
    bounds: patchBounds(plan),
    colorTex: fallbackColor,
    demTex: fallbackDem,
    hasColor: false,
    hasDem: false,
    demBounds: [0.5, 0.5, 1, 1],
  }
}

function isMeaningful(patch: RegionalPatch | undefined): patch is RegionalPatch {
  return Boolean(patch && (patch.hasColor || patch.hasDem))
}

function demCoverage(plan: TilePlan, zoom: number) {
  const [west, south, east, north] = planBounds(plan)
  const scale = 1 << zoom
  const x0 = Math.floor(((west + 180) / 360) * scale)
  const x1 = Math.ceil(((east + 180) / 360) * scale - 1e-9) - 1
  const y0 = clamp(Math.floor(latToMercY(north) * scale), 0, scale - 1)
  const y1 = clamp(Math.ceil(latToMercY(south) * scale - 1e-9) - 1, 0, scale - 1)
  return {
    west,
    south,
    east,
    north,
    scale,
    x0,
    x1,
    y0,
    y1,
    columns: x1 - x0 + 1,
    rows: y1 - y0 + 1,
  }
}

export function chooseDemZoom(plan: TilePlan): number | null {
  const metersPerPixel = (plan.span * 111320) / plan.px
  const targetMeters = clamp(metersPerPixel, 30, 90)
  let zoom = clamp(Math.round(Math.log2(156543.033928 / targetMeters)), DEM_MIN_ZOOM, DEM_MAX_ZOOM)
  while (zoom > DEM_MIN_ZOOM) {
    const coverage = demCoverage(plan, zoom)
    if (coverage.columns * coverage.rows <= MAX_DEM_TILES) return zoom
    zoom -= 1
  }
  const minimum = demCoverage(plan, DEM_MIN_ZOOM)
  return minimum.columns * minimum.rows <= MAX_DEM_TILES ? DEM_MIN_ZOOM : null
}

async function decodeBitmap(blob: Blob, signal: AbortSignal): Promise<ImageBitmap> {
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  try {
    signal.throwIfAborted()
    return bitmap
  } catch (error) {
    bitmap.close()
    throw error
  }
}

export class RegionalTerrainLoader {
  private readonly cache = new Map<string, RegionalPatch>()
  private readonly jobs = new Map<string, LoadJob>()
  private readonly retryAt = new Map<string, number>()
  private readonly colorRead = tileCache(16)
  private readonly demBlobs = new Map<string, Blob>()
  private readonly fallbackColor: WebGLTexture
  private readonly fallbackDem: WebGLTexture
  private wantedKey: string | null = null
  private currentKey: string | null = null
  private generation = 0
  private disposed = false

  constructor(private readonly dev: GLDevice, private readonly invalidate: () => void) {
    this.fallbackColor = createPlaceholderTexture(dev.gl, 0, 0, 0, 0)
    // Terrarium's 0 m value is RGB(128, 0, 0). The DEM sampler decodes this to sea level.
    this.fallbackDem = createPlaceholderTexture(dev.gl, 128, 0, 0, 255)
  }

  private fallback(): RegionalPatch {
    return {
      key: '',
      bounds: [0.5, 0.5, 1, 1],
      colorTex: this.fallbackColor,
      demTex: this.fallbackDem,
      hasColor: false,
      hasDem: false,
      demBounds: [0.5, 0.5, 1, 1],
    }
  }

  /** Request the current plan. This method never waits for network or image work. */
  request(input: TilePlan | null): RegionalPatch {
    if (this.disposed) return this.fallback()
    const plan = normalisePlan(input)
    if (!plan) {
      this.wantedKey = null
      this.currentKey = null
      this.abortOtherLoads(null)
      return this.fallback()
    }

    this.wantedKey = plan.key
    this.abortOtherLoads(plan.key)
    const current = this.currentKey ? this.cache.get(this.currentKey) : undefined
    const patch = this.cache.get(plan.key) ?? this.remember(plan.key, makePatch(plan, this.fallbackColor, this.fallbackDem))
    if ((!patch.hasColor || !patch.hasDem) && !this.jobs.has(plan.key) &&
        (this.retryAt.get(plan.key) ?? 0) <= performance.now()) this.startLoad(patch, plan)

    // Keep the last usable mosaic in its original coordinates while either
    // layer is still catching up. A failed refinement can still use its sibling.
    const waiting = this.jobs.has(plan.key) && current &&
      ((current.hasColor && !patch.hasColor) || (current.hasDem && !patch.hasDem))
    if (waiting || !isMeaningful(patch)) return current ?? this.fallback()
    this.touch(plan.key, patch)
    this.currentKey = plan.key
    return patch
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.wantedKey = null
    this.currentKey = null
    this.generation += 1
    for (const job of this.jobs.values()) job.controller.abort()
    this.jobs.clear()
    for (const patch of this.cache.values()) this.disposePatch(patch)
    this.cache.clear()
    this.demBlobs.clear()
    this.dev.gl.deleteTexture(this.fallbackColor)
    this.dev.gl.deleteTexture(this.fallbackDem)
  }

  private startLoad(patch: RegionalPatch, plan: TilePlan) {
    const job: LoadJob = {
      key: plan.key,
      plan,
      controller: new AbortController(),
      generation: ++this.generation,
    }
    this.jobs.set(plan.key, job)
    const color = patch.hasColor ? Promise.resolve() : this.loadColor(patch, plan, job)
    const dem = patch.hasDem ? Promise.resolve() : this.loadDem(patch, plan, job)
    void Promise.allSettled([color, dem]).then(() => {
      if (this.jobs.get(job.key) === job) this.jobs.delete(job.key)
      if (this.disposed || job.controller.signal.aborted) return
      if (isMeaningful(patch)) {
        if (patch.hasColor && patch.hasDem) this.retryAt.delete(job.key)
        else this.retryAt.set(job.key, performance.now() + 30_000)
        if (this.wantedKey === job.key && this.generation === job.generation) {
          this.currentKey = job.key
          this.invalidate()
        }
      } else {
        this.retryAt.set(job.key, performance.now() + 30_000)
      }
    })
  }

  private async loadColor(patch: RegionalPatch, plan: TilePlan, job: LoadJob) {
    try {
      const canvas = await mosaic(plan, this.colorRead, job.controller.signal)
      job.controller.signal.throwIfAborted()
      if (this.disposed || this.jobs.get(job.key) !== job) return
      patch.colorTex = uploadBitmapTexture(this.dev, canvas, { srgb: true, mipmap: true })
      patch.hasColor = true
      this.publish(job, patch)
    } catch {
      // The independent DEM and global day map remain available.
    }
  }

  private async loadDem(patch: RegionalPatch, plan: TilePlan, job: LoadJob) {
    const zoom = chooseDemZoom(plan)
    if (zoom == null) return
    try {
      const coverage = demCoverage(plan, zoom)
      const tileColumns = coverage.columns
      const tileRows = coverage.rows
      const mercCanvas = document.createElement('canvas')
      mercCanvas.width = tileColumns * TILE_SIZE
      mercCanvas.height = tileRows * TILE_SIZE
      const mctx = mercCanvas.getContext('2d')
      if (!mctx) throw Error('No DEM canvas')
      mctx.imageSmoothingEnabled = false
      mctx.fillStyle = 'rgb(128,0,0)'
      mctx.fillRect(0, 0, mercCanvas.width, mercCanvas.height)

      let successful = 0
      let failed = false
      let next = 0
      const total = tileColumns * tileRows
      const workers = Array.from({ length: Math.min(4, total) }, async () => {
        while (next < total) {
          const index = next++
          const col = index % tileColumns
          const row = Math.floor(index / tileColumns)
          const x = ((coverage.x0 + col) % coverage.scale + coverage.scale) % coverage.scale
          const y = coverage.y0 + row
          const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${x}/${y}.png`
          try {
            const blob = await this.readDemBlob(url, job.controller.signal)
            const bitmap = await decodeBitmap(blob, job.controller.signal)
            try {
              job.controller.signal.throwIfAborted()
              if (bitmap.width !== TILE_SIZE || bitmap.height !== TILE_SIZE) throw Error('Incomplete DEM')
              mctx.drawImage(bitmap, col * TILE_SIZE, row * TILE_SIZE, TILE_SIZE, TILE_SIZE)
              successful += 1
            } finally {
              bitmap.close()
            }
          } catch (error) {
            if (job.controller.signal.aborted) throw error
            failed = true
            return
          }
        }
      })
      await Promise.all(workers)
      job.controller.signal.throwIfAborted()
      // A neutral Terrarium pixel is not valid sea level. Do not publish a partial
      // elevation layer because it would carve false coastlines into the Sentinel mosaic.
      if (failed || successful !== total) throw Error('Incomplete DEM mosaic')

      // Keep the original pixels. The shader projects the same ground point
      // into each source grid and decodes elevations before interpolation.
      const { x0, y0, scale } = coverage
      patch.demBounds = [(x0 + tileColumns / 2) / scale, (y0 + tileRows / 2) / scale,
        tileColumns / scale, tileRows / scale]
      if (this.disposed || this.jobs.get(job.key) !== job) return
      patch.demTex = uploadBitmapTexture(this.dev, mercCanvas, { srgb: false, mipmap: false, nearest: true })
      patch.hasDem = true
      this.publish(job, patch)
    } catch {
      // Leave the global relief active until a complete mosaic is available.
    }
  }

  private async readDemBlob(url: string, signal: AbortSignal): Promise<Blob> {
    const cached = this.demBlobs.get(url)
    if (cached) {
      signal.throwIfAborted()
      this.demBlobs.delete(url)
      this.demBlobs.set(url, cached)
      return cached
    }
    const blob = await limitedBlob(
      url,
      { signal, referrerPolicy: 'no-referrer', credentials: 'omit' },
      (response) => {
        const length = Number(response.headers.get('content-length') || 0)
        if (length > MAX_IMAGE_BYTES) throw Error('Oversized DEM')
      },
      MAX_IMAGE_BYTES,
    )
    signal.throwIfAborted()
    this.demBlobs.delete(url)
    this.demBlobs.set(url, blob)
    while (this.demBlobs.size > DEM_CACHE_ENTRIES) this.demBlobs.delete(this.demBlobs.keys().next().value!)
    return blob
  }

  private publish(job: LoadJob, patch: RegionalPatch) {
    if (this.disposed || job.controller.signal.aborted || this.jobs.get(job.key) !== job) return
    this.touch(job.key, patch)
    if (this.wantedKey === job.key && this.generation === job.generation) this.invalidate()
  }

  private abortOtherLoads(keep: string | null) {
    for (const [key, job] of this.jobs) {
      if (key !== keep) {
        job.controller.abort()
        if (this.jobs.get(key) === job) this.jobs.delete(key)
      }
    }
  }

  private remember(key: string, patch: RegionalPatch): RegionalPatch {
    this.cache.set(key, patch)
    this.trimCache()
    return patch
  }

  private touch(key: string, patch: RegionalPatch) {
    this.cache.delete(key)
    this.cache.set(key, patch)
    this.trimCache()
  }

  private trimCache() {
    while (this.cache.size > MAX_PATCHES) {
      const oldest = this.cache.keys().next().value
      if (!oldest) return
      if (oldest === this.currentKey || this.jobs.has(oldest)) {
        const patch = this.cache.get(oldest)!
        this.cache.delete(oldest)
        this.cache.set(oldest, patch)
        if ([...this.cache.keys()].every((key) => key === this.currentKey || this.jobs.has(key))) return
        continue
      }
      const patch = this.cache.get(oldest)!
      this.cache.delete(oldest)
      this.retryAt.delete(oldest)
      this.disposePatch(patch)
    }
  }

  private disposePatch(patch: RegionalPatch) {
    if (patch.colorTex !== this.fallbackColor) this.dev.gl.deleteTexture(patch.colorTex)
    if (patch.demTex !== this.fallbackDem) this.dev.gl.deleteTexture(patch.demTex)
  }
}
