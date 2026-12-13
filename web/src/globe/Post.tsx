/**
 * Linear HDR post-processing pipeline with exact `watched.earth` tuning (`bloom 0.45`, `grain 0.055`,
 * `vignette 0.42`) and `rt.skipRender` support for GPU fenceSync DPR drains.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { useFrame, useThree } from '@react-three/fiber'
import {
  BlendFunction,
  BloomEffect,
  EffectComposer,
  EffectPass,
  NoiseEffect,
  RenderPass,
  ShaderPass,
  VignetteEffect,
} from 'postprocessing'
import { useEffect, useMemo, useRef } from 'react'
import { HalfFloatType, ShaderMaterial, Vector2 } from 'three'
import { msaaFor } from './quality'
import { useRuntime } from './runtime'
import { ToneShoulderEffect } from './toneShoulder'

class ScaledBloomEffect extends BloomEffect {
  private scale: number
  constructor(scale: number, options: ConstructorParameters<typeof BloomEffect>[0]) {
    super(options)
    this.scale = scale
  }
  setSize(width: number, height: number) {
    super.setSize(Math.max(1, Math.round(width * this.scale)), Math.max(1, Math.round(height * this.scale)))
  }
}

export const POST_PRIORITY = 1

function sanitizePass(): ShaderPass {
  const material = new ShaderMaterial({
    name: 'SanitizeMaterial',
    uniforms: { inputBuffer: { value: null } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = position.xy * 0.5 + 0.5;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D inputBuffer;
      varying vec2 vUv;
      float fin(float x) { return x >= 0.0 ? min(x, 64.0) : 0.0; }
      void main() {
        vec4 c = texture2D(inputBuffer, vUv);
        gl_FragColor = vec4(fin(c.r), fin(c.g), fin(c.b), (c.a >= 0.0 && c.a <= 1.0) ? c.a : 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  })
  return new ShaderPass(material, 'inputBuffer')
}

export function usePost(): EffectComposer {
  const rt = useRuntime()
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const dpr = useThree((s) => s.viewport.dpr)
  const { mobile } = rt.tier
  const msaa = msaaFor(rt.tier, dpr)

  const composer = useMemo(() => {
    const c = new EffectComposer(gl, {
      multisampling: msaa,
      frameBufferType: HalfFloatType,
      stencilBuffer: false,
    })
    c.addPass(new RenderPass(scene, camera))
    c.addPass(sanitizePass())
    const bloom = new ScaledBloomEffect(mobile ? 0.5 : 1, {
      mipmapBlur: true,
      luminanceThreshold: 1.0,
      luminanceSmoothing: 0.15,
      intensity: 0.45,
      radius: 0.62,
      levels: mobile ? 3 : 6,
    })
    const noise = new NoiseEffect({ premultiply: true, blendFunction: BlendFunction.NORMAL })
    noise.blendMode.opacity.value = 0.055
    const vignette = new VignetteEffect({ offset: 0.3, darkness: 0.42, eskil: false })
    c.addPass(new EffectPass(camera, bloom, new ToneShoulderEffect(), noise, vignette))
    return c
  }, [gl, scene, camera, msaa, mobile])

  useEffect(() => () => composer.dispose(), [composer])

  const size = useMemo(() => new Vector2(), [])
  const applied = useRef({ composer: null as EffectComposer | null, w: -1, h: -1, dpr: -1 })

  useFrame((_, delta) => {
    gl.getSize(size)
    const pr = gl.getPixelRatio()
    const a = applied.current
    const resized = a.composer !== composer || size.x !== a.w || size.y !== a.h || pr !== a.dpr
    // Hold frames cleanly during GPU fenceSync drain unless the drawing buffer was just resized
    if (rt.skipRender > 0 && !resized) {
      rt.skipRender--
      return
    }
    if (resized) {
      composer.setSize(size.x, size.y)
      a.composer = composer
      a.w = size.x
      a.h = size.y
      a.dpr = pr
    }
    const autoClear = gl.autoClear
    gl.autoClear = true
    composer.render(delta)
    gl.autoClear = autoClear
  }, POST_PRIORITY)

  return composer
}
