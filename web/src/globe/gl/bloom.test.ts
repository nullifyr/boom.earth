import { expect, it } from 'vitest'
import { HDRPipeline } from './bloom'

type FakeState = {
  gl: WebGL2RenderingContext
  deleted: unknown[]
  formats: number[]
  fboChecks: number
  msaaStores: number
  loseDuringMsaa: boolean
  failMsaa: boolean
  failMip: boolean
  failFloat: boolean
  lost: boolean
}

function fakeGl(options: Partial<Pick<FakeState, 'loseDuringMsaa' | 'failMsaa' | 'failMip' | 'failFloat'>> = {}): FakeState {
  const state = {
    deleted: [], fboChecks: 0, msaaStores: 0, formats: [], lost: false, ...options,
  } as unknown as FakeState
  let currentFbo: { role?: string; internal?: number; msaa?: boolean; failed?: boolean } | null = null
  let currentTexture: { internal?: number; width?: number } | null = null
  const gl = {
    TEXTURE_2D: 1, TEXTURE_MIN_FILTER: 2, TEXTURE_MAG_FILTER: 3, TEXTURE_WRAP_S: 4, TEXTURE_WRAP_T: 5,
    LINEAR: 6, CLAMP_TO_EDGE: 7, FRAMEBUFFER: 8, READ_FRAMEBUFFER: 9, DRAW_FRAMEBUFFER: 10,
    COLOR_ATTACHMENT0: 11, DEPTH_ATTACHMENT: 12, RENDERBUFFER: 13, DEPTH_COMPONENT24: 14,
    RGBA16F: 15, RGBA8: 16, HALF_FLOAT: 17, UNSIGNED_BYTE: 18,
    FRAMEBUFFER_COMPLETE: 19, FRAMEBUFFER_INCOMPLETE_ATTACHMENT: 20,
    createTexture: () => ({ internal: undefined }),
    bindTexture: (_target: number, texture: { internal?: number; width?: number } | null) => { currentTexture = texture },
    texImage2D: (...args: unknown[]) => {
      if (currentTexture) {
        currentTexture.internal = args[2] as number
        currentTexture.width = args[3] as number
        state.formats.push(args[2] as number)
      }
    },
    texParameteri: () => {},
    createFramebuffer: () => ({ role: undefined, internal: undefined, msaa: false, failed: false }),
    bindFramebuffer: (_target: number, fbo: { role?: string; internal?: number; msaa?: boolean; failed?: boolean } | null) => {
      currentFbo = fbo
    },
    framebufferTexture2D: () => {
      if (currentFbo) {
        currentFbo.internal = currentTexture?.internal
        currentFbo.role = currentTexture?.width === 640 ? 'resolve' : 'mip'
      }
    },
    createRenderbuffer: () => ({}),
    bindRenderbuffer: () => {},
    renderbufferStorageMultisample: (_target: number, _samples: number, _internal: number) => {
      state.msaaStores++
      if (currentFbo) {
        currentFbo.role = 'msaa'
        currentFbo.msaa = true
        currentFbo.failed = state.failMsaa
      }
      if (state.loseDuringMsaa) state.lost = true
    },
    renderbufferStorage: () => {},
    framebufferRenderbuffer: () => {},
    checkFramebufferStatus: () => {
      state.fboChecks++
      if (state.lost) throw Error('context lost')
      if (currentFbo?.failed) return 20
      if ((state.failMip || state.failFloat) && currentFbo?.role === 'mip' && currentFbo.internal === 15) {
        state.failMip = false
        return 20
      }
      return 19
    },
    deleteFramebuffer: (value: unknown) => state.deleted.push(value),
    deleteTexture: (value: unknown) => state.deleted.push(value),
    deleteRenderbuffer: (value: unknown) => state.deleted.push(value),
    isContextLost: () => state.lost,
  } as unknown as WebGL2RenderingContext
  state.gl = gl
  return state
}

function pipeline(state: FakeState, hasFloatColor = true, maxSamples = 4) {
  return Object.assign(Object.create(HDRPipeline.prototype), {
    dev: { gl: state.gl, hasFloatColor, maxSamples, maxAniso: 1, anisoExt: null },
    msaaFbo: null, msaaColor: null, msaaDepth: null,
    resolveFbo: null, resolveTex: null, resolveDepth: null, mips: [], w: 0, h: 0,
    unavailable: false, msaaUnavailable: false, floatUnavailable: false,
  }) as HDRPipeline
}

it('falls back from float MSAA after a mip FBO failure and cleans partial targets', () => {
  const state = fakeGl({ failMsaa: false, failMip: true })
  const hdr = pipeline(state)
  hdr.resize(640, 480)
  expect(state.msaaStores).toBe(2)
  expect(state.deleted.length).toBeGreaterThan(0)
  expect(state.fboChecks).toBeGreaterThanOrEqual(10)
})

it('falls back through float single-sample to RGBA8 single-sample', () => {
  const state = fakeGl({ failFloat: true })
  const hdr = pipeline(state)
  hdr.resize(640, 480)
  const targets = hdr as unknown as { mips: unknown[]; msaaFbo: unknown }
  expect(state.msaaStores).toBe(2) // One color and one depth renderbuffer.
  expect(state.formats).toContain(16)
  expect(targets.mips).toHaveLength(5)
  expect(targets.msaaFbo).toBeNull()
})

it('stops retrying when the context is lost during allocation', () => {
  const state = fakeGl({ loseDuringMsaa: true })
  const hdr = pipeline(state)
  expect(() => hdr.resize(640, 480)).not.toThrow()
  const attempts = state.msaaStores
  expect(() => hdr.resize(640, 480)).not.toThrow()
  expect(state.msaaStores).toBe(attempts)
  expect(state.deleted.length).toBeGreaterThan(0)
})

it('does not retry unsupported multisampling on every resize', () => {
  const state = fakeGl({ failMsaa: true })
  const hdr = pipeline(state)
  hdr.resize(640, 480)
  expect(state.msaaStores).toBe(2)
  expect(state.formats).not.toContain(16)
  hdr.resize(800, 600)
  expect(state.msaaStores).toBe(2)
  expect(state.formats).not.toContain(16)
})
