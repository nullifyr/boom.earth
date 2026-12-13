import { expect, it } from 'vitest'
import { createDevice } from './context'

function fakeGl(samples: unknown) {
  return {
    RENDERBUFFER: 1,
    SAMPLES: 2,
    DEPTH_COMPONENT24: 3,
    RGBA16F: 4,
    RGBA8: 5,
    getExtension: (name: string) => name === 'EXT_color_buffer_float' ? {} : null,
    getParameter: () => 1,
    getInternalformatParameter: () => samples,
    isContextLost: () => false,
  } as unknown as WebGL2RenderingContext
}

it('treats null sample limits as no MSAA instead of spreading a lost-context value', () => {
  const gl = fakeGl(null)
  expect(() => createDevice({ getContext: () => gl } as unknown as HTMLCanvasElement)).not.toThrow()
  expect(createDevice({ getContext: () => gl } as unknown as HTMLCanvasElement).maxSamples).toBe(0)
})

it('ignores malformed sample entries while retaining valid limits', () => {
  const gl = fakeGl({ length: 4, 0: 1, 1: -2, 2: '4', 3: 8 })
  const device = createDevice({ getContext: () => gl } as unknown as HTMLCanvasElement)
  expect(device.maxSamples).toBe(1)
})
