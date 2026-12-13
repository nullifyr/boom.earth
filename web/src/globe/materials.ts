/**
 * Shared ShaderMaterial factories used by both the live overlays and boot-time `<ShaderWarmup/>`
 * (ensures identical program keys so nothing compiles synchronously on first event open).
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { AdditiveBlending, Color, DoubleSide, ShaderMaterial, Vector2, type Texture, type Vector3 } from 'three'
import { palette } from '@/ui/system/palette'
import { aircraftFragment, aircraftVertex, curtainFragment, curtainVertex } from './shaders/acquisition'
import { hairlineFragment, hairlineVertex, reticleFragment, reticleVertex, ribbonFragment, ribbonVertex } from './shaders/overlay'
import { sensorsFragment, sensorsVertex } from './shaders/points'

export const lin = (hex: string): Color => new Color(hex)

type U<T> = { value: T }

export function createReticleMaterial(
  uPx: U<number>,
  ringPx: number,
  sizePx: number,
  color?: Color,
): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: reticleVertex,
    fragmentShader: reticleFragment,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    uniforms: {
      uSizePx: { value: sizePx },
      uPx,
      uRing: { value: ringPx },
      uRingBase: { value: ringPx },
      uLock: { value: 1 },
      uFlash: { value: 0 },
      uPulse: { value: 0 },
      uColor: { value: color ?? lin(palette.bone) },
      uInk: { value: lin(palette.ink0) },
      uOpacity: { value: 0 },
    },
  })
}

export interface RibbonLook {
  kind: 0 | 1 | 2
  color: Color
  fill: number
  noTrack?: boolean
}

export function createRibbonMaterial(
  shared: { uPx: U<number>; uSunDir: U<Vector3>; uCloudMap: U<Texture | null>; uCloudOffset: U<number> },
  look: RibbonLook,
  sweep: { frontGlowPx?: number; freshPx?: number } = {},
): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: ribbonVertex,
    fragmentShader: ribbonFragment,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      uNow: { value: -1e9 },
      uPx: shared.uPx,
      uKind: { value: look.kind },
      uColor: { value: look.color },
      uEdgeColor: { value: lin(palette.bone) },
      uFrontColor: { value: look.color.clone().multiplyScalar(1.7) },
      uFill: { value: look.fill },
      uTrack: { value: look.noTrack ? 0 : 1 },
      uOpacity: { value: 0 }, // fades in cleanly via boomSequence Arm phase
      uSunDir: shared.uSunDir,
      uClouds: shared.uCloudMap,
      uHasClouds: { value: shared.uCloudMap.value ? 1 : 0 },
      uCloudOffset: shared.uCloudOffset,
      uGlowPx: { value: sweep.frontGlowPx ?? 9 },
      uRate: { value: 0 },
      uLive: { value: 0 },
      uFreshPx: { value: sweep.freshPx ?? 24 },
    },
  })
}

export function createAircraftMaterial(uSunDir: U<Vector3>): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: aircraftVertex,
    fragmentShader: aircraftFragment,
    transparent: true,
    depthWrite: true,
    side: DoubleSide,
    uniforms: {
      uSunDir,
      uBone: { value: lin(palette.bone) },
      uInk: { value: lin(palette.ink1) },
      uSignal: { value: lin(palette.signal).multiplyScalar(1.2) },
      uOpacity: { value: 0 },
    },
  })
}

export function createCurtainMaterial(color: Color): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: curtainVertex,
    fragmentShader: curtainFragment,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: {
      uColor: { value: color },
      uBone: { value: lin(palette.bone) },
      uOpacity: { value: 0 }, // fades in cleanly during Chase / Sweep and bows out at Settle
    },
  })
}

export function createHairlineMaterial(opts: {
  color: Color
  width?: number
  opacity?: number
  uPx: U<number>
  depthTest?: boolean
}): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: hairlineVertex,
    fragmentShader: hairlineFragment,
    transparent: true,
    depthWrite: false,
    depthTest: opts.depthTest ?? true,
    uniforms: {
      uResolution: { value: new Vector2(1, 1) },
      uWidth: { value: opts.width ?? 1 },
      uPx: opts.uPx,
      uColor: { value: opts.color },
      uOpacity: { value: opts.opacity ?? 1 },
      uDashLength: { value: 0 },
      uDashGap: { value: 0 },
    },
  })
}

export function createSensorsMaterial(uPx: U<number>): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: sensorsVertex,
    fragmentShader: sensorsFragment,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uPx,
      uReveal: { value: 1 },
      uBone: { value: lin(palette.bone) },
      uSignal: { value: lin(palette.signal) },
      uIce: { value: lin(palette.ice) },
      uInk: { value: lin(palette.ink0) },
    },
  })
}

const fadeVertex = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`
const fadeFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  void main() {
    gl_FragColor = vec4(uColor, uAlpha);
    #include <colorspace_fragment>
  }`

/** Full-screen ink fade for reduced-motion camera cuts. */
export function createFadeMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: fadeVertex,
    fragmentShader: fadeFragment,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: { uColor: { value: lin(palette.ink0) }, uAlpha: { value: 0 } },
  })
}
