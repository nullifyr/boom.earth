/**
 * Lightweight HDR Render Pipeline (~2 KB):
 *  - Multisampled RGBA16F scene FBO + Depth24 -> Blit resolve to HDR texture
 *  - 5-level Dual-Kawase mip-chain Bloom (zero banding, soft atmospheric halos)
 *  - Filmic AgX Tone Mapping + subtle organic dither/grain + restrained vignette
 *
 * Replaces `postprocessing` (15 KB br) + Three.js EffectComposer overhead completely.
 */
import { AGX_TONEMAP, FS_VERT } from '../shaders/common'
import { bindTex, createProgram, type GLDevice, type Program } from './context'

const PREFILTER_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;

vec3 safe(vec3 c) { return clamp(max(c, vec3(0.0)), vec3(0.0), vec3(32.0)); }

void main() {
  // 4-tap box prefilter suppresses sub-pixel fireflies on bright stars & shock edges
  vec3 c = 0.25 * (
    safe(texture(uSrc, vUv + vec2(-0.5, -0.5) * uTexel).rgb) +
    safe(texture(uSrc, vUv + vec2( 0.5, -0.5) * uTexel).rgb) +
    safe(texture(uSrc, vUv + vec2(-0.5,  0.5) * uTexel).rgb) +
    safe(texture(uSrc, vUv + vec2( 0.5,  0.5) * uTexel).rgb)
  );
  float br = max(max(c.r, c.g), c.b);
  float rq = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  rq = (rq * rq) / max(4.0 * uKnee, 1e-5);
  float w = max(rq, br - uThreshold) / max(br, 1e-5);
  fragColor = vec4(c * w, 1.0);
}
`

const KAWASE_DOWN_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSrc;
uniform vec2 uTexel;
void main() {
  vec3 sum = texture(uSrc, vUv).rgb * 4.0;
  sum += texture(uSrc, vUv - uTexel).rgb;
  sum += texture(uSrc, vUv + uTexel).rgb;
  sum += texture(uSrc, vUv + vec2(uTexel.x, -uTexel.y)).rgb;
  sum += texture(uSrc, vUv - vec2(uTexel.x, -uTexel.y)).rgb;
  fragColor = vec4(sum * 0.125, 1.0);
}
`

const KAWASE_UP_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uRadius;
void main() {
  vec2 d = uTexel * uRadius;
  vec3 sum = vec3(0.0);
  sum += texture(uSrc, vUv + vec2(-d.x * 2.0, 0.0)).rgb;
  sum += texture(uSrc, vUv + vec2(-d.x,  d.y)).rgb * 2.0;
  sum += texture(uSrc, vUv + vec2( 0.0,  d.y * 2.0)).rgb;
  sum += texture(uSrc, vUv + vec2( d.x,  d.y)).rgb * 2.0;
  sum += texture(uSrc, vUv + vec2( d.x * 2.0, 0.0)).rgb;
  sum += texture(uSrc, vUv + vec2( d.x, -d.y)).rgb * 2.0;
  sum += texture(uSrc, vUv + vec2( 0.0, -d.y * 2.0)).rgb;
  sum += texture(uSrc, vUv + vec2(-d.x, -d.y)).rgb * 2.0;
  fragColor = vec4(sum / 12.0, 1.0);
}
`

const COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomStrength;
uniform float uExposure;
uniform float uTime;
${AGX_TONEMAP}

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
  vec3 hdr = max(texture(uScene, vUv).rgb, vec3(0.0));
  vec3 bloom = max(texture(uBloom, vUv).rgb, vec3(0.0));
  vec3 col = (hdr + bloom * uBloomStrength) * uExposure;

  // Filmic AgX Punchy maps linear HDR -> sRGB directly (zero double-gamma washout!)
  col = agxToSrgb(col);

  // Restrained optical vignette (subtle frame focus without crushing corners)
  vec2 p = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(p, p) * 0.16;
  col *= clamp(vig, 0.74, 1.0);

  // 1-LSB IGN dither banishes dark-sky 8-bit banding while keeping space obsidian #07080a!
  float grain = (ign(gl_FragCoord.xy + fract(uTime * 17.3) * 64.0) - 0.5) * 0.008;
  fragColor = vec4(clamp(col + grain, 0.0, 1.0), 1.0);
}
`

interface MipLevel {
  fbo: WebGLFramebuffer
  tex: WebGLTexture
  w: number
  h: number
}

interface PipelineTargets {
  msaaFbo: WebGLFramebuffer | null
  msaaColor: WebGLRenderbuffer | null
  msaaDepth: WebGLRenderbuffer | null
  resolveFbo: WebGLFramebuffer
  resolveTex: WebGLTexture
  resolveDepth: WebGLRenderbuffer | null
  mips: MipLevel[]
}

export class HDRPipeline {
  private readonly dev: GLDevice
  private readonly vao: WebGLVertexArrayObject
  private readonly prefilter: Program
  private readonly downProg: Program
  private readonly upProg: Program
  private readonly compProg: Program

  private msaaFbo: WebGLFramebuffer | null = null
  private msaaColor: WebGLRenderbuffer | null = null
  private msaaDepth: WebGLRenderbuffer | null = null
  private resolveFbo: WebGLFramebuffer | null = null
  private resolveTex: WebGLTexture | null = null
  private resolveDepth: WebGLRenderbuffer | null = null
  private mips: MipLevel[] = []
  private w = 0
  private h = 0
  private unavailable = false
  private msaaUnavailable = false
  private floatUnavailable = false

  constructor(dev: GLDevice) {
    this.dev = dev
    const { gl } = dev
    this.vao = gl.createVertexArray()!
    this.prefilter = createProgram(gl, FS_VERT, PREFILTER_FRAG)
    this.downProg = createProgram(gl, FS_VERT, KAWASE_DOWN_FRAG)
    this.upProg = createProgram(gl, FS_VERT, KAWASE_UP_FRAG)
    this.compProg = createProgram(gl, FS_VERT, COMPOSITE_FRAG)
  }

  private allocTex(w: number, h: number, internal: number): WebGLTexture {
    const { gl } = this.dev
    const tex = gl.createTexture()
    if (!tex) throw Error('texture allocation failed')
    gl.bindTexture(gl.TEXTURE_2D, tex)
    const type = internal === gl.RGBA16F ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, type, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return tex
  }

  private contextLost(): boolean {
    try {
      return typeof this.dev.gl.isContextLost === 'function' && this.dev.gl.isContextLost()
    } catch {
      return true
    }
  }

  private deleteTargets(targets: Partial<PipelineTargets>) {
    const { gl } = this.dev
    const drop = (action: () => void) => {
      try { action() } catch { /* Context loss makes deletion a no-op. */ }
    }
    if (targets.msaaFbo) drop(() => gl.deleteFramebuffer(targets.msaaFbo!))
    if (targets.msaaColor) drop(() => gl.deleteRenderbuffer(targets.msaaColor!))
    if (targets.msaaDepth) drop(() => gl.deleteRenderbuffer(targets.msaaDepth!))
    if (targets.resolveFbo) drop(() => gl.deleteFramebuffer(targets.resolveFbo!))
    if (targets.resolveTex) drop(() => gl.deleteTexture(targets.resolveTex!))
    if (targets.resolveDepth) drop(() => gl.deleteRenderbuffer(targets.resolveDepth!))
    for (const m of targets.mips ?? []) {
      drop(() => gl.deleteFramebuffer(m.fbo))
      drop(() => gl.deleteTexture(m.tex))
    }
  }

  private releaseTargets() {
    this.deleteTargets({
      msaaFbo: this.msaaFbo,
      msaaColor: this.msaaColor,
      msaaDepth: this.msaaDepth,
      resolveFbo: this.resolveFbo ?? undefined,
      resolveTex: this.resolveTex ?? undefined,
      resolveDepth: this.resolveDepth ?? undefined,
      mips: this.mips,
    })
    this.msaaFbo = this.resolveFbo = null
    this.msaaColor = this.msaaDepth = this.resolveDepth = null
    this.resolveTex = null
    this.mips = []
  }

  private checkComplete(label: string) {
    const { gl } = this.dev
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw Error(`${label} framebuffer unavailable`)
    }
  }

  private allocateTargets(w: number, h: number, internal: number, samples: number): PipelineTargets {
    const { gl } = this.dev
    const targets: Partial<PipelineTargets> = { msaaFbo: null, msaaColor: null, msaaDepth: null, resolveDepth: null, mips: [] }
    try {
      targets.resolveTex = this.allocTex(w, h, internal)
      const resolveFbo = gl.createFramebuffer()
      if (!resolveFbo) throw Error('resolve framebuffer allocation failed')
      targets.resolveFbo = resolveFbo
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets.resolveFbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, targets.resolveTex, 0)
      this.checkComplete('resolve')

      if (samples > 0) {
        targets.msaaFbo = gl.createFramebuffer()
        if (!targets.msaaFbo) throw Error('MSAA framebuffer allocation failed')
        gl.bindFramebuffer(gl.FRAMEBUFFER, targets.msaaFbo)
        targets.msaaColor = gl.createRenderbuffer()
        if (!targets.msaaColor) throw Error('MSAA color allocation failed')
        gl.bindRenderbuffer(gl.RENDERBUFFER, targets.msaaColor)
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, internal, w, h)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, targets.msaaColor)

        targets.msaaDepth = gl.createRenderbuffer()
        if (!targets.msaaDepth) throw Error('MSAA depth allocation failed')
        gl.bindRenderbuffer(gl.RENDERBUFFER, targets.msaaDepth)
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, targets.msaaDepth)
        this.checkComplete('MSAA scene')
      } else {
        targets.resolveDepth = gl.createRenderbuffer()
        if (!targets.resolveDepth) throw Error('resolve depth allocation failed')
        gl.bindRenderbuffer(gl.RENDERBUFFER, targets.resolveDepth)
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, targets.resolveDepth)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets.resolveFbo)
      this.checkComplete('resolve')

      let mw = Math.max(2, w >> 1)
      let mh = Math.max(2, h >> 1)
      for (let i = 0; i < 5; i++) {
        const tex = this.allocTex(mw, mh, internal)
        const fbo = gl.createFramebuffer()
        if (!fbo) {
          gl.deleteTexture(tex)
          throw Error('bloom framebuffer allocation failed')
        }
        const mip = { fbo, tex, w: mw, h: mh }
        targets.mips!.push(mip)
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
        this.checkComplete(`bloom mip ${i}`)
        mw = Math.max(2, mw >> 1)
        mh = Math.max(2, mh >> 1)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      return targets as PipelineTargets
    } catch (error) {
      this.deleteTargets(targets)
      throw error
    }
  }

  resize(w: number, h: number) {
    if (this.unavailable || this.contextLost()) return
    if (w === this.w && h === this.h && this.resolveFbo && this.mips.length === 5) return
    this.releaseTargets()
    this.w = Math.max(1, w)
    this.h = Math.max(1, h)
    const { gl, hasFloatColor, maxSamples } = this.dev
    const float = gl.RGBA16F
    const byte = gl.RGBA8
    const attempts: Array<{ internal: number; samples: number; float: boolean }> = []
    if (hasFloatColor && !this.floatUnavailable) {
      if (maxSamples > 0 && !this.msaaUnavailable) attempts.push({ internal: float, samples: maxSamples, float: true })
      attempts.push({ internal: float, samples: 0, float: true })
    }
    if (maxSamples > 0 && !hasFloatColor && !this.msaaUnavailable) {
      attempts.push({ internal: byte, samples: maxSamples, float: false })
    }
    attempts.push({ internal: byte, samples: 0, float: false })

    let lastError: unknown
    for (const attempt of attempts) {
      if (this.contextLost()) {
        this.unavailable = true
        this.w = this.h = 0
        return
      }
      try {
        const targets = this.allocateTargets(this.w, this.h, attempt.internal, attempt.samples)
        this.msaaFbo = targets.msaaFbo
        this.msaaColor = targets.msaaColor
        this.msaaDepth = targets.msaaDepth
        this.resolveFbo = targets.resolveFbo
        this.resolveTex = targets.resolveTex
        this.resolveDepth = targets.resolveDepth
        this.mips = targets.mips
        return
      } catch (error) {
        lastError = error
        if (this.contextLost()) {
          this.unavailable = true
          this.w = this.h = 0
          return
        }
        if (attempt.samples > 0) this.msaaUnavailable = true
        if (attempt.float && attempt.samples === 0) this.floatUnavailable = true
      }
    }
    this.w = this.h = 0
    throw lastError instanceof Error ? lastError : Error('Scene framebuffer unavailable')
  }

  beginScene() {
    if (this.unavailable || !this.resolveFbo || !this.mips.length) return
    const { gl } = this.dev
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaaFbo ?? this.resolveFbo)
    gl.viewport(0, 0, this.w, this.h)
    gl.colorMask(true, true, true, true)
    gl.depthMask(true)
    gl.clearColor(0.0006, 0.0008, 0.0012, 1.0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  }

  endAndComposite(timeS: number, bloomStrength = 0.42, exposure = 1.08) {
    if (this.unavailable || !this.resolveFbo || !this.resolveTex || this.mips.length !== 5) return
    const { gl } = this.dev
    // 1. Resolve MSAA -> HDR texture
    if (this.msaaFbo && this.resolveFbo) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaaFbo)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.resolveFbo)
      gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    }

    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(this.vao)

    // 2. Prefilter bright HDR cores -> mip 0
    const m0 = this.mips[0]
    gl.bindFramebuffer(gl.FRAMEBUFFER, m0.fbo)
    gl.viewport(0, 0, m0.w, m0.h)
    this.prefilter.use()
    bindTex(gl, 0, this.resolveTex!, this.prefilter.u.uSrc)
    gl.uniform2f(this.prefilter.u.uTexel, 1 / this.w, 1 / this.h)
    gl.uniform1f(this.prefilter.u.uThreshold, 0.92)
    gl.uniform1f(this.prefilter.u.uKnee, 0.35)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    // 3. Kawase downsample cascade
    this.downProg.use()
    for (let i = 1; i < this.mips.length; i++) {
      const src = this.mips[i - 1], dst = this.mips[i]
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo)
      gl.viewport(0, 0, dst.w, dst.h)
      bindTex(gl, 0, src.tex, this.downProg.u.uSrc)
      gl.uniform2f(this.downProg.u.uTexel, 1 / src.w, 1 / src.h)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    // 4. Kawase additive upsample cascade
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    this.upProg.use()
    for (let i = this.mips.length - 1; i > 0; i--) {
      const src = this.mips[i], dst = this.mips[i - 1]
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo)
      gl.viewport(0, 0, dst.w, dst.h)
      bindTex(gl, 0, src.tex, this.upProg.u.uSrc)
      gl.uniform2f(this.upProg.u.uTexel, 1 / src.w, 1 / src.h)
      gl.uniform1f(this.upProg.u.uRadius, 1.0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    // 5. Final AgX composite to default backbuffer
    gl.disable(gl.BLEND)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, this.w, this.h)
    this.compProg.use()
    bindTex(gl, 0, this.resolveTex!, this.compProg.u.uScene)
    bindTex(gl, 1, m0.tex, this.compProg.u.uBloom)
    gl.uniform1f(this.compProg.u.uBloomStrength, bloomStrength)
    gl.uniform1f(this.compProg.u.uExposure, exposure)
    gl.uniform1f(this.compProg.u.uTime, timeS)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
  }

  dispose() {
    this.releaseTargets()
    this.dev.gl.deleteVertexArray(this.vao)
    this.prefilter.dispose()
    this.downProg.dispose()
    this.upProg.dispose()
    this.compProg.dispose()
  }
}
