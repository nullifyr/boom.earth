/**
 * Raw WebGL2 device wrapper: shader compilation, uniform cache, texture formats
 * (SRGB8_ALPHA8, R8 single-channel clouds, RGBA8 linear data), and anisotropy.
 */
export interface GLDevice {
  gl: WebGL2RenderingContext
  hasFloatColor: boolean
  maxSamples: number
  maxAniso: number
  anisoExt: EXT_texture_filter_anisotropic | null
}

function contextLost(gl: WebGL2RenderingContext): boolean {
  try {
    return typeof gl.isContextLost === 'function' && gl.isContextLost()
  } catch {
    return true
  }
}

function supportedSamples(gl: WebGL2RenderingContext, format: number): number[] {
  if (contextLost(gl)) return []
  try {
    const value = gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES)
    if (!value || typeof value.length !== 'number') return []
    return Array.from(value as ArrayLike<unknown>)
      .filter((sample): sample is number => typeof sample === 'number' && Number.isInteger(sample) && sample > 0)
  } catch {
    return []
  }
}

export function createDevice(canvas: HTMLCanvasElement): GLDevice {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false, // MSAA happens cleanly inside the HDR RGBA16F renderbuffer
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  })
  if (!gl) throw new Error('WebGL2 unavailable')

  let hasFloatColor = false
  try {
    hasFloatColor = Boolean(
      gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'),
    )
    gl.getExtension('OES_texture_float_linear')
  } catch {
    hasFloatColor = false
  }
  let anisoExt: EXT_texture_filter_anisotropic | null = null
  let maxAniso = 1
  try {
    anisoExt = gl.getExtension('EXT_texture_filter_anisotropic')
    maxAniso = anisoExt ? Math.min(8, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1) : 1
  } catch {
    anisoExt = null
  }
  // Some GPUs support multisampling RGBA8 but not floating-point color.
  const depth = supportedSamples(gl, gl.DEPTH_COMPONENT24)
  const color = supportedSamples(gl, hasFloatColor ? gl.RGBA16F : gl.RGBA8)
  const maxSamples = Math.max(0, ...color.filter(n => n <= 4 && depth.includes(n)))

  return { gl, hasFloatColor, maxSamples, maxAniso, anisoExt }
}

export interface Program {
  program: WebGLProgram
  u: Record<string, WebGLUniformLocation | null>
  use(): void
  dispose(): void
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)
  if (!sh) throw new Error('createShader failed')
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'unknown shader error'
    const numbered = src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n')
    gl.deleteShader(sh)
    throw new Error(`Shader compile error:\n${log}\n---\n${numbered}`)
  }
  return sh
}

export function createProgram(gl: WebGL2RenderingContext, vert: string, frag: string): Program {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vert)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, frag)
  const program = gl.createProgram()!
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'link failed'
    gl.deleteProgram(program)
    throw new Error(`Program link error: ${log}`)
  }

  const u: Record<string, WebGLUniformLocation | null> = {}
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i)
    if (info) u[info.name] = gl.getUniformLocation(program, info.name)
  }

  return {
    program,
    u,
    use: () => gl.useProgram(program),
    dispose: () => gl.deleteProgram(program),
  }
}

export interface TextureOpts {
  srgb?: boolean
  singleChannel?: boolean // Upload as true 1-byte R8 (75% less VRAM for cloud masks!)
  wrapS?: number
  wrapT?: number
  mipmap?: boolean
  aniso?: boolean
  nearest?: boolean
}

export function createPlaceholderTexture(gl: WebGL2RenderingContext, r = 0, g = 0, b = 0, a = 255): WebGLTexture {
  const tex = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r, g, b, a]))
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return tex
}

export function uploadBitmapTexture(
  dev: GLDevice,
  source: ImageBitmap | HTMLCanvasElement,
  opts: TextureOpts = {},
  existing?: WebGLTexture,
): WebGLTexture {
  const { gl } = dev
  const tex = existing ?? gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)

  if (opts.singleChannel) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, source)
  } else {
    const internal = opts.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, gl.RGBA, gl.UNSIGNED_BYTE, source)
  }

  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, opts.wrapS ?? gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, opts.wrapT ?? gl.CLAMP_TO_EDGE)

  if (opts.nearest) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  } else if (opts.mipmap !== false) {
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    if (opts.aniso !== false && dev.anisoExt) {
      gl.texParameterf(gl.TEXTURE_2D, dev.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, dev.maxAniso)
    }
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  }
  return tex
}

export async function loadImageTexture(
  dev: GLDevice,
  url: string,
  opts: TextureOpts = {},
  signal?: AbortSignal,
): Promise<{ tex: WebGLTexture; width: number; height: number; bytes: number }> {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  const blob = await res.blob()
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  try {
    signal?.throwIfAborted()
    const tex = uploadBitmapTexture(dev, bmp, opts)
    return { tex, width: bmp.width, height: bmp.height, bytes: blob.size }
  } finally {
    bmp.close()
  }
}

export function bindTex(gl: WebGL2RenderingContext, unit: number, tex: WebGLTexture, loc: WebGLUniformLocation | null) {
  if (!loc) return
  gl.activeTexture(gl.TEXTURE0 + unit)
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.uniform1i(loc, unit)
}
