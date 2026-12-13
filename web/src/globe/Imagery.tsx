/**
 * Regional context basemap (`Imagery`): fetches a sharp ±360 km NASA GIBS `BlueMarble_NextGeneration`
 * (500 m native, ~0.47 km/px on desktop) patch around the focused place or boom anchor, decodes and
 * strip-uploads it off the main thread (`textureDecode.worker.ts` + `uploadStrip`), and paints it into
 * the Earth shader with frequency-separated detail transfer (`dayLow + (ctx - ctxLow)` at 60 km tone scale).
 *
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, SRGBColorSpace, UnsignedByteType, Vector4, type Texture, type WebGLRenderer } from 'three'
import { useApp } from '@/state/store'
import { bboxAround } from '@/lib/geo'
import { kmPerTexel } from './framing'
import { FRAME, useRuntime, type GlobeRuntime } from './runtime'
import { canUpload, decodeImageUrl, uploadStrip, type TexStrip } from './textures'

const GIBS_WMS = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi'
const CTX_LAYER = 'BlueMarble_NextGeneration'
const CTX_TIME = '2004-08-01'
export const CTX_HALF_KM = 360
const TONE_KM = 60
const PATCH_STRIP_ROWS = 128
const CTX_FADE_IN_MS = 900
const CTX_FADE_OUT_MS = 400
const MAX_CACHE = 4

export function gibsContextUrl(lat: number, lon: number, halfKm: number, px: number): string {
  const [w, s, e, n] = bboxAround(lat, lon, halfKm)
  const clampLat = (v: number) => Math.max(-90, Math.min(90, v)).toFixed(5)
  return (
    `${GIBS_WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${encodeURIComponent(CTX_LAYER)}&STYLES=` +
    `&FORMAT=image%2Fjpeg&CRS=EPSG:4326&BBOX=${clampLat(s)},${w.toFixed(5)},${clampLat(n)},${e.toFixed(5)}` +
    `&WIDTH=${px}&HEIGHT=${px}&TIME=${CTX_TIME}`
  )
}

export function patchUv(lat: number, lon: number, halfKm: number, out = new Vector4()): Vector4 {
  const [w, s, e, n] = bboxAround(lat, lon, halfKm)
  return out.set(0.5 + lon / 360, 0.5 + lat / 180, (e - w) / 360, (n - s) / 180)
}

interface CtxEntry {
  key: string
  state: 'loading' | 'decoded' | 'uploading' | 'ready' | 'error'
  strips?: TexStrip[]
  next: number
  tex?: Texture
  uv: Vector4
  px: number
  usedAt: number
}

function createCtxStore(gl: WebGLRenderer, rt: GlobeRuntime) {
  const entries = new Map<string, CtxEntry>()
  let alive = true

  const closeStrips = (e: CtxEntry) => {
    e.strips?.forEach((s) => s.close())
    e.strips = undefined
  }

  const load = (key: string, lat: number, lon: number, px: number): CtxEntry => {
    let e = entries.get(key)
    if (e) {
      e.usedAt = performance.now()
      return e
    }
    e = {
      key,
      state: 'loading',
      next: 0,
      uv: patchUv(lat, lon, CTX_HALF_KM),
      px,
      usedAt: performance.now(),
    }
    entries.set(key, e)
    const entry = e

    decodeImageUrl(gibsContextUrl(lat, lon, CTX_HALF_KM, px))
      .then(async (img) => {
        try {
          const n = Math.ceil(img.height / PATCH_STRIP_ROWS)
          const strips: TexStrip[] = []
          for (let i = 0; i < n; i++) {
            const y = i * PATCH_STRIP_ROWS
            strips.push(await img.strip(y, Math.min(PATCH_STRIP_ROWS, img.height - y), false))
          }
          return strips
        } finally {
          img.close()
        }
      })
      .then(
        (strips) => {
          if (!alive || entries.get(key) !== entry) {
            strips.forEach((s) => s.close())
            return
          }
          entry.strips = strips
          entry.state = 'decoded'
        },
        () => {
          entry.state = 'error'
        },
      )

    // Prune LRU
    if (entries.size > MAX_CACHE) {
      const old = [...entries.values()]
        .filter((x) => x.key !== key)
        .sort((a, b) => a.usedAt - b.usedAt)
      while (entries.size > MAX_CACHE && old.length > 0) {
        const drop = old.shift()!
        drop.tex?.dispose()
        closeStrips(drop)
        entries.delete(drop.key)
      }
    }

    return e
  }

  const upload = (e: CtxEntry): boolean => {
    if (e.state === 'ready') return true
    if ((e.state !== 'decoded' && e.state !== 'uploading') || !e.strips?.length) return false
    const first = e.strips[0]
    if (e.state === 'decoded') {
      const H = e.strips.reduce((acc, s) => acc + s.height, 0)
      const tex = new DataTexture(null, first.width, H, RGBAFormat, UnsignedByteType)
      tex.flipY = false
      tex.colorSpace = SRGBColorSpace
      tex.generateMipmaps = true
      tex.minFilter = LinearMipmapLinearFilter
      tex.magFilter = LinearFilter
      tex.anisotropy = rt.tier.maxAnisotropy
      tex.unpackAlignment = 4
      tex.source.dataReady = false
      tex.needsUpdate = true
      e.tex = tex
      e.next = 0
      e.state = 'uploading'
    }
    const tex = e.tex!
    const n = e.strips.length
    const perFrame = rt.tier.mobile ? 1 : 4
    for (let k = 0; k < perFrame && e.next < n; k++, e.next++) {
      uploadStrip(gl, tex, e.strips[e.next], e.next * PATCH_STRIP_ROWS, e.next === n - 1)
    }
    if (e.next < n) return false
    tex.source.dataReady = true
    closeStrips(e)
    e.state = 'ready'
    return true
  }

  const dispose = () => {
    alive = false
    for (const e of entries.values()) {
      e.tex?.dispose()
      closeStrips(e)
    }
    entries.clear()
  }

  return { load, upload, dispose }
}

export function Imagery() {
  const rt = useRuntime()
  const gl = useThree((s) => s.gl)
  const store = useMemo(() => createCtxStore(gl, rt), [gl, rt])

  useEffect(() => () => store.dispose(), [store])

  const state = useMemo(
    () => ({
      bound: null as CtxEntry | null,
      boundKey: '',
      want: null as CtxEntry | null,
      wantKey: '',
      last: performance.now(),
    }),
    [],
  )

  useFrame(() => {
    const now = performance.now()
    const dt = Math.min(0.1, Math.max(0, (now - state.last) / 1000))
    state.last = now

    const p = rt.paint
    const mobile = rt.tier.mobile
    const px = mobile ? 1024 : 1536

    // Follow the look-at point even when the visitor only wheels or drags the globe.
    // A coarse grid keeps address coordinates out of the regional request.
    const camera = rt.camera
    const intent = useApp.getState().cameraIntent
    const target = intent.kind === 'event' && camera.scripted ? intent : null
    const lat = Math.round(target?.lat ?? camera.focusLat)
    const lon = Math.round(target?.lon ?? camera.focusLon)
    const key = (target || (camera.kmPerPixel < 1.7 && !camera.flying && now - rt.inputAt > 250))
      && Math.abs(lat) < 80 && Math.abs(lon) < 176 ? lat + ',' + lon : ''
    if (key && key !== state.wantKey) {
      state.wantKey = key
      state.want = store.load(key, lat, lon, px)
    } else if (!target && camera.kmPerPixel >= 2.2) {
      state.wantKey = ''
      state.want = null
    }
    const wantedKey = state.wantKey

    const want = state.want
    if (want && (want.state === 'decoded' || want.state === 'uploading') && (canUpload(rt, now) || (!!target && !document.hidden))) {
      store.upload(want)
    }

    // Bind ready patch once previous patch has faded out
    if (want && want.state === 'ready' && state.boundKey !== wantedKey && p.uCtxOn.value <= 0.01) {
      state.bound = want
      state.boundKey = wantedKey
      p.uCtxMap.value = want.tex!
      p.uCtxUv.value.copy(want.uv)
    }

    const ctxWanted = !!wantedKey && !!state.bound && state.boundKey === wantedKey
    if (ctxWanted) {
      p.uCtxOn.value = rt.reducedMotion ? 1 : Math.min(1, p.uCtxOn.value + (dt * 1000) / CTX_FADE_IN_MS)
    } else if (p.uCtxOn.value > 0) {
      p.uCtxOn.value = Math.max(0, p.uCtxOn.value - (dt * 1000) / CTX_FADE_OUT_MS)
      if (p.uCtxOn.value <= 0) {
        state.bound = null
        state.boundKey = ''
        p.uCtxMap.value = null
      }
    }

    // Update frequency-separation tone-matching mip levels & zoom floor resolution
    const ctxKm = (2 * CTX_HALF_KM) / px
    p.uDayLod.value = Math.max(0, Math.log2(TONE_KM / kmPerTexel(rt.textureLevel)))
    p.uCtxLod.value = Math.max(0, Math.log2(TONE_KM / ctxKm))
    rt.ctxKmPerTexel = p.uCtxOn.value > 0.35 ? ctxKm : null
  }, FRAME.scene - 1)

  return null
}
