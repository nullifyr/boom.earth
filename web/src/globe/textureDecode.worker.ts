/// <reference lib="webworker" />
/**
 * Off-thread Earth & regional context-patch decoder and strip cutter.
 * Transfers plain RGBA Uint8Array bytes (never ImageBitmaps) so iOS WebKit and mobile GPUs
 * copy strips synchronously via texSubImage2D with zero main-thread decode/flip hitch.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */

const ctx = self as unknown as DedicatedWorkerGlobalScope
const images = new Map<number, ImageBitmap>()
const OPTS: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }

type InMsg =
  | { op: 'decode'; id: number; req: number; blob: Blob }
  | { op: 'strip'; id: number; req: number; y: number; rows: number; flip: boolean }
  | { op: 'close'; id: number }

let canCut: boolean | undefined
function stripsAvailable(): boolean {
  if (canCut === undefined) {
    try {
      canCut = typeof OffscreenCanvas !== 'undefined' && !!new OffscreenCanvas(1, 1).getContext('2d')
    } catch {
      canCut = false
    }
  }
  return canCut
}

let surface: OffscreenCanvasRenderingContext2D | null = null

function stripBytes(img: ImageBitmap, y: number, rows: number, flip: boolean): Uint8Array {
  const w = img.width
  if (!surface || surface.canvas.width !== w || surface.canvas.height !== rows) {
    if (!stripsAvailable()) throw new Error('UNAVAILABLE')
    surface = new OffscreenCanvas(w, rows).getContext('2d', { willReadFrequently: true, alpha: true })
    if (!surface) throw new Error('UNAVAILABLE')
  }
  const c = surface
  c.imageSmoothingEnabled = false
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.clearRect(0, 0, w, rows)
  if (flip) c.setTransform(1, 0, 0, -1, 0, rows)
  c.drawImage(img, 0, y, w, rows, 0, 0, w, rows)
  const px = c.getImageData(0, 0, w, rows).data
  return new Uint8Array(px.buffer, px.byteOffset, px.byteLength)
}

ctx.onmessage = async (ev: MessageEvent<InMsg>) => {
  const m = ev.data
  if (m.op === 'close') {
    images.get(m.id)?.close()
    images.delete(m.id)
    return
  }
  try {
    if (m.op === 'decode') {
      if (!stripsAvailable() || typeof createImageBitmap === 'undefined') {
        ctx.postMessage({ op: 'decoded', req: m.req, width: 0, height: 0, strips: false })
        return
      }
      const bmp = await createImageBitmap(m.blob, OPTS)
      images.set(m.id, bmp)
      ctx.postMessage({ op: 'decoded', req: m.req, width: bmp.width, height: bmp.height, strips: true })
      return
    }
    const full = images.get(m.id)
    if (!full) throw new Error(`texture image ${m.id} is gone`)
    const data = stripBytes(full, m.y, m.rows, m.flip)
    ctx.postMessage({ op: 'strip', req: m.req, width: full.width, height: m.rows, data }, [data.buffer])
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    ctx.postMessage({ op: 'error', req: m.req, message, unavailable: message === 'UNAVAILABLE' })
  }
}
