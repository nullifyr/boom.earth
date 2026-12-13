/**
 * Zone C v1 HTTP client with immutable in-memory caching and automatic demo-fixture fallback.
 *
 * Reads `VITE_PUBLISH_BASE_URL` (default `/data`). If `PUBLISH.json` is not present or returns
 * non-JSON (e.g. local dev without an exported publish directory), cleanly falls back to the
 * built-in Tucson Nov 5, 2026 demo store while flagging `source: 'demo'` for complete UI honesty.
 */
import { getDemoStore, type DemoStore } from './demoFixture'
import { decodeSnippetPack } from './snippets'
import type {
  CatalogIndex,
  DayBundle,
  DecodedSnippetPack,
  MonthlyCoverage,
  PublishManifest,
  StationsDirectory,
} from './types'

export interface BootPayload {
  source: 'live' | 'demo'
  manifest: PublishManifest
  catalog: CatalogIndex
  stationsByRegion: Record<string, StationsDirectory>
  coverageByKey: Record<string, MonthlyCoverage>
}

const DEFAULT_BASE = (import.meta.env?.VITE_PUBLISH_BASE_URL as string | undefined)?.replace(/\/+$/, '') || '/data'

function joinUrl(base: string, rel: string): string {
  return `${base}/${rel.replace(/^\/+/, '')}`
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  const ct = res.headers.get('content-type') ?? ''
  if (ct && !ct.includes('json') && !ct.includes('text/plain')) {
    throw new Error(`Unexpected content-type "${ct}" for ${url}`)
  }
  return (await res.json()) as T
}

export class PublishClient {
  readonly baseUrl: string
  private mode: 'unknown' | 'live' | 'demo' = 'unknown'
  private demo: DemoStore | null = null
  private bundleCache = new Map<string, Promise<DayBundle>>()
  private snippetCache = new Map<string, Promise<DecodedSnippetPack>>()

  constructor(baseUrl = DEFAULT_BASE) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
  }

  getMode(): 'unknown' | 'live' | 'demo' {
    return this.mode
  }

  async boot(signal?: AbortSignal): Promise<BootPayload> {
    try {
      const manifest = await fetchJson<PublishManifest>(joinUrl(this.baseUrl, 'PUBLISH.json'), signal)
      if (!manifest || typeof manifest.schema_version !== 'number' || !manifest.catalog_index?.rel_path) {
        throw new Error('PUBLISH.json missing schema_version or catalog_index')
      }
      const catalog = await fetchJson<CatalogIndex>(joinUrl(this.baseUrl, manifest.catalog_index.rel_path), signal)

      const stationsEntries = await Promise.all(
        Object.entries(manifest.stations ?? {}).map(async ([region, art]) => {
          const dir = await fetchJson<StationsDirectory>(joinUrl(this.baseUrl, art.rel_path), signal)
          return [region, dir] as const
        }),
      )
      const coverageEntries = await Promise.all(
        Object.entries(manifest.coverage ?? {}).map(async ([key, art]) => {
          const cov = await fetchJson<MonthlyCoverage>(joinUrl(this.baseUrl, art.rel_path), signal)
          return [key, cov] as const
        }),
      )

      this.mode = 'live'
      return {
        source: 'live',
        manifest,
        catalog,
        stationsByRegion: Object.fromEntries(stationsEntries),
        coverageByKey: Object.fromEntries(coverageEntries),
      }
    } catch {
      const demo = getDemoStore()
      this.demo = demo
      this.mode = 'demo'
      return {
        source: 'demo',
        manifest: demo.manifest,
        catalog: demo.catalog,
        stationsByRegion: demo.stationsByRegion,
        coverageByKey: demo.coverageByKey,
      }
    }
  }

  async loadDayBundle(relPath: string): Promise<DayBundle> {
    const cached = this.bundleCache.get(relPath)
    if (cached) return cached

    const task = (async () => {
      if (this.mode === 'demo') {
        const d = this.demo ?? getDemoStore()
        const found = d.bundlesByRelPath[relPath]
        if (!found) throw new Error(`Demo bundle not found: ${relPath}`)
        return found
      }
      return fetchJson<DayBundle>(joinUrl(this.baseUrl, relPath))
    })()

    this.bundleCache.set(relPath, task)
    task.catch(() => this.bundleCache.delete(relPath))
    return task
  }

  async loadSnippets(relPath: string): Promise<DecodedSnippetPack> {
    const cached = this.snippetCache.get(relPath)
    if (cached) return cached

    const task = (async () => {
      if (this.mode === 'demo') {
        const d = this.demo ?? getDemoStore()
        const buf = d.snippetsByRelPath[relPath]
        if (!buf) throw new Error(`Demo snippet pack not found: ${relPath}`)
        return decodeSnippetPack(buf)
      }
      const res = await fetch(joinUrl(this.baseUrl, relPath))
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${relPath}`)
      const buf = await res.arrayBuffer()
      return decodeSnippetPack(buf)
    })()

    this.snippetCache.set(relPath, task)
    task.catch(() => this.snippetCache.delete(relPath))
    return task
  }
}

export const publishClient = new PublishClient()
