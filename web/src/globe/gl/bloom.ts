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

  constructor(dev: GLDevice) {
    this.dev = dev
    const { gl } = dev
    this.vao = gl.createVertexArray()!
    this.prefilter = createProgram(gl, FS_VERT, PREFILTER_FRAG)
    this.downProg = createProgram(gl, FS_VERT, KAWASE_DOWN_FRAG)
    this.upProg = createProgram(gl, FS_VERT, KAWASE_UP_FRAG)
    this.compProg = createProgram(gl, FS_VERT, COMPOSITE_FRAG)
  }

  private allocTex(w: number, h: number): WebGLTexture {
    const { gl, hasFloatColor } = this.dev
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    const internal = hasFloatColor ? gl.RGBA16F : gl.RGBA8
    const type = hasFloatColor ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, type, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return tex
  }

  private releaseTargets() {
    const { gl } = this.dev
    if (this.msaaFbo) gl.deleteFramebuffer(this.msaaFbo)
    if (this.msaaColor) gl.deleteRenderbuffer(this.msaaColor)
    if (this.msaaDepth) gl.deleteRenderbuffer(this.msaaDepth)
    if (this.resolveFbo) gl.deleteFramebuffer(this.resolveFbo)
    if (this.resolveTex) gl.deleteTexture(this.resolveTex)
    if (this.resolveDepth) gl.deleteRenderbuffer(this.resolveDepth)
    for (const m of this.mips) {
      gl.deleteFramebuffer(m.fbo)
      gl.deleteTexture(m.tex)
    }
    this.msaaFbo = this.resolveFbo = null
    this.msaaColor = this.msaaDepth = this.resolveDepth = null
    this.resolveTex = null
    this.mips = []
  }

  resize(w: number, h: number) {
    if (w === this.w && h === this.h) return
    this.releaseTargets()
    this.w = Math.max(1, w)
    this.h = Math.max(1, h)
    const { gl, hasFloatColor, maxSamples } = this.dev
    const colorFmt = hasFloatColor ? gl.RGBA16F : gl.RGBA8

    // Resolve HDR texture FBO
    this.resolveTex = this.allocTex(this.w, this.h)
    this.resolveFbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.resolveFbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.resolveTex, 0)

    if (maxSamples > 0) {
      this.msaaFbo = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaaFbo)
      this.msaaColor = gl.createRenderbuffer()!
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.msaaColor)
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, maxSamples, colorFmt, this.w, this.h)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.msaaColor)

      this.msaaDepth = gl.createRenderbuffer()!
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.msaaDepth)
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, maxSamples, gl.DEPTH_COMPONENT24, this.w, this.h)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.msaaDepth)
    } else {
      this.resolveDepth = gl.createRenderbuffer()!
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.resolveDepth)
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, this.w, this.h)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.resolveDepth)
    }

    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw Error('Scene framebuffer unavailable')
    }
    // 5-level Kawase bloom pyramid (1/2, 1/4, 1/8, 1/16, 1/32)
    let mw = Math.max(2, this.w >> 1)
    let mh = Math.max(2, this.h >> 1)
    for (let i = 0; i < 5; i++) {
      const tex = this.allocTex(mw, mh)
      const fbo = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
      this.mips.push({ fbo, tex, w: mw, h: mh })
      mw = Math.max(2, mw >> 1)
      mh = Math.max(2, mh >> 1)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  beginScene() {
    const { gl } = this.dev
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaaFbo ?? this.resolveFbo)
    gl.viewport(0, 0, this.w, this.h)
    gl.colorMask(true, true, true, true)
    gl.depthMask(true)
    gl.clearColor(0.0006, 0.0008, 0.0012, 1.0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  }

  endAndComposite(timeS: number, bloomStrength = 0.42, exposure = 1.08) {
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
