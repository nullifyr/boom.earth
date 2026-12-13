/**
 * Progressive Earth WebP texture loader with off-thread strip decoding (`textureDecode.worker.ts`),
 * frame-scheduled `texSubImage2D` strip uploads, and a choreographed upload gate (`canUpload`) so
 * 4k/8k upgrades and regional context patches never hitch a camera flight or boom replay.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { useFrame } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  UnsignedByteType,
  type WebGLRenderer,
} from 'three'
import { useApp } from '@/state/store'
import { FRAME, type GlobeRuntime, type TextureLevel } from './runtime'

export type EarthMap = 'day' | 'night' | 'clouds' | 'data'
export type EarthTextures = Record<EarthMap, Texture>

export type TextureStatus =
  | { state: 'loading' }
  | { state: 'ready'; textures: EarthTextures }
  | { state: 'error'; error: Error }

export const STRIP_ROWS = 256
export const STRIP_ROWS_MOBILE = 128
export const INPUT_QUIET_MS = 450

const textureUrl = (map: EarthMap, res: TextureLevel) => `/textures/earth-${map}-${res}.webp`

function configureTexture(tex: Texture, map: EarthMap, anisotropy: number): void {
  tex.colorSpace = map === 'day' || map === 'night' ? SRGBColorSpace : NoColorSpace
  tex.wrapS = map === 'clouds' ? RepeatWrapping : ClampToEdgeWrapping
  tex.wrapT = ClampToEdgeWrapping
  tex.minFilter = LinearMipmapLinearFilter
  tex.magFilter = LinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = map === 'data' ? 1 : anisotropy
}

function loadImageTexture(map: EarthMap, res: TextureLevel, anisotropy: number, signal?: AbortSignal): Promise<Texture> {
  return new Promise<Texture>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const loader = new TextureLoader()
    loader.load(
      textureUrl(map, res),
      (tex) => {
        if (signal?.aborted) {
          tex.dispose()
          return reject(new DOMException('Aborted', 'AbortError'))
        }
        configureTexture(tex, map, anisotropy)
        resolve(tex)
      },
      undefined,
      (err) => reject(err instanceof Error ? err : new Error(`Failed to load ${textureUrl(map, res)}`)),
    )
  })
}

// ───────────────────────────── page-wide input activity & upload gate ─────────────────────────────

const pageInput = { down: new Set<number>(), lastAt: -Infinity }
let inputTracked = false

export function trackInput(): void {
  if (inputTracked || typeof window === 'undefined') return
  inputTracked = true
  const opts = { capture: true, passive: true } as const
  const touch = () => {
    pageInput.lastAt = performance.now()
  }
  window.addEventListener('pointerdown', (e) => {
    pageInput.down.add(e.pointerId)
    touch()
  }, opts)
  window.addEventListener(
    'pointermove',
    (e) => {
      if (!pageInput.down.has(e.pointerId)) return
      if (e.buttons === 0) pageInput.down.delete(e.pointerId)
      touch()
    },
    opts,
  )
  const up = (e: PointerEvent) => {
    pageInput.down.delete(e.pointerId)
    touch()
  }
  window.addEventListener('pointerup', up, opts)
  window.addEventListener('pointercancel', up, opts)
  window.addEventListener('scroll', touch, opts)
  window.addEventListener('wheel', touch, opts)
}

export function inputBusy(now: number): boolean {
  if (pageInput.down.size && now - pageInput.lastAt > 8000) pageInput.down.clear()
  return pageInput.down.size > 0 || now - pageInput.lastAt < INPUT_QUIET_MS
}

/** True when a GPU strip upload cannot visibly hitch choreography or user interaction. */
export function canUpload(rt: GlobeRuntime, now: number): boolean {
  if (typeof document !== 'undefined' && document.hidden) return false
  const st = useApp.getState()
  if (!st.globeReady) return true // boot curtain still covers canvas: upload freely
  if (rt.camera.flying || now - rt.camera.arrivedAt < 500) return false
  if (rt.sequence.phase === 'arm' || rt.sequence.phase === 'chase' || rt.sequence.phase === 'sweep') return false
  if (now <= st.motionBusyUntil) return false
  if (inputBusy(now)) return false
  return true
}

// ───────────────────────────── off-thread strip decoder ─────────────────────────────

export interface TexStrip {
  width: number
  height: number
  data: Uint8Array | null
  close(): void
}

export interface DecodedMap {
  width: number
  height: number
  offThread: boolean
  strip(y: number, rows: number, flip?: boolean): Promise<TexStrip>
  close(): void
}

type WorkerReply =
  | { op: 'decoded'; req: number; width: number; height: number; strips: boolean }
  | { op: 'strip'; req: number; width: number; height: number; data: Uint8Array }
  | { op: 'error'; req: number; message: string; unavailable?: boolean }

class WorkerGone extends Error {
  constructor() {
    super('texture decode worker unavailable')
  }
}

const makeStrip = (width: number, height: number, data: Uint8Array): TexStrip => {
  const s: TexStrip = {
    width,
    height,
    data,
    close: () => {
      s.data = null
    },
  }
  return s
}

let fallbackSurface: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null
function stripBytesHere(img: ImageBitmap, y: number, rows: number, flip: boolean): Uint8Array {
  const w = img.width
  if (!fallbackSurface || fallbackSurface.canvas.width !== w || fallbackSurface.canvas.height !== rows) {
    const canvas: HTMLCanvasElement | OffscreenCanvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(w, rows)
        : Object.assign(document.createElement('canvas'), { width: w, height: rows })
    fallbackSurface = canvas.getContext('2d', { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null
    if (!fallbackSurface) throw new Error('texture strip: no 2D context')
  }
  const c = fallbackSurface
  c.imageSmoothingEnabled = false
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.clearRect(0, 0, w, rows)
  if (flip) c.setTransform(1, 0, 0, -1, 0, rows)
  c.drawImage(img, 0, y, w, rows, 0, 0, w, rows)
  const px = c.getImageData(0, 0, w, rows).data
  return new Uint8Array(px.buffer, px.byteOffset, px.byteLength)
}

let decodeWorker: Worker | null | undefined
let workerStrips = true
let nextReq = 1
let nextImgId = 1
const replies = new Map<number, { resolve: (m: WorkerReply) => void; reject: (e: Error) => void }>()

function getWorker(): Worker | null {
  if (decodeWorker !== undefined) return decodeWorker
  try {
    const w = new Worker(new URL('./textureDecode.worker.ts', import.meta.url), { type: 'module', name: 'textures' })
    w.onmessage = (ev: MessageEvent<WorkerReply>) => {
      const m = ev.data
      const r = replies.get(m.req)
      if (!r) return
      replies.delete(m.req)
      if (m.op === 'error') r.reject(m.unavailable ? new WorkerGone() : new Error(m.message))
      else r.resolve(m)
    }
    w.onerror = () => {
      decodeWorker = null
      w.terminate()
      const lost = [...replies.values()]
      replies.clear()
      for (const r of lost) r.reject(new WorkerGone())
    }
    decodeWorker = w
  } catch {
    decodeWorker = null
  }
  return decodeWorker
}

function askWorker(w: Worker, msg: Record<string, unknown>): Promise<WorkerReply> {
  const req = nextReq++
  return new Promise((resolve, reject) => {
    replies.set(req, { resolve, reject })
    w.postMessage({ ...msg, req })
  })
}

const BITMAP_OPTS: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }

export async function decodeImageBlob(blob: Blob): Promise<DecodedMap> {
  const w = workerStrips ? getWorker() : null
  if (w) {
    try {
      const id = nextImgId++
      const r = await askWorker(w, { op: 'decode', id, blob })
      if (r.op !== 'decoded') throw new Error('unexpected decode reply')
      if (!r.strips) {
        workerStrips = false
        throw new WorkerGone()
      }
      let local: Promise<ImageBitmap> | null = null
      const here = () => (local ??= createImageBitmap(blob, BITMAP_OPTS))
      return {
        width: r.width,
        height: r.height,
        offThread: true,
        strip: async (y, rows, flip = true) => {
          const live = decodeWorker
          try {
            if (!live || local) throw new WorkerGone()
            const m = await askWorker(live, { op: 'strip', id, y, rows, flip })
            if (m.op !== 'strip') throw new Error('unexpected strip reply')
            return makeStrip(m.width, m.height, m.data)
          } catch (e) {
            if (!(e instanceof WorkerGone)) throw e
            const full = await here()
            return makeStrip(full.width, rows, stripBytesHere(full, y, rows, flip))
          }
        },
        close: () => {
          decodeWorker?.postMessage({ op: 'close', id })
          local?.then((b) => b.close(), () => undefined)
        },
      }
    } catch (e) {
      if (!(e instanceof WorkerGone)) throw e
    }
  }
  const full = await createImageBitmap(blob, BITMAP_OPTS)
  return {
    width: full.width,
    height: full.height,
    offThread: false,
    strip: async (y, rows, flip = true) => makeStrip(full.width, rows, stripBytesHere(full, y, rows, flip)),
    close: () => full.close(),
  }
}

export async function decodeImageUrl(url: string, signal?: AbortSignal): Promise<DecodedMap> {
  const fetchOnce = async () => {
    const res = await fetch(url, { signal })
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
    return decodeImageBlob(await res.blob())
  }
  try {
    return await fetchOnce()
  } catch (err) {
    if (signal?.aborted) throw err
    await new Promise((r) => setTimeout(r, 600))
    return fetchOnce()
  }
}

// ───────────────────────────── strip GPU upload (`texSubImage2D`) ─────────────────────────────

interface GlInternal {
  properties: { get(t: Texture): { __webglTexture?: WebGLTexture } }
  state: {
    activeTexture(u: number): void
    bindTexture(target: number, tex: WebGLTexture): void
    pixelStorei(pname: number, param: number | boolean): void
  }
}

/**
 * Upload one RGBA strip straight into `dst` at GL row `y` via `texSubImage2D`.
 * Generates mipmaps once on the final strip.
 */
export function uploadStrip(gl: WebGLRenderer, dst: Texture, strip: TexStrip, y: number, last: boolean): void {
  if (!strip.data) throw new Error('texture strip already released')
  const g = gl.getContext() as WebGL2RenderingContext
  const internal = gl as unknown as GlInternal
  let props = internal.properties.get(dst)
  if (!props.__webglTexture) {
    gl.initTexture(dst)
    props = internal.properties.get(dst)
  }
  const webglTex = props.__webglTexture
  if (!webglTex) return

  const state = internal.state
  state.activeTexture(g.TEXTURE0)
  state.bindTexture(g.TEXTURE_2D, webglTex)
  state.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false)
  state.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  state.pixelStorei(g.UNPACK_ALIGNMENT, 4)
  state.pixelStorei(g.UNPACK_ROW_LENGTH, 0)
  state.pixelStorei(g.UNPACK_SKIP_PIXELS, 0)
  state.pixelStorei(g.UNPACK_SKIP_ROWS, 0)
  g.texSubImage2D(g.TEXTURE_2D, 0, 0, y, strip.width, strip.height, g.RGBA, g.UNSIGNED_BYTE, strip.data)
  if (last) g.generateMipmap(g.TEXTURE_2D)
}

interface PendingUpgrade {
  map: EarthMap
  res: Exclude<TextureLevel, '1k'>
  tex: DataTexture
  strips: TexStrip[]
  nextIdx: number
  height: number
  rows: number
}

/**
 * Progressive Earth textures hook: loads 1k first light immediately, then decodes and strip-uploads
 * 2k/4k/8k maps strictly through the `canUpload` gate so camera flights never hitch.
 */
export function useEarthTextures(gl: WebGLRenderer, rt: GlobeRuntime): TextureStatus {
  const [status, setStatus] = useState<TextureStatus>({ state: 'loading' })
  const pendingRef = useRef<PendingUpgrade | null>(null)
  const texturesRef = useRef<EarthTextures | null>(null)
  const doneCallbackRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    trackInput()
    const ac = new AbortController()
    let alive = true

    async function run() {
      try {
        const [day, night, clouds, data] = await Promise.all([
          loadImageTexture('day', '1k', rt.tier.maxAnisotropy, ac.signal),
          loadImageTexture('night', '1k', rt.tier.maxAnisotropy, ac.signal),
          loadImageTexture('clouds', '1k', rt.tier.maxAnisotropy, ac.signal),
          loadImageTexture('data', '1k', 1, ac.signal),
        ])
        if (ac.signal.aborted || !alive) {
          day.dispose()
          night.dispose()
          clouds.dispose()
          data.dispose()
          return
        }
        const texSet: EarthTextures = { day, night, clouds, data }
        texturesRef.current = texSet
        rt.textureLevel = '1k'
        setStatus({ state: 'ready', textures: texSet })

        const plan: Array<{ map: EarthMap; res: Exclude<TextureLevel, '1k'> }> = rt.tier.mobile
          ? [
              { map: 'day', res: '2k' },
              { map: 'night', res: '2k' },
              { map: 'clouds', res: '2k' },
            ]
          : rt.tier.allow4k
            ? [
                { map: 'day', res: '4k' },
                { map: 'night', res: '4k' },
                { map: 'data', res: '4k' },
                { map: 'clouds', res: '4k' },
                ...(rt.tier.allow8k ? [{ map: 'day' as const, res: '8k' as const }] : []),
              ]
            : [
                { map: 'day', res: '2k' },
                { map: 'night', res: '2k' },
              ]

        const rows = rt.tier.mobile ? STRIP_ROWS_MOBILE : STRIP_ROWS

        for (const step of plan) {
          if (ac.signal.aborted || !alive) break
          try {
            const img = await decodeImageUrl(textureUrl(step.map, step.res), ac.signal)
            const stripCount = Math.ceil(img.height / rows)
            const strips: TexStrip[] = []
            try {
              for (let i = 0; i < stripCount; i++) {
                if (ac.signal.aborted) break
                const y = i * rows
                const h = Math.min(rows, img.height - y)
                strips.push(await img.strip(y, h, true))
              }
            } finally {
              img.close()
            }
            if (ac.signal.aborted || !alive) {
              strips.forEach((s) => s.close())
              break
            }

            const dst = new DataTexture(null, img.width, img.height, RGBAFormat, UnsignedByteType)
            configureTexture(dst, step.map, step.map === 'data' ? 1 : rt.tier.maxAnisotropy)
            dst.flipY = false
            dst.unpackAlignment = 4
            dst.source.dataReady = false
            dst.needsUpdate = true

            // Hand to useFrame strip uploader and await completion
            await new Promise<void>((resolve) => {
              doneCallbackRef.current = resolve
              pendingRef.current = {
                map: step.map,
                res: step.res,
                tex: dst,
                strips,
                nextIdx: 0,
                height: img.height,
                rows,
              }
            })
          } catch {
            // Keep existing lower-res map cleanly on decode/fetch error
          }
        }
      } catch (err) {
        if (!ac.signal.aborted && alive) {
          setStatus({ state: 'error', error: err instanceof Error ? err : new Error(String(err)) })
        }
      }
    }

    void run()
    return () => {
      alive = false
      ac.abort()
      const pend = pendingRef.current
      if (pend) {
        pend.strips.forEach((s) => s.close())
        pend.tex.dispose()
        pendingRef.current = null
      }
      doneCallbackRef.current?.()
      doneCallbackRef.current = null
      const t = texturesRef.current
      if (t) {
        t.day.dispose()
        t.night.dispose()
        t.clouds.dispose()
        t.data.dispose()
        texturesRef.current = null
      }
    }
  }, [rt])

  // Frame-scheduled strip uploader honoring `canUpload` gate and per-frame budget
  useFrame(() => {
    const pend = pendingRef.current
    const texSet = texturesRef.current
    if (!pend || !texSet) return

    const now = performance.now()
    if (!canUpload(rt, now)) return

    const budgetMs = rt.tier.mobile ? 8 : !useApp.getState().globeReady ? 20 : 4
    const t0 = performance.now()

    while (pend.nextIdx < pend.strips.length) {
      const strip = pend.strips[pend.nextIdx]
      const srcY = pend.nextIdx * pend.rows
      // Earth strips are vertically flipped (north->south), so GL destination row is bottom-up: H - srcY - h
      const glY = pend.height - srcY - strip.height
      const isLast = pend.nextIdx === pend.strips.length - 1
      uploadStrip(gl, pend.tex, strip, glY, isLast)
      strip.close()
      pend.nextIdx++

      if (isLast) {
        pend.tex.source.dataReady = true
        const prev = texSet[pend.map]
        texSet[pend.map] = pend.tex
        if (pend.map === 'day') {
          rt.textureLevel = pend.res
          useApp.getState().setDayMapSharp(true)
        }
        window.setTimeout(() => prev.dispose(), 250)
        pendingRef.current = null
        const done = doneCallbackRef.current
        doneCallbackRef.current = null
        done?.()
        break
      }

      if (performance.now() - t0 >= budgetMs) break
    }
  }, FRAME.clock + 2)

  return status
}
